(() => {
  const { NODES, EDGES } = window.NET;
  const $ = (id) => document.getElementById(id);
  const fmt = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const eur = (n) => '€' + Number(n).toFixed(1) + 'M';
  const MODE = { rail: 'Rail', road: 'Road', water: 'Danube' };
  const nodeName = (k) => (NODES[k] ? NODES[k].n : k);
  const when = (g) => { const [d, t] = g.split(' '); const [y, m, dd] = d.split('-'); return new Date(+y, +m - 1, +dd).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) + (t ? ', ' + t : ''); };

  let inputs = null;   // last version saved on the server
  let results = null;  // last model run
  const edits = { budget: null, edges: {}, demands: {}, priority: {} };
  let modeFilter = '', query = '';

  async function load() {
    try {
      const [i, r] = await Promise.all([fetch('/api/inputs'), fetch('/api/results')]);
      if (!i.ok) throw new Error();
      inputs = await i.json();
      results = r.ok ? await r.json() : null;
    } catch {
      document.querySelector('.ed-main').innerHTML = '<div class="ed-intro"><h1>The data can’t be loaded right now.</h1><p class="muted">Reload the page in a moment. If the problem continues, contact whoever runs this tool.</p></div>';
      return;
    }
    render();
  }

  const prodName = (p) => (inputs.products[p] ? inputs.products[p].name : p);

  // ---------- current values (saved + edits) ----------
  const capOf = (id) => (edits.edges[id] && 'cap' in edits.edges[id] ? edits.edges[id].cap : inputs.edges[id].cap);
  const hardOf = (id) => (edits.edges[id] && 'harden_meur' in edits.edges[id] ? edits.edges[id].harden_meur : inputs.edges[id].harden_meur);
  const demOf = (i) => (i in edits.demands ? edits.demands[i] : inputs.demands[i].t);
  const budgetOf = () => (edits.budget !== null ? edits.budget : inputs.budget_meur);
  const prioOrig = (p) => ((inputs.priority || {})[p] ?? 1);
  const prioOf = (p) => (p in edits.priority ? edits.priority[p] : prioOrig(p));

  function countEdits() {
    let n = edits.budget !== null ? 1 : 0;
    Object.values(edits.edges).forEach((o) => { n += Object.keys(o).length; });
    return n + Object.keys(edits.demands).length + Object.keys(edits.priority).length;
  }

  function setEdit(kind, key, field, raw) {
    // accept both 7.2 and 7,2 regardless of the browser's regional settings
    const v = raw.trim() === '' ? NaN : Number(raw.trim().replace(',', '.'));
    if (kind === 'budget') {
      edits.budget = v === inputs.budget_meur ? null : v;
    } else if (kind === 'edge') {
      const orig = inputs.edges[key][field];
      edits.edges[key] = edits.edges[key] || {};
      if (v === orig) delete edits.edges[key][field]; else edits.edges[key][field] = v;
      if (!Object.keys(edits.edges[key]).length) delete edits.edges[key];
    } else if (kind === 'prio') {
      if (v === prioOrig(key)) delete edits.priority[key]; else edits.priority[key] = v;
    } else {
      if (v === inputs.demands[key].t) delete edits.demands[key]; else edits.demands[key] = v;
    }
    renderStatus();
  }

  // ---------- rendering ----------
  function render() {
    renderSegments(); renderDemands(); renderPriority(); renderResults(); renderStatus();
    $('budget').value = budgetOf();
    $('budget').classList.toggle('changed', edits.budget !== null);
  }

  function utilCell(id) {
    const f = results && results.baseline ? results.baseline.flows[id] : undefined;
    const cap = inputs.edges[id].cap;
    if (f === undefined || !cap) return '<span class="dim small">—</span>';
    const u = Math.min(1, f / cap);
    const hot = u >= 0.95;
    return `<div class="util"><div class="ubar"><i style="width:${u * 100}%" class="${hot ? 'hot' : ''}"></i></div><span class="mono small ${hot ? 'hot-t' : ''}">${Math.round(u * 100)}%</span><span class="mono small dim">${fmt(f)}</span></div>`;
  }

  function renderSegments() {
    const ids = Object.keys(inputs.edges).filter((id) => {
      const e = EDGES[id] || { name: id };
      if (modeFilter && inputs.edges[id].mode !== modeFilter) return false;
      return !query || (id + ' ' + e.name).toLowerCase().includes(query);
    });
    $('segBody').innerHTML = ids.map((id) => {
      const e = inputs.edges[id];
      const name = EDGES[id] ? EDGES[id].name : id;
      const ext = e.external ? '<span class="badge">external</span>' : e.uncertain ? '<span class="badge">unavailable</span>' : '';
      const capCh = edits.edges[id] && 'cap' in edits.edges[id];
      const hCh = edits.edges[id] && 'harden_meur' in edits.edges[id];
      const capInput = e.uncertain ? '<span class="dim">—</span>'
        : `<label class="numf"><span class="sr">Capacity ${name}</span><input type="text" inputmode="decimal" autocomplete="off" min="0" max="200000" step="100" value="${capOf(id)}" data-k="edge" data-id="${id}" data-f="cap" class="${capCh ? 'changed' : ''}"></label>`;
      const hInput = 'harden_meur' in e
        ? `<label class="numf"><span class="sr">Protection cost ${name}</span><input type="text" inputmode="decimal" autocomplete="off" min="0.1" max="500" step="0.1" value="${hardOf(id)}" data-k="edge" data-id="${id}" data-f="harden_meur" class="${hCh ? 'changed' : ''}"></label>`
        : '<span class="dim small">—</span>';
      return `<tr>
        <td class="mono strong-id">${id.toUpperCase()}</td>
        <td>${name} ${ext}</td>
        <td class="muted">${MODE[e.mode]}${e.gauge_break ? ' · 1520/1435' : ''}</td>
        <td class="r">${capInput}</td>
        <td>${utilCell(id)}</td>
        <td class="r">${hInput}</td>
      </tr>`;
    }).join('') || '<tr><td colspan="6" class="dim">No segments match the search.</td></tr>';
  }

  function demTotal() {
    const tot = inputs.demands.reduce((s, _, i) => s + (Number(demOf(i)) || 0), 0);
    $('demTotal').textContent = `total ${fmt(tot)} t/day`;
  }

  function renderDemands() {
    const od = results && results.baseline && results.baseline.od;
    $('demBody').innerHTML = inputs.demands.map((d, i) => {
      const ch = i in edits.demands;
      const got = od ? od[i] : null;
      const short = got !== null && got < d.t - 0.5;
      return `<tr>
        <td><span class="ptag p-${d.p}">${prodName(d.p)}</span></td>
        <td>${nodeName(d.o)}</td>
        <td>${nodeName(d.d)}</td>
        <td class="r"><label class="numf"><span class="sr">Demand ${prodName(d.p)} ${nodeName(d.o)} to ${nodeName(d.d)}</span><input type="text" inputmode="decimal" autocomplete="off" min="0" max="200000" step="100" value="${demOf(i)}" data-k="dem" data-id="${i}" class="${ch ? 'changed' : ''}"></label></td>
        <td class="r mono ${short ? 'hot-t' : ''}">${got === null ? '—' : fmt(got) + (short ? ' · short ' + fmt(d.t - got) : '')}</td>
      </tr>`;
    }).join('');
    demTotal();
  }

  function renderPriority() {
    $('priBody').innerHTML = Object.keys(inputs.products).map((p) => {
      const v = prioOf(p), ch = p in edits.priority;
      const dots = Array.from({ length: 10 }, (_, i) => `<i class="${i < v ? 'on' : ''}"></i>`).join('');
      return `<div class="pri-row"><span class="ptag p-${p}">${prodName(p)}</span><span class="pri-dots" aria-hidden="true" id="dots-${p}">${dots}</span>
        <label class="numf"><span class="sr">Priority ${prodName(p)}</span><input type="text" inputmode="decimal" autocomplete="off" min="1" max="10" step="1" value="${v}" data-k="prio" data-id="${p}" class="${ch ? 'changed' : ''}"></label></div>`;
    }).join('');
  }

  function renderResults() {
    if (!results || !results.scen) { $('resBody').innerHTML = '<tr><td colspan="4" class="dim">No run yet.</td></tr>'; return; }
    $('runInfo').textContent = `Updated ${when(results.generated)}`;
    $('resStamp').textContent = results.generated;
    $('resBody').innerHTML = Object.keys(results.hard).map((k) => {
      const a = results.scen[k + '-0'].t, h = results.scen[k + '-1'].t;
      const set = results.hard[k].set.map((x) => x.id.toUpperCase()).join(' · ');
      return `<tr><td class="mono">${k}</td><td class="r mono cut">${fmt(a)}</td><td class="r mono">${fmt(h)}<span class="dim small set">${set}</span></td><td class="r mono">${eur(results.hard[k].cost)}</td></tr>`;
    }).join('');
    $('resBase').textContent = `Intact network: ${fmt(results.baseline.t)} of ${fmt(results.demand)} t/day demanded. Values in t/day, worst case.`;
  }

  function renderStatus() {
    const n = countEdits();
    $('dirty').textContent = n ? `${n} unsaved ${n === 1 ? 'change' : 'changes'}` : 'No changes';
    $('dirty').classList.toggle('hot-t', n > 0);
    $('resetBtn').disabled = n === 0;
  }

  // ---------- events ----------
  document.addEventListener('input', (ev) => {
    const t = ev.target;
    if (t.id === 'budget') { setEdit('budget', null, null, t.value); t.classList.toggle('changed', edits.budget !== null); return; }
    if (!t.dataset.k) return;
    let changed;
    if (t.dataset.k === 'edge') {
      setEdit('edge', t.dataset.id, t.dataset.f, t.value);
      changed = !!(edits.edges[t.dataset.id] && t.dataset.f in edits.edges[t.dataset.id]);
    } else if (t.dataset.k === 'prio') {
      setEdit('prio', t.dataset.id, null, t.value);
      changed = t.dataset.id in edits.priority;
      const d = $('dots-' + t.dataset.id);
      if (d) [...d.children].forEach((x, i) => x.classList.toggle('on', i < Number(t.value.replace(',', '.'))));
    } else {
      setEdit('dem', +t.dataset.id, null, t.value);
      changed = +t.dataset.id in edits.demands;
      demTotal();
    }
    t.classList.toggle('changed', changed);
  });
  $('q').addEventListener('input', (e) => { query = e.target.value.trim().toLowerCase(); renderSegments(); });
  $('modeF').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    modeFilter = b.dataset.m;
    $('modeF').querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    renderSegments();
  });
  const clearEdits = () => { edits.budget = null; edits.edges = {}; edits.demands = {}; edits.priority = {}; };
  $('resetBtn').addEventListener('click', () => { clearEdits(); render(); });

  window.addEventListener('beforeunload', (e) => { if (countEdits()) { e.preventDefault(); e.returnValue = ''; } });

  $('runBtn').addEventListener('click', async () => {
    const btn = $('runBtn');
    $('err').hidden = true;
    const patch = { edges: edits.edges, demands: edits.demands, priority: edits.priority };
    if (edits.budget !== null) patch.budget = edits.budget;
    btn.disabled = true; btn.classList.add('busy'); $('runLabel').textContent = 'Recalculating…';
    try {
      const r = await fetch('/api/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
      const j = await r.json();
      if (!j.ok) throw new Error(j.error || 'Something went wrong. Please try again.');
      results = j.results;
      inputs = await (await fetch('/api/inputs')).json();
      clearEdits();
      render();
      $('runLabel').textContent = 'Saved · recalculate again';
    } catch (e) {
      $('err').textContent = e.message;
      $('err').hidden = false;
      $('runLabel').textContent = 'Save and recalculate';
    } finally {
      btn.disabled = false; btn.classList.remove('busy');
    }
  });

  load();
})();
