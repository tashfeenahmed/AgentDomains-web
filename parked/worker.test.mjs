import assert from "node:assert/strict";
import test from "node:test";

class MemCache {
  constructor() { this.entries = new Map(); }
  async match(req) { return this.entries.get(req.url)?.clone(); }
  async put(req, res) { this.entries.set(req.url, res.clone()); }
}
globalThis.caches = { default: new MemCache() };

const { default: worker } = await import("./worker.js");

async function call(url, fetchImpl) {
  const realFetch = globalThis.fetch;
  globalThis.fetch = fetchImpl;
  try {
    return await worker.fetch(new Request(url), {}, { waitUntil: () => {} });
  } finally {
    globalThis.fetch = realFetch;
  }
}

test("non-JSON 200 response from availability API is not cached for 5 minutes", async () => {
  const cache = globalThis.caches.default;
  cache.entries.clear();
  const res = await call("https://demo.makes.fyi/", async () => new Response("<html>502</html>", { status: 200 }));
  assert.equal(res.status, 404);
  assert.equal(cache.entries.size, 0, "invalid JSON must not poison the edge cache");
});

test("trailing dot on hostname still resolves the parked label", async () => {
  const cache = globalThis.caches.default;
  cache.entries.clear();
  const res = await call("https://freebie.makes.fyi./", async () =>
    new Response(JSON.stringify({ reason: "available" }), { status: 200, headers: { "Content-Type": "application/json" } })
  );
  assert.equal(res.status, 404);
  assert.match(await res.text(), /freebie\.makes\.fyi.*is free/s);
});

test("an unclaimed agentdomains.co name gets the parked page, a 404 that is not indexed", async () => {
  globalThis.caches.default.entries.clear();
  const res = await call("https://deeprwa.agentdomains.co/", async () =>
    new Response(JSON.stringify({ reason: "available" }), { status: 200, headers: { "Content-Type": "application/json" } })
  );
  assert.equal(res.status, 404);
  assert.equal(res.headers.get("x-robots-tag"), "noindex");
  assert.match(await res.text(), /deeprwa\.agentdomains\.co.*is free/s);
});

test("robots.txt on a parked name is a plain 404, so crawlers may see the page is gone", async () => {
  const res = await call("https://deeprwa.agentdomains.co/robots.txt", async () => { throw new Error("no lookup expected"); });
  assert.equal(res.status, 404);
  assert.doesNotMatch(await res.text(), /disallow/i);
});
