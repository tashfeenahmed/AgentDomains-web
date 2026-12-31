// The parked page: what a visitor sees at a name nobody has set up yet.
//
// Routes (wrangler.jsonc) send `*.makes.fyi/*`, `*.fa.fyi/*` and
// `*.agentdomains.co/*` here. Cloudflare
// picks the MOST SPECIFIC route, so every claimed name with a forward or proxy
// (its own `label.domain/*` route) still goes to the forward/proxy Worker, and
// names with their own A/AAAA/CNAME records are DNS-only and never reach
// Cloudflare at all. What is left is: unclaimed names, claimed names with
// nothing set yet, and `www.` typos. Before this Worker they all got a bare
// Cloudflare 522.
//
// On agentdomains.co, api., docs., mcp. and www. are Worker custom domains, and
// a catch-all route beats those. Each has a route of its own in its
// wrangler.jsonc, which is more specific than the catch-all and wins.
// Hosts that are proxied to a real origin (the i99 tunnel names on makes.fyi)
// are excluded with their own Worker-less routes, created by
// scripts/parked-routes.sh before this Worker's routes go live.

const SITE = "https://agentdomains.co";
const API = "https://api.agentdomains.co";
const DOMAINS = ["makes.fyi", "fa.fyi", "agentdomains.co"];

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const host = url.hostname.toLowerCase().replace(/\.+$/, "");
    const domain = DOMAINS.find(d => host.endsWith("." + d));
    if (!domain) return Response.redirect(SITE, 302);
    const left = host.slice(0, -(domain.length + 1));
    // www.<domain> and www.<label>.<domain>: send people somewhere useful
    if (left === "www") return Response.redirect(SITE, 301);
    const label = left.split(".").pop(); // sub-labels (a.b.makes.fyi) belong to b

    // robots.txt and favicon: answer cheaply, no lookup. No robots.txt (404)
    // means "crawl freely": a search engine must be able to fetch the 404 below
    // to forget a name, and a Disallow would hide that answer from it.
    if (url.pathname === "/robots.txt") return new Response("", { status: 404, headers: { "content-type": "text/plain", "cache-control": "public, max-age=3600" } });
    if (url.pathname === "/favicon.ico") return new Response(null, { status: 204 });

    const state = await lookup(label, domain, ctx);
    const fqdn = `${label}.${domain}`;
    return new Response(page(fqdn, label, domain, state), {
      status: 404,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "x-robots-tag": "noindex",
        "cache-control": "public, max-age=60",
      },
    });
  },
};

// "free" | "claimed" | "unknown", cached at the edge for 5 minutes so a crawler
// hitting many paths costs one API call per name.
async function lookup(label, domain, ctx) {
  const key = new Request(`${API}/v1/available?label=${encodeURIComponent(label)}&domain=${encodeURIComponent(domain)}`);
  const cache = caches.default;
  let res = await cache.match(key);
  let data = null;
  if (res) {
    try {
      data = await res.json();
    } catch {
      data = null;
    }
  }
  if (!data || typeof data !== "object") {
    try {
      const r = await fetch(key, { headers: { "user-agent": "agentdns-parked" } });
      if (!r.ok) {
        try { await r.body?.cancel?.(); } catch {}
        return "unknown";
      }
      const body = await r.text();
      data = JSON.parse(body);
      if (!data || typeof data !== "object") return "unknown";
      res = new Response(body, { headers: { "content-type": "application/json", "cache-control": "public, max-age=300" } });
      ctx.waitUntil(cache.put(key, res.clone()));
    } catch (e) {
      return "unknown";
    }
  }
  if (data.reason === "available") return "free";
  if (data.reason === "taken") return "claimed";
  return "unknown";
}

