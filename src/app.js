import * as P from './parse.js';
import * as M from './model.js';
import { pdfLines } from './pdf.js';
import { classify, MODELS } from './ai.js';

const $ = (s, r = document) => r.querySelector(s), app = $('#app');
const h = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const DEMO = JSON.parse($('#demo').textContent), SETTINGS_FILE = 'finance-settings.json';
const st = { tab: 'overview', range: '12', month: null, files: [], txs: [], demo: false, q: '', cat: '', shown: 100, busy: '', dir: null, handle: null, synced: false, apiKey: '', model: MODELS[0][0], aiMsg: '' };
let S = M.newSettings();

// ---------- settings ----------
const storeKey = () => st.demo ? 'finance-demo' : 'finance-settings';
function loadLocal() { try { const j = JSON.parse(localStorage.getItem(storeKey())); S = j ? merge(j) : M.newSettings(); } catch { S = M.newSettings(); } }
function merge(j) { const n = M.newSettings(); if (!j || !Array.isArray(j.categories) || !j.categories.every(c => c && typeof c.id === 'string' && Array.isArray(c.keywords) && c.type in M.TYPES)) throw new Error('This is not a settings file from this app.'); return { ...n, ...j, plan: { ...n.plan, ...j.plan }, split: { ...n.split, ...j.split } }; }
let saveTimer;
function save() {
  S.updatedAt = new Date().toISOString();
  try { localStorage.setItem(storeKey(), JSON.stringify(S)); } catch { toast('This browser refused to store your settings. Download them from the Categories tab before closing.'); }
  if (st.synced) { clearTimeout(saveTimer); saveTimer = setTimeout(() => writeSettings().catch(() => { st.synced = false; toast('Could not update the settings file in your folder. Your changes are still saved in this browser.'); }), 600); }
}
async function writeSettings() { const f = await st.handle.getFileHandle(SETTINGS_FILE, { create: true }), w = await f.createWritable(); await w.write(JSON.stringify(S, null, 1)); await w.close(); }

// remembers the folder between visits (Chrome and Edge)
const idb = (mode, f) => new Promise((ok, no) => { const o = indexedDB.open('finance', 1); o.onupgradeneeded = () => o.result.createObjectStore('kv'); o.onerror = () => no(o.error); o.onsuccess = () => { const r = f(o.result.transaction('kv', mode).objectStore('kv')); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }; });

// ---------- loading ----------
async function* walk(dir, depth = 0) { for await (const e of dir.values()) { if (e.name.startsWith('.')) continue; if (e.kind === 'file') yield await e.getFile(); else if (depth < 4) yield* walk(e, depth + 1); } }
async function openFolder(handle) {
  try {
    handle ??= await showDirectoryPicker({ id: 'statements', mode: 'read' });
    if (await handle.queryPermission({ mode: 'read' }) !== 'granted' && await handle.requestPermission({ mode: 'read' }) !== 'granted') return;
    const files = []; for await (const f of walk(handle)) files.push(f);
    st.handle = handle; idb('readwrite', s => s.put(handle, 'dir')).catch(() => { });
    await loadFiles(files, handle.name);
    st.synced = st.files.length > 0 && await handle.queryPermission({ mode: 'readwrite' }) === 'granted'; render();
  } catch (e) { if (e.name !== 'AbortError') { st.busy = ''; render(); toast('Could not open that folder: ' + e.message); } }
}
async function loadFiles(list, name, demo = false) {
  const files = list.filter(f => /\.(csv|pdf)$/i.test(f.name)), conf = list.find(f => f.name === SETTINGS_FILE);
  if (!files.length) return toast('No CSV or PDF files found there.');
  st.demo = demo; st.synced = false; st.month = null; st.bmonth = null; st.dir = name; loadLocal();
  if (conf && !demo) try { const j = merge(JSON.parse(await conf.text())); if (!S.updatedAt || (j.updatedAt || '') > S.updatedAt) { S = j; localStorage.setItem(storeKey(), JSON.stringify(S)); } } catch { toast('The settings file in that folder could not be read, so it was ignored.'); }
  const before = !demo && kept() && !st.handle ? st.files.length ? st.files : await idb('readonly', s => s.get('files')).catch(() => null) ?? [] : [];
  st.files = []; let i = 0;
  for (const f of files) {
    st.busy = `Reading ${++i} of ${files.length}: ${f.name}`; render();
    const kind = /pdf$/i.test(f.name) ? 'pdf' : 'csv', o = { id: `${f.webkitRelativePath || f.name}#${i}`, name: f.name, kind };
    try { const b = await f.arrayBuffer(); if (kind === 'pdf') { o.lines = await pdfLines(b); } else { o.text = P.decodeText(b); o.rows = P.csvRows(o.text); } }
    catch (e) { o.fail = e.name === 'PasswordException' ? 'This PDF is password protected. Save a copy without the password (Preview, File, Export) and use that.' : 'This file could not be opened: ' + e.message; }
    st.files.push(o);
  }
  const names = new Set(st.files.map(f => f.name)); st.files.push(...before.filter(f => !names.has(f.name)).map((f, n) => ({ ...f, id: `kept-${f.name}#${n}` })));
  await keepFiles();
  st.busy = ''; if (st.tab === 'start') st.tab = 'overview'; reparse(); render();
}
// optional copy of the statements inside this browser, so an iPad does not have to pick them every time
const kept = () => { try { return localStorage.getItem('finance-keep') === '1'; } catch { return false; } };
const keepFiles = () => kept() && !st.demo ? idb('readwrite', s => s.put(st.files.map(({ name, kind, lines, text, rows, fail }) => ({ name, kind, lines, text, rows, fail })), 'files')).catch(() => toast('This browser could not keep a copy of the statements.')) : null;
async function openKept() { const l = await idb('readonly', s => s.get('files')); st.demo = false; st.handle = null; st.dir = 'this device'; loadLocal(); st.files = l.map((f, i) => ({ ...f, id: `kept-${f.name}#${i}` })); reparse(); render(); }
const MAIN = 'Main account';
const guessAccount = f => /revolut/i.test(f.name) || (f.rows && f.rows.slice(0, 3).some(r => /started date/i.test(r.join()))) || (f.lines && /revolut/i.test(f.lines.slice(0, 8).map(l => l.cells.map(c => c.t).join(' ')).join(' '))) ? 'Revolut' : MAIN;
function reparse() {
  for (const f of st.files) {
    let r;
    if (f.fail) r = { txs: [], warnings: [], status: 'error', note: f.fail };
    else if (f.kind === 'pdf') r = P.parsePdfLines(f.lines);
    else { const g = P.guessCsvMap(f.rows); f.map = S.csvMaps[P.csvSignature(f.rows, g)] ?? g; r = P.parseCsv(f.rows, f.map); }
    Object.assign(f, { opening: null, closing: null, diff: null }, r);
    // figures that fail their own check stay out until the user decides
    f.account = S.accounts[f.name] ?? guessAccount(f);
    f.use = f.txs.length > 0 && (S.included[f.name] ?? f.status !== 'mismatch');
  }
  recompute();
}
let cats, catOf;
function recompute() {
  cats = new Map(S.categories.map(c => [c.id, c])); catOf = id => cats.get(id) ?? M.NONE;
  const used = st.files.filter(f => f.use), m = P.mergeFiles(used, M.merchantKey), cat = M.makeCategoriser(S, P.pairTransfers(m.txs)); st.accounts = new Set(used.map(f => f.account)).size;
  st.dup = m.dup; st.shift = m.shift; st.txs = m.txs.map(t => ({ ...t, ...cat(t) })); st.bal = P.balanceCheck(used, st.txs, m.shift); st.months = M.byMonth(st.txs, catOf);
}
const inRange = () => { const m = st.months; return st.range === 'all' ? m : st.range.startsWith('y') ? m.filter(x => x.month.startsWith(st.range.slice(1))) : m.slice(-+st.range); };

