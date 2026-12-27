// Sent to the monitoring services: the route categories and action names defined here, and error reports without what a
// visitor typed. Claimed names, records, keys and links must never leave the browser: see clean().
(() => {
  if (!["agentdomains.co", "www.agentdomains.co", "docs.agentdomains.co"].includes(location.hostname) || navigator.doNotTrack === '1' ||
      navigator.globalPrivacyControl || navigator.webdriver || !globalThis.crypto?.getRandomValues) return;

  const routes = new Set(["api", "docs", "accounts", "agents", "commands", "compare", "delegation", "forwarding", "install", "mcp", "names", "pricing", "proxy", "quickstart", "records", "ssl"]);
  const actions = new Set(["browser_claim_done","browser_point_done", "checkout_opened", "manage_link_sent", "manage_opened", "pricing_cta", "signup_click", "store_click"]);
  const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
  const session = randomId();
  // Pages of ours with a large script inside the page. Their name may be in an error report.
  const scriptPages = new Set(["/manage", "/search"]);
  let lastPath;
  let errors = 0;

  function route() {
    const segments = location.pathname.split('/').filter(Boolean);
    const first = (segments[0] || '').replace(/\.html$/, '');
    if (!first) return '/';
    if (!routes.has(first)) return '/other';
    return '/' + first + (segments.length > 1 ? '/detail' : '');
  }

  function track(name) {
    const properties = { __deviceId: session, __path: location.origin + route(), platform: 'web' };
    void fetch('https://analytics.neu.so/api/track', {
      method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', keepalive: true,
      headers: { 'Content-Type': 'application/json', 'openpanel-client-id': 'ab30947b-44e2-43f3-946f-43023f395f4d' },
      body: JSON.stringify({ type: 'track', payload: { name, properties } }),
    }).catch(() => {});
  }

  function pageview() {
    if (lastPath === location.pathname) return;
    lastPath = location.pathname;
    track('screen_view');
  }

  function action(name) {
    if (actions.has(name)) track(name);
  }

  // ---- Error reports ----
  // A report holds: error type, cleaned message, up to 5 places in the code, page category, uncaught error or rejected
  // promise. Names of the browser itself ("length", "closest") say nothing about a visitor, so clean() lets them stay.
  const builtIn = word => ['Array', 'String', 'Promise', 'JSON', 'Document', 'HTMLInputElement', 'HTMLVideoElement', 'DOMTokenList',
    'MouseEvent', 'Navigator', 'Response'].some(name => word in (globalThis[name]?.prototype || globalThis[name] || {}));

  // Everything in a message that a visitor may have typed or received is replaced. When in doubt, replace.
  const rules = [
    // Browser texts that print a value without quotes.
    [/\b(Iterator value|resolver) .* is not /g, '$1 <text> is not '],
    [/\b(search for|URL from) .*/g, '$1 <text>'],
    [/\bconvert .* to a BigInt/g, 'convert <text> to a BigInt'],
    [/^([\w. ]+: ).* is (not )?an? (in)?valid /, '$1<text> is $2$3valid '],
    [/\b(regular expression|Object or null|tag|zone specified): .*/g, '$1: <text>'],
    // Quoted text, except names of the browser itself.
    [/\b(reading|setting|property) (['"])([\w$]+)\2/g, (all, verb, quote, word) => builtIn(word) ? verb + ' ' + word : all],
    [/^(Failed to (?:execute|construct)) '(\w+)'(?:( on )'(\w+)')?/, '$1 $2$3$4'],
    [/(?:(^|\W)'|["`“«‘])(?:.*["'`”’»](?!\w)|.*$)/g, '$1<text>'],
    // Addresses, keys, values. What follows a "?", a "#" or a "=" can hold spaces, so the rest goes too.
    [/\b[a-z][a-z\d+.-]*:\/\/[^\s?#]*(?:[?#].*)?|\b(?:data|blob|mailto|javascript|tel):.*/gi, '<url>'],
    [/[^\s?#]*[\\/][^\s?#]*(?:[?#].*)?/g, '<path>'],
    [/\b(bearer|basic) \S+/gi, '$1 <id>'],
    [/\b(\w*(?:token|key|secret|password|session|auth|code|email|name|label|record|value|host|domain)s?) ?[=:].*/gi, '$1: <text>'],
    [/\S+@\S+/g, '<email>'],
    [/\S*=.*/g, '<text>'],
    [/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g, '<ip>'],
    [/(^|[^\w:])(?:[a-f\d]{0,4}:){2,7}[a-f\d]{0,4}(?![\w:])/gi, '$1<ip>'],
    [/[^\s<>]*[^\0-\x7f][^\s<>]*/g, '<text>'],
    // Domain names. "e.target.closest" looks the same, so only the last word stays, and only if it is the browser's.
    [/[\w$-]+(?:\.[\w$-]+)+/g, all => /^[\d.]+$/.test(all) ? all : builtIn(all.split('.').pop()) ? '<name>.' + all.split('.').pop() : '<name>'],
    // Ids, names with a dash, numbers (an HTTP status stays).
    [/\b[a-z]+_\w*|\b(?=[\w-]*[a-z_])[\w-]*\d[\w-]*/gi, '<id>'],
    [/[\w-]{20,}/g, all => builtIn(all) ? all : '<id>'],
    [/\b\w+(?:-\w+)+/g, all => /^(?:(?:cross|same)-origin|(?:left|right)-hand)$/i.test(all) ? all : '<name>'],
    [/\b((?:HTTP|status) )?\d+(?:[.,:]\d+)*/gi, (all, word) => word && /^\w+ [1-5]\d\d$/.test(all) ? all : (word || '') + '<n>'],
  ];

  function clean(text) {
    let out = String(text).replace(/\s+/g, ' ').trim();
    if (out.length > 1000) out = out.slice(0, 1000).replace(/\S*$/, '');
    // What is in a form field now is read only to take it out of the message.
    for (const field of document.querySelectorAll('input:not([type=radio]):not([type=checkbox]),textarea')) {
      const typed = field.value.replace(/\s+/g, ' ').trim();
      if (typed.length > 1) out = out.replace(new RegExp('(^|\\W)' + typed.replace(/[^\w\s]/g, '\\$&') + '(?!\\w)', 'gi'), '$1<text>');
    }
    for (const [pattern, replacement] of rules) out = out.replace(pattern, replacement);
    return out.trim().slice(0, 200);
  }

  function describe(error) {
    if (typeof error === 'string') return { type: 'Error', value: clean(error) || 'Empty text' };
    if (!error || typeof error !== 'object') return { type: 'Error', value: 'Not an Error object: ' + (error === null ? 'null' : typeof error) };
    const isError = typeof error.name === 'string' && 'message' in error;
    const type = isError && /^[A-Z][A-Za-z]{2,39}$/.test(error.name) ? error.name : 'Error';
    const kind = Object.prototype.toString.call(error).slice(8, -1);
    // The text of a server answer can name a customer's domain, so only its number and its fixed code are sent.
    if (typeof error.status === 'number') {
      const code = /^[a-z]+(?:_[a-z]+)+$/.test(error.code) ? ', ' + error.code : '';
      return { type, value: 'Server answer: status ' + error.status + code };
    }
    if (isError) return { type, value: clean(error.message) || 'No message' };
    const text = [error.message, error.error, error.reason, error.detail].find(part => part && typeof part === 'string');
    const keys = ['code', 'detail', 'error', 'message', 'ok', 'reason', 'type'].filter(key => key in error);
    return { type, value: 'Not an Error object: ' + kind + (text ? ', ' + clean(text) : keys.length ? ' with ' + keys.join(', ') : '') };
  }

  // Our own scripts by their path. Every other source gets a fixed label.
  function file(source) {
    try {
      const url = new URL(source, location.href);
      if (/extension:$|^webkit-masked-url:$/.test(url.protocol)) return 'extension';
      if (url.origin !== location.origin) return 'external';
      if (url.pathname === location.pathname) return 'inline-page' + (scriptPages.has(url.pathname) ? ' ' + url.pathname : '');
      return /^\/[\w./-]{1,120}\.m?js$/.test(url.pathname) ? url.pathname : 'other';
    } catch { return 'other'; }
  }
  const ownScript = frame => frame.filename.startsWith('/');
  const ownPage = frame => ownScript(frame) || /^(?:inline-page|other)/.test(frame.filename);

  // The places in the code, the one that threw first. Chrome writes "at name (address:1:2)", Safari and Firefox "name@address:1:2".
  function frames(error, source, line, column) {
    const list = [];
    const text = String(error?.stack || '').replace(String(error?.message ?? ''), '');
    for (const entry of text.slice(0, 8000).split('\n').slice(0, 30)) {
      const m = /^(.*?)([a-z][\w+.-]*:\/\/[^\s()]*?):(\d+):(\d+)\)?$/i.exec(entry.trim());
      if (!m) continue;
      const frame = { filename: file(m[2]), lineno: +m[3], colno: +m[4] };
      const name = /([\w$.<>]+)[^\w$]*$/.exec(m[1].replace(/^at (?:async |new )*/, ''))?.[1];
      if (name && ownPage(frame)) frame.function = name.slice(0, 60);
      list.push(frame);
    }
    if (!list.length) list.push({ filename: source ? file(source) : 'unknown', lineno: line || undefined, colno: column || undefined });
    return list;
  }

  // Not ours: notices of the browser, other origins without details, browser extensions, and code that the in-app browsers
  // of Facebook and Instagram put in the page. An error with one of our own scripts in its stack is never dropped for a word.
  function notOurs(error, list, source) {
    const message = typeof error === 'string' ? error : String(error?.message ?? '');
    const inApp = /sendDataToNative|Java object is gone|_AutofillCallbackHandler|iabjs/;
    if (/^ResizeObserver loop/.test(message)) return true;
    // Injected code often reports the address of the page as its own, so here only a script of ours counts as proof.
    if (!list.some(ownScript) && (/^Script error\.?$/.test(message) || inApp.test(message))) return true;
    return !list.some(ownPage) && (list.some(frame => frame.filename === 'extension') || inApp.test(error?.stack + ' ' + source));
  }

  // Browser page translation (Chrome, Edge) marks <html> or puts <font> elements in the text.
  const pageLang = document.documentElement.lang;
  function translated() {
    const html = document.documentElement;
    return /\btranslated-(?:ltr|rtl)\b/.test(html.className) || (!!pageLang && html.lang !== pageLang) ||
      !!document.querySelector('font[style*="vertical-align"]');
  }

  function report(error, kind, source, line, column) {
    if (errors >= 5) return;
    try {
      const list = frames(error, source, line, column);
      if (notOurs(error, list, source)) return;
      const { type, value } = describe(error);
      errors += 1;
      // At most 5 places, and always the first one in our own code. Sentry wants the one that threw last.
      const start = Math.max(0, list.findIndex(ownPage) - 4);
      const stack = list.slice(start, start + 5).map(frame => ({ ...frame, in_app: ownPage(frame) })).reverse();
      const where = (list.find(ownPage) || list[0]).filename.replace(/-[\w-]{8}(?=\.m?js$)/, '');
      const eventId = randomId();
      const event = {
        event_id: eventId, timestamp: Date.now() / 1000, environment: 'production',
        platform: 'javascript', level: 'error', tags: { page: route(), kind, translated: String(translated()) },
        // One issue for each error, not one for each visitor.
        fingerprint: [type, value, where],
        exception: { values: [{ type, value, stacktrace: { frames: stack } }] },
      };
      const envelope = [{ event_id: eventId }, { type: 'event' }, event].map(item => JSON.stringify(item)).join('\n');
      void fetch('https://errors.neu.so/api/18/envelope/?sentry_key=78b2c43c7a844583907d7b45cec87021&sentry_version=7', {
        method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', keepalive: true,
        headers: { 'Content-Type': 'text/plain' }, body: envelope,
      }).catch(() => {});
    } catch { /* A strange error object must not cause a second error. */ }
  }

  window.addEventListener('error', e => {
    // Without an error object, the text looks like "Uncaught TypeError: x is undefined".
    const [, name, message] = /^(?:Uncaught )?(?:([A-Z]\w*Error): )?([^]*)$/.exec(e.message || '');
    report(e.error ?? { name: name || 'Error', message }, 'uncaught', e.filename, e.lineno, e.colno);
  });
  window.addEventListener('unhandledrejection', e => report(e.reason, 'rejection'));
  window.addEventListener('monitoring:route', pageview);
  window.addEventListener('monitoring:action', e => action(e.detail));
  document.addEventListener('click', e => {
    const link = e.target?.closest?.('[data-umami-event], a[href]');
    if (!link) return;
    const named = link.dataset.umamiEvent;
    if (actions.has(named)) return action(named);
    if (!link.href) return;
    let url;
    try { url = new URL(link.href, location.origin); } catch { return; }
    if (['apps.apple.com', 'play.google.com'].includes(url.hostname)) return action('store_click');
    if (!["agentdomains.co", "www.agentdomains.co", "docs.agentdomains.co"].includes(url.hostname)) return;
    const step = url.pathname.split('/').filter(Boolean)[0];
    if (['signup', 'register'].includes(step)) action('signup_click');
    if (step === 'pricing') action('pricing_cta');
  }, true);
  for (const method of ['pushState', 'replaceState']) {
    const original = history[method];
    history[method] = function (...args) {
      const result = original.apply(this, args);
      pageview();
      return result;
    };
  }
  window.addEventListener('popstate', pageview);
  pageview();
})();
