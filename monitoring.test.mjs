// Error reports of public/monitoring.js and docs/public/monitoring.js, run in a fake browser. Nothing leaves this machine.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const SITE = read("./public/monitoring.js");
const DOCS = read("./docs/public/monitoring.js");
const HOME = "https://agentdomains.co";

function visit(pathname = "/manage", { code = SITE, fields = [], navigator = {}, html = {} } = {}) {
  const events = [], actions = [], on = {};
  const listen = (type, f) => { on[type] = f; };
  const element = { value: 0, closest: 0, addEventListener: 0 };
  const context = {
    URL, crypto: globalThis.crypto, navigator, history: { pushState() {}, replaceState() {} },
    location: { hostname: "agentdomains.co", origin: HOME, pathname, href: HOME + pathname },
    HTMLInputElement: Object.assign(function () {}, { prototype: element }),
    document: {
      documentElement: { lang: "en", className: "", ...html }, querySelector: () => null,
      querySelectorAll: () => fields.map((value) => ({ value })), addEventListener: listen,
    },
    window: { addEventListener: listen },
    fetch: async (url, options) => {
      if (url.startsWith("https://errors.neu.so/api/18/")) events.push({ ...JSON.parse(options.body.split("\n")[2]), raw: options.body });
      else actions.push(JSON.parse(options.body).payload.name);
    },
  };
  vm.runInNewContext(code, context);
  return {
    events, actions, on, context,
    uncaught: (error, more = {}) => on.error({ message: "", filename: "", error, ...more }),
    rejected: (reason) => on.unhandledrejection({ reason }),
  };
}

function made(name, message, places = ["at save (" + HOME + "/js/point.js:80:21)"], extra = {}) {
  return Object.assign(new Error(message), { name, stack: `${name}: ${message}\n    ${places.join("\n    ")}` }, extra);
}
const value = (event) => event.exception.values[0].value;
const places = (event) => event.exception.values[0].stacktrace.frames;

test("a TypeError says what went wrong and where", () => {
  const v = visit();
  v.uncaught(made("TypeError", "Cannot read properties of null (reading 'addEventListener')", [
    `at attach (${HOME}/js/domain-picker.js:31:9)`, `at async start (${HOME}/manage?x=secret#open=abc:700:12)`, "at https://analytics.planintel.ie/script.js:1:50",
  ]));
  const [event] = v.events;
  assert.equal(event.exception.values[0].type, "TypeError");
  assert.equal(value(event), "Cannot read properties of null (reading addEventListener)");
  assert.deepEqual(places(event), [
    { filename: "external", lineno: 1, colno: 50, in_app: false },
    { filename: "inline-page /manage", lineno: 700, colno: 12, function: "start", in_app: true },
    { filename: "/js/domain-picker.js", lineno: 31, colno: 9, function: "attach", in_app: true },
  ]);
  assert.deepEqual(event.tags, { page: "/other", kind: "uncaught", translated: "false" });
  assert.ok(!event.raw.includes("secret"));
});

test("stacks of Safari and Firefox are read too", () => {
  const v = visit();
  v.uncaught(Object.assign(made("TypeError", "null is not an object (evaluating 'a['b'].c')"),
    { stack: `save@${HOME}/js/point.js:80:21\nglobal code@${HOME}/js/point.js:200:3\n[native code]` }));
  v.uncaught(Object.assign(made("TypeError", "sd.tunnel is null"), { stack: `pointName/<@${HOME}/js/point.js:80:21\n@${HOME}/js/point.js:9:1` }));
  assert.deepEqual(v.events.map(value), ["null is not an object (evaluating <text>)", "<name> is null"]);
  assert.deepEqual(v.events.map((e) => places(e).at(-1).lineno), [80, 80]);
  assert.equal(places(v.events[1]).at(-1).function, "pointName");
});

test("a SyntaxError of a script file has the place, also without a stack", () => {
  const v = visit("/docs");
  v.uncaught(made("SyntaxError", "Unexpected token '<'", []), { filename: `${HOME}/js/point.js`, lineno: 3, colno: 7 });
  v.uncaught(null, { message: "Uncaught SyntaxError: Unexpected end of input", filename: `${HOME}/js/point.js`, lineno: 3, colno: 7 });
  assert.deepEqual(v.events.map((e) => [e.exception.values[0].type, value(e)]),
    [["SyntaxError", "Unexpected token <text>"], ["SyntaxError", "Unexpected end of input"]]);
  for (const event of v.events) assert.deepEqual(places(event), [{ filename: "/js/point.js", lineno: 3, colno: 7, in_app: true }]);
  assert.equal(v.events[0].tags.page, "/docs");
});

