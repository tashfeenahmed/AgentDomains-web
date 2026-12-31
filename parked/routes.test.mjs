// The parked page has a catch-all route on each of our domains. A Worker route
// wins over a Worker custom domain, so every custom domain on a subdomain needs a
// route of its own or the parked page takes the host over. It took down
// agentdomains.co on 13 Nov 2026, and api., docs. and mcp.makes.fyi until 31 Dec.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8").replace(/^\s*\/\/.*$/gm, ""));
const configs = ["../wrangler.jsonc", "../docs/wrangler.jsonc", "../mcp/wrangler.jsonc", "../api-proxy/wrangler.jsonc", "../forward/wrangler.jsonc", "../proxy/wrangler.jsonc", "../visits/wrangler.jsonc"];
const parked = read("./wrangler.jsonc").routes.map(r => r.pattern);

test("every custom domain under a parked catch-all has its own route in the same config", () => {
  let checked = 0;
  for (const path of configs) {
    const routes = read(path).routes ?? [];
    for (const { pattern } of routes.filter(r => r.custom_domain)) {
      const zone = pattern.split(".").slice(-2).join(".");
      if (pattern === zone || !parked.includes(`*.${zone}/*`)) continue;
      assert.ok(routes.some(r => !r.custom_domain && r.pattern === `${pattern}/*`), `${path}: ${pattern} needs a route ${pattern}/*`);
      checked++;
    }
  }
  assert.equal(checked, 7);
});
