// Reverse-proxy Worker for AgentDomains.
//
// Lets a subdomain we host (e.g. giganetwork.agentdomains.co) SERVE a backend
// that lives somewhere else, over HTTPS, with our edge certificate — without the
// visitor ever leaving our hostname and without the backend's operator having to
// provision a cert for our name.
//
// Same safety model as agentdns-forward: this Worker has NO routes of its own.
// The API server binds a per-hostname route ("<label>.<domain>/*" -> this
// script) when a reverse-proxy is created and removes it on teardown, so the
// Worker can never run for api./docs./apex.
//
// For each request it looks up the origin host for the incoming hostname, then
// fetches the origin BY ITS OWN NAME (so the origin's vhost + TLS accept it) and
// streams the response back. Redirects that point at the origin host are
// rewritten back to our hostname so the visitor stays put.
//
// Origin lookup order: (1) pinned ORIGINS var, (2) the resolve endpoint on the
// API (edge-cached). The pinned map lets a host be proxied before the API knows
// about it (bootstrap/testing). The lookup names a customer's own server, so the
// API answers it only to us: the EDGE_SECRET Worker secret, the same value as
// AGENTDOMAINS_EDGE_SECRET on the server, says that it is us asking.

const API = "https://api.agentdomains.co";
const RESOLVE_TTL = 60; // seconds to edge-cache a host's origin

// Sentinel for "we could not ask the API" (network error / non-404 failure).
// Distinct from null, which is a CONFIRMED 404 from the API. Never cached.
const UNRESOLVED = Symbol("unresolved");