// ---------- formatting ----------
const loc = navigator.language, money = (c, d = 0) => new Intl.NumberFormat(loc, { style: 'currency', currency: S.currency, minimumFractionDigits: d, maximumFractionDigits: d }).format((Math.round(c) || 0) / 100);
const mName = (m, o = { month: 'long', year: 'numeric' }) => new Date(m + '-15').toLocaleDateString(loc, o), mShort = m => mName(m, { month: 'short' });
const dShort = d => new Date(d + 'T12:00').toLocaleDateString(loc, { day: 'numeric', month: 'short', year: 'numeric' });
const nice = v => { const p = 10 ** Math.floor(Math.log10(v || 1)); return [1, 2, 2.5, 5, 10].map(k => k * p).find(k => k >= v); };
const pct = x => Math.round(x * 100) + '%', pl = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

// ---------- charts ----------
const W = () => Math.max(300, Math.min(1080, app.clientWidth - 48) - 48);
function axis(lo, hi, H, top) { const step = nice((hi - lo) / 4 / 100) * 100 || 100, a = Math.floor(lo / step) * step, b = Math.ceil(hi / step) * step || step, y = v => top + (b - v) / (b - a) * (H - top - 26); const t = []; for (let v = a; v <= b + 1; v += step) t.push(v); return { y, t }; }
const grid = (ax, w) => ax.t.map(v => `<line x1="62" x2="${w}" y1="${ax.y(v)}" y2="${ax.y(v)}" class="${v ? 'grid' : 'base'}"/><text x="54" y="${ax.y(v) + 4}" text-anchor="end">${h(money(v))}</text>`).join('');
const bar = (x, y0, y1, w, cls) => { const up = y1 <= y0, H = Math.abs(y1 - y0), r = Math.min(4, w / 2, H), s = up ? -1 : 1; return H < .5 ? '' : `<path class="${cls}" d="M${x},${y0}V${y1 - s * r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 - s * r}V${y0}Z"/>`; };
function xLabels(ms, x, bw) { const every = Math.ceil(34 / bw); return ms.map((m, i) => i % every ? '' : `<text x="${x(i) + bw / 2}" y="ZZ" text-anchor="middle">${h(mShort(m.month))}</text>${m.month.endsWith('-01') || !i ? `<text x="${x(i) + bw / 2}" y="YY" text-anchor="middle" class="yr">${m.month.slice(0, 4)}</text>` : ''}`).join(''); }
function monthChart(ms) {
  const w = W(), H = 250, ax = axis(Math.min(0, ...ms.map(m => m.spending)), Math.max(1, ...ms.flatMap(m => [m.income, m.spending])), H, 10), bw = (w - 66) / ms.length, x = i => 66 + i * bw, b = Math.min(24, (bw * .72 - 2) / 2);
  return `<svg viewBox="0 0 ${w} ${H + 14}" height="${H + 14}" role="img" aria-label="Income and spending per month">${grid(ax, w)}${ms.map((m, i) => { const c = x(i) + bw / 2; return `<g class="col${st.month && st.month !== m.month ? ' dim' : ''}" data-act="month" data-v="${m.month}" tabindex="0" role="button" aria-label="${h(mName(m.month))}" data-tip="${h(`<b>${mName(m.month)}</b>${m.complete ? '' : ' (incomplete)'}<br>Income ${money(m.income)}<br>Spending ${money(m.spending)}<br>Left over ${money(m.net)}`)}"><rect x="${x(i)}" y="0" width="${bw}" height="${H + 14}" class="hit"/>${bar(c - b - 1, ax.y(0), ax.y(m.income), b, 's1')}${bar(c + 1, ax.y(0), ax.y(m.spending), b, 's2')}</g>`; }).join('')}${xLabels(ms, x, bw).replaceAll('ZZ', H - 8).replaceAll('YY', H + 7)}</svg>`;
}
function netChart(ms, ref) {
  const w = W(), H = 210, v = ms.map(m => m.net), ax = axis(Math.min(0, ...v), Math.max(1, ...v), H, 10), bw = (w - 66) / ms.length, x = i => 66 + i * bw, b = Math.min(24, bw * .6);
  return `<svg viewBox="0 0 ${w} ${H + 14}" height="${H + 14}" role="img" aria-label="Money left over per month">${grid(ax, w)}${ms.map((m, i) => `<g class="col" data-tip="${h(`<b>${mName(m.month)}</b><br>Left over ${money(m.net)}<br>Moved to savings ${money(m.saved)}`)}"><rect x="${x(i)}" y="0" width="${bw}" height="${H}" class="hit"/>${bar(x(i) + (bw - b) / 2, ax.y(0), ax.y(m.net), b, m.net < 0 ? 'neg' : 's1')}</g>`).join('')}<line x1="62" x2="${w}" y1="${ax.y(ref)}" y2="${ax.y(ref)}" class="ref"/>${xLabels(ms, x, bw).replaceAll('ZZ', H - 8).replaceAll('YY', H + 7)}</svg>`;
}
function balancePoints(ms) {
  if (!st.bal.at || !ms.length) return [];
  const a = ms[0].month, z = ms.at(-1).month, t = st.txs.filter(x => x.date.slice(0, 7) >= a && x.date.slice(0, 7) <= z), by = {}; t.forEach(x => by[x.date] = (by[x.date] || 0) + x.cents);
  let b = t.length ? st.bal.at(P.addDays(t[0].date, -1)) : 0; return Object.entries(by).map(([d, c]) => ({ d, v: b += c }));
}
const lines = {};
function lineChart(id, p, label, ref) {
  lines[id] = p; const w = W(), H = 210, ax = axis(Math.min(0, ...p.map(q => q.v)), Math.max(1, ref || 0, ...p.map(q => q.v)), H, 12), d0 = P.dayNum(p[0].d), span = P.dayNum(p.at(-1).d) - d0 || 1, x = d => 66 + (P.dayNum(d) - d0) / span * (w - 76);
  let path = `M${x(p[0].d)},${ax.y(p[0].v)}`; for (const q of p.slice(1)) path += `H${x(q.d)}V${ax.y(q.v)}`;
  const ms = M.monthsBetween(p[0].d.slice(0, 7), p.at(-1).d.slice(0, 7)).filter(m => m + '-01' >= p[0].d || m === p[0].d.slice(0, 7)), ev = Math.ceil(ms.length / (w / 64)), e = p.at(-1);
  return `<svg viewBox="0 0 ${w} ${H}" height="${H}" role="img" aria-label="${h(label)}" data-line="${id}">${grid(ax, w)}<path d="${path}V${ax.y(0)}H${x(p[0].d)}Z" class="area"/><path d="${path}" class="line"/>${ref ? `<line x1="62" x2="${w}" y1="${ax.y(ref)}" y2="${ax.y(ref)}" class="ref"/>` : ''}<circle cx="${x(e.d)}" cy="${ax.y(e.v)}" r="4.5" class="dot"/>${ms.map((m, i) => i % ev ? '' : `<text x="${Math.max(72, x(i ? m + '-01' : p[0].d))}" y="${H - 8}">${h(mName(m, { month: 'short', year: '2-digit' }))}</text>`).join('')}<line y1="12" y2="${H - 26}" class="cross" hidden/><rect x="62" y="0" width="${w - 62}" height="${H}" class="hit linehit"/></svg>`;
}

