import assert from "node:assert/strict";
import test from "node:test";

class MemCache {
  constructor() { this.entries = new Map(); }
  async match(req) { return this.entries.get(req.url); }
  async put(req, res) { this.entries.set(req.url, res.clone()); }
}
globalThis.caches = { default: new MemCache() };

const { default: worker } = await import("./worker.js");

async function call(url, fetchImpl, env = {}) {
  const realFetch = globalThis.fetch;
  globalThis.fetch = fetchImpl;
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
