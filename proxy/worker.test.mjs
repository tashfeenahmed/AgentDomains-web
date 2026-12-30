import assert from "node:assert/strict";
import test from "node:test";

class MemCache {
  constructor() { this.entries = new Map(); }
  async match(req) { return this.entries.get(req.url)?.clone(); }
  async put(req, res) { this.entries.set(req.url, res.clone()); }
}
globalThis.caches = { default: new MemCache() };

const { default: worker } = await import("./worker.js");

// What DNS answers for a name: a list of [type, data], or a function that throws or answers itself.
const A = 1, CNAME = 5, AAAA = 28;
const PUBLIC = [[A, "93.184.216.34"], [AAAA, "2606:2800:220:1::1"]];
const dnsAnswer = (records, type) => Response.json({
  Status: records.length ? 0 : 3,
  Answer: records.filter(([t]) => t === CNAME || t === { A, AAAA }[type]).map(([t, data]) => ({ name: "x", type: t, TTL: 1, data })),
});

async function call(url, fetchImpl, env = {}, dns = () => PUBLIC) {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (target, init) => {
    const u = new URL(target);
    if (u.hostname !== "cloudflare-dns.com") return fetchImpl(target, init);
    const records = await dns(u.searchParams.get("name"), u.searchParams.get("type"));
    return records instanceof Response ? records : dnsAnswer(records, u.searchParams.get("type"));
  };
  try {
    return await worker.fetch(new Request(url), env, { waitUntil: () => {} });
  } finally {
    globalThis.fetch = realFetch;
  }
}

test("origin API 5xx returns retryable 502 instead of 404", async () => {
  globalThis.caches.default.entries.clear();
  const res = await call("https://app.makes.fyi/", async () => new Response("boom", { status: 500 }));
  assert.equal(res.status, 502);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.doesNotMatch(await res.text(), /isn't proxying/i);
});

test("unreachable API returns 502 and does not poison edge cache", async () => {
  globalThis.caches.default.entries.clear();
  const res = await call("https://app.makes.fyi/", async () => {
    throw new TypeError("network");
  });
  assert.equal(res.status, 502);
  await new Promise((r) => setImmediate(r));
  assert.equal(globalThis.caches.default.entries.size, 0);
});

test("confirmed 404 from API renders 404 page", async () => {
  globalThis.caches.default.entries.clear();
  const res = await call("https://gone.makes.fyi/", async () => new Response("{}", { status: 404 }));
  assert.equal(res.status, 404);
  assert.match(await res.text(), /isn't proxying anywhere/);
});

test("protocol-relative Location pointing at backend origin is rewritten to public host", async () => {
  globalThis.caches.default.entries.clear();
  const res = await call(
    "https://app.makes.fyi/login",
    async () => new Response(null, { status: 302, headers: { Location: "//backend.example.com/dashboard?a=1" } }),
    { ORIGINS: JSON.stringify({ "app.makes.fyi": "backend.example.com" }) },
  );
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("location"), "//app.makes.fyi/dashboard?a=1");
});

test("the origin lookup carries EDGE_SECRET, and the visitor and the backend never see it", async () => {
  globalThis.caches.default.entries.clear();
  const seen = {};
  const res = await call("https://app.makes.fyi/", async (url, init) => {
    const headers = new Headers(init.headers);
    seen[new URL(url).hostname] = headers.get("X-AgentDomains-Edge");
    return new URL(url).hostname === "api.agentdomains.co"
      ? new Response(JSON.stringify({ origin: "backend.example.com" }), { status: 200 })
      : new Response("hello");
  }, { EDGE_SECRET: "s3cret" });
  assert.equal(await res.text(), "hello");
  assert.deepEqual(seen, { "api.agentdomains.co": "s3cret", "backend.example.com": null });
  assert.equal([...res.headers.values()].some((v) => v.includes("s3cret")), false);
});

test("without EDGE_SECRET the lookup works as before", async () => {
  globalThis.caches.default.entries.clear();
  let sent = "unset";
  const res = await call("https://app.makes.fyi/", async (url, init) => {
    if (new URL(url).hostname !== "api.agentdomains.co") return new Response("hello");
    sent = new Headers(init.headers).has("X-AgentDomains-Edge");
    return new Response(JSON.stringify({ origin: "backend.example.com" }), { status: 200 });
  });
  assert.equal(await res.text(), "hello");
  assert.equal(sent, false);
});

test("a refused lookup (wrong secret) is a retryable 502, not a cached 404", async () => {
  globalThis.caches.default.entries.clear();
  const res = await call("https://app.makes.fyi/", async () => new Response("{}", { status: 401 }));
  assert.equal(res.status, 502);
  assert.equal(globalThis.caches.default.entries.size, 0);
});

test("an origin that is a local name or an IP address is never fetched", async () => {
  for (const origin of ["metadata.google.internal", "foo.localhost", "localhost", "printer.local", "169.254.169.254", "2130706433", "[::1]"]) {
    globalThis.caches.default.entries.clear();
    const fetched = [];
    const res = await call("https://app.makes.fyi/latest/meta-data", async (url) => {
      fetched.push(new URL(url).hostname);
      return new Response(JSON.stringify({ origin }), { status: 200 });
    });
    assert.equal(res.status, 404, origin);
    assert.deepEqual(fetched, ["api.agentdomains.co"], origin);
  }
});

test("a normal origin whose name only contains such a word is fetched", async () => {
  for (const origin of ["local.example.com", "internal.example.com", "my-localhost.fly.dev", "1.2.3.4.example.com"]) {
    globalThis.caches.default.entries.clear();
    const res = await call("https://app.makes.fyi/", async (url) =>
      new URL(url).hostname === origin
        ? new Response("hello")
        : new Response(JSON.stringify({ origin }), { status: 200 }));
    assert.equal(await res.text(), "hello", origin);
  }
});

const OWN = { OWN_TARGETS: "203.0.113.7, 2001:db8:7::/64,Our-Site.example,ours.pages.example" };

/** Asks for a name that proxies to origin. Returns the status and whether origin was fetched. */
async function through(origin, dns, env = OWN, clear = true) {
  if (clear) globalThis.caches.default.entries.clear();
  let fetched = false;
  const res = await call("https://app.makes.fyi/", async (url) => {
    if (new URL(url).hostname === "api.agentdomains.co") return Response.json({ origin });
    fetched = true;
    return new Response("hello");
  }, env, dns);
  return { status: res.status, fetched };
}
const REFUSED = { status: 404, fetched: false }, FAILED = { status: 502, fetched: false }, SERVED = { status: 200, fetched: true };

test("an origin that leads to a private address is never fetched", async () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "198.18.0.1"]) {
    assert.deepEqual(await through("app.example.com", () => [[A, ip]]), REFUSED, ip);
    assert.deepEqual(await through("app.example.com", () => [[A, "93.184.216.34"], [A, ip]]), REFUSED, `one of two: ${ip}`);
  }
  for (const ip of ["::1", "::", "fd00::1", "fc00::1", "fe80::1", "ff02::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:192.168.1.1", "64:ff9b::a9fe:a9fe", "2002:7f00:1::", "::127.0.0.1", "nonsense"])
    assert.deepEqual(await through("app.example.com", () => [[A, "93.184.216.34"], [AAAA, ip]]), REFUSED, ip);
});

