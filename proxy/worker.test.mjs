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
