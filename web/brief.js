(() => {
  const { EDGES, WHY } = window.NET;
  const R = window.RESULTS;
  const $ = (id) => document.getElementById(id);
  const fmt = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const eur = (n) => '€' + Number(n).toFixed(1) + 'M';
  const pc = (x) => (x * 100).toFixed(1) + '%';
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const name = (id) => (EDGES[id] ? EDGES[id].name : id.toUpperCase());

  if (!R) { $('sheet').innerHTML = '<p>Results are not available yet. Please try again later.</p>'; return; }

  const KS = Object.keys(R.hard).map(Number);
  const params = new URLSearchParams(location.search);
  let k = KS.includes(+params.get('k')) ? +params.get('k') : (KS.includes(2) ? 2 : KS[0]);
  // editable fields kept locally (recipient, brief number)
  const store = { get: (key, d) => { try { return localStorage.getItem('brief.' + key) || d; } catch { return d; } }, set: (key, v) => { try { localStorage.setItem('brief.' + key, v); } catch { /* no storage */ } } };

  const when = (g) => { const [d, t] = g.split(' '); const [y, m, dd] = d.split('-'); return new Date(+y, +m - 1, +dd).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) + (t ? ', ' + t : ''); };
  $('runInfo').textContent = `Updated ${when(R.generated)}`;

  const K_WORDS = { 1: 'Losing one key link', 2: 'Losing two key links', 3: 'Losing three key links' };
  const K_SEG = (n) => (n === 1 ? 'one link' : n === 2 ? 'two links' : n === 3 ? 'three links' : n + ' links');
  const LINKS_CUT = (n) => (n === 1 ? '1 link cut' : n + ' links cut');
  const plural = (n, one, many) => `${fmt(n)} ${n === 1 ? one : many}`;

  // "When capacity runs short, cargo is delivered in priority order: petroleum products (3), …"
  function prioText() {
    const ps = R.products.filter((p) => p.priority !== undefined);
    if (!ps.length || ps.every((p) => p.priority === ps[0].priority)) return 'All commodities have the same delivery priority.';
    const sorted = [...ps].sort((x, y) => y.priority - x.priority);
    return `When capacity runs short, cargo is delivered in priority order: ${sorted.map((p) => `${p.name.toLowerCase()} (${p.priority})`).join(', ')}. Disruptions and protection are compared by total tonnes delivered.`;
  }

  function sameSetAcross() {
    const key = (kk) => R.hard[kk].set.map((h) => h.id).sort().join(',');
    return KS.filter((kk) => kk !== k && key(kk) === key(k));
  }

  function build() {
    const B = R.baseline.t, D = R.demand;
    const a = R.scen[k + '-0'], h = R.scen[k + '-1'], hs = R.hard[k];
    const lossA = (B - a.t) / B, lossH = (B - h.t) / B, gain = h.t - a.t;
    const [y, m, d] = R.generated.split(' ')[0].split('-');
    const date = new Date(+y, +m - 1, +d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
    const C = R.counts || {};
    const strike = K_WORDS[k] || `Losing ${k} key links`;

    const headline = gain > 0
      ? `${strike} would cut freight deliveries by ${pc(lossA)}. Investing ${eur(hs.cost)} in ${plural(hs.set.length, 'point', 'points')} limits the loss to ${pc(lossH)}.`
      : `${strike} would cut freight deliveries by ${pc(lossA)}, and no protection within the ${eur(R.budget)} budget reduces that loss.`;

    const bottlenecks = Object.entries(R.baseline.flows)
      .filter(([id, f]) => R.edges[id] && R.edges[id].cap && f / R.edges[id].cap >= 0.95)
      .map(([id]) => id);

    const same = sameSetAcross();
    const robust = same.length ? ` The same package is also the best choice when ${same.map(K_SEG).join(' or ')} are cut.` : ' If a different number of links is cut, the best package changes — see the Scenarios page.';

    const prodRows = R.products.map((p, i) => `<tr><td>${esc(p.name)} <span class="dim">· ${esc(p.dir)}</span></td><td class="r mono">${fmt(p.dem)}</td><td class="r mono">${fmt(R.baseline.c[i])}</td><td class="r mono cut">${fmt(a.c[i])}</td><td class="r mono">${fmt(h.c[i])}</td></tr>`).join('');
    let worstI = 0, worstR = 2;
    R.products.forEach((p, i) => { const r = R.baseline.c[i] ? a.c[i] / R.baseline.c[i] : 1; if (r < worstR) { worstR = r; worstI = i; } });
    const exceeds = R.products.some((p, i) => a.c[i] > R.baseline.c[i] + 0.5 || h.c[i] > R.baseline.c[i] + 0.5);

    const cutList = (cuts) => cuts.map(([id, loss], i) => `
      <li><span class="mono n">0${i + 1}</span><div><b>${esc(name(id))}</b> <span class="mono cut">−${fmt(loss)} t/day</span><br><span class="muted">${esc(WHY[id] || '')}</span></div></li>`).join('');

    $('sheet').innerHTML = `
      <div class="s-head">
        <div class="s-brand"><svg width="22" height="17" viewBox="0 0 26 20" aria-hidden="true"><path d="M2 2v16M9 2v16" stroke="#1A1C1B" stroke-width="2"/><path d="M14 2v16M24 2v16" stroke="#C8501F" stroke-width="2"/></svg><span>ECARTAMENT</span></div>
        <span class="mono s-meta">POLICY BRIEF NO. <span class="edit" contenteditable="true" spellcheck="false" data-store="nr">${esc(store.get('nr', '1'))}</span> · ${date.toUpperCase()} · INTERNAL</span>
      </div>

      <div class="s-grid s-top">
        <div class="s-side mono">
          <span>To: <span class="edit" contenteditable="true" data-store="to">${esc(store.get('to', 'Ministry of Infrastructure and Regional Development'))}</span></span>
          <span>Scenario: ${K_SEG(k)} cut</span>
          <span>Data as of ${esc(date)}</span>
        </div>
        <div class="s-body">
          <h1>${headline}</h1>
          <p class="lead">The intact network delivers ${fmt(B)} of the ${fmt(D)} t/day demanded (${pc(B / D)}). We checked all ${fmt(C.attack_sets ? C.attack_sets[k] : 0)} ways the network can lose ${K_SEG(k)}, and all ${fmt(C.defense_sets || 0)} protection packages that fit the ${eur(R.budget)} budget.</p>
        </div>
      </div>

      <div class="s-grid s-figs">
        <span class="s-label">TONNES/DAY, ${LINKS_CUT(k).toUpperCase()}</span>
        <div class="figs">
          <div><span class="mono fig">${fmt(B)}</span><span class="muted">intact network</span></div>
          <div><span class="mono fig cut">${fmt(a.t)}</span><span class="muted">worst case, −${pc(lossA)}</span></div>
          <div><span class="mono fig">${fmt(h.t)}</span><span class="muted">with protection, −${pc(lossH)}</span></div>
        </div>
      </div>

      <div class="s-grid">
        <span class="s-label">RECOMMENDATION</span>
        <div>
          <table class="s-tbl">
            <thead><tr><th>ID</th><th>Intervention</th><th class="r">Cost</th></tr></thead>
            <tbody>
              ${hs.set.map((x) => `<tr><td class="mono b">${x.id.toUpperCase()}</td><td>${esc(x.what)}<span class="dim"> · ${esc(name(x.id))}</span></td><td class="r mono">${eur(x.cost)}</td></tr>`).join('')}
              <tr class="tot"><td></td><td>Total, of the ${eur(R.budget)} budget</td><td class="r mono">${eur(hs.cost)}</td></tr>
            </tbody>
          </table>
          <p class="muted">${gain > 0 ? `The package saves ${fmt(gain)} t/day in the worst case — about ${fmt(gain / hs.cost)} t/day for every €1M spent.` : 'The current budget does not allow any protection that changes the worst case.'}${robust}</p>
        </div>
      </div>

      <div class="s-grid">
        <span class="s-label">WORST LINKS TO LOSE</span>
        <div class="two">
          <div><h3>Without protection</h3><ol class="cuts">${cutList(a.cut)}</ol></div>
          <div><h3>With protection</h3><ol class="cuts">${cutList(h.cut)}</ol></div>
        </div>
      </div>

      <div class="s-grid">
        <span class="s-label">BY COMMODITY</span>
        <div>
          <table class="s-tbl">
            <thead><tr><th>Commodity</th><th class="r">Demand</th><th class="r">Intact</th><th class="r">Cut</th><th class="r">Protected</th></tr></thead>
            <tbody>${prodRows}</tbody>
          </table>
          <p class="muted">Hit hardest: ${esc(R.products[worstI].name.toLowerCase())} — in the worst case only ${Math.round(worstR * 100)}% of the intact-network volume gets through.${exceeds ? ' When a route fails, the capacity it frees can be taken up by another commodity, which is why some values exceed the intact network.' : ''}</p>
        </div>
      </div>

      ${bottlenecks.length ? `<div class="s-grid">
        <span class="s-label">CURRENT BOTTLENECKS</span>
        <p>Even with nothing cut, these links run at 95% of capacity or more: ${bottlenecks.map((id) => `<b>${esc(name(id))}</b> (${fmt(R.baseline.flows[id])} of ${fmt(R.edges[id].cap)} t/day)`).join('; ')}. They account for the ${fmt(D - B)} t/day gap between demand and deliveries.</p>
      </div>` : ''}

      <div class="s-grid">
        <span class="s-label">METHOD</span>
        <p class="muted">We modelled Moldova’s freight network from OpenStreetMap — ${fmt(C.nodes || 0)} locations and ${fmt(C.edges || 0)} rail, road and river segments, including the 1520/1435 mm gauge break — and routed ${fmt(C.od_pairs || 0)} freight flows of three commodities along the cheapest available paths. We then cut every possible combination of one, two and three of the ${fmt(C.attackable || 0)} links inside Moldova, tried every protection package within the budget, and chose the package that keeps the most freight moving in the worst case (the cheapest, if several tie). ${prioText()}</p>
      </div>

      <div class="s-limits">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#A33F15" stroke-width="1.5" aria-hidden="true"><path d="M8 1.8 15 14H1z"/><path d="M8 6.5v3.5M8 11.8v.4"/></svg>
        <p><b>Limitations.</b> Capacities, demand and protection costs are estimates that must be verified with operators (CFM, the Port of Giurgiulești, the Customs Service). A cut link is treated as fully out of action, whatever the cause; the model uses no timetables or cargo manifests. Transit through the Transnistrian region is treated as unavailable, and the ports of Reni and Galați are treated as alternative routes with limited capacity. The figures indicate priorities, not guaranteed volumes.</p>
      </div>

      <div class="s-foot mono"><span>Ecartament · freight corridor resilience</span><span>${esc(date)}</span></div>
    `;

    $('kGroup').innerHTML = KS.map((n) => `<button type="button" data-k="${n}" aria-pressed="${n === k}">${LINKS_CUT(n)}</button>`).join('');
    document.title = `Policy brief — ${LINKS_CUT(k)} — ${date}`;
  }

  $('kGroup').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-k]'); if (!b) return;
    k = +b.dataset.k;
    history.replaceState(null, '', '?k=' + k);
    build();
  });
  $('sheet').addEventListener('input', (e) => { const el = e.target.closest('[data-store]'); if (el) store.set(el.dataset.store, el.textContent.trim()); });
  $('sheet').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.closest('[data-store]')) { e.preventDefault(); e.target.blur(); } });
  $('printBtn').addEventListener('click', () => window.print());

  build();
})();