test("an origin that leads to one of our own servers or sites is never fetched", async () => {
  for (const [origin, records] of [
    ["203.0.113.7.nip.io", [[A, "203.0.113.7"]]],
    ["one-of-two.example.com", [[A, "93.184.216.34"], [A, "203.0.113.7"]]],
    ["six.example.com", [[AAAA, "2001:db8:7::99"]]],
    ["our-site.example", PUBLIC], ["API.our-site.example", PUBLIC], ["our-site.example.", PUBLIC], ["x.ours.pages.example", PUBLIC],
    ["alias.example.com", [[CNAME, "www.our-site.example."], ...PUBLIC]],
  ]) assert.deepEqual(await through(origin, () => records), REFUSED, origin);
  // The pinned map is no way around it.
  assert.deepEqual(await through("x", () => PUBLIC, { ...OWN, ORIGINS: JSON.stringify({ "app.makes.fyi": "our-site.example" }) }), REFUSED);
});

test("everybody else's origin is served, also next to our own", async () => {
  for (const [origin, records] of [
    ["app.fly.dev", PUBLIC], ["app.example.com", [[CNAME, "app.fly.dev."], [A, "93.184.216.34"]]], ["six-only.example.com", [[AAAA, "2606:2800:220:1::1"]]],
    ["neighbour.example.com", [[A, "203.0.113.8"]]],
    ["not-our-site.example", PUBLIC], ["our-site.example.com", PUBLIC], ["pages.example", PUBLIC],
    ["172.example.com", [[A, "172.32.0.1"]]], ["100.example.com", [[A, "100.128.0.1"]]],
  ]) assert.deepEqual(await through(origin, () => records), SERVED, origin);
  assert.deepEqual(await through("app.fly.dev", () => PUBLIC, {}), SERVED, "without the secret");
});

test("without a DNS answer nothing is fetched, and the visitor gets a 502", async () => {
  const servfail = () => Response.json({ Status: 2 });
  for (const [what, dns] of [
    ["no such name", () => []], ["timeout", () => { throw new DOMException("late", "TimeoutError"); }], ["SERVFAIL", servfail],
    ["HTTP 500", () => new Response("x", { status: 500 })], ["not JSON", () => new Response("x")],
    ["only half an answer", (_, type) => (type === "A" ? PUBLIC : servfail())],
  ]) {
    assert.deepEqual(await through("app.fly.dev", dns), FAILED, what);
    assert.deepEqual(await through("app.fly.dev", () => PUBLIC, OWN, false), SERVED, `${what}, and then DNS works again`);
  }
});

test("a name that switches later is refused: a good answer counts for 60 seconds, a bad one is never kept", async () => {
  let asked = 0, ip = "93.184.216.34";
  const dns = (_, type) => (asked++, type === "A" ? [[A, ip]] : []);
  assert.deepEqual(await through("app.example.com", dns), SERVED);
  assert.deepEqual(await through("app.example.com", dns, OWN, false), SERVED);
  assert.equal(asked, 2, "one look-up each for A and AAAA");
  const [key, kept] = [...globalThis.caches.default.entries].find(([url]) => url.includes("/checked/"));
  assert.equal(kept.headers.get("cache-control"), "max-age=60");
  globalThis.caches.default.entries.delete(key);
  ip = "203.0.113.7";
  assert.deepEqual(await through("app.example.com", dns, OWN, false), REFUSED);
  assert.deepEqual(await through("app.example.com", dns, OWN, false), REFUSED);
  ip = "93.184.216.34";
  assert.deepEqual(await through("app.example.com", dns, OWN, false), SERVED);
});

test("the Worker follows no redirect itself, so its target is never fetched unchecked", async () => {
  globalThis.caches.default.entries.clear();
  const modes = [];
  const res = await call("https://app.makes.fyi/", async (url, init) => {
    if (new URL(url).hostname === "api.agentdomains.co") return Response.json({ origin: "app.fly.dev" });
    modes.push(init.redirect);
    return new Response(null, { status: 302, headers: { Location: "https://our-site.example/admin" } });
  }, OWN);
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("location"), "https://our-site.example/admin");
  assert.deepEqual(modes, ["manual"]);
});
