// Cloudflare Turnstile before a form makes us mail a typed address.
// ADHuman.attach(slot) returns {start, token, reset}. Most visitors see nothing:
// a box to tick appears in `slot` only when Cloudflare is not sure. Call start()
// when someone begins with the form, send `await token()` as human_token, and
// reset() after a try, because an answer works once. When the check is off on
// the server, token() gives undefined and nothing is loaded.
(function (root) {
  const KEY = 'https://api.agentdomains.co/v1/human-check';
  const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
  const WAIT_MS = 10000;
  const later = () => new Promise(done => root.setTimeout(done, WAIT_MS));

  function attach(slot) {
    let widget, answer, loading, waiting, mustTick = false;
    const settle = value => {
      answer = value || undefined;
      if (answer) mustTick = false;
      if (waiting) waiting();
    };
    async function load() {
      const { key } = await (await root.fetch(KEY)).json();
      if (!key) throw new Error('off');
      await new Promise((done, fail) => {
        const s = root.document.createElement('script');
        s.src = SCRIPT; s.onload = done; s.onerror = fail;
        root.document.head.appendChild(s);
      });
      widget = root.turnstile.render(slot, {
        sitekey: key, action: 'email', size: 'flexible', appearance: 'interaction-only', theme: 'light',
        callback: settle,
        'error-callback': () => settle(),
        'expired-callback': () => { answer = undefined; },
        'before-interactive-callback': () => { mustTick = true; slot.classList.add('on'); settle(); },
      });
    }
    // a failed load is tried again on the next call
    const start = () => loading || (loading = load().catch(() => { loading = null; }));
    return {
      start,
      async token() {
        await Promise.race([start(), later()]);
        if (!answer && !mustTick && widget !== undefined) await Promise.race([new Promise(done => { waiting = done; }), later()]);
        return answer;
      },
      reset() {
        if (!answer) return; // a box that waits for a tick stays where it is
        answer = undefined;
        slot.classList.remove('on');
        root.turnstile.reset(widget);
      },
    };
  }

  root.ADHuman = { attach };
})(typeof window !== 'undefined' ? window : globalThis);
