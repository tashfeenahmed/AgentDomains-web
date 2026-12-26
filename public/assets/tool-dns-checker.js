/* Tool 02: Live DNS Propagation & ACME DNS-01 Checker via Cloudflare & Google DoH */
(function(){
  const form = document.getElementById('dc-form');
  const hostIn = document.getElementById('dc-host');
  const expIn = document.getElementById('dc-expected');
  const runBtn = document.getElementById('dc-run');
  const statusEl = document.getElementById('dc-status');
  const summaryEl = document.getElementById('dc-summary');
  const resultsEl = document.getElementById('dc-results');
  if (!form) return;

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  async function queryCF(name, type){
    const r = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${encodeURIComponent(type)}`, {
      headers: { Accept: 'application/dns-json' },
    });
    if (!r.ok) throw new Error(`Cloudflare DoH HTTP ${r.status}`);
    return r.json();
  }

  async function queryGoogle(name, type){
    const r = await fetch(`https://dns.google/resolve?name=${encodeURIComponent(name)}&type=${encodeURIComponent(type)}`);
    if (!r.ok) throw new Error(`Google DoH HTTP ${r.status}`);
    return r.json();
  }

  function extract(resp){
    if (!resp || !Array.isArray(resp.Answer)) return [];
    return resp.Answer.map((a) => ({ data: String(a.data || '').replace(/^"|"$/g, ''), ttl: a.TTL, type: a.type }));
  }

  function sameSet(a, b){
    const sa = a.map((x) => x.data.toLowerCase()).sort().join('|');
    const sb = b.map((x) => x.data.toLowerCase()).sort().join('|');
    return sa === sb;
  }

  let runSeq = 0;

  async function runCheck(){
    const seq = ++runSeq;
    const host = (hostIn.value || '')
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/[/?#].*$/, '')
      .replace(/:\d+$/, '')
      .replace(/\.+$/, '');
    const labels = host.split('.');
    if (labels.length < 2 || host.length > 253 || !labels.every((l) => /^[a-z0-9_\u0080-\uffff]([a-z0-9_\u0080-\uffff-]{0,61}[a-z0-9_\u0080-\uffff])?$/.test(l))) {
      // the results below belong to the host before this one
      summaryEl.innerHTML = '';
      resultsEl.innerHTML = '';
      runBtn.disabled = false;
      statusEl.className = 'status-line status-err';
      statusEl.textContent = 'Enter a valid hostname (e.g. myapp.makes.fyi or agentdomains.co).';
      return;
    }
    const expected = (expIn.value || '').trim();
    runBtn.disabled = true;
    statusEl.className = 'status-line status-dim';
    statusEl.textContent = `Querying Cloudflare (1.1.1.1) and Google (8.8.8.8) DoH for ${host}…`;
    summaryEl.innerHTML = '';
    resultsEl.innerHTML = '';

    const checks = [
      { label: 'A (IPv4)', name: host, type: 'A' },
      { label: 'AAAA (IPv6)', name: host, type: 'AAAA' },
      { label: 'CNAME (Alias)', name: host, type: 'CNAME' },
      { label: 'TXT (Verification / SPF)', name: host, type: 'TXT' },
      { label: 'NS (Delegation)', name: host, type: 'NS' },
      { label: 'ACME DNS-01 (_acme-challenge)', name: `_acme-challenge.${host}`, type: 'TXT', isAcme: true },
    ];

    // Every name under our own domains resolves, claimed or not: unclaimed ones
    // open a "claim this name" page. Ask our API which of the two this is.
    const own = host.match(/^([^.]+)\.(fa\.fyi|agentdomains\.co|makes\.fyi)$/);
    const freeName = own
      ? fetch(`https://api.agentdomains.co/v1/available?label=${encodeURIComponent(own[1])}&domain=${own[2]}`)
          .then((r) => r.json()).then((d) => d.reason === 'available').catch(() => false)
      : Promise.resolve(false);

    try {
      const rows = await Promise.all(
        checks.map(async (c) => {
          const [cf, gg] = await Promise.all([
            queryCF(c.name, c.type).catch(() => null),
            queryGoogle(c.name, c.type).catch(() => null),
          ]);
          const cfOk = cf !== null;
          const ggOk = gg !== null;
          const cfAns = extract(cf);
          const ggAns = extract(gg);
          return { ...c, cf, gg, cfOk, ggOk, cfAns, ggAns, synced: cfOk && ggOk && sameSet(cfAns, ggAns) };
        })
      );
      const unclaimed = await freeName;
      if (seq !== runSeq) return;

      const failedQueries = rows.reduce((n, r) => n + (r.cfOk ? 0 : 1) + (r.ggOk ? 0 : 1), 0);
      if (failedQueries === rows.length * 2) {
        throw new Error('Could not reach Cloudflare (1.1.1.1) or Google (8.8.8.8) DoH endpoints');
      }

      const hasRouting = rows.some((r) => ['A', 'AAAA', 'CNAME'].includes(r.type) && (r.cfAns.length || r.ggAns.length));
      const allSynced = rows.every((r) => r.synced);
      const acmeRow = rows.find((r) => r.isAcme);
      const acmeValues = [...new Set([...acmeRow.cfAns, ...acmeRow.ggAns].map((x) => x.data))];
      const acmePass = expected
        ? acmeRow.cfOk && acmeRow.ggOk && acmeRow.cfAns.some((x) => x.data === expected) && acmeRow.ggAns.some((x) => x.data === expected)
        : acmeValues.length > 0;

      summaryEl.innerHTML = `
        <div class="panel ${hasRouting && !unclaimed ? 'mint' : 'warn'}" style="margin:0">
          <div class="kicker">DNS Routing &amp; Propagation</div>
          <h3 style="margin:.25rem 0">${unclaimed ? 'NOT CLAIMED YET' : hasRouting ? 'PASS: Host Resolves' : 'NO A/AAAA/CNAME FOUND'}</h3>
          <p style="margin:0;font-size:.9rem">${
            unclaimed
              ? `Nobody holds this name, so the records below are our own "claim this name" page. <a href="/search?q=${encodeURIComponent(own[1])}&amp;domain=${own[2]}">Claim ${esc(host)}</a>`
              : failedQueries > 0
              ? `${failedQueries} of ${rows.length * 2} DoH queries failed — resolver comparison is incomplete.`
              : allSynced
                ? '1.1.1.1 and 8.8.8.8 answers match across all checked types.'
                : 'Resolver mismatch detected — TTL propagation still in progress.'
          }</p>
        </div>
        <div class="panel ${acmePass ? 'mint' : ''}" style="margin:0">
          <div class="kicker">ACME DNS-01 (_acme-challenge.${esc(host)})</div>
          <h3 style="margin:.25rem 0">${acmePass ? 'PASS — Challenge TXT Live' : (expected ? 'FAIL — Expected Token Not Found Yet' : 'NO ACTIVE _acme-challenge TXT')}</h3>
          <p style="margin:0;font-size:.9rem">${acmeValues.length ? 'Visible TXT: ' + esc(acmeValues.join(', ')) : 'Normal when no Let’s Encrypt DNS-01 issuance is currently running.'}</p>
        </div>
      `;

      resultsEl.innerHTML = rows
        .map((r) => {
          const hasAny = r.cfAns.length || r.ggAns.length;
          const badge = !r.cfOk || !r.ggOk
            ? '<span class="badge taken">LOOKUP ERROR</span>'
            : !hasAny
              ? '<span class="badge checking">NONE</span>'
              : r.synced
                ? '<span class="badge free">SYNCED ✓</span>'
                : '<span class="badge taken">PROPAGATING</span>';
          const fmt = (ok, list) =>
            !ok
              ? '<span style="opacity:.75">Query failed</span>'
              : list.length
                ? list.map((x) => `<code>${esc(x.data)}</code> <span style="opacity:.65">(TTL ${esc(x.ttl)}s)</span>`).join('<br>')
                : '<span style="opacity:.6">No records (NODATA/NXDOMAIN)</span>';
          return `<div class="card">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:.5rem">
              <span class="kicker">${esc(r.type)}</span>
              ${badge}
            </div>
            <h3>${esc(r.label)}</h3>
            <p style="font-size:.82rem"><strong>1.1.1.1 (Cloudflare):</strong><br>${fmt(r.cfOk, r.cfAns)}</p>
            <p style="font-size:.82rem"><strong>8.8.8.8 (Google):</strong><br>${fmt(r.ggOk, r.ggAns)}</p>
          </div>`;
        })
        .join('');

      statusEl.className = failedQueries > 0 ? 'status-line status-err' : 'status-line status-ok';
      statusEl.textContent = failedQueries > 0
        ? `Completed ${rows.length * 2 - failedQueries} of ${rows.length * 2} DoH queries for ${host} (${failedQueries} failed).`
        : `Completed 12 live DoH queries for ${host} across Cloudflare 1.1.1.1 and Google 8.8.8.8.`;
    } catch (err) {
      if (seq !== runSeq) return;
      statusEl.className = 'status-line status-err';
      statusEl.textContent = `DoH lookup failed: ${err.message}`;
    } finally {
      if (seq === runSeq) runBtn.disabled = false;
    }
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    try { if (window.umami && typeof window.umami.track === 'function') window.umami.track('tool_dns_check'); } catch (ex) {}
    runCheck();
  });
  document.querySelectorAll('[data-dc-sample]').forEach((btn) => {
    btn.addEventListener('click', () => {
      hostIn.value = btn.dataset.dcSample;
      runCheck();
    });
  });

  runCheck();
})();
