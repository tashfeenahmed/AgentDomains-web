// A real dropdown for the domain next to the name field.
// ADPicker.attach(button, {initial, onChange}) wraps the button, adds a listbox
// menu under it and returns {get, set}. Keyboard: Enter/Space/ArrowDown open,
// arrows move, Enter picks, Escape closes.
(function (root) {
  const DOMAINS = [
    { d: 'fa.fyi', hint: 'The shortest, just two letters' },
    { d: 'agentdomains.co', hint: 'Our main domain, clear for any project' },
    { d: 'makes.fyi', hint: 'Short and easy to type' },
  ];
  const tick = '<svg class="dp-tick" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

  function attach(btn, opts) {
    opts = opts || {};
    let cur = Math.max(0, DOMAINS.findIndex(x => x.d === opts.initial));
    const wrap = document.createElement('span');
    wrap.className = 'dp';
    btn.parentNode.insertBefore(wrap, btn);
    wrap.appendChild(btn);
    const menu = document.createElement('ul');
    menu.className = 'dp-menu';
    menu.id = (btn.id || 'dp') + '-menu';
    menu.setAttribute('role', 'listbox');
    menu.setAttribute('aria-label', 'Choose a domain');
    menu.hidden = true;
    menu.innerHTML = DOMAINS.map((x, i) =>
      `<li role="option" tabindex="-1" data-i="${i}"><span class="dp-text"><span class="dp-name">.${x.d}</span><span class="dp-hint">${x.hint}</span></span>${tick}</li>`).join('');
    wrap.appendChild(menu);
    btn.type = 'button';
    btn.removeAttribute('title');
    btn.setAttribute('aria-haspopup', 'listbox');
    btn.setAttribute('aria-controls', menu.id);
    btn.setAttribute('aria-expanded', 'false');
    const items = Array.from(menu.children);

    function render() {
      btn.textContent = '.' + DOMAINS[cur].d;
      btn.setAttribute('aria-label', 'Domain: .' + DOMAINS[cur].d + '. Change domain');
      items.forEach((li, i) => li.setAttribute('aria-selected', i === cur ? 'true' : 'false'));
    }
    function open() {
      menu.hidden = false; btn.setAttribute('aria-expanded', 'true');
      items[cur].focus();
    }
    function close(focusBtn) {
      if (menu.hidden) return;
      menu.hidden = true; btn.setAttribute('aria-expanded', 'false');
      if (focusBtn) btn.focus();
    }
    function pick(i) {
      const changed = i !== cur;
      cur = i; render(); close(true);
      if (changed && opts.onChange) opts.onChange(DOMAINS[cur].d);
    }
    btn.addEventListener('click', () => (menu.hidden ? open() : close(false)));
    btn.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); open(); }
    });
    menu.addEventListener('click', e => { const li = e.target.closest('li'); if (li) pick(+li.dataset.i); });
    menu.addEventListener('keydown', e => {
      const i = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (i >= 0) pick(i); }
      else if (e.key === 'Escape' || e.key === 'Tab') { close(e.key === 'Escape'); }
    });
    document.addEventListener('click', e => { if (!wrap.contains(e.target)) close(false); });
    render();
    return {
      get: () => DOMAINS[cur].d,
      set: d => { const i = DOMAINS.findIndex(x => x.d === d); if (i >= 0) { cur = i; render(); } },
    };
  }

  // What somebody typed, as a name we can hold: our own domain and a pasted
  // address around it come off, and a space, dot or underscore becomes a dash.
  // The page says so when this changes the text (see `changed`).
  function strip(v) {
    return String(v || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/?#].*$/, '')
      .replace(/\.(agentdomains\.co|makes\.fyi|fa\.fyi)$/, '');
  }
  function clean(v) {
    return strip(v).replace(/[\s._]+/g, '-').replace(/[^a-z0-9-]/g, '').replace(/^-+|-+$/g, '');
  }
  // true when the name differs from what was typed by more than case or our domain
  const changed = v => clean(v) !== strip(v);
  root.ADPicker = { attach, clean, changed, DOMAINS: DOMAINS.map(x => x.d) };
})(window);
