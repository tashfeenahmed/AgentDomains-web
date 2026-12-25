import assert from "node:assert/strict";
import test from "node:test";

const { default: worker } = await import("./worker.js");

test("strips trailing slash from env.ORIGIN before forwarding", async () => {
  const realFetch = globalThis.fetch;
  let seenUrl = "";
  globalThis.fetch = async (url) => {
    seenUrl = String(url);
    return new Response("{}", { status: 200 });
  };
  try {
    const res = await worker.fetch(new Request("https://api.makes.fyi/v1/whoami?x=1"), {
      ORIGIN: "http://origin.example.com///",
    });
    assert.equal(res.status, 200);
    assert.equal(seenUrl, "http://origin.example.com/v1/whoami?x=1");
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("returns JSON 502 instead of throwing when origin fetch fails", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new TypeError("connection refused"); };
  try {
    const res = await worker.fetch(new Request("https://api.makes.fyi/v1/health"), {
      ORIGIN: "http://origin.example.com",
    });
    assert.equal(res.status, 502);
    assert.equal(res.headers.get("cache-control"), "no-store");
    const body = await res.json();
    assert.equal(body.retry, true);
  } finally {
    globalThis.fetch = realFetch;
  }
});
