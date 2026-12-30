import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

// The human check with a stand-in for the page, our API and Cloudflare's script.
function page(key) {
  const p = { scripts: 0, resets: 0, box: null, on: new Set() };
  const slot = { classList: { add: (c) => p.on.add(c), remove: (c) => p.on.delete(c) } };
  const root = {
    Promise, Error,
    setTimeout: (f) => setTimeout(f, 30),
    fetch: async () => ({ json: async () => ({ key: p.key }) }),
    turnstile: { render: (_slot, options) => { p.box = options; return "w1"; }, reset: () => { p.resets++; } },
    document: { createElement: () => ({}), head: { appendChild: (s) => { p.scripts++; setImmediate(s.onload); } } },
  };
  root.globalThis = root;
  p.key = key;
  vm.runInNewContext(readFileSync(new URL("./public/js/human.js", import.meta.url), "utf8"), root);
  p.human = root.ADHuman.attach(slot);
  return p;
}
const tick = () => new Promise((done) => setTimeout(done, 5));

test("check off: no script, no wait, and it asks again on the next try", async () => {
  const p = page(null);
  assert.equal(await p.human.token(), undefined);
  assert.equal(p.scripts, 0);
  p.key = "site-key";
  p.human.token();
  await tick();
  assert.equal(p.box.sitekey, "site-key");
});

test("the usual visitor: the answer goes along once", async () => {
  const p = page("site-key");
  p.human.start();
  const answer = p.human.token();
  await tick();
  p.box.callback("answer-1");
  assert.equal(await answer, "answer-1");
  p.human.reset();
  assert.equal(p.resets, 1);
  const next = p.human.token();
  await tick();
  p.box.callback("answer-2");
  assert.equal(await next, "answer-2");
  assert.equal(p.scripts, 1);
});

test("a box to tick: no wait, and it stays until it is ticked", async () => {
  const p = page("site-key");
  const answer = p.human.token();
  await tick();
  p.box["before-interactive-callback"]();
  assert.equal(await answer, undefined);
  assert.ok(p.on.has("on"));
  p.human.reset();
  assert.equal(p.resets, 0);
  assert.ok(p.on.has("on"));
  p.box.callback("ticked");
  assert.equal(await p.human.token(), "ticked");
});

test("Cloudflare's script does not answer: the form goes on without an answer", async () => {
  const p = page("site-key");
  assert.equal(await p.human.token(), undefined);
});