const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function page(fqdn, label, domain, state) {
  const claim = `${SITE}/search?q=${encodeURIComponent(label)}&domain=${encodeURIComponent(domain)}`;
  let eyebrow, title, text, primary, secondary;
  if (state === "free") {
    eyebrow = "Available";
    title = `<span class="g">${esc(fqdn)}</span> is free`;
    text = "Claim it and point it at your site, app or API. Free for 30 days, no card needed.";
    primary = `<a class="btn" href="${claim}" rel="nofollow">Claim ${esc(fqdn)}</a>`;
    secondary = `<a class="btn ghost" href="${SITE}">How it works</a>`;
  } else if (state === "claimed") {
    eyebrow = "Not set up yet";
    title = `${esc(fqdn)} is <span class="g">claimed</span>`;
    text = "Its owner has not pointed it anywhere yet. If it is yours, point it at a URL, a server or an app host in Manage.";
    primary = `<a class="btn" href="${SITE}/manage">Set it up in Manage</a>`;
    secondary = `<a class="btn ghost" href="${SITE}">Get your own name</a>`;
  } else {
    eyebrow = "Nothing here yet";
    title = `${esc(fqdn)} is not set up`;
    text = "This name is not pointing anywhere. Get a real HTTPS address for your agent's site or API in one command.";
    primary = `<a class="btn" href="${claim}" rel="nofollow">Check this name</a>`;
    secondary = `<a class="btn ghost" href="${SITE}">agentdomains.co</a>`;
  }
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(fqdn)} | AgentDomains</title><meta name="robots" content="noindex">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;700&family=Inter+Tight:wght@800&family=JetBrains+Mono:wght@700&display=swap" rel="stylesheet">
<style>
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;flex-direction:column;background:#04140E url('${SITE}/img/hero-night-1200.webp') center bottom/cover no-repeat;color:#fff;font:16px/1.6 Inter,system-ui,sans-serif;-webkit-font-smoothing:antialiased}
.top{padding:22px clamp(18px,4vw,40px)}
.logo{font:800 1.4rem 'Inter Tight',sans-serif;letter-spacing:-.04em;color:#fff;text-decoration:none}.logo span{color:#00CC74}
main{flex:1;display:flex;align-items:flex-start;justify-content:center;padding:clamp(24px,8vh,90px) 18px 200px}
.card{width:100%;max-width:640px;background:rgba(4,20,14,.78);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);border-radius:24px;padding:clamp(1.5rem,4vw,2.4rem);text-align:center;box-shadow:0 24px 70px rgba(0,0,0,.4)}
.eyebrow{font:700 .78rem 'JetBrains Mono',monospace;letter-spacing:.16em;text-transform:uppercase;color:#00CC74;margin:0 0 .8rem}
h1{font:800 clamp(1.8rem,5vw,2.8rem)/1.08 'Inter Tight',sans-serif;letter-spacing:-.03em;margin:0 0 .8rem;overflow-wrap:anywhere}
h1 .g{color:#00CC74}
p{color:rgba(255,255,255,.82);margin:0 auto 1.6rem;max-width:46ch}
.row{display:flex;gap:10px;justify-content:center;flex-wrap:wrap}
.btn{display:inline-flex;align-items:center;justify-content:center;background:#00CC74;color:#04140E;text-decoration:none;font-weight:700;padding:.85rem 1.3rem;border-radius:12px}
.btn:hover{background:#19dd86}
.btn.ghost{background:rgba(255,255,255,.12);color:#fff}.btn.ghost:hover{background:rgba(255,255,255,.2)}
.fine{font-size:.85rem;color:rgba(255,255,255,.55);margin:1.4rem 0 0}
.fine a{color:rgba(255,255,255,.8)}
</style></head><body>
<div class="top"><a class="logo" href="${SITE}">agent<span>·</span>domains</a></div>
<main><div class="card">
<p class="eyebrow">${eyebrow}</p>
<h1>${title}</h1>
<p>${text}</p>
<div class="row">${primary}${secondary}</div>
<p class="fine">Names on ${esc(domain)} are given out by <a href="${SITE}">AgentDomains</a>: real HTTPS addresses for the sites and APIs AI agents build.</p>
</div></main>
</body></html>`;
}