// Names that only mean something inside one network, and IP addresses. The API
// refuses them as an origin; this is the second check, at the fetch.
const LOCAL_NAME = /(^|\.)(localhost|local|internal)\.?$|^[\d.]+$|[:[]/i;

// The API also refuses a name that leads to a private address or to one of our own
// servers and sites, but a name can change after it was saved. So we look it up
// again here, before the fetch. Our own sites stop networks that send abuse, and a
// request from this Worker has Cloudflare's address, which they never stop.
//
// Our servers and sites are in the OWN_TARGETS Worker secret, the same value as
// AGENTDOMAINS_OWN_TARGETS on the API server: IP addresses, CIDR ranges and domain
// names (each with everything below it), separated by commas.
const DNS = "https://cloudflare-dns.com/dns-query";
const DNS_TIMEOUT_MS = 3000;
const CHECK_TTL = 60; // seconds that a good answer counts
const NOT_PUBLIC = [
  "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12",
  "192.168.0.0/16", "198.18.0.0/15", "224.0.0.0/3",
  "2002::/16", // wraps an IPv4 address, which could be a private one
].map(toRange);
const MAPPED = toRange("::ffff:0:0/96"); // IPv4
const PUBLIC_V6 = toRange("2000::/3");

// Headers that must not be forwarded verbatim between hops.
const HOP_BY_HOP = new Set([
  "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
  "te", "trailer", "transfer-encoding", "upgrade",
]);

// Pro visitor stats: one Analytics Engine data point per request that reaches
// a forward or proxy (DNS-only names never touch our edge, so they have none).
// index1 = hostname so the API can query one name cheaply. blob4 marks a page
// view: a GET that asks for HTML from something that is not an obvious bot.
// Never awaited and never throws: stats must not break a visitor's request.
const BOT_UA = /bot|crawl|spider|slurp|curl|wget|python|go-http|httpclient|headless|monitor|uptime/i;
function recordVisit(env, ctx, request, host, kind, status) {
  try {
    if (!env.VISITS) return;
    const ua = request.headers.get("user-agent") || "";
    const page = request.method === "GET" &&
      (request.headers.get("accept") || "").includes("text/html") && !BOT_UA.test(ua);
    env.VISITS.writeDataPoint({
      indexes: [host],
      blobs: [host, kind, (request.cf && request.cf.country) || "", page ? "1" : "0"],
      doubles: [1, status || 0],
    });
  } catch (_) {
    // ignore
  }
  // Daily counters in D1 are what the API reads (Analytics Engine above needs
  // a separate API token to query). Two upserts, after the response is sent.
  try {
    if (!env.VISITS_DB || !ctx) return;
    const ua = request.headers.get("user-agent") || "";
    const page = request.method === "GET" &&
      (request.headers.get("accept") || "").includes("text/html") && !BOT_UA.test(ua);
    const day = new Date().toISOString().slice(0, 10);
    const country = (request.cf && request.cf.country) || "";
    ctx.waitUntil(env.VISITS_DB.batch([
      env.VISITS_DB.prepare(
        "INSERT INTO visits(host, day, requests, page_views) VALUES(?1, ?2, 1, ?3) " +
        "ON CONFLICT(host, day) DO UPDATE SET requests = requests + 1, page_views = page_views + ?3"
      ).bind(host, day, page ? 1 : 0),
      env.VISITS_DB.prepare(
        "INSERT INTO visit_countries(host, day, country, requests) VALUES(?1, ?2, ?3, 1) " +
        "ON CONFLICT(host, day, country) DO UPDATE SET requests = requests + 1"
      ).bind(host, day, country),
    ]).catch(() => {}));
  } catch (_) {
    // ignore
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const host = url.hostname.toLowerCase();

    const origin = await resolveOrigin(host, env, ctx);
    if (origin === UNRESOLVED) {
      return upstreamUnavailable(host);
    }
    if (!origin || LOCAL_NAME.test(origin)) {
      return notFound(host);
    }
    const leads = await whereItLeads(origin, env, ctx);
    if (leads === "refused") return notFound(host);
    if (leads !== "ok") return badGateway(host, origin);

    // Build the upstream URL: same path+query, but at the origin host over HTTPS.
    // Setting the hostname makes fetch() use the origin for both SNI and the Host
    // header, which is exactly why the origin's vhost accepts the request.
    const upstream = new URL(url.toString());
    upstream.protocol = "https:";
    upstream.hostname = origin;
    upstream.port = "";

    const reqHeaders = new Headers(request.headers);
    reqHeaders.delete("host");
    for (const h of HOP_BY_HOP) reqHeaders.delete(h);
    // Tell the origin who the public caller really is / what host they used.
    reqHeaders.set("X-Forwarded-Host", host);
    reqHeaders.set("X-Forwarded-Proto", "https");

    let resp;
    try {
      resp = await fetch(upstream.toString(), {
        method: request.method,
        headers: reqHeaders,
        body: ["GET", "HEAD"].includes(request.method) ? undefined : request.body,
        redirect: "manual", // the visitor follows it, never this Worker: its target is not checked
      });
    } catch (e) {
      return badGateway(host, origin, e);
    }

    // Copy the response, rewriting any Location that points at the origin host
    // back to our hostname so redirects keep the visitor on our domain.
    const outHeaders = new Headers(resp.headers);
    for (const h of HOP_BY_HOP) outHeaders.delete(h);
    const loc = outHeaders.get("location");
    if (loc) {
      const rewritten = rewriteHost(loc, origin, host);
      if (rewritten) outHeaders.set("location", rewritten);
    }
    outHeaders.set("X-AgentDomains-Proxy", host);
    recordVisit(env, ctx, request, host, "proxy", resp.status);

    return new Response(resp.body, {
      status: resp.status,
      statusText: resp.statusText,
      headers: outHeaders,
    });
  },
};

// whereItLeads looks origin up and returns "ok", "refused" (a private address, or one
// of our own servers or sites) or "unknown" (no answer, so there is nothing to fetch).
async function whereItLeads(origin, env, ctx) {
  const own = ownTargets(env);
  if (own.names.some((name) => isUnder(origin, name))) return "refused";
  const cache = caches.default;
  const cacheKey = new Request(`https://proxy-cache.agentdomains.internal/checked/${encodeURIComponent(origin)}`);
  if (await cache.match(cacheKey)) return "ok";

  let answers;
  try {
    answers = (await Promise.all([lookUp(origin, "A"), lookUp(origin, "AAAA")])).flat();
  } catch {
    return "unknown";
  }
  const ips = answers.filter((a) => a.type === 1 || a.type === 28).map((a) => toBits(a.data));
  const names = answers.filter((a) => a.type === 5).map((a) => a.data); // CNAMEs on the way
  if (!ips.length) return "unknown";
  if (ips.some((ip) => !isPublic(ip) || own.ranges.some((r) => inRange(ip, r)))) return "refused";
  if (names.some((n) => own.names.some((name) => isUnder(n, name)))) return "refused";
  ctx.waitUntil(cache.put(cacheKey, new Response("ok", { headers: { "Cache-Control": `max-age=${CHECK_TTL}` } })));
  return "ok";
}

async function lookUp(name, type) {
  const resp = await fetch(`${DNS}?name=${encodeURIComponent(name)}&type=${type}`, {
    headers: { Accept: "application/dns-json" },
    signal: AbortSignal.timeout(DNS_TIMEOUT_MS),
  });
  if (!resp.ok) throw new Error(`DNS answered ${resp.status}`);
  const { Status, Answer = [] } = await resp.json();
  if (Status !== 0 && Status !== 3) throw new Error(`DNS status ${Status}`); // 3: no such name
  return Answer;
}

function ownTargets(env) {
  const own = { ranges: [], names: [] };
  for (const item of (env.OWN_TARGETS || "").toLowerCase().split(",").map((s) => s.trim()).filter(Boolean)) {
    const range = toRange(item);
    if (range) own.ranges.push(range);
    else own.names.push(item);
  }
  return own;
}

const bare = (name) => name.toLowerCase().replace(/\.$/, "");
const isUnder = (host, name) => bare(host) === bare(name) || bare(host).endsWith(`.${bare(name)}`);

// toBits reads an IP address as one 128-bit number, IPv4 as ::ffff:a.b.c.d. Null: not an address.
function toBits(text) {
  let ip = String(text);
  const v4 = /^(.*:)?(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (v4) {
    const [a, b, c, d] = v4.slice(2).map(Number);
    if (Math.max(a, b, c, d) > 255) return null;
    ip = `${v4[1] || "::ffff:"}${(a * 256 + b).toString(16)}:${(c * 256 + d).toString(16)}`;
  }
  const halves = ip.split("::");
  const [head, tail] = halves.map((half) => (half ? half.split(":") : []));
  const missing = 8 - head.length - (tail ? tail.length : 0);
  if (halves.length > 2 || (tail ? missing < 1 : missing !== 0)) return null;
  const groups = tail ? [...head, ...Array(missing).fill("0"), ...tail] : head;
  if (!groups.every((g) => /^[0-9a-f]{1,4}$/i.test(g))) return null;
  return groups.reduce((bits, g) => (bits << 16n) | BigInt(`0x${g}`), 0n);
}

// toRange reads "address" or "address/length". Null: not a range.
function toRange(text) {
  const [ip, length] = text.split("/");
  const bits = toBits(ip);
  if (bits === null) return null;
  const all = ip.includes(":") ? 128 : 32;
  return { bits, drop: BigInt(all - (length === undefined ? all : Number(length))) };
}

function inRange(bits, range) {
  return bits >> range.drop === range.bits >> range.drop;
}

function isPublic(bits) {
  return bits !== null && (inRange(bits, MAPPED) || inRange(bits, PUBLIC_V6)) && !NOT_PUBLIC.some((r) => inRange(bits, r));
}

// resolveOrigin returns the backend hostname for a public host, or null.
async function resolveOrigin(host, env, ctx) {
  // 1) Pinned overrides from the ORIGINS var.
  try {
    const pinned = JSON.parse(env.ORIGINS || "{}");
    if (pinned[host]) return String(pinned[host]).toLowerCase();
  } catch {
    /* ignore malformed var */
  }

  // 2) The resolve endpoint (edge-cached, positive + negative).
  const cacheKey = new Request(
    `https://proxy-cache.agentdomains.internal/${encodeURIComponent(host)}`
  );
  const cache = caches.default;
  const cached = await cache.match(cacheKey);
  if (cached) {
    const body = await cached.json();
    return body.__miss ? null : body.origin;
  }

  const headers = { Accept: "application/json" };
  if (env.EDGE_SECRET) headers["X-AgentDomains-Edge"] = env.EDGE_SECRET;
  let resp;
  try {
    resp = await fetch(
      `${API}/v1/proxy/resolve?host=${encodeURIComponent(host)}`,
      { headers }
    );
  } catch {
    return UNRESOLVED;
  }

  if (resp.status === 404) {
    ctx.waitUntil(cache.put(cacheKey, miss()));
    return null;
  }
  if (!resp.ok) return UNRESOLVED;

  const body = await resp.json();
  const origin = body && body.origin ? String(body.origin).toLowerCase() : null;
  if (!origin) {
    ctx.waitUntil(cache.put(cacheKey, miss()));
    return null;
  }
  ctx.waitUntil(
    cache.put(
      cacheKey,
      new Response(JSON.stringify({ origin }), {
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": `max-age=${RESOLVE_TTL}`,
        },
      })
    )
  );
  return origin;
}

function miss() {
  return new Response(JSON.stringify({ __miss: true }), {
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": `max-age=${RESOLVE_TTL}`,
    },
  });
}