// ---------- views ----------
const TABS = [['overview', 'Overview'], ['budget', 'Budget'], ['savings', 'Savings plan'], ['tx', 'Transactions'], ['cats', 'Categories'], ['files', 'Statements']];
const canPick = 'showDirectoryPicker' in window;
const pickers = (main = 'primary') => `${canPick ? `<button class="${main}" data-act="folder">Choose folder</button>` : `<label class="btn ${main}">Choose folder<input type="file" webkitdirectory multiple hidden data-in="files"></label>`}<label class="btn">Choose files<input type="file" multiple accept=".csv,.pdf,.json" hidden data-in="files"></label>`;
function start() {
  return `<section class="start"><h1>See where your money goes, and how much you can safely save</h1><p>Choose the folder that holds your bank statements, CSV or PDF. They are read inside this page. Nothing is uploaded.</p><div class="row">${st.saved ? `<button class="primary" data-act="reopen">Reopen “${h(st.saved.name)}”</button>` : ''}${st.hasKept ? '<button class="primary" data-act="kept">Open statements kept on this device</button>' : ''}${pickers(st.saved || st.hasKept ? '' : 'primary')}</div><p><button class="link" data-act="demo">Or look around with made-up statements</button></p></section>`;
}
function options(sel, extra = '') { return extra + `<option value="none" ${sel === 'none' ? 'selected' : ''}>Uncategorised</option>` + S.categories.map(c => `<option value="${h(c.id)}" ${sel === c.id ? 'selected' : ''}>${h(c.name)}</option>`).join(''); }
function issues() {
  const out = [], bad = st.files.filter(f => !f.txs.length || (f.status === 'mismatch')), un = st.files.filter(f => f.status === 'unchecked' && f.use);
  if (bad.length) out.push([`${pl(bad.length, 'statement')} could not be read reliably.`, 'files', 'Review']);
  for (const g of st.bal.gaps) out.push([`${money(Math.abs(g.diff), 2)} is unexplained${st.accounts > 1 ? ` in ${g.account}` : ''} between ${dShort(g.after)} and ${g.before ? dShort(g.before) : 'the end'}. A statement is probably missing.`, 'files', 'Review']);
  if (un.length) out.push([`${pl(un.length, 'statement')} had no balance to check against.`, 'files', 'Review']);
  const none = st.txs.filter(t => t.cat === 'none'); if (none.length) out.push([`${pl(none.length, 'transaction')} from ${pl(new Set(none.map(t => t.key)).size, 'merchant')} ${none.length === 1 ? 'has' : 'have'} no category yet.`, 'sort', 'Sort them']);
  return out.length ? `<ul class="issues">${out.map(([t, a, b]) => `<li><span>${h(t)}</span><button class="link" data-act="go" data-v="${a}">${b}</button></li>`).join('')}</ul>` : '';
}
function overview() {
  const ms = inRange(), k = M.capacity(ms), sel = ms.find(m => m.month === st.month), full = ms.filter(m => m.complete), base = full.length ? full : ms;
  if (!ms.length) return `<div class="card"><p>No months in this period.</p></div>`;
  const spend = S.categories.filter(c => c.type === 'essential' || c.type === 'flexible').concat(M.NONE).map(c => { const val = m => -(c.id === 'none' ? Math.min(0, -m.unknown) : m.cats[c.id] || 0), avg = M.mean(base.map(val)); return { c, avg, v: sel ? val(sel) : avg }; }).filter(x => x.v || x.avg).sort((a, b) => b.v - a.v);
  const top = Math.max(1, ...spend.map(x => x.v)), total = M.sum(spend.map(x => x.v)), rec = M.recurring(st.txs), bp = balancePoints(ms);
  return `${issues()}<section class="hero"><div><p class="lab">${k.n ? 'Left over in an average month' : 'No complete month yet'}</p><p class="big">${money(k.avg)}</p><p class="sub">Income minus spending, before money moved to savings. Averaged over ${pl(k.n, 'complete month')}.</p></div>
  <dl><div><dt>Income a month</dt><dd>${money(k.income)}</dd></div><div><dt>Spending a month</dt><dd>${money(k.spending)}</dd></div><div><dt>Share of income left</dt><dd>${k.income > 0 ? pct(k.avg / k.income) : 'n/a'}</dd></div></dl></section>
  <section class="card"><header><h2>Income and spending</h2><p class="legend"><i class="k1"></i>Income <i class="k2"></i>Spending</p></header><p class="hint">Select a month to see its categories below.</p>${monthChart(ms)}<details><summary>Show as table</summary><div class="scroll"><table><tr><th>Month<th class="n">Income<th class="n">Spending<th class="n">Left over<th class="n">To savings</tr>${ms.map(m => `<tr><td>${h(mName(m.month))}${m.complete ? '' : ' (incomplete)'}<td class="n">${money(m.income)}<td class="n">${money(m.spending)}<td class="n">${money(m.net)}<td class="n">${money(m.saved)}</tr>`).join('')}</table></div></details></section>
  <section class="card"><header><h2>${sel ? `Spending in ${h(mName(sel.month))}` : 'Where it goes in an average month'}</h2>${sel ? '<button class="link" data-act="month" data-v="">Back to average</button>' : ''}</header><table class="bars"><tr><th>Category<th class="wide"><th class="n">Amount<th class="n">${sel ? 'Against average' : 'Share'}</tr>${spend.map(({ c, v, avg }) => `<tr data-act="cat" data-v="${h(c.id)}" tabindex="0"><td>${h(c.name)}<td class="wide"><span style="width:${Math.max(0, v / top * 100)}%"></span><td class="n">${money(v)}<td class="n">${sel ? (Math.abs(v - avg) < 50 ? 'same' : (v > avg ? '+' : '') + money(v - avg)) : pct(v / (total || 1))}</tr>`).join('')}</table></section>
  ${bp.length > 1 ? `<section class="card"><header><h2>Account balance</h2><p class="hint">${money(bp.at(-1).v, 2)} on ${h(dShort(bp.at(-1).d))}</p></header>${st.bal.missing.length ? `<p class="hint">Without ${h(st.bal.missing.join(', '))}: those files show no balances.</p>` : ''}${S.plan.cushion ? cushionNote(bp) : ''}${lineChart('bal', bp, 'Account balance over time', S.plan.cushion)}</section>` : ''}
  <section class="card"><header><h2>Regular payments</h2><p class="hint">${rec.length ? `${money(M.sum(rec.map(r => r.last)))} a month` : ''}</p></header>${rec.length ? `<div class="scroll"><table><tr><th>Payment<th>Category<th class="n">Latest<th class="n">Per year<th class="pl">Change since first seen</tr>${rec.map(r => `<tr><td>${h(r.key)}<td>${h(catOf(r.cat).name)}<td class="n">${money(r.last, 2)}<td class="n">${money(r.last * 12)}<td class="pl">${Math.abs(r.last - r.first) > 1 ? `${r.last > r.first ? 'Up' : 'Down'} ${money(Math.abs(r.last - r.first), 2)} since ${h(mName(r.since.slice(0, 7), { month: 'short', year: 'numeric' }))}` : 'None'}</tr>`).join('')}</table></div>` : '<p>No monthly pattern found yet. It takes at least three payments.</p>'}</section>`;
}
function cushionNote(bp) { const low = bp.reduce((a, b) => b.v < a.v ? b : a); return `<p class="hint">Dashed line: your ${money(S.plan.cushion)} minimum. ${low.v < S.plan.cushion ? `The balance fell below it, to ${money(low.v)} on ${h(dShort(low.d))}.` : `The lowest point was ${money(low.v)}, on ${h(dShort(low.d))}.`}</p>`; }
// ---------- budget ----------
const spent = (m, c) => c.type === 'income' ? m.cats[c.id] || 0 : -(m.cats[c.id] || 0);
function budgetOut() {
  const ms = st.months, m = ms.find(x => x.month === st.bmonth) ?? ms.at(-1), full = inRange().filter(x => x.complete), l = M.leftToSpend(ms, m.month), k = M.capacity(inRange());
  const rows = ['income', 'essential', 'flexible', 'saving'].map(type => [type, S.categories.filter(c => c.type === type)]).filter(([, l]) => l.length), top = Math.max(1, ...S.categories.filter(c => c.type !== 'income' && c.type !== 'ignore').flatMap(c => [c.budget || 0, spent(m, c)]));
  const line = c => { const v = spent(m, c), b = c.budget || 0, d = v - b, good = c.type === 'income' || c.type === 'saving'; return `<tr><td><button class="link plain" data-act="cat" data-v="${h(c.id)}" data-m="${m.month}">${h(c.name)}</button><td class="wide">${c.type === 'income' ? '' : `<div class="track"><span style="width:${Math.max(0, v / top * 100)}%"></span>${b ? `<i style="left:${b / top * 100}%"></i>` : ''}</div>`}<td class="n">${money(v)}<td class="n"><input type="number" min="0" step="10" value="${b / 100 || ''}" placeholder="None" data-budget="${h(c.id)}" aria-label="Budget for ${h(c.name)}"><td class="n ${b && Math.abs(d) > 99 ? (d > 0) === good ? 'in' : 'over' : ''}">${!b ? '' : Math.abs(d) < 100 ? 'on budget' : `${money(Math.abs(d))} ${d > 0 ? good ? 'more' : 'over' : good ? 'short' : 'left'}`}<td class="n">${money(M.mean(full.map(x => spent(x, c))))}</tr>`; };
  const tot = t => M.sum(S.categories.filter(c => c.type === t).map(c => c.budget || 0)), rest = tot('income') - tot('essential') - tot('flexible') - tot('saving'), bs = Object.fromEntries(['income', 'essential', 'flexible', 'saving'].map(t => [t, tot(t)]));
  const share = (x, t) => x.income > 0 ? (t === 'saving' ? x.net : t === 'essential' ? x.essential : x.flexible + x.unknown) / x.income : null, avg = { income: k.income, net: k.avg, essential: k.essential, flexible: k.spending - k.essential, unknown: 0 }, names = { saving: 'Saved or left over', essential: 'Essentials', flexible: 'Flexible spending' }, sp = M.sum(Object.values(S.split));
  return `<section class="hero"><div><p class="lab">${l ? `Left to spend in ${h(mName(m.month))}` : 'Left to spend'}</p><p class="big">${l ? money(l.value) : 'n/a'}</p><p class="sub">${l ? `Last month’s income minus last month’s essentials, minus this month’s flexible spending and savings. ${m.complete ? '' : 'The month is not finished yet.'}` : 'This needs the month before as well.'}</p></div>${l ? `<dl><div><dt>Last month’s income</dt><dd>${money(l.income)}</dd></div><div><dt>Last month’s essentials</dt><dd>${money(-l.essential)}</dd></div><div><dt>Flexible, this month</dt><dd>${money(-l.used)}</dd></div><div><dt>Saved, this month</dt><dd>${money(-l.saved)}</dd></div></dl>` : ''}</section>
  ${l && m.unknown + (ms[ms.indexOf(m) - 1]?.unknown || 0) + M.sum(st.txs.filter(t => t.cat === 'none' && t.cents > 0 && [m.month, ms[ms.indexOf(m) - 1]?.month].includes(t.date.slice(0, 7))).map(t => t.cents)) > 10000 ? '<p class="note">These two months include uncategorised money, which is counted as income or flexible spending until you sort it. <button class="link" data-act="go" data-v="sort">Sort it</button></p>' : ''}<section class="card"><header><h2>Budget and actual, ${h(mName(m.month))}</h2><p class="legend"><i class="k1"></i>Actual <i class="kb"></i>Budget</p></header><div class="scroll"><table class="budget"><tr><th>Category<th class="wide"><th class="n">Actual<th class="n">Monthly budget<th class="n">Difference<th class="n">Average</tr>${rows.map(([t, l]) => `<tr class="grp"><th colspan="6">${M.TYPES[t]}</tr>${l.map(line).join('')}`).join('')}${m.unknown > 0 ? `<tr><td>Uncategorised<td class="wide"><td class="n">${money(m.unknown)}<td><td><td></tr>` : ''}</table></div><p class="hint">Average covers ${pl(full.length, 'complete month')} of the selected period.${bs.income ? ` Your budgets leave ${money(rest)} a month unassigned.` : ''}</p>${S.categories.some(c => c.type !== 'ignore' && !c.budget) ? '<button data-act="fillbudget">Fill empty budgets with averages</button>' : ''}</section>
  <section class="card"><header><h2>How your income is split</h2></header><div class="scroll"><table><tr><th>Part<th class="n">Your target<th class="n">${h(mName(m.month, { month: 'short', year: 'numeric' }))}<th class="n">Average month<th class="n">Average against target</tr>${['saving', 'essential', 'flexible'].map(t => { const a = share(avg, t), b = share(m, t), d = a == null ? 0 : (a - S.split[t] / 100) * avg.income; return `<tr><td>${names[t]}<td class="n"><input type="number" min="0" max="100" value="${S.split[t]}" data-split="${t}" aria-label="Target for ${names[t]}"> %<td class="n">${b == null ? 'no income' : pct(b)}<td class="n">${a == null ? 'n/a' : pct(a)}<td class="n">${a == null ? '' : `${d > 0 ? '+' : ''}${money(d)}`}</tr>`; }).join('')}</table></div>${sp !== 100 ? `<p class="note">Your targets add up to ${sp}%, not 100%.</p>` : ''}</section>`;
}
const budgetView = () => { const m = st.months.find(x => x.month === st.bmonth)?.month ?? st.months.at(-1).month; return `<div class="row mpick"><label class="inline">Month <select data-in="bmonth">${st.months.map(x => `<option value="${x.month}" ${x.month === m ? 'selected' : ''}>${h(mName(x.month))}</option>`).reverse().join('')}</select></label></div>${budgetOut()}`; };
// ---------- savings ----------
function movers() { const g = new Map(); for (const t of st.txs) if (t.cents < 0 && t.key !== 'unknown' && t.how !== 'pair' && t.how !== 'rule' && M.looksPersonal(t.desc)) { const x = g.get(t.key) ?? { key: t.key, n: 0, sum: 0, id: t.id, cat: t.cat, last: t.date }; x.n++; x.sum -= t.cents; x.last = t.date; g.set(t.key, x); } return [...g.values()].sort((a, b) => (b.cat === 'none') - (a.cat === 'none') || b.sum - a.sum); }
function cumulative() { let v = 0; return st.months.map(m => ({ d: `${m.month}-${new Date(Date.UTC(+m.month.slice(0, 4), +m.month.slice(5), 0)).getUTCDate()}`, v: v += m.saved })); }
function moverCard() { const l = movers(); if (!l.length) return ''; const n = st.allMovers ? l.length : 8; return `<section class="card"><header><h2>Which of these payments are savings?</h2></header><p class="hint">Transfers and bill payments, by recipient. Set each one once and it is remembered. Choose a Saving category for money you still own, or an Ignored one for moves between your own accounts.</p><div class="scroll"><table><tr><th>Recipient<th class="n">Payments<th class="n">Total<th>Latest<th>Category</tr>${l.slice(0, n).map(x => `<tr><td>${h(x.key)}<td class="n">${x.n}<td class="n">${money(x.sum)}<td class="nw">${h(dShort(x.last))}<td><select data-tx="${h(x.id)}" aria-label="Category for ${h(x.key)}">${options(x.cat)}<option value="+">New category…</option></select></tr>`).join('')}</table></div>${l.length > n ? `<button data-act="allmovers">Show all ${l.length}</button>` : ''}</section>`; }
function planOut() {
  const k = M.capacity(inRange()), p = S.plan, cuts = flex().reduce((s, x) => s + x.avg * (p.cuts[x.c.id] || 0) / 100, 0), rate = Math.max(0, k.cautious + cuts);
  const fund = k.essential * p.months, need = Math.max(0, fund - p.saved), t1 = rate ? Math.ceil(need / rate) : null, spare = Math.max(0, p.saved - fund), left = Math.max(0, p.goal - spare), t2 = rate ? Math.ceil((need + left) / rate) : null, req = (need + left) / Math.max(1, p.goalMonths);
  const start = (st.txs.at(-1)?.date || '2026-01').slice(0, 7), when = n => { let m = start; for (let i = 0; i < n; i++) m = M.nextMonth(m); return mName(m); };
  if (!rate) return `<p><b>There is no safe amount to save yet.</b> In at least a quarter of these months, spending took all your income. Try the cut-back sliders to see what would change that.</p>`;
  return `<p class="mid">${money(rate)} <small>a month${cuts ? `, of which ${money(cuts)} from cutting back` : ''}</small></p><ol class="steps"><li><b>Emergency fund: ${money(fund)}</b><br>${p.months} months of essential spending (${money(k.essential)} a month). ${need ? `Full in ${pl(t1, 'month')}, around ${h(when(t1))}.` : 'Already full.'}</li>${p.goal > 0 ? `<li><b>${h(p.goalName || 'Goal')}: ${money(p.goal)}</b><br>${left + need ? `Reached in ${pl(t2, 'month')}, around ${h(when(t2))}. ` : 'Already covered. '}${left + need ? (t2 <= p.goalMonths ? `That is within your ${p.goalMonths} months.` : `Your deadline of ${p.goalMonths} months needs ${money(req)} a month, ${money(req - rate)} more than this plan.`) : ''}</li>` : ''}<li><b>After that</b><br>The full ${money(rate)} a month is free for longer-term saving.</li></ol><p class="hint">Interest, inflation and pay changes are not included. This is arithmetic on past months, not financial advice.</p>`;
}
const flex = () => { const m = inRange().filter(x => x.complete); return S.categories.filter(c => c.type === 'flexible').map(c => ({ c, avg: -M.mean(m.map(x => x.cats[c.id] || 0)) })).filter(x => x.avg > 0).sort((a, b) => b.avg - a.avg).slice(0, 6); };
function savings() {
  const ms = inRange().filter(m => m.complete), k = M.capacity(ms), p = S.plan, safe = Math.max(0, k.cautious), unk = M.mean(ms.map(m => m.unknown));
  if (!ms.length) return `<div class="card"><p>This needs at least one complete month of statements.</p></div>`;
  const num = (f, l, step = 1, max = '') => `<label>${l}<input type="number" min="0" ${max && `max="${max}"`} step="${step}" value="${['saved', 'goal', 'cushion'].includes(f) ? p[f] / 100 : p[f]}" data-plan="${f}"></label>`;
  return `<section class="hero"><div><p class="lab">Safe amount to save each month</p><p class="big">${money(safe)}</p><p class="sub">You had at least this much left in about three out of four months. You currently move ${money(k.saved)} a month to savings${safe > k.saved + 1000 ? `, so there is room for about ${money(safe - k.saved)} more` : k.saved > safe + 1000 ? ', which is more than the safe amount' : ''}.</p></div>
  <dl><div><dt>Average month</dt><dd>${money(k.avg)}</dd></div><div><dt>Leanest month</dt><dd>${money(k.low)}</dd></div><div><dt>Months overspent</dt><dd>${k.short} of ${k.n}</dd></div></dl></section>
  ${ms.length < 12 ? `<p class="note">Based on ${pl(ms.length, 'month')}. Yearly bills may be missing, so the real figure could be lower.</p>` : ''}${unk > 1000 ? `<p class="note">${money(unk)} a month is uncategorised, so essential spending may be understated.</p>` : ''}
  ${moverCard()}<section class="card"><header><h2>Money left over, month by month</h2><p class="legend"><i class="kr"></i>Safe amount, ${money(safe)}</p></header>${netChart(ms, safe)}</section>${cumCard()}
  <div class="two"><section class="card"><h2>What if you cut back?</h2><p class="hint">Average monthly spending in your largest flexible categories.</p>${flex().map(({ c, avg }) => { const v = p.cuts[c.id] || 0; return `<label class="cut"><span>${h(c.name)} <small>${money(avg)}</small></span><input type="range" min="0" max="60" step="5" value="${v}" data-cut="${h(c.id)}"><output>${v ? '-' + money(avg * v / 100) : 'No cut'}</output></label>`; }).join('') || '<p>No flexible spending found.</p>'}
  <h2 class="gap">Your goals</h2><div class="form">${num('months', 'Emergency fund, months of essentials', 1, 24)}${num('cushion', 'Lowest balance you accept', 50)}${num('saved', 'Already saved', 100)}<label>Goal<input value="${h(p.goalName)}" placeholder="For example, a car" data-plan="goalName"></label>${num('goal', 'Goal amount', 100)}${num('goalMonths', 'Months to reach it', 1, 600)}</div>${st.bal.last ? `<p class="hint">Your account held ${money(st.bal.at(st.txs.at(-1).date))} on ${h(dShort(st.txs.at(-1).date))}. Any part of it you do not need for daily spending also counts as already saved.</p>` : ''}</section>
  <section class="card"><h2>Your plan</h2><div id="plan">${planOut()}</div></section></div>`;
}
const cumCard = () => { const c = cumulative(); return c.length > 1 && c.some(x => x.v) ? `<section class="card"><header><h2>Total moved to savings</h2><p class="hint">${money(c.at(-1).v)} since ${h(mName(st.months[0].month))}</p></header>${lineChart('cum', c, 'Cumulative savings')}<p class="hint">Money paid in, minus withdrawals. Investment gains and losses are not included.</p></section>` : ''; };
const HOW = { pair: 'matched between your accounts', you: 'your correction', one: 'you, this one only', rule: 'keyword', ai: 'AI' };
function txList() {
  const q = P.norm(st.q), ms = new Set(inRange().map(m => m.month)), l = st.txs.filter(t => ms.has(t.date.slice(0, 7)) && (!st.month || t.date.startsWith(st.month)) && (!st.cat || t.cat === st.cat) && (!q || P.norm(t.desc).includes(q))).reverse();
  return `<p class="hint">${pl(l.length, 'transaction')}, total ${money(M.sum(l.map(t => t.cents)), 2)}</p><div class="scroll"><table class="tx"><tr><th>Date<th>Description<th>Category<th class="n">Amount</tr>${l.slice(0, st.shown).map(t => `<tr><td class="nw">${h(dShort(t.date))}<td>${h(t.desc)}<td><select data-tx="${h(t.id)}" aria-label="Category">${options(t.cat)}<option value="+">New category…</option></select><small>${HOW[t.how] || ''}</small><td class="n${t.cents > 0 ? ' in' : ''}">${t.cents > 0 ? '+' : ''}${money(t.cents, 2)}</tr>`).join('')}</table></div>${l.length > st.shown ? '<button data-act="more">Show more</button>' : ''}`;
}
const txView = () => `<section class="card"><div class="filters"><input type="search" placeholder="Search description" value="${h(st.q)}" data-in="q" aria-label="Search"><select data-in="cat" aria-label="Category filter">${options(st.cat, `<option value="">All categories</option>`)}</select><select data-in="month" aria-label="Month"><option value="">All months</option>${inRange().map(m => `<option value="${m.month}" ${st.month === m.month ? 'selected' : ''}>${h(mName(m.month))}</option>`).reverse().join('')}</select></div><p class="hint">Change a category and every transaction from that merchant follows, now and in future statements.</p><div id="list">${txList()}</div></section>`;
function unknowns() { const m = new Map(); for (const t of st.txs) if (t.cat === 'none' && t.key !== 'unknown') { const id = M.memoryKey(t), x = m.get(id) ?? { key: t.key, dir: t.cents < 0 ? 'out' : 'in', n: 0, personal: false }; x.n++; x.personal ||= M.looksPersonal(t.desc); m.set(id, x); } return [...m.values()].sort((a, b) => b.n - a.n); }
function catsView() {
  const u = unknowns(), learned = Object.entries(S.learned), count = {}; st.txs.forEach(t => count[t.cat] = (count[t.cat] || 0) + 1);
  return `<section class="card"><header><h2>Categories</h2><button data-act="addcat">Add category</button></header><p class="hint">Keywords are matched as whole words in the description. Essential spending sets your emergency fund. Ignored is for moves between your own accounts.</p><div class="scroll"><table class="cats"><tr><th>Name<th>Type<th>Keywords, separated by commas<th class="n">Used<th></tr>${S.categories.map(c => `<tr><td><input value="${h(c.name)}" data-cat="${h(c.id)}" data-f="name" aria-label="Name"><td><select data-cat="${h(c.id)}" data-f="type" aria-label="Type">${Object.entries(M.TYPES).map(([k, v]) => `<option value="${k}" ${k === c.type ? 'selected' : ''}>${v}</option>`).join('')}</select><td><input class="kw" value="${h(c.keywords.join(', '))}" data-cat="${h(c.id)}" data-f="keywords" aria-label="Keywords"><td class="n">${count[c.id] || 0}<td><button class="link" data-act="delcat" data-v="${h(c.id)}">Delete</button></tr>`).join('')}</table></div></section>
  <section class="card"><h2>Ask Claude about the rest</h2>${u.length ? `<p>${pl(u.length, 'merchant')} matched no rule or correction. Claude can suggest a category for each. Only the ticked text below, the direction (in or out) and your category names are sent to Anthropic. Amounts, dates and balances are not.</p><div class="pick">${u.map(x => `<label><input type="checkbox" value="${h(x.key)}" data-dir="${x.dir}" ${x.personal ? '' : 'checked'}>${h(x.key)} <small>${x.dir}, ${x.n}×${x.personal ? ', may be a person' : ''}</small></label>`).join('')}</div><div class="filters"><input type="password" autocomplete="off" placeholder="Anthropic API key" value="${h(st.apiKey)}" data-in="key" aria-label="Anthropic API key"><select data-in="model" aria-label="Model">${MODELS.map(([a, b]) => `<option value="${a}" ${a === st.model ? 'selected' : ''}>${b}</option>`).join('')}</select><button class="primary" data-act="ai">Send ticked merchants</button></div><p class="hint">${h(st.aiMsg) || 'The key is kept only until you close or reload this page. Usage is billed to your API account.'}</p>` : `<p>${h(st.aiMsg)} Every transaction has a category.</p>`}</section>
  <section class="card"><header><h2>What it has learned from you</h2></header>${learned.length || Object.keys(S.overrides).length ? `<div class="chips">${learned.slice(0, st.allLearned ? 1e6 : 40).map(([k, v]) => `<span>${h(M.memoryLabel(k))} → ${h(catOf(v).name)} <button data-act="forget" data-v="${h(k)}" aria-label="Forget ${h(k)}">×</button></span>`).join('')}</div>${learned.length > 40 && !st.allLearned ? `<button data-act="alllearned">Show all ${learned.length}</button>` : ''}${Object.keys(S.overrides).length ? `<p class="hint">${pl(Object.keys(S.overrides).length, 'single correction')}. <button class="link" data-act="clearone">Clear them</button></p>` : ''}` : '<p>Nothing yet. Correct a category in Transactions and it will appear here.</p>'}
  <h2 class="gap">Keep these settings</h2><p class="hint">${st.synced ? `Saved in this browser and in ${SETTINGS_FILE} in your statements folder.` : 'Saved in this browser only. Clearing browser data would erase them.'}</p><div class="row">${st.handle && !st.demo && !st.synced ? '<button class="primary" data-act="sync">Also save in my folder</button>' : ''}<button data-act="export">Download settings</button><label class="btn">Load settings<input type="file" accept=".json" hidden data-in="settings"></label><label class="inline">Currency <select data-in="currency">${[...new Set([S.currency, 'GBP', 'EUR', 'USD', 'CHF', 'CAD', 'AUD', 'SEK', 'NOK', 'DKK', 'PLN'])].map(c => `<option ${c === S.currency ? 'selected' : ''}>${c}</option>`).join('')}</select></label></div></section>`;
}
const BADGE = { ok: ['✓', 'Checked'], unchecked: ['?', 'Not checkable'], mismatch: ['!', 'Does not add up'], error: ['!', 'Not read'], 'needs-columns': ['!', 'Choose columns'] };
function filesView() {
  return `<section class="card"><header><h2>Statements in ${h(st.dir)}</h2><div class="row">${pickers('')}</div></header>${st.bal.gaps.map(g => `<p class="note">Balances do not connect between ${h(dShort(g.after))} and ${h(g.before ? dShort(g.before) : 'the end')}: ${money(Math.abs(g.diff), 2)} is unexplained. Look for a missing statement or one that is switched off.</p>`).join('')}<div class="scroll"><table class="files"><tr><th>Use<th>File<th>Account<th>Period<th class="n">Rows<th>Check<th></tr>${st.files.map((f, i) => { const d = f.txs.map(t => t.date).sort(), dup = st.dup?.get(f.id) || 0; return `<tr><td><input type="checkbox" data-use="${i}" ${f.use ? 'checked' : ''} ${f.txs.length ? '' : 'disabled'} aria-label="Use ${h(f.name)}"><td>${h(f.name)}<td><select data-acc="${i}" aria-label="Account for ${h(f.name)}">${[...new Set([MAIN, 'Revolut', ...st.files.map(x => x.account)])].map(a => `<option ${a === f.account ? 'selected' : ''}>${h(a)}</option>`).join('')}<option value="+">New account…</option></select><td>${d.length ? `${h(dShort(d[0]))} to ${h(dShort(d.at(-1)))}` : ''}<td class="n">${f.txs.length}<td><b class="b-${f.status}">${BADGE[f.status].join(' ')}</b><br><small>${h([f.note, f.diff ? `Difference: ${money(f.diff, 2)}.` : '', dup ? `${pl(dup, 'row')} already in another file, counted once.` : '', st.shift?.get(f.id) ? `Its dates were ${pl(Math.abs(st.shift.get(f.id)), 'day')} off another file for this account, so they were aligned.` : '', ...f.warnings].filter(Boolean).join(' '))}</small><td class="nw">${f.rows ? `<button class="link" data-act="cols" data-v="${i}">Columns</button> ` : ''}${f.fail ? '' : `<button class="link" data-act="mask" data-v="${i}">Shareable sample</button>`}</tr>`; }).join('')}</table></div><p class="hint">A statement is checked when its opening balance plus its transactions equals its closing balance. One that does not add up is left out until you tick it. Duplicates are only looked for within one account, so give every file of an account the same name.</p>${st.demo ? '' : `<label class="inline"><input type="checkbox" data-in="keep" ${kept() ? 'checked' : ''}> Keep a copy of these statements in this browser</label><p class="hint">Handy on an iPad, where files must otherwise be chosen each time. Anyone who can use this browser could open them.</p>`}</section>`;
}
function render() {
  $('#top').hidden = !st.files.length || !!st.busy; $('#demoFlag').hidden = !st.demo;
  if (st.busy) return void (app.innerHTML = `<p class="busy" role="status">${h(st.busy)}</p>`);
  if (!st.files.length) return void (app.innerHTML = start());
  $('#tabs').innerHTML = TABS.map(([k, v]) => `<button data-act="tab" data-v="${k}" ${st.tab === k ? 'aria-current="page"' : ''}>${v}</button>`).join('');
  const ys = [...new Set(st.months.map(m => m.month.slice(0, 4)))].reverse();
  $('#range').innerHTML = [['3', 'Last 3 months'], ['6', 'Last 6 months'], ['12', 'Last 12 months'], ['24', 'Last 24 months'], ...ys.map(y => ['y' + y, y]), ['all', 'Everything']].map(([k, v]) => `<option value="${k}" ${k === st.range ? 'selected' : ''}>${v}</option>`).join('');
  $('#range').hidden = st.tab === 'cats' || st.tab === 'files';
  app.innerHTML = !st.txs.length && ['overview', 'budget', 'savings', 'tx'].includes(st.tab) ? `${issues()}<div class="card"><p>No usable transactions yet. Open Statements to see what happened with each file.</p></div>` : { overview, budget: budgetView, savings, tx: txView, cats: catsView, files: filesView }[st.tab]();
}

