import assert from "node:assert/strict";
import test from "node:test";

const { default: worker } = await import("./worker.js");
const { default: visitsWorker } = await import("../visits/worker.js");

async function postRpc(body, headers = {}, fetchImpl) {
  const realFetch = globalThis.fetch;
  if (fetchImpl) globalThis.fetch = fetchImpl;
  try {
    return await worker.fetch(
      new Request("https://mcp.agentdomains.co/", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body),
      }),
      { API_BASE: "https://api.example.test" },
    );
  } finally {
    globalThis.fetch = realFetch;
  }
}

test("preserves structured 4xx error payloads (owned, upgrade, code) on tool calls", async () => {
  const res = await postRpc(
    { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "claim_domain", arguments: { label: "myapp" } } },
    { Authorization: "Bearer adom_test" },
    async () =>
      new Response(JSON.stringify({ error: "already owned", owned: true, fqdn: "myapp.makes.fyi" }), {
        status: 409,
        headers: { "Content-Type": "application/json" },
      }),
  );
  const rpc = await res.json();
  assert.equal(rpc.result.isError, true);
  const body = JSON.parse(rpc.result.content[0].text);
  assert.equal(body.status, 409);
  assert.equal(body.owned, true);
  assert.equal(body.fqdn, "myapp.makes.fyi");
});

test("public tools (signup, check_availability) do not forward Authorization header", async () => {
  let seenAuth = "not-called";
  const res = await postRpc(
    { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "check_availability", arguments: { label: "demo" } } },
    { Authorization: "Bearer adom_secret" },
    async (_url, init) => {
      seenAuth = init.headers.Authorization ?? null;
      return new Response(JSON.stringify({ available: true, reason: "available" }), { status: 200 });
    },
  );
  assert.equal(res.status, 200);
  assert.equal(seenAuth, null);
});

test("invalid JSON-RPC payloads (null, primitive, empty batch) return -32600 instead of 202", async () => {
  for (const bad of [null, "hello", 123, [], {}]) {
    const res = await postRpc(bad);
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.equal(body.error.code, -32600);
  }
});

test("visits worker requires Bearer prefix on Authorization header", async () => {
  const res = await visitsWorker.fetch(
    new Request("https://visits.agentdomains.co/visits?host=demo.makes.fyi&days=7", {
      headers: { Authorization: "supersecret" },
    }),
    { VISITS_SECRET: "supersecret" },
  );
  assert.equal(res.status, 401);
});

async function signupHeaders(env, inbound) {
  let sent;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    sent = new Headers(init.headers);
    return new Response(JSON.stringify({ api_key: "adom_test" }), { status: 201 });
  };
  try {
    await worker.fetch(
      new Request("https://mcp.agentdomains.co/", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...inbound },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "signup", arguments: {} } }),
      }),
      { API_BASE: "https://api.example.test", ...env },
    );
  } finally {
    globalThis.fetch = realFetch;
  }
  return sent;
}

test("names the visitor to the API, with the secret that proves it is us", async () => {
  // A visitor can not choose who they are: their own copies of the headers are dropped.
  const inbound = {
    "CF-Connecting-IP": "203.0.113.5",
    "X-AgentDomains-Visitor-IP": "198.51.100.1",
    "X-AgentDomains-Edge": "guess",
  };
  const sent = await signupHeaders({ EDGE_SECRET: "s3cret" }, inbound);
  assert.equal(sent.get("X-AgentDomains-Edge"), "s3cret");
  assert.equal(sent.get("X-AgentDomains-Visitor-IP"), "203.0.113.5");

  const without = await signupHeaders({}, inbound);
  assert.equal(without.has("X-AgentDomains-Edge"), false);
  assert.equal(without.has("X-AgentDomains-Visitor-IP"), false);
});
