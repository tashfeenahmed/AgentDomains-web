import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import apexWorker from "./worker.js";
import docsWorker from "./docs/worker.js";

function loadADPoint() {
  const src = readFileSync(new URL("./public/js/point.js", import.meta.url), "utf8");
  const ctx = { URL, Promise, Error, Object, String, RegExp };
  ctx.globalThis = ctx;
  vm.runInNewContext(src, ctx);
  return ctx.ADPoint;
}

test("P0: pointName validates target/origin BEFORE deleting existing live proxy or forward", async () => {
  const { pointName } = loadADPoint();
  const calls = [];
  const api = async (method, path, _key, body) => {
    calls.push({ method, path, body });
    if (method === "GET") {
      return {
        fqdn: "shop.agentdomains.co",
        proxy: { origin: "myapp.fly.dev" },
        forward: null,
        records: [],
      };
    }
    throw new Error("should not have mutated");
  };

  await assert.rejects(
    () => pointName(api, "k", "shop", "agentdomains.co", "url", "javascript:alert(1)"),
    /valid http:\/\/ or https:\/\/ URL/,
  );
  assert.equal(calls.length, 1, "must not DELETE live proxy before validating URL");
});

test("P0: pointName rolls back deleted proxy when PUT /forward fails", async () => {
  const { pointName } = loadADPoint();
  const calls = [];
  const api = async (method, path, _key, body) => {
    calls.push({ method, path, body });
    if (method === "GET") {
      return { fqdn: "shop.agentdomains.co", proxy: { origin: "myapp.fly.dev" }, records: [] };
    }
    if (method === "DELETE" && path.includes("/proxy")) return { ok: true };
    if (method === "PUT" && path.includes("/forward")) {
      const err = new Error("rate limited");
      err.status = 429;
      throw err;
    }
    if (method === "PUT" && path.includes("/proxy")) return { proxy: { origin: body.origin } };
    throw new Error(`unexpected ${method} ${path}`);
  };

  await assert.rejects(
    () => pointName(api, "k", "shop", "agentdomains.co", "url", "https://example.com"),
    /rate limited/,
  );
  assert.deepEqual(
    calls.map((c) => `${c.method} ${c.path}`),
    [
      "GET /v1/subdomains/shop?domain=agentdomains.co",
      "DELETE /v1/subdomains/shop/proxy?domain=agentdomains.co",
      "PUT /v1/subdomains/shop/forward?domain=agentdomains.co",
      "PUT /v1/subdomains/shop/proxy?domain=agentdomains.co",
    ],
  );
  assert.equal(calls[3].body.origin, "myapp.fly.dev");
});

test("P0: pointName in IP mode does not wipe existing A records on 400 validation error", async () => {
  const { pointName } = loadADPoint();
  const calls = [];
  const api = async (method, path, _key, body) => {
    calls.push({ method, path, body });
    if (method === "GET") {
      return {
        fqdn: "shop.agentdomains.co",
        records: [{ id: "rec_1", name: "shop.agentdomains.co", type: "A", content: "203.0.113.10" }],
      };
    }
    if (method === "POST") {
      const err = new Error("private IP not allowed");
      err.status = 400;
      throw err;
    }
    throw new Error(`unexpected ${method} ${path}`);
  };

  await assert.rejects(
    () => pointName(api, "k", "shop", "agentdomains.co", "ip", "127.0.0.1"),
    /private IP not allowed/,
  );
  assert.equal(
    calls.some((c) => c.method === "DELETE"),
    false,
    "must not delete existing working A records on 400 error",
  );
});

test("P1: apex and docs workers normalize trailing-dot FQDNs on redirect hosts", async () => {
  const env = { ASSETS: { fetch: async () => new Response("asset", { status: 200 }) } };
  const r1 = await apexWorker.fetch(new Request("https://makes.fyi./pricing"), env);
  assert.equal(r1.status, 301);
  assert.equal(r1.headers.get("location"), "https://agentdomains.co/pricing");

  const r2 = await docsWorker.fetch(new Request("https://docs.makes.fyi./quickstart"), env);
  assert.equal(r2.status, 301);
  assert.equal(r2.headers.get("location"), "https://docs.agentdomains.co/quickstart");
});