// ---------- actions ----------
let toastTimer;
function toast(msg, label, fn) { const t = $('#toast'); t.innerHTML = `<span>${h(msg)}</span>${label ? `<button>${h(label)}</button>` : ''}`; t.hidden = false; if (label) $('button', t).onclick = () => { t.hidden = true; fn(); }; clearTimeout(toastTimer); toastTimer = setTimeout(() => t.hidden = true, label ? 12000 : 7000); }
const update = () => { save(); recompute(); render(); };
// iPad: the share sheet offers Save to Files; elsewhere, an ordinary download
async function download(name, text) {
  const f = new File([text], name, { type: name.endsWith('.json') ? 'application/json' : 'text/plain' });
  if (navigator.maxTouchPoints > 1 && navigator.canShare?.({ files: [f] })) try { return await navigator.share({ files: [f] }); } catch (e) { if (e.name === 'AbortError') return; }
  saveAs(name, text);
}
const saveAs = (name, text) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text])); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
function dialog(html) { const d = $('#dlg'); d.innerHTML = html; d.showModal(); return d; }
function newCategory() { const name = prompt('Name of the new category')?.trim(); if (!name) return null; const id = 'c' + Date.now().toString(36); S.categories.push({ id, name, type: 'flexible', keywords: [] }); return id; }
function correct(id, cat) {
  if (cat === '+' && !(cat = newCategory())) return render();
  const t = st.txs.find(x => x.id === id), k = M.memoryKey(t), before = S.learned[k]; delete S.overrides[id];
  const n = st.txs.filter(x => M.memoryKey(x) === k).length, one = () => { if (before) S.learned[k] = before; else delete S.learned[k]; if (cats.has(cat)) S.overrides[id] = cat; update(); };
  if (t.key === 'unknown') { if (cats.has(cat) || S.categories.some(c => c.id === cat)) S.overrides[id] = cat; update(); return toast('Saved for this transaction only, because its description is hidden.'); }
  if (cat === 'none') { delete S.learned[k]; delete S.ai[k]; update(); return toast(`Removed your correction for “${t.key}”. Keyword rules may still apply.`); }
  S.learned[k] = cat; update(); if (catOf(cat).id !== st.txs.find(x => x.id === id)?.cat) { S.overrides[id] = cat; update(); }
  toast(`${n > 1 ? `All ${n} transactions from` : 'Saved for'} “${M.memoryLabel(k)}”: ${catOf(cat).name}.`, n > 1 ? 'Only this one' : '', one);
}
function columns(i) {
  const f = st.files[i], m = f.map, head = f.rows[Math.max(0, m.header)], opt = v => `<option value="-1">None</option>` + head.map((c, j) => `<option value="${j}" ${j === v ? 'selected' : ''}>${h(c || 'Column ' + (j + 1))}</option>`).join('');
  const d = dialog(`<h2>Columns in ${h(f.name)}</h2><p class="hint">First rows of the file:</p><div class="scroll"><table>${f.rows.slice(0, Math.max(0, m.header) + 4).map((r, j) => `<tr><td>${j + 1}${r.map(c => `<td>${h(c)}`).join('')}</tr>`).join('')}</table></div><form method="dialog" class="form"><label>Headings are on line (0 if none)<input type="number" name="header" min="0" value="${m.header + 1}"></label>${[['date', 'Date'], ['d0', 'Description'], ['amount', 'Amount (one signed column)'], ['debit', 'Money out'], ['credit', 'Money in'], ['balance', 'Balance']].map(([k, l]) => `<label>${l}<select name="${k}">${opt(k === 'd0' ? m.desc[0] ?? -1 : m[k])}</select></label>`).join('')}<label class="inline"><input type="checkbox" name="flip" ${m.flip ? 'checked' : ''}> Positive amounts are money out</label><div class="row"><button class="primary" value="ok">Use these columns</button><button value="">Cancel</button></div></form>`);
  d.onclose = () => { if (d.returnValue !== 'ok') return; const v = Object.fromEntries(new FormData($('form', d))), sig = P.csvSignature(f.rows, P.guessCsvMap(f.rows)); const keep = m.desc.length > 1 && +v.d0 === m.desc[0]; S.csvMaps[sig] = { header: +v.header - 1, date: +v.date, desc: keep ? m.desc : +v.d0 >= 0 ? [+v.d0] : [], amount: +v.amount, debit: +v.debit, credit: +v.credit, balance: +v.balance, flip: !!v.flip }; save(); reparse(); render(); };
}
function mask(i) {
  const f = st.files[i], text = f.kind === 'pdf' ? P.maskPdf(f.lines) : P.maskCsv(f.text);
  const d = dialog(`<h2>Shareable sample</h2><p>Every digit is now 9 and every letter x, except column headings and month names. Read it through before you share it: this is the exact text.</p><textarea readonly rows="16" spellcheck="false">${h(text)}</textarea><div class="row"><button class="primary" data-x="copy">Copy</button><button data-x="save">Download</button><button data-x="close">Close</button></div>`); d.onclose = null;
  d.onclick = async e => { const x = e.target.dataset?.x; if (x === 'copy') { const a = $('textarea', d); a.select(); try { await navigator.clipboard.writeText(text); } catch { document.execCommand('copy'); } e.target.textContent = 'Copied'; } if (x === 'save') download(`sample-${f.kind}.txt`, text); if (x === 'close') { d.onclick = null; d.close(); } };
}
async function runAi() {
  if (!st.apiKey) return toast('Enter an Anthropic API key first.');
  const items = [...document.querySelectorAll('.pick input:checked')].map(x => ({ key: x.value, dir: x.dataset.dir })); if (!items.length) return toast('Tick at least one merchant.');
  const b = $('[data-act=ai]'); b.disabled = true; b.textContent = 'Asking…';
  try { const r = await classify({ apiKey: st.apiKey, model: st.model, items, categories: S.categories, onProgress: n => b.textContent = `${n} of ${items.length}` }); Object.assign(S.ai, r); const n = Object.keys(r).length; st.aiMsg = `Claude placed ${n} of ${items.length} merchants. Check them in Transactions.`; update(); }
  catch (e) { st.aiMsg = e.status === 401 ? 'Anthropic rejected that API key.' : e.status === 429 ? 'Rate or spending limit reached. Try again later.' : 'That did not work: ' + e.message; render(); }
}
const ACT = {
  folder: () => openFolder(), reopen: () => openFolder(st.saved),
  demo: () => loadFiles(DEMO.map(d => new File([Uint8Array.from(atob(d.b64), c => c.charCodeAt(0))], d.name)), 'made-up statements', true),
  close: () => { Object.assign(st, { files: [], txs: [], handle: null, synced: false, demo: false, tab: 'overview', month: null, bmonth: null, cat: '', q: '' }); render(); },
  tab: v => { st.tab = v; st.shown = 100; if (v !== 'tx') { st.cat = ''; st.q = ''; } render(); scrollTo(0, 0); },
  go: v => { if (v === 'sort') { st.tab = 'tx'; st.cat = 'none'; st.month = null; st.range = 'all'; } else st.tab = v; render(); scrollTo(0, 0); },
  month: v => { st.month = st.month === v || !v ? null : v; const y = scrollY; render(); scrollTo(0, y); }, cat: (v, b) => { st.tab = 'tx'; st.cat = v; if (b?.dataset.m) { st.month = b.dataset.m; if (!inRange().some(x => x.month === st.month)) st.range = 'all'; } render(); scrollTo(0, 0); },
  more: () => { st.shown += 200; $('#list').innerHTML = txList(); },
  kept: () => openKept().catch(e => toast('Could not open them: ' + e.message)), allmovers: () => { st.allMovers = true; render(); }, alllearned: () => { st.allLearned = true; render(); },
  fillbudget: () => { const f = inRange().filter(x => x.complete); for (const c of S.categories) if (c.type !== 'ignore' && !c.budget) c.budget = Math.max(0, Math.round(M.mean(f.map(x => spent(x, c))) / 1000) * 1000); save(); render(); },
  addcat: () => { if (newCategory()) update(); }, delcat: v => { if (!confirm(`Delete “${catOf(v).name}”? Its transactions become uncategorised unless another rule fits.`)) return; S.categories = S.categories.filter(c => c.id !== v); for (const k of ['learned', 'overrides', 'ai']) for (const [a, b] of Object.entries(S[k])) if (b === v) delete S[k][a]; update(); },
  forget: v => { delete S.learned[v]; update(); }, clearone: () => { S.overrides = {}; update(); }, export: () => download(SETTINGS_FILE, JSON.stringify(S, null, 1)),
  sync: async () => { try { if (await st.handle.requestPermission({ mode: 'readwrite' }) !== 'granted') return; S.updatedAt ??= new Date().toISOString(); await writeSettings(); st.synced = true; render(); } catch (e) { toast('Could not write to the folder: ' + e.message); } },
  cols: v => columns(+v), mask: v => mask(+v), ai: runAi,
};
document.addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (b) ACT[b.dataset.act](b.dataset.v, b); });
document.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('g[data-act],tr[data-act]')) { e.preventDefault(); ACT[e.target.dataset.act](e.target.dataset.v); } });
document.addEventListener('input', e => {
  const d = e.target.dataset;
  if (d.in === 'q') { st.q = e.target.value; st.shown = 100; $('#list').innerHTML = txList(); }
  if (d.in === 'key') st.apiKey = e.target.value.trim();
  if (d.cut) { S.plan.cuts[d.cut] = +e.target.value; const x = flex().find(f => f.c.id === d.cut); e.target.nextElementSibling.textContent = +e.target.value ? '-' + money(x.avg * e.target.value / 100) : 'No cut'; save(); $('#plan').innerHTML = planOut(); }
  if (d.plan) { const v = e.target.value; S.plan[d.plan] = d.plan === 'goalName' ? v : Math.max(0, +v || 0) * (['saved', 'goal', 'cushion'].includes(d.plan) ? 100 : 1); save(); $('#plan').innerHTML = planOut(); }
});
document.addEventListener('change', async e => {
  const t = e.target, d = t.dataset;
  if (d.in === 'files' && t.files.length) { const l = [...t.files]; st.handle = null; loadFiles(l, l[0].webkitRelativePath?.split('/')[0] || 'your files'); }
  if (d.in === 'settings' && t.files[0]) try { S = merge(JSON.parse(await t.files[0].text())); save(); reparse(); render(); toast('Settings loaded.'); } catch (x) { toast('Could not load that file: ' + x.message); }
  if (d.in === 'cat') { st.cat = t.value; $('#list').innerHTML = txList(); } if (d.in === 'month') { st.month = t.value || null; $('#list').innerHTML = txList(); }
  if (d.in === 'bmonth') { st.bmonth = t.value; render(); }
  if (d.budget) { catOf(d.budget).budget = Math.round(Math.max(0, +t.value || 0) * 100); save(); const y = scrollY; render(); scrollTo(0, y); }
  if (d.split) { S.split[d.split] = Math.min(100, Math.max(0, +t.value || 0)); save(); const y = scrollY; render(); scrollTo(0, y); }
  if (d.acc) { const f = st.files[d.acc], v = t.value === '+' ? prompt('Name of the account')?.trim() : t.value; if (v) { S.accounts[f.name] = v; f.account = v; update(); } else render(); }
  if (d.in === 'keep') { try { localStorage.setItem('finance-keep', t.checked ? '1' : '0'); } catch { } if (t.checked) keepFiles(); else { st.hasKept = false; idb('readwrite', s => s.delete('files')).catch(() => { }); } }
  if (d.in === 'model') st.model = t.value; if (d.in === 'currency') { S.currency = t.value; update(); }
  if (t.id === 'range') { st.range = t.value; st.month = null; render(); }
  if (d.tx) correct(d.tx, t.value);
  if (d.use) { const f = st.files[d.use]; f.use = t.checked; S.included[f.name] = t.checked; update(); }
  if (d.cat) { const c = catOf(d.cat), v = t.value; if (d.f === 'keywords') c.keywords = v.split(',').map(s => s.trim()).filter(Boolean); else if (v.trim()) c[d.f] = v.trim(); save(); recompute(); if (d.f !== 'keywords') return; const n = {}; st.txs.forEach(x => n[x.cat] = (n[x.cat] || 0) + 1); document.querySelectorAll('.cats [data-act=delcat]').forEach(b => b.closest('tr').children[3].textContent = n[b.dataset.v] || 0); }
});
const tip = $('#tip');
function showTip(html, x, y) { tip.innerHTML = html; tip.hidden = false; const r = tip.getBoundingClientRect(); tip.style.left = Math.max(8, Math.min(innerWidth - r.width - 8, x + 14)) + 'px'; tip.style.top = Math.max(8, y - r.height - 10) + 'px'; }
document.addEventListener('pointermove', e => {
  const g = e.target.closest?.('[data-tip]'); if (g) return showTip(g.dataset.tip, e.clientX, e.clientY);
  if (e.target.classList?.contains('linehit')) { const svg = e.target.closest('svg'), r = svg.getBoundingClientRect(), p = lines[svg.dataset.line], w = W(), x = (e.clientX - r.left) * w / r.width, d0 = P.dayNum(p[0].d), day = d0 + (x - 66) / (w - 76) * (P.dayNum(p.at(-1).d) - d0), q = p.findLast(k => P.dayNum(k.d) <= day) ?? p[0], c = $('.cross', svg); c.removeAttribute('hidden'); c.setAttribute('x1', x); c.setAttribute('x2', x); return showTip(`<b>${h(dShort(q.d))}</b><br>${money(q.v, 2)}`, e.clientX, e.clientY); }
  tip.hidden = true; document.querySelectorAll('.cross').forEach(c => c.setAttribute('hidden', ''));
});
document.addEventListener('focusin', e => { if (e.target.matches('g[data-tip]')) { const r = e.target.getBoundingClientRect(); showTip(e.target.dataset.tip, r.left, r.top + 60); } else tip.hidden = true; });
let rw = innerWidth; addEventListener('resize', () => { if (innerWidth !== rw && ['overview', 'savings'].includes(st.tab)) { rw = innerWidth; render(); } });
render();
if (kept()) idb('readonly', s => s.count('files')).then(n => { if (n && !st.files.length && !st.busy) { st.hasKept = true; render(); } }).catch(() => { });
if ('serviceWorker' in navigator && document.querySelector('link[rel=manifest]')) navigator.serviceWorker.register('sw.js').catch(() => { });
if (canPick) idb('readonly', s => s.get('dir')).then(x => { if (x && !st.files.length && !st.busy) { st.saved = x; render(); } }).catch(() => { });