test("a rejected promise says something useful for every kind of reason", () => {
  const cases = [
    ["The list did not load", "The list did not load"],
    ["", "Empty text"],
    [undefined, "Not an Error object: undefined"],
    [null, "Not an Error object: null"],
    [7, "Not an Error object: number"],
    [{ error: "The list did not load" }, "Not an Error object: Object, The list did not load"],
    [{ code: 5, ok: false, "shop.fa.fyi": 1 }, "Not an Error object: Object with code, ok"],
    [{}, "Not an Error object: Object"],
    [{ status: 503, statusText: "x" }, "Server answer: status 503"],
    [made("Error", "shop is already taken", undefined, { status: 409, code: "email_not_confirmed" }), "Server answer: status 409, email_not_confirmed"],
    [made("Error", "shop is already taken", undefined, { status: 409, code: "shop" }), "Server answer: status 409"],
  ];
  for (const [reason, expected] of cases) {
    const v = visit();
    v.rejected(reason);
    assert.equal(value(v.events[0]), expected);
    assert.equal(v.events[0].tags.kind, "rejection");
  }
});

test("a strange object never causes a second error", () => {
  const v = visit();
  v.rejected(Object.defineProperty({}, "message", { get() { throw new Error("no"); } }));
  assert.equal(v.events.length, 0);
});

test("errors that are not ours are dropped", () => {
  const v = visit();
  v.uncaught(made("TypeError", "x is undefined", ["at a (chrome-extension://abc/content.js:1:2)", "at b (moz-extension://abc/x.js:3:4)"]));
  v.uncaught(made("TypeError", "x is undefined", ["at a (webkit-masked-url://hidden/:1:2)"]));
  v.uncaught(null, { message: "Script error." });
  v.uncaught(null, { message: "ResizeObserver loop completed with undelivered notifications.", filename: `${HOME}/manage` });
  v.uncaught(null, { message: "ResizeObserver loop limit exceeded" });
  // in-app browsers of Facebook and Instagram
  v.uncaught(made("Error", "Error invoking postMessage: Java object is gone", ["at sendDataToNative (<anonymous>:1:2)"]));
  v.uncaught(made("ReferenceError", "Can't find variable: _AutofillCallbackHandler", [`global code@${HOME}/manage:1:1`]));
  v.uncaught(made("TypeError", "undefined is not an object (evaluating 'window.webkit.messageHandlers')", ["at sendDataToNative (iabjs://autofill.js:1:2)"]));
  assert.equal(v.events.length, 0);
});

test("an error with our own script in its stack is kept, whatever words are in it", () => {
  const v = visit();
  v.uncaught(made("TypeError", "sendDataToNative is not a function", [`at save (${HOME}/js/point.js:80:21)`]));
  v.uncaught(made("TypeError", "x is undefined", ["at a (iabjs://autofill.js:1:2)", `at start (${HOME}/manage:700:12)`]));
  v.uncaught(made("TypeError", "y is undefined", [1, 2, 3, 4, 5, 6].map((n) => `at a (chrome-extension://abc/x.js:${n}:1)`).concat(`at save (${HOME}/js/point.js:80:21)`)));
  assert.equal(v.events.length, 3);
  assert.equal(places(v.events[2]).length, 5);
  assert.equal(places(v.events[2])[0].filename, "/js/point.js");
});

test("at most 5 reports for each visit, and dropped errors do not count", () => {
  const v = visit();
  for (let i = 0; i < 4; i++) v.uncaught(null, { message: "Script error." });
  for (let i = 0; i < 9; i++) v.uncaught(made("TypeError", "x is undefined"));
  assert.equal(v.events.length, 5);
});

test("the same error is one issue for all visitors", () => {
  const print = (error) => { const v = visit(); v.uncaught(error); return JSON.stringify(v.events[0].fingerprint); };
  assert.equal(print(made("Error", "shop.fa.fyi did not load in 1204 ms")), print(made("Error", "my-agent.makes.fyi did not load in 88 ms")));
  assert.equal(print(made("TypeError", "x is null", [`at a (${HOME}/js/point.js:1:2)`])), print(made("TypeError", "x is null", [`at a (${HOME}/js/point.js:9:9)`])));
  assert.notEqual(print(made("TypeError", "x is null")), print(made("TypeError", "y is null")));
  assert.notEqual(print(made("TypeError", "x is null")), print(made("TypeError", "x is null", [`at a (${HOME}/js/domain-picker.js:1:2)`])));
});

test("a translated page is marked", () => {
  const v = visit("/pricing", { html: { className: "translated-ltr" } });
  v.uncaught(made("TypeError", "x is undefined"));
  assert.equal(v.events[0].tags.translated, "true");
});