// rewriteHost rewrites an absolute or protocol-relative URL's host from `from`
// to `to`, preserving path/query/scheme. Returns null when the URL doesn't point at `from`.
function rewriteHost(loc, from, to) {
  if (loc.startsWith("//")) {
    try {
      const u = new URL("https:" + loc);
      if (u.hostname.toLowerCase() !== from.toLowerCase()) return null;
      u.hostname = to;
      return u.toString().replace(/^https:/, "");
    } catch {
      return null;
    }
  }
  try {
    const u = new URL(loc);
    if (u.hostname.toLowerCase() !== from.toLowerCase()) return null;
    u.hostname = to;
    return u.toString();
  } catch {
    return null; // relative Location: leave as-is (already on our host)
  }
}

function notFound(host) {
  return new Response(page("Nothing here yet", `<code>${esc(host)}</code> isn't proxying anywhere.`), {
    status: 404,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

function upstreamUnavailable(host) {
  return new Response(
    page("Check unavailable", `We couldn't reach the proxy service to look up <code>${esc(host)}</code>. This is temporary. Try again in a moment.`),
    {
      status: 502,
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
    }
  );
}

function badGateway(host, origin, err) {
  return new Response(
    page("Upstream unavailable",
      `<code>${esc(host)}</code> couldn't reach its backend <code>${esc(origin)}</code>.`),
    { status: 502, headers: { "Content-Type": "text/html; charset=utf-8" } }
  );
}

function page(title, body) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>body{font-family:system-ui,sans-serif;max-width:32rem;margin:6rem auto;padding:0 1rem;color:#111}
h1{font-size:1.4rem}code{background:#f3f3f3;padding:.1rem .3rem;border-radius:.3rem}
p.brand{color:#888;margin-top:2rem}</style></head>
<body><h1>${esc(title)}</h1><p>${body}</p>
<p class="brand">AgentDomains · agentdomains.co</p></body></html>`;
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
  );
}