// [message, what may leave the browser, values of the form fields]
const personal = [
  ["No account for jo.smith+x@example.com here", "No account for <email> here"],
  ["Could not open https://agentdomains.co/manage?plan=pro#open=adoms_9f8e7d", "Could not open <url>"],
  ["Failed to load /v1/subdomains/shop now", "Failed to load <path> now"],
  ["Failed to load /v1/available?label=my shop", "Failed to load <path>"],
  ["Failed: user=jo smith", "Failed: <text>"],
  ["The key adom_4f5e6d7c8b9a0f1e2d3c is not valid", "The key <id> is not valid"],
  ["Bearer adoms_nodigits was refused", "Bearer <id> was refused"],
  ["Window.fetch: Bearer my own key is an invalid header value.", "<name>: <text> is invalid header value."],
  ["token=abc and more", "token: <text>"],
  ["eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.c2lnbmF0dXJl1 expired", "<name> expired"],
  ["shop.fa.fyi is already taken", "<name> is already taken"],
  ["status.example.com: my-agent is already taken", "<name>: <name> is already taken"],
  ["you already own xn--caf-dma.makes.fyi", "you already own <name>"],
  ["café.fa.fyi is already taken", "<text> is already taken"],
  ["_acme-challenge.shop.fa.fyi has a TXT record", "<name> has a TXT record"],
  ["203.0.113.10 does not answer", "<ip> does not answer"],
  ["2001:db8::ff00:42:8329 and ::1 do not answer", "<ip> and <ip> do not answer"],
  ["content must be a valid hostname, got \"shop\"", "content must be a valid hostname, got <text>"],
  ["no record 'v=spf1 include:mail' on 'it's shop'", "no record <text>"],
  ["no record \"shop and more", "no record <text>"],
  ["Unexpected token 'h', \"shop is ta\"... is not valid JSON", "Unexpected token <text>... is not valid JSON"],
  ["Cannot use 'in' operator to search for 'plan' in shop", "Cannot use <text> operator to search for <text>"],
  ["Cannot read properties of undefined (reading 'shop')", "Cannot read properties of undefined (reading <text>)"],
  ["Failed to execute 'fetch' on 'Window': Failed to parse URL from shop", "Failed to execute fetch on Window: Failed to parse URL from <text>"],
  ["URL constructor: shop is not a valid URL.", "URL constructor: <text> is not valid URL."],
  ["Iterator value shop is not an entry object", "Iterator value <text> is not an entry object"],
  ["Order 4111 1111 1111 1111 and +44 7700 900123", "Order <n> <n> <n> <n> and +<n> <n> <n>"],
  ["Request 7d1f0c2a-1b2c-4d5e-8f90-a1b2c3d4e5f6 failed", "Request <id> failed"],
  ["app2 is already taken", "<id> is already taken"],
  ["name: shop two", "name: <text>"],
  ["shop is already taken", "<text> is already taken", ["Shop"]],
  ["Shop (1) is already taken", "<text>) is already taken", ["Shop (1"]],
  // what stays readable
  ["e.target.closest is not a function", "<name>.closest is not a function"],
  ["Failed to construct 'URL': Invalid URL", "Failed to construct URL: Invalid URL"],
  ["Cloudflare DoH HTTP 503", "Cloudflare DoH HTTP 503"],
  ["Couldn't reach api.agentdomains.co. Check your connection and try again.", "Couldn't reach <name>. Check your connection and try again."],
];

test("personal data in a message never leaves the browser", () => {
  for (const [message, expected, fields = []] of personal) {
    for (const send of [(v) => v.uncaught(made("Error", message)), (v) => v.rejected(message)]) {
      const v = visit("/manage", { fields });
      send(v);
      assert.equal(value(v.events[0]), expected);
    }
  }
  const v = visit();
  v.rejected("word ".repeat(5000) + "shop.fa.fyi");
  assert.equal(value(v.events[0]).length, 200);
});

test("the off switches and the counters did not change", () => {
  for (const navigator of [{ doNotTrack: "1" }, { globalPrivacyControl: true }, { webdriver: true }]) {
    const v = visit("/", { navigator });
    assert.deepEqual([v.actions.length, Object.keys(v.on).length], [0, 0]);
  }
  const v = visit("/");
  v.on["monitoring:action"]({ detail: "manage_opened" });
  v.on["monitoring:action"]({ detail: "shop.fa.fyi" });
  assert.deepEqual(v.actions, ["screen_view", "manage_opened"]);
});

test("the docs use the same error reports", () => {
  const part = (code) => code.slice(code.indexOf("// ---- Error reports ----"));
  assert.ok(part(SITE).length > 5000);
  assert.equal(part(DOCS), part(SITE));
  const v = visit("/records", { code: DOCS });
  v.rejected("shop.fa.fyi is gone");
  assert.equal(value(v.events[0]), "<name> is gone");
});
