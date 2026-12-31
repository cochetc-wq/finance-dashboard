import * as P from './parse.js';
import * as M from './model.js';
import { pdfLines } from './pdf.js';
import { classify, MODELS } from './ai.js';

const $ = (s, r = document) => r.querySelector(s), app = $('#app');
const h = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const DEMO = JSON.parse($('#demo').textContent), SETTINGS_FILE = 'finance-settings.json';
const st = { tab: 'wealth', range: '12', month: null, files: [], txs: [], demo: false, q: '', cat: '', shown: 100, busy: '', dir: null, handle: null, synced: false, apiKey: '', efforts: new Set(), model: MODELS[0][0], aiMsg: '' };
let S = M.newSettings();

// ---------- settings ----------
const storeKey = () => st.demo ? 'finance-demo' : 'finance-settings';
function loadLocal() { try { const j = JSON.parse(localStorage.getItem(storeKey())); S = j ? merge(j) : M.newSettings(); } catch { S = M.newSettings(); } }
function merge(j) { const n = M.newSettings(); if (!j || !Array.isArray(j.categories) || !j.categories.every(c => c && typeof c.id === 'string' && Array.isArray(c.keywords) && c.type in M.TYPES)) throw new Error('Ce n’est pas un fichier de réglages de cette application.'); for (const c of j.categories) if (M.OLD_NAMES[c.id] === c.name) c.name = n.categories.find(x => x.id === c.id).name; // renamed when the app became French
  for (const f in j.accounts) if (j.accounts[f] === 'Main account') j.accounts[f] = MAIN;
  return { ...n, ...j, plan: { ...n.plan, ...j.plan }, split: { ...n.split, ...j.split }, wealth: { ...n.wealth, ...j.wealth }, goals: j.goals ?? (j.plan?.goal > 0 ? [{ id: 'g0', name: j.plan.goalName || 'Objectif', target: j.plan.goal, have: 0, by: M.addMonths((j.updatedAt || new Date().toISOString()).slice(0, 7), j.plan.goalMonths || 24), cur: j.currency }] : []), rates: { ...j.rates } }; } // the single goal of older versions joins the list
let saveTimer;
function save() {
  S.updatedAt = new Date().toISOString();
  try { localStorage.setItem(storeKey(), JSON.stringify(S)); } catch { toast('Ce navigateur a refusé d’enregistrer vos réglages. Téléchargez-les depuis l’onglet Réglages avant de fermer.'); }
  if (st.synced) { clearTimeout(saveTimer); saveTimer = setTimeout(() => writeSettings().catch(() => { st.synced = false; toast('Impossible de mettre à jour le fichier de réglages dans votre dossier. Vos modifications restent enregistrées dans ce navigateur.'); }), 600); }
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
  } catch (e) { if (e.name !== 'AbortError') { st.busy = ''; render(); toast('Impossible d’ouvrir ce dossier : ' + e.message); } }
}
// sample budgets and a goal, so every tab of the demo has something to show
function demoSettings() {
  const b = { salary: 3080, housing: 980, utilities: 140, groceries: 300, transport: 80, health: 10, insurance: 40, taxfees: 35, eatingout: 130, shopping: 90, subs: 50, leisure: 40, travel: 70, cash: 20, savings: 200 };
  for (const c of S.categories) if (b[c.id]) c.budget = b[c.id] * 100;
  Object.assign(S.plan, { cushion: 50000, saved: 350000, bills: [{ id: 'd1', key: 'safehaven insurance annual premium', name: 'Assurance annuelle', amount: 46800, months: [3] }, { id: 'd2', key: 'local tax office', name: 'Impôts locaux', amount: 38900, months: [10] }] });
  S.goals = [{ id: 'g1', name: 'Voyage au Japon', target: 400000, have: 120000, by: '2028-06', cur: 'GBP' }, { id: 'g2', name: 'Apport immobilier', target: 3000000, have: 500000, by: '2031-12', cur: 'GBP' }];
  const items = [['w1', 'Livret', 'cash', 290000, 5000], ['w2', 'ISA actions', 'invest', 520000, 14500], ['w3', 'Plan de retraite', 'locked', 1840000, 21000], ['w4', 'Prêt étudiant', 'debt', 240000, -5000]], ms = M.monthsBetween('2025-11', '2026-11');
  S.wealth = { account: true, items: items.map(([id, name, kind]) => ({ id, name, kind })), values: Object.fromEntries(items.map(([id, , kind, v, up]) => [id, Object.fromEntries(ms.map((m, i) => [m, v + up * i + (kind === 'invest' || kind === 'locked' ? [0, 9000, -6000, 4000, -15000, 2000, 11000][i % 7] : 0)]))])) };
}
// a settings file with another list of categories joins what was already corrected here, instead of being dropped or erasing it
function adopt(j) {
  const before = S, n = Object.keys(j.learned).length; S = S.updatedAt && !M.sameList(S, j) ? M.combine(S, j) : j; save();
  toast(`Réglages chargés : ${pl(n, 'commerçant')} déjà ${n < 2 ? 'connu' : 'connus'}.`, 'Annuler', () => { S = before; save(); if (st.files.length) reparse(); render(); });
}
async function loadFiles(list, name, demo = false) {
  const files = list.filter(f => /\.(csv|pdf)$/i.test(f.name)), conf = list.find(f => f.name === SETTINGS_FILE);
  if (!files.length) return toast('Aucun fichier CSV ou PDF trouvé à cet endroit.');
  st.demo = demo; st.synced = false; st.month = null; st.bmonth = null; st.dir = name; loadLocal(); if (demo && !S.updatedAt) demoSettings();
  if (conf && !demo) try { const j = merge(JSON.parse(await conf.text())); if (S.updatedAt && !st.handle && !M.sameList(S, j)) adopt(j); else if (!S.updatedAt || (j.updatedAt || '') > S.updatedAt) { S = j; localStorage.setItem(storeKey(), JSON.stringify(S)); } else if (!st.handle) toast('Vos réglages actuels sont plus récents que ceux du fichier : ils sont conservés.'); } catch { toast('Le fichier de réglages de ce dossier est illisible. Il a été ignoré.'); }
  const before = !demo && kept() && !st.handle ? st.files.length ? st.files : await idb('readonly', s => s.get('files')).catch(() => null) ?? [] : [];
  st.files = []; let i = 0;
  for (const f of files) {
    st.busy = `Lecture ${++i} sur ${files.length} : ${f.name}`; render();
    const kind = /pdf$/i.test(f.name) ? 'pdf' : 'csv', o = { id: `${f.webkitRelativePath || f.name}#${i}`, name: f.name, kind };
    try { const b = await f.arrayBuffer(); if (kind === 'pdf') { o.lines = await pdfLines(b); } else { o.text = P.decodeText(b); o.rows = P.csvRows(o.text); } }
    catch (e) { o.fail = e.name === 'PasswordException' ? 'Ce PDF est protégé par un mot de passe. Enregistrez une copie sans mot de passe (Aperçu, Fichier, Exporter) et utilisez-la.' : 'Impossible d’ouvrir ce fichier : ' + e.message; }
    st.files.push(o);
  }
  const names = new Set(st.files.map(f => f.name)); st.files.push(...before.filter(f => !names.has(f.name)).map((f, n) => ({ ...f, id: `kept-${f.name}#${n}` })));
  await keepFiles();
  st.busy = ''; if (st.tab === 'start') st.tab = 'wealth'; reparse(); render();
}
// optional copy of the statements inside this browser, so an iPad does not have to pick them every time
const kept = () => { try { return localStorage.getItem('finance-keep') === '1'; } catch { return false; } };
const keepFiles = () => kept() && !st.demo ? idb('readwrite', s => s.put(st.files.map(({ name, kind, lines, text, rows, fail }) => ({ name, kind, lines, text, rows, fail })), 'files')).catch(() => toast('Ce navigateur n’a pas pu garder une copie des relevés.')) : null;
async function openKept() { const l = await idb('readonly', s => s.get('files')); st.demo = false; st.handle = null; st.dir = 'cet appareil'; loadLocal(); st.files = l.map((f, i) => ({ ...f, id: `kept-${f.name}#${i}` })); reparse(); render(); }
const MAIN = 'Principal';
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
  st.dup = m.dup; st.shift = m.shift; st.txs = m.txs.map(t => ({ ...t, ...cat(t), odd: !!S.exceptional[t.id] })); const due = M.billPayments(st.txs, S.plan.bills); st.txs.forEach(t => t.due = due.get(t.id)); st.bal = P.balanceCheck(used, st.txs, m.shift); st.months = M.byMonth(st.txs, catOf);
}
const inRange = () => { const m = st.months; return st.range === 'all' ? m : st.range.startsWith('y') ? m.filter(x => x.month.startsWith(st.range.slice(1))) : m.slice(-+st.range); };

// ---------- formatting ----------
const loc = 'fr-FR', money = (c, d = 0) => new Intl.NumberFormat(loc, { style: 'currency', currency: S.currency, currencyDisplay: 'narrowSymbol', minimumFractionDigits: d, maximumFractionDigits: d }).format((Math.round(c) || 0) / 100);
const mName = (m, o = { month: 'long', year: 'numeric' }) => new Date(m + '-15').toLocaleDateString(loc, o), mShort = m => mName(m, { month: 'short' });
const dShort = d => new Date(d + 'T12:00').toLocaleDateString(loc, { day: 'numeric', month: 'short', year: 'numeric' }).replace(/^1 /, '1er ');
const nice = v => { const p = 10 ** Math.floor(Math.log10(v || 1)); return [1, 2, 2.5, 5, 10].map(k => k * p).find(k => k >= v); };
const pct = x => Math.round(x * 100) + ' %', pl = (n, w) => `${new Intl.NumberFormat(loc).format(n)} ${n < 2 ? w : w.split(' ').map(x => /[sx]$/.test(x) ? x : x + 's').join(' ')}`;

// ---------- charts ----------
const W = () => Math.max(300, Math.min(1080, app.clientWidth - 48) - 48);
function axis(lo, hi, H, top) { const step = nice((hi - lo) / 4 / 100) * 100 || 100, a = Math.floor(lo / step) * step, b = Math.ceil(hi / step) * step || step, y = v => top + (b - v) / (b - a) * (H - top - 26); const t = []; for (let v = a; v <= b + 1; v += step) t.push(v); return { y, t }; }
const grid = (ax, w) => ax.t.map(v => `<line x1="62" x2="${w}" y1="${ax.y(v)}" y2="${ax.y(v)}" class="${v ? 'grid' : 'base'}"/><text x="54" y="${ax.y(v) + 4}" text-anchor="end">${h(money(v))}</text>`).join('');
const bar = (x, y0, y1, w, cls) => { const up = y1 <= y0, H = Math.abs(y1 - y0), r = Math.min(4, w / 2, H), s = up ? -1 : 1; return H < .5 ? '' : `<path class="${cls}" d="M${x},${y0}V${y1 - s * r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 - s * r}V${y0}Z"/>`; };
function xLabels(ms, x, bw) { const every = Math.ceil(34 / bw); return ms.map((m, i) => i % every ? '' : `<text x="${x(i) + bw / 2}" y="ZZ" text-anchor="middle">${h(mShort(m.month))}</text>${m.month.endsWith('-01') || !i ? `<text x="${x(i) + bw / 2}" y="YY" text-anchor="middle" class="yr">${m.month.slice(0, 4)}</text>` : ''}`).join(''); }
// spending with the money moved to savings on top, 2px apart
const stack = (x, ax, low, high, w) => { const y0 = ax.y(0), y1 = ax.y(low), y2 = ax.y(low + high); return high <= 0 || low <= 0 || y1 - y2 < 3 ? bar(x, y0, y1, w, 's2') : `<rect x="${x}" y="${y1}" width="${w}" height="${y0 - y1}" class="s2"/>${bar(x, y1 - 2, y2, w, 's3')}`; };
function monthChart(ms) {
  const w = W(), H = 250, ax = axis(Math.min(0, ...ms.map(m => m.spending)), Math.max(1, ...ms.flatMap(m => [m.income, m.spending + Math.max(0, m.saved)])), H, 10), bw = (w - 66) / ms.length, x = i => 66 + i * bw, b = Math.min(24, (bw * .72 - 2) / 2);
  return `<svg viewBox="0 0 ${w} ${H + 14}" height="${H + 14}" role="img" aria-label="Revenus, dépenses et épargne par mois">${grid(ax, w)}${ms.map((m, i) => { const c = x(i) + bw / 2; return `<g class="col${st.month && st.month !== m.month ? ' dim' : ''}" data-act="month" data-v="${m.month}" tabindex="0" role="button" aria-label="${h(mName(m.month))}" data-tip="${h(`<b>${mName(m.month)}</b>${m.complete ? '' : ' (incomplet)'}<br>Revenus ${money(m.income)}<br>Dépenses ${money(m.spending)}<br>Épargne versée ${money(m.saved)}<br>Resté sur le compte ${money(m.net - m.saved)}`)}"><rect x="${x(i)}" y="0" width="${bw}" height="${H + 14}" class="hit"/>${bar(c - b - 1, ax.y(0), ax.y(m.income), b, 's1')}${stack(c + 1, ax, m.spending, m.saved, b)}</g>`; }).join('')}${xLabels(ms, x, bw).replaceAll('ZZ', H - 8).replaceAll('YY', H + 7)}</svg>`;
}
function netChart(ms, ref) {
  const w = W(), H = 210, v = ms.map(m => m.net), ax = axis(Math.min(0, ...v), Math.max(1, ...v), H, 10), bw = (w - 66) / ms.length, x = i => 66 + i * bw, b = Math.min(24, bw * .6);
  return `<svg viewBox="0 0 ${w} ${H + 14}" height="${H + 14}" role="img" aria-label="Excédent par mois">${grid(ax, w)}${ms.map((m, i) => `<g class="col" data-tip="${h(`<b>${mName(m.month)}</b><br>Excédent ${money(m.net)}<br>Versé en épargne ${money(m.saved)}`)}"><rect x="${x(i)}" y="0" width="${bw}" height="${H}" class="hit"/>${bar(x(i) + (bw - b) / 2, ax.y(0), ax.y(m.net), b, m.net < 0 ? 'neg' : 's1')}</g>`).join('')}<line x1="62" x2="${w}" y1="${ax.y(ref)}" y2="${ax.y(ref)}" class="ref"/>${xLabels(ms, x, bw).replaceAll('ZZ', H - 8).replaceAll('YY', H + 7)}</svg>`;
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
  const ms = M.monthsBetween(p[0].d.slice(0, 7), p.at(-1).d.slice(0, 7)).filter(m => m + '-01' >= p[0].d || m === p[0].d.slice(0, 7)), ev = Math.ceil(ms.length / (w / 64)), e = p.at(-1); let px = -99; const ticks = ms.map((m, i) => ({ m, x: Math.max(72, x(i ? m + '-01' : p[0].d)) })).filter((t, i) => i % ev === 0 && t.x - px >= 56 && (px = t.x));
  return `<svg viewBox="0 0 ${w} ${H}" height="${H}" role="img" aria-label="${h(label)}" data-line="${id}">${grid(ax, w)}<path d="${path}V${ax.y(0)}H${x(p[0].d)}Z" class="area"/><path d="${path}" class="line"/>${ref ? `<line x1="62" x2="${w}" y1="${ax.y(ref)}" y2="${ax.y(ref)}" class="ref"/>` : ''}<circle cx="${x(e.d)}" cy="${ax.y(e.v)}" r="4.5" class="dot"/>${ticks.map(t => `<text x="${t.x}" y="${H - 8}">${h(mName(t.m, { month: 'short', year: '2-digit' }))}</text>`).join('')}<line y1="12" y2="${H - 26}" class="cross" hidden/><rect x="62" y="0" width="${w - 62}" height="${H}" class="hit linehit"/></svg>`;
}

// ---------- views ----------
// Four tabs, each with its pages. The first page of a tab is the one it opens on.
const GROUPS = [['Patrimoine', [['wealth', 'Bilan']]], ['Objectifs', [['goals', 'Mes objectifs'], ['savings', 'Capacité d’épargne'], ['scenario', 'Sans primes']]], ['Dépenses', [['overview', 'Mois par mois'], ['budget', 'Budget'], ['tx', 'Transactions'], ['advice', 'Conseils']]], ['Réglages', [['cats', 'Catégories'], ['files', 'Relevés']]]];
const groupOf = k => GROUPS.find(g => g[1].some(x => x[0] === k));
const canPick = 'showDirectoryPicker' in window;
const touch = navigator.maxTouchPoints > 1 && !canPick; // iPad: folders can be picked from iPadOS 18.4, older versions offer single files instead
const pickers = (main = 'primary') => { const files = `<label class="btn ${touch ? main : ''}">Choisir des fichiers<input type="file" multiple accept=".csv,.pdf,.json" hidden data-in="files"></label>`; const folder = canPick ? `<button class="${main}" data-act="folder">Choisir un dossier</button>` : `<label class="btn ${touch ? '' : main}">Choisir un dossier<input type="file" webkitdirectory multiple hidden data-in="files"></label>`; return touch ? files + folder : folder + files; };
function start() {
  return `<section class="start"><h1>Voyez où va votre argent et combien vous pouvez épargner sans risque</h1><p>${touch ? 'Choisissez vos relevés bancaires' : 'Choisissez le dossier qui contient vos relevés bancaires'}, en CSV ou en PDF. Ils sont lus dans cette page. Rien n’est envoyé sur Internet.</p><div class="row">${st.saved ? `<button class="primary" data-act="reopen">Rouvrir « ${h(st.saved.name)} »</button>` : ''}${st.hasKept ? '<button class="primary" data-act="kept">Ouvrir les relevés gardés sur cet appareil</button>' : ''}${pickers(st.saved || st.hasKept ? '' : 'primary')}</div><p><button class="link" data-act="demo">Ou découvrir l’application avec des relevés fictifs</button></p></section>`;
}
function options(sel, extra = '') { return extra + `<option value="none" ${sel === 'none' ? 'selected' : ''}>Non classé</option>` + S.categories.map(c => `<option value="${h(c.id)}" ${sel === c.id ? 'selected' : ''}>${h(c.name)}</option>`).join(''); }
function issues() {
  const out = [], bad = st.files.filter(f => !f.txs.length || (f.status === 'mismatch')), un = st.files.filter(f => f.status === 'unchecked' && f.use);
  if (bad.length) out.push([`${pl(bad.length, 'relevé')} ${bad.length < 2 ? 'n’a pas pu être lu' : 'n’ont pas pu être lus'} de façon fiable.`, 'files', 'Vérifier']);
  for (const g of st.bal.gaps) out.push([`${money(Math.abs(g.diff), 2)} d’écart inexpliqué${st.accounts > 1 ? ` (${g.account})` : ''} entre le ${dShort(g.after)} et ${g.before ? 'le ' + dShort(g.before) : 'la fin'}. Il manque sans doute un relevé.`, 'files', 'Vérifier']);
  if (un.length) out.push([`${pl(un.length, 'relevé')} sans solde permettant de vérifier le total.`, 'files', 'Vérifier']);
  const none = st.txs.filter(t => t.cat === 'none'); if (none.length) out.push([`${pl(none.length, 'transaction')} de ${pl(new Set(none.map(t => t.key)).size, 'commerçant')} encore sans catégorie.`, 'sort', 'Les classer']);
  return out.length ? `<ul class="issues">${out.map(([t, a, b]) => `<li><span>${h(t)}</span><button class="link" data-act="go" data-v="${a}">${b}</button></li>`).join('')}</ul>` : '';
}
function overview() {
  const ms = inRange(), k = M.capacity(usual(ms)), sel = ms.find(m => m.month === st.month), full = ms.filter(m => m.complete), base = full.length ? full : ms;
  if (!ms.length) return `<div class="card"><p>Aucun mois sur cette période.</p></div>`;
  const rec = M.recurring(st.txs), bp = balancePoints(ms);
  return `${issues()}<section class="hero"><div><p class="lab">${k.n ? 'Excédent mensuel moyen' : 'Pas encore de mois complet'}</p><p class="big">${money(k.avg)}</p><p class="sub">Revenus moins dépenses, avant les versements en épargne. Moyenne sur ${pl(k.n, 'mois complet')}.</p>${oddNote(ms.filter(m => m.complete))}</div>
  <dl><div><dt>Revenus par mois</dt><dd>${money(k.income)}</dd></div><div><dt>Dépenses par mois</dt><dd>${money(k.spending)}</dd></div><div><dt>Part des revenus conservée</dt><dd>${k.income > 0 ? pct(k.avg / k.income) : 'n. d.'}</dd></div></dl></section>
  <section class="card"><header><h2>Revenus, dépenses et épargne</h2><p class="legend"><i class="k1"></i>Revenus <i class="k2"></i>Dépenses <i class="k3"></i>Épargne versée</p></header><p class="hint">Sélectionnez un mois pour l’afficher dans le tableau ci-dessous.${sel ? ' <button class="link" data-act="month" data-v="">Revenir au dernier mois complet</button>' : ''}</p>${monthChart(ms)}<details><summary>Afficher en tableau</summary><div class="scroll"><table><tr><th>Mois<th class="n">Revenus<th class="n">Dépenses<th class="n">Excédent<th class="n">Épargné</tr>${ms.map(m => `<tr><td>${h(mName(m.month))}${m.complete ? '' : ' (incomplet)'}<td class="n">${money(m.income)}<td class="n">${money(m.spending)}<td class="n">${money(m.net)}<td class="n">${money(m.saved)}</tr>`).join('')}</table></div></details></section>
  ${budgetTables(sel)}
  ${bp.length > 1 ? `<section class="card"><header><h2>Solde du compte</h2><p class="hint">${money(bp.at(-1).v, 2)} le ${h(dShort(bp.at(-1).d))}</p></header>${st.bal.missing.length ? `<p class="hint">Sans ${h(st.bal.missing.join(', '))} : ces fichiers n’indiquent pas de solde.</p>` : ''}${S.plan.cushion ? cushionNote(bp) : ''}${lineChart('bal', bp, 'Évolution du solde du compte', S.plan.cushion)}</section>` : ''}
  <section class="card"><header><h2>Paiements réguliers</h2><p class="hint">${rec.length ? `${money(M.sum(rec.map(r => r.last)))} par mois` : ''}</p></header>${rec.length ? `<div class="scroll"><table><tr><th>Paiement<th>Catégorie<th class="n">Dernier<th class="n">Par an<th class="pl">Évolution depuis le premier</tr>${rec.map(r => `<tr><td>${h(r.key)}<td>${h(catOf(r.cat).name)}<td class="n">${money(r.last, 2)}<td class="n">${money(r.last * 12)}<td class="pl">${Math.abs(r.last - r.first) > 1 ? `${r.last > r.first ? 'Hausse' : 'Baisse'} de ${money(Math.abs(r.last - r.first), 2)} depuis ${h(mName(r.since.slice(0, 7), { month: 'short', year: 'numeric' }))}` : 'Aucune'}</tr>`).join('')}</table></div>` : '<p>Aucun paiement mensuel repéré pour l’instant. Il en faut au moins trois.</p>'}</section>`;
}
function cushionNote(bp) { const low = bp.reduce((a, b) => b.v < a.v ? b : a); return `<p class="hint">Ligne pointillée : votre minimum de ${money(S.plan.cushion)}. ${low.v < S.plan.cushion ? `Le solde est passé en dessous, à ${money(low.v)} le ${h(dShort(low.d))}.` : `Le point le plus bas était de ${money(low.v)}, le ${h(dShort(low.d))}.`}</p>`; }
// ---------- budget ----------
const spent = (m, c) => c.type === 'income' ? m.cats[c.id] || 0 : -(m.cats[c.id] || 0);
// one savings target for the month; older settings held it as budgets on the saving categories
const target = () => S.plan.target ?? M.sum(S.categories.filter(c => c.type === 'saving').map(c => c.budget || 0));
const salaryNow = () => M.salary(last12(), S.categories, S.plan.deductions);
function salaryCard(m) {
  const s = salaryNow(), opt = d => `<option value="">Autre, sans catégorie</option>${S.categories.filter(c => c.type === 'essential' || c.type === 'flexible').map(c => `<option value="${h(c.id)}" ${c.id === d.cat ? 'selected' : ''}>${h(c.name)}</option>`).join('')}`;
  return `<section class="card"><h2>Salaire net de référence</h2><p class="mid">${money(s.ref)} <small>par mois</small></p><dl class="sums"><div><dt>Salaire perçu, moyenne sur 12 mois</dt><dd>${money(s.received)}</dd></div><div><dt>Primes et allocations déduites</dt><dd>${money(-s.deducted)}</dd></div></dl><p class="hint">Lu dans vos relevés : catégorie ${h(s.names.join(', '))}. Perçu en ${h(mName(m.month))} : ${money(s.of(m))}.</p>
  ${S.plan.deductions.length ? `<div class="deds">${S.plan.deductions.map((d, i) => `<div><label>Dépense payée par la prime<select data-ded="${i}" data-f="cat">${opt(d)}</select></label><label>Montant<input type="number" min="0" step="10" inputmode="decimal" value="${d.amount / 100 || ''}" placeholder="Montant" data-ded="${i}" data-f="amount"></label><label>Fréquence<select data-ded="${i}" data-f="per"><option value="month">Par mois</option><option value="year" ${d.per === 'year' ? 'selected' : ''}>Par an</option></select></label><button class="link" data-act="delded" data-v="${i}">Supprimer</button></div>`).join('')}</div>` : '<p>Une prime qui paie directement le loyer ou l’école peut être déduite, pour ne garder que le salaire dont vous disposez.</p>'}
  <button data-act="addded">Déduire une prime ou allocation</button>${s.deducted && s.deducted >= s.received ? '<p class="note">Les déductions dépassent le salaire perçu. Vérifiez les montants.</p>' : ''}</section>`;
}
function targetCard(m, k, full) {
  const t = target(), left = t - m.saved, hit = full.filter(x => x.net >= t).length, ref = salaryNow().ref, byPct = S.split.saving / 100 * ref;
  return `<section class="card"><h2>Épargne visée chaque mois</h2><label class="ask">Montant à épargner chaque mois<input type="number" min="0" step="10" inputmode="decimal" value="${t / 100 || ''}" placeholder="Montant" data-bplan="target"></label>${ref ? `<label class="ask">En part du salaire net de référence (%)<input type="number" min="0" max="100" step="0.5" inputmode="decimal" value="${t ? +(t / ref * 100).toFixed(1) : ''}" placeholder="%" data-in="targetpct"></label>` : ''}${t ? `<div class="track wide"><span style="width:${Math.min(100, Math.max(0, m.saved / t * 100))}%"></span></div><p><b>${money(m.saved)}</b> épargnés, ${h(mName(m.month))}. ${left > 99 ? `Il reste ${money(left)} à verser.` : 'Objectif atteint.'}</p>${full.length ? `<p class="hint">Votre excédent aurait suffi ${hit} mois sur ${full.length}. En moyenne, vous épargnez ${money(k.saved)} par mois.</p>` : ''}` : '<p>Fixez un montant pour suivre votre progression.</p>'}${ref && Math.abs(byPct - t) > 500 ? `<p class="hint">Votre répartition vise ${S.split.saving} %, soit ${money(byPct)}. <button class="link" data-act="usesplit">Utiliser ce montant</button></p>` : ''}</section>`;
}
function fundCard(m, k) {
  if (!k.n) return '<section class="card"><h2>Fonds de sécurité</h2><p>Il faut au moins un mois complet de relevés.</p></section>';
  const f = M.fundRange(k), s = S.plan.saved, t = target(), top = Math.max(f.high, s) * 1.08 || 1, at = v => v / top * 100, time = v => s >= v ? 'atteint' : t ? `dans ${pl(Math.ceil((v - s) / t), 'mois')}, vers ${inMonths(Math.ceil((v - s) / t))}` : 'fixez un objectif d’épargne pour estimer la date', unk = M.mean(last12().map(x => x.unknown));
  return `<section class="card"><h2>Fonds de sécurité</h2><p class="mid">${money(f.low)} à ${money(f.high)}</p>${salaryNow().ref ? `<p class="hint">Soit ${[f.low, f.high].map(v => (v / salaryNow().ref).toLocaleString(loc, { maximumFractionDigits: 1 })).join(' à ')} mois de salaire net de référence.</p>` : ''}<table><tr><td>6 mois de dépenses essentielles<td class="n">${money(f.six)}</tr><tr><td>3 mois de dépenses essentielles et non essentielles<td class="n">${money(f.three)}</tr></table>
  <label class="ask">Déjà mis de côté<input type="number" min="0" step="100" inputmode="decimal" value="${s / 100 || ''}" placeholder="Montant" data-bplan="saved"></label><div class="track fund" role="img" aria-label="${h(money(s))} mis de côté, fourchette de ${h(money(f.low))} à ${h(money(f.high))}"><em style="left:${at(f.low)}%;width:${at(f.high - f.low)}%"></em><span style="width:${at(s)}%"></span></div><p class="legend"><i class="k1"></i>Mis de côté <i class="kf"></i>Fourchette visée</p>
  ${useCash() != null && Math.abs(useCash() - s) > 100 ? `<p class="hint">Épargne disponible notée dans Patrimoine${S.plan.reserve ? ', moins votre réserve pour les dépenses à prévoir' : ''}${goalsHave() > invested() ? ', moins ce qui est affecté à vos objectifs' : ''} : ${money(useCash())}. <button class="link" data-act="usecash">Utiliser ce montant</button></p>` : ''}<p>${s >= f.high ? 'Vous dépassez le haut de la fourchette.' : s >= f.low ? `Vous êtes dans la fourchette. Il manque ${money(f.high - s)} pour en atteindre le haut.` : `Il manque ${money(f.low - s)} pour atteindre le bas de la fourchette.`}</p>${s < f.high ? `<p class="hint">${t ? `En épargnant ${money(t)} par mois : bas ${time(f.low)} ; haut ${time(f.high)}.` : 'Fixez un objectif d’épargne pour estimer la date.'}</p>` : ''}${unk > 1000 ? `<p class="hint">${money(unk)} par mois ne sont pas classés : ils comptent comme non essentiels.</p>` : ''}</section>`;
}
// The two tables of the overview. Averages always cover the last 12 complete months; the month is the one picked in the chart, or the last complete one.
// Exceptional transactions are left out of every average, budget and piece of advice.
const usual = l => l.map(m => m.usual), last12Real = () => { const f = st.months.filter(x => x.complete); return f.length ? f.slice(-12) : st.months; }, last12 = () => usual(last12Real());
const provision = () => M.yearly(S.plan.bills) / 12;
function oddNote(ms) { const in_ = new Set(ms.map(m => m.month)), l = st.txs.filter(t => t.odd && in_.has(t.date.slice(0, 7))), out = -M.sum(l.filter(t => t.cents < 0).map(t => t.cents)), inn = M.sum(l.filter(t => t.cents > 0).map(t => t.cents)); return l.length ? `<p class="hint">${pl(l.length, 'transaction exceptionnelle')} ${l.length < 2 ? 'exclue' : 'exclues'} de ce calcul : ${[out && `${money(out)} de dépenses`, inn && `${money(inn)} d’entrées`].filter(Boolean).join(' et ')}. <button class="link" data-act="cat" data-v="odd">Les voir</button></p>` : ''; }
const twelve = () => { const n = last12().length; return n === 1 ? 'Moyenne, 1 mois' : `Moyenne, ${n} mois`; };
function bars(v, avg, goal, top, tip) {
  const w = x => Math.max(0, Math.min(100, x / top * 100));
  return `<div class="duo" data-tip="${h(tip)}"><span class="now" style="width:${w(v)}%"></span><span class="avg" style="width:${w(avg)}%"></span>${goal ? `<i style="left:${w(goal)}%"></i>` : ''}</div>`;
}
// green: month and average both within the target; yellow: only the month is out; red: the average is out.
// up: more is better (salary, savings). Within 5% counts as on target, as in the advice tab.
function dot(v, avg, goal, up) {
  if (!goal) return '';
  const tol = Math.max(100, goal * .05), out = x => up ? goal - x >= tol : x - goal >= tol, say = x => Math.abs(x - goal) < 100 ? 'conforme' : `${money(Math.abs(x - goal))} ${x > goal ? up ? 'en plus' : 'de trop' : up ? 'manquants' : 'de marge'}`;
  const k = out(avg) ? 'ko' : out(v) ? 'half' : 'ok', t = `Mois : ${say(v)}. Moyenne : ${say(avg)}.`;
  return `<span class="pt ${k}" role="img" aria-label="${h(t)}" data-tip="${h(t)}">${{ ok: '✓', half: '\u2013', ko: '!' }[k]}</span>`;
}
// One table: each part of the salary is a section with its own bars; unfolding it shows the lines that add up to it.
const open = new Set((() => { try { return JSON.parse(localStorage.getItem('finance-open')) ?? []; } catch { return []; } })());
const SECTIONS = ['income', 'essential', 'flexible', 'saving'];
function fold(v) {
  if (v === 'all') { const every = SECTIONS.every(t => open.has(t)); SECTIONS.forEach(t => every ? open.delete(t) : open.add(t)); } else open.has(v) ? open.delete(v) : open.add(v);
  try { localStorage.setItem('finance-open', JSON.stringify([...open])); } catch { }
  const y = scrollY; render(); scrollTo(0, y); $(`button[data-act=fold][data-v=${v}]`)?.focus({ preventScroll: true });
}
function budgetTables(sel) {
  const l12 = last12(), m = sel?.usual ?? l12.at(-1), sal = salaryNow(), ref = sal.ref, label = h(mName(m.month, { month: 'short', year: 'numeric' })), per = f => ({ v: f(m), avg: M.mean(l12.map(f)) });
  const tip = (n, x, g) => `<b>${h(n)}</b><br>${h(mName(m.month))} : ${money(x.v)}<br>${twelve()} : ${money(x.avg)}${g ? `<br>Objectif : ${money(g)}` : ''}`;
  const both = v => ref ? `${pct(v / ref)}<small>${money(v)}</small>` : money(v);
  const names = { income: 'Salaire et revenus', essential: 'Essentiel', flexible: 'Non essentiel', saving: 'Épargne et excédent' }, sp = M.sum(Object.values(S.split));
  const part = { income: x => x.income, saving: x => x.net, essential: x => Math.max(0, x.essential - sal.byType.essential), flexible: x => Math.max(0, x.flexible + x.unknown - sal.byType.flexible) };
  const secs = SECTIONS.map(t => { const l = S.categories.filter(c => c.type === t).map(c => ({ c, ...per(x => spent(x, c)), b: t === 'saving' ? 0 : c.budget || 0 })), b = M.sum(l.map(x => x.b)); return { t, l, b, ...per(part[t]), goal: t === 'income' ? b : S.split[t] / 100 * ref }; });
  // one scale for sections and lines, so their bars can be compared
  const top = Math.max(1, ...secs.filter(x => x.t !== 'income').flatMap(x => [x.v, x.avg, x.goal, ...x.l.flatMap(y => [y.v, y.avg, y.b])]));
  const share = (b, cov) => !b || !ref ? '' : `<small>${pct(Math.max(0, b - cov) / ref)}${cov ? `, hors ${money(Math.min(b, cov))} de prime` : ''}</small>`;
  const line = (g, x) => `<tr class="kid"><td><button class="link plain" data-act="cat" data-v="${h(x.c.id)}" data-m="${m.month}">${h(x.c.name)}</button><td class="graph">${g.t === 'income' ? '' : bars(x.v, x.avg, x.b, top, tip(x.c.name, x, x.b))}<td class="n">${g.t === 'saving' ? '' : `<input type="number" min="0" step="10" inputmode="decimal" value="${x.b / 100 || ''}" placeholder="Aucun" data-budget="${h(x.c.id)}" aria-label="Budget, ${h(x.c.name)}">${g.t === 'income' ? '' : share(x.b, sal.covered[x.c.id] || 0)}`}<td class="n">${money(x.avg)}<td class="n">${money(x.v)}<td class="st">${g.t === 'saving' ? '' : dot(x.v, x.avg, x.b, g.t === 'income')}</tr>`;
  const extra = (n, x, link, plain) => x.v || x.avg ? `<tr class="kid"><td>${link ? `<button class="link plain" data-act="cat" data-v="none" data-m="${m.month}">${n}</button>` : n}<td class="graph">${plain || x.v < 0 || x.avg < 0 ? '' : bars(x.v, x.avg, 0, top, tip(n, x, 0))}<td><td class="n">${money(x.avg)}<td class="n">${money(x.v)}<td></tr>` : '';
  const rests = { // what the categories alone do not explain
    income: () => extra('Entrées non classées', per(x => x.income - M.sum(secs[0].l.map(y => spent(x, y.c)))), true, true),
    essential: () => extra('Payé par vos primes', per(x => part.essential(x) - x.essential)),
    flexible: () => extra('Non classé', per(x => x.unknown), true) + extra('Payé par vos primes', per(x => part.flexible(x) - x.flexible - x.unknown)),
    saving: () => extra('Resté sur le compte', per(x => x.net - x.saved)),
  };
  const note = g => { const t = g.t === 'saving' ? target() ? `Versement visé : ${money(target())} par mois. Il se règle dans l’onglet Objectifs.` : '' : g.t === 'income' || !g.b || !ref ? '' : (d => Math.abs(d) < 100 ? 'Vos budgets correspondent à l’objectif.' : `Vos budgets totalisent ${money(g.b - Math.min(g.b, sal.byType[g.t]))}${sal.byType[g.t] ? ' hors primes' : ''}, soit ${money(Math.abs(d))} de ${d > 0 ? 'plus' : 'moins'} que l’objectif.`)(Math.max(0, g.b - sal.byType[g.t]) - g.goal); return t ? `<tr class="kid"><td colspan="6"><span class="hint">${t}</span></tr>` : ''; };
  const section = g => { const on = open.has(g.t); return `<tr class="sec"><td><button data-act="fold" data-v="${g.t}" aria-expanded="${on}"><i aria-hidden="true"></i>${names[g.t]}</button><td class="graph">${g.t === 'income' ? '' : bars(g.v, g.avg, g.goal, top, tip(names[g.t], g, g.goal))}<td class="n nw">${g.t === 'income' ? g.goal ? money(g.goal) : '' : `<input type="number" min="0" max="100" value="${S.split[g.t]}" data-split="${g.t}" aria-label="Objectif, ${names[g.t]}"> %${ref ? `<small>${money(g.goal)}</small>` : ''}`}<td class="n">${g.t === 'income' ? money(g.avg) : both(g.avg)}<td class="n">${g.t === 'income' ? money(g.v) : both(g.v)}<td class="st">${dot(g.v, g.avg, g.goal, g.t === 'saving' || g.t === 'income')}</tr>${on ? g.l.map(x => line(g, x)).join('') + rests[g.t]() + note(g) : ''}`; };
  const all = SECTIONS.every(t => open.has(t)), l12r = last12Real(), mr = st.months.find(x => x.month === m.month);
  const oddRow = (n, f) => { const d = x => f(x) - f(x.usual), v = d(mr), avg = M.mean(l12r.map(d)); return Math.abs(v) < 1 && Math.abs(avg) < 1 ? '' : `<tr class="oddrow"><td><button class="link plain" data-act="cat" data-v="odd">${n}</button><small>non comptées ci-dessus</small><td class="graph"><td><td class="n">${money(avg)}<td class="n">${money(v)}<td></tr>`; }, oddRows = oddRow('Dépenses exceptionnelles', x => x.spending) + oddRow('Entrées exceptionnelles', x => x.income);
  return `<section class="card"><header><h2>Budget et répartition</h2><p class="legend"><i class="k1"></i>${label} <i class="ka"></i>${twelve()} <i class="kb"></i>Objectif</p></header><div class="row between"><p class="hint">${ref ? `Pourcentages en part du salaire net de référence, ${money(ref)} par mois.${sal.deducted ? ' Les dépenses payées par vos primes en sont exclues.' : ''}` : 'Sans salaire net de référence, seuls les montants sont affichés. Vérifiez-le dans la page Budget.'}</p><button class="link" data-act="fold" data-v="all">${all ? 'Tout replier' : 'Tout déplier'}</button></div>
  <div class="scroll"><table class="plan"><tr><th>Catégorie<th class="graph"><th class="n">Objectif<th class="n">${twelve()}<th class="n">${label}<th class="st"><span class="sr">État</span></tr>${secs.map(section).join('')}${oddRows}</table></div>${sp !== 100 ? `<p class="note">Vos objectifs totalisent ${sp} %, et non 100 %.</p>` : ''}
  <p class="hint">Pastille verte : ${h(mName(m.month))}${m.complete ? '' : ' (mois incomplet)'} et la moyenne respectent l’objectif. Jaune : seul le mois est en écart. Rouge : la moyenne est en écart. Une marge de 5 % est tolérée.</p>${S.categories.some(c => (c.type === 'essential' || c.type === 'flexible') && !c.budget) ? '<button data-act="fillbudget">Remplir les budgets vides avec les moyennes</button>' : ''}</section>`;
}
function budgetOut() {
  const ms = st.months, m = ms.find(x => x.month === st.bmonth) ?? ms.at(-1), l = M.leftToSpend(ms, m.month);
  return `<section class="hero"><div><p class="lab">${l ? `Reste à vivre, ${h(mName(m.month))}` : 'Reste à vivre'}</p><p class="big">${l ? money(l.value) : 'n. d.'}</p><p class="sub">${l ? `Revenus du mois précédent, moins ses dépenses essentielles, moins les dépenses non essentielles et l’épargne de ce mois-ci. ${m.complete ? '' : 'Le mois n’est pas terminé.'}` : 'Il faut aussi les données du mois précédent.'}</p></div>${l ? `<dl><div><dt>Revenus du mois précédent</dt><dd>${money(l.income)}</dd></div><div><dt>Essentiel du mois précédent</dt><dd>${money(-l.essential)}</dd></div><div><dt>Non essentiel${l.once ? ' et exceptionnel' : ''}, ce mois-ci</dt><dd>${money(-l.used)}</dd></div><div><dt>Épargne, ce mois-ci</dt><dd>${money(-l.saved)}</dd></div></dl>` : ''}</section>
  ${l && m.unknown + (ms[ms.indexOf(m) - 1]?.unknown || 0) + M.sum(st.txs.filter(t => t.cat === 'none' && t.cents > 0 && [m.month, ms[ms.indexOf(m) - 1]?.month].includes(t.date.slice(0, 7))).map(t => t.cents)) > 10000 ? '<p class="note">Ces deux mois contiennent des transactions non classées. Elles comptent comme revenus ou dépenses non essentielles tant que vous ne les avez pas classées. <button class="link" data-act="go" data-v="sort">Les classer</button></p>' : ''}${salaryCard(m)}${billsCard()}<p class="hint">Moyennes calculées sur les 12 derniers mois complets. Les budgets par catégorie se règlent dans la page Mois par mois. <button class="link" data-act="tab" data-v="overview">Les ouvrir</button></p>`;
}
// ---------- expenses to plan for ----------
const billId = () => 'b' + Date.now().toString(36) + S.plan.bills.length;
const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
// first month still to be paid for: after the last complete statement, and never in the past (the demo stays at its own date)
const planFrom = () => { const l = st.months.at(-1), next = l.complete ? M.nextMonth(l.month) : l.month, now = thisMonth(); return !st.demo && now > next ? now : next; };
const suggestions = () => { const have = new Set(S.plan.bills.map(b => b.key)); return M.irregular(st.txs, catOf, Math.max(15000, M.capacity(last12()).spending * .05)).filter(x => !have.has(x.key) && !S.plan.skipBills[x.key]); };
const monthNames = Array.from({ length: 12 }, (_, i) => mName(`2026-${String(i + 1).padStart(2, '0')}`, { month: 'short' }));
function billChart(rows) {
  const w = W(), H = 170, ax = axis(0, Math.max(1, ...rows.map(x => x.due)), H, 22), bw = (w - 66) / rows.length, x = i => 66 + i * bw, b = Math.min(24, bw * .6);
  return `<svg viewBox="0 0 ${w} ${H + 14}" height="${H + 14}" role="img" aria-label="Dépenses à prévoir, par mois">${grid(ax, w)}${rows.map((m, i) => `<g class="col" data-tip="${h(`<b>${mName(m.month)}</b><br>${m.items.map(q => `${h(q.name || 'Sans nom')} : ${money(q.amount)}`).join('<br>') || 'Rien de prévu'}<br>À mettre de côté : ${money(m.pay)}`)}"><rect x="${x(i)}" y="0" width="${bw}" height="${H}" class="hit"/>${bar(x(i) + (bw - b) / 2, ax.y(0), ax.y(m.due), b, 's1')}</g>`).join('')}${xLabels(rows, x, bw).replaceAll('ZZ', H - 8).replaceAll('YY', H + 7)}</svg>`;
}
function billsCard() {
  const bills = S.plan.bills, from = planFrom(), sug = suggestions(), p = M.setAside(bills, from, S.plan.reserve, b => st.txs.some(t => t.due === b.id && t.date.startsWith(from))), any = p.steady > 0, more = p.first > p.steady + 100;
  const head = any ? `<p class="mid">${money(p.first)} <small>à mettre de côté par mois</small></p><p>${more ? `Ce montant est nécessaire jusqu’en ${h(mName(p.until))} pour payer à temps. Il baisse ensuite, jusqu’à <b>${money(p.steady)} par mois</b> en rythme normal.` : `De quoi payer ${money(p.steady * 12)} par an sans à-coup.`}</p>${billChart(p.rows)}<details><summary>Afficher en tableau</summary><div class="scroll"><table><tr><th>Mois<th>Dépenses<th class="n">Montant<th class="n">À mettre de côté<th class="n">Réserve en fin de mois</tr>${p.rows.map(x => `<tr><td class="nw">${h(mName(x.month))}<td>${h(x.items.map(b => b.name || 'Sans nom').join(', '))}<td class="n">${x.due ? money(x.due) : ''}<td class="n">${money(x.pay)}<td class="n">${money(x.left)}</tr>`).join('')}</table></div></details><label class="ask">Déjà mis de côté pour ces dépenses<input type="number" min="0" step="50" inputmode="decimal" value="${S.plan.reserve / 100 || ''}" placeholder="Montant" data-bplan="reserve"></label><p class="hint">Gardez cette réserve à part de votre fonds de sécurité. Les onglets Épargne et Conseils tiennent déjà compte de ${money(p.steady)} par mois pour ces dépenses.</p>` : '<p>École, assurances, impôts, vacances : listez ici ce qui ne tombe pas tous les mois, pour savoir combien mettre de côté.</p>';
  return `<section class="card" id="bills"><h2>Dépenses à prévoir</h2>${head}
  ${bills.length ? `<h3>Vos dépenses</h3>${bills.map(b => `<div class="bill"><label>Nom<input id="${h(b.id)}-n" value="${h(b.name)}" placeholder="Par exemple, École" data-bill="${h(b.id)}" data-f="name"></label><label>Montant à chaque fois<input id="${h(b.id)}-a" type="number" min="0" step="10" inputmode="decimal" value="${b.amount / 100 || ''}" placeholder="Montant" data-bill="${h(b.id)}" data-f="amount"></label><button class="link" data-act="delbill" data-v="${h(b.id)}">Supprimer</button><fieldset><legend>${b.months.length ? `Tous les ans, ${pl(b.months.length, 'fois')}` : 'Choisissez au moins un mois'}</legend>${monthNames.map((n, i) => `<label><input id="${h(b.id)}-${i}" type="checkbox" data-bill="${h(b.id)}" data-mon="${i + 1}" ${b.months.includes(i + 1) ? 'checked' : ''}><span>${h(n)}</span></label>`).join('')}</fieldset></div>`).join('')}` : ''}
  <button data-act="newbill">Ajouter une dépense future</button><p class="hint">Pour une dépense déjà payée dans vos relevés, partez plutôt de la liste ci-dessous : elle serait sinon comptée deux fois.</p>
  ${sug.length ? `<h3>Repérées dans vos relevés</h3><p class="hint">Gros paiements des 12 derniers mois qui ne tombent pas tous les mois. Les transactions non classées n’y figurent pas.</p><div class="scroll"><table class="sug"><tr><th>Paiement<th class="n">Montant<th>Payé en<th><span class="sr">Que faire</span></tr>${sug.slice(0, 10).map(x => `<tr><td>${h(x.key)}<small>${h(catOf(x.cat).name)}</small><td class="n">${money(x.amount)}<td>${x.seen.map(m => h(mName(m, { month: 'short', year: 'numeric' }))).join(', ')}${x.before ? '<small>et l’année d’avant</small>' : ''}<td class="acts"><button data-act="addbill" data-v="${h(x.key)}">Revient chaque année</button><button data-act="oddkey" data-v="${h(x.key)}">Exceptionnelle</button><button class="link" data-act="skipbill" data-v="${h(x.key)}">Ni l’un ni l’autre</button></tr>`).join('')}</table></div>` : ''}</section>`;
}
const budgetView = () => { const m = st.months.find(x => x.month === st.bmonth)?.month ?? st.months.at(-1).month; return `<div class="row mpick"><label class="inline">Mois <select data-in="bmonth">${st.months.map(x => `<option value="${x.month}" ${x.month === m ? 'selected' : ''}>${h(mName(x.month))}</option>`).reverse().join('')}</select></label></div>${budgetOut()}`; };
// ---------- savings ----------
function movers() { const g = new Map(); for (const t of st.txs) if (t.cents < 0 && t.key !== 'unknown' && t.how !== 'pair' && t.how !== 'rule' && M.looksPersonal(t.desc)) { const x = g.get(t.key) ?? { key: t.key, n: 0, sum: 0, id: t.id, cat: t.cat, last: t.date }; x.n++; x.sum -= t.cents; x.last = t.date; g.set(t.key, x); } return [...g.values()].sort((a, b) => (b.cat === 'none') - (a.cat === 'none') || b.sum - a.sum); }
function cumulative() { let v = 0; return st.months.map(m => ({ d: `${m.month}-${new Date(Date.UTC(+m.month.slice(0, 4), +m.month.slice(5), 0)).getUTCDate()}`, v: v += m.saved })); }
function moverCard() { const l = movers(); if (!l.length) return ''; const n = st.allMovers ? l.length : 8; return `<section class="card"><header><h2>Lesquels de ces paiements sont de l’épargne ?</h2></header><p class="hint">Virements et paiements de factures, par bénéficiaire. Classez chacun une seule fois, le choix est mémorisé. Prenez une catégorie de type Épargne pour l’argent qui reste à vous, ou de type Ignoré pour les mouvements entre vos propres comptes.</p><div class="scroll"><table><tr><th>Bénéficiaire<th class="n">Paiements<th class="n">Total<th>Dernier<th>Catégorie</tr>${l.slice(0, n).map(x => `<tr><td>${h(x.key)}<td class="n">${x.n}<td class="n">${money(x.sum)}<td class="nw">${h(dShort(x.last))}<td><select data-tx="${h(x.id)}" aria-label="Catégorie, ${h(x.key)}">${options(x.cat)}<option value="+">Nouvelle catégorie…</option></select></tr>`).join('')}</table></div>${l.length > n ? `<button data-act="allmovers">Tout afficher (${l.length})</button>` : ''}</section>`; }
const inMonths = n => { let m = (st.txs.at(-1)?.date || '2026-01').slice(0, 7); for (let i = 0; i < n; i++) m = M.nextMonth(m); return mName(m); };
function planOut() {
  const k = M.capacity(usual(inRange()), provision()), cuts = flex().reduce((s, x) => s + x.avg * (S.plan.cuts[x.c.id] || 0) / 100, 0), pot = Math.max(0, k.cautious + cuts), { l, f } = goalRun(pot);
  if (!pot) return `<p><b>Aucun montant ne peut encore être épargné sans risque.</b> Pendant au moins un quart de ces mois, les dépenses ont absorbé tous vos revenus. Essayez les curseurs de réduction pour voir ce qui changerait la situation.</p>`;
  return `<p class="mid">${money(pot)} <small>par mois${cuts ? `, dont ${money(cuts)} grâce aux réductions` : ''}</small></p>${l.length ? `<ul class="steps">${l.map(g => `<li><b>${h(g.name)}</b><br>${whenText(g, f[g.id])}</li>`).join('')}</ul>` : ''}${S.goals.length ? '' : '<p>Ajoutez vos projets dans <b>Mes objectifs</b> pour voir quand ils seraient atteints.</p>'}<p class="hint">Dates calculées avec ce montant, dans l’ordre de vos priorités. C’est un calcul sur les mois passés, pas un conseil financier.</p>`;
}
const flex = () => { const m = usual(inRange()).filter(x => x.complete); return S.categories.filter(c => c.type === 'flexible').map(c => ({ c, avg: -M.mean(m.map(x => x.cats[c.id] || 0)) })).filter(x => x.avg > 0).sort((a, b) => b.avg - a.avg).slice(0, 6); };
function savings() {
  const ms = usual(inRange()).filter(m => m.complete), prov = provision(), k = M.capacity(ms, prov), p = S.plan, safe = Math.max(0, k.cautious), unk = M.mean(ms.map(m => m.unknown));
  if (!ms.length) return `<div class="card"><p>Il faut au moins un mois complet de relevés.</p></div>`;
  const num = (f, l, step = 1, max = '') => `<label>${l}<input type="number" min="0" ${max && `max="${max}"`} step="${step}" value="${p[f] / 100}" data-plan="${f}"></label>`;
  return `<section class="hero"><div><p class="lab">Montant à épargner sans risque chaque mois</p><p class="big">${money(safe)}</p><p class="sub">${prov ? `Ce qui reste au moins trois mois sur quatre, une fois ${money(prov)} mis de côté pour vos dépenses à prévoir.` : 'Il vous est resté au moins ce montant environ trois mois sur quatre.'} Vous versez actuellement ${money(k.saved)} par mois en épargne${safe > k.saved + 1000 ? `, vous pourriez donc ajouter environ ${money(safe - k.saved)}` : k.saved > safe + 1000 ? ', soit plus que ce montant' : ''}.</p>${oddNote(ms)}</div>
  <dl><div><dt>Mois moyen</dt><dd>${money(k.avg)}</dd></div><div><dt>Mois le plus serré</dt><dd>${money(k.low)}</dd></div><div><dt>Mois en déficit</dt><dd>${k.short} sur ${k.n}</dd></div></dl></section>
  ${ms.length < 12 && !prov ? `<p class="note">Calculé sur ${pl(ms.length, 'mois')}. Des factures annuelles peuvent manquer : le vrai montant pourrait être plus bas.</p>` : ''}${unk > 1000 ? `<p class="note">${money(unk)} par mois ne sont pas classés : les dépenses essentielles sont peut-être sous-estimées.</p>` : ''}
  ${moverCard()}<section class="card"><header><h2>Excédent, mois par mois</h2><p class="legend"><i class="kr"></i>Montant sans risque, ${money(safe)}</p></header>${netChart(ms, safe)}</section>${cumCard()}
  <div class="two"><section class="card"><h2>Et si vous réduisiez certaines dépenses ?</h2><p class="hint">Dépenses mensuelles moyennes de vos principales catégories non essentielles.</p>${flex().map(({ c, avg }) => { const v = p.cuts[c.id] || 0; return `<label class="cut"><span>${h(c.name)} <small>${money(avg)}</small></span><input type="range" min="0" max="60" step="5" value="${v}" data-cut="${h(c.id)}"><output>${v ? '-' + money(avg * v / 100) : 'Inchangé'}</output></label>`; }).join('') || '<p>Aucune dépense non essentielle trouvée.</p>'}
  <h2 class="gap">Vos sécurités</h2><div class="form"><label>Fonds de sécurité visé<select data-in="fund"><option value="low">Bas de la fourchette</option><option value="high" ${p.fund === 'high' ? 'selected' : ''}>Haut de la fourchette</option></select></label>${num('cushion', 'Solde minimum accepté', 50)}${num('saved', 'Fonds de sécurité, déjà épargné', 100)}</div>${st.bal.at ? `<p class="hint">Solde de ${money(st.bal.at(st.txs.at(-1).date))} le ${h(dShort(st.txs.at(-1).date))}. La part dont vous n’avez pas besoin au quotidien compte aussi comme déjà épargnée.</p>` : ''}</section>
  <section class="card"><h2>Votre plan</h2><div id="plan">${planOut()}</div></section></div>`;
}
// ---------- advice: plain arithmetic on the user's own months, nothing leaves the page ----------
const vals = c => last12().map(m => spent(m, c));
function adviceData() {
  const l = last12(), k = M.capacity(l, provision()), real = M.capacity(last12Real()), cs = S.categories.filter(c => c.type === 'essential' || c.type === 'flexible'), rows = cs.map(c => ({ c, b: c.budget || 0, h: M.habit(vals(c), c.budget || 0), lv: M.lever(vals(c), c.budget || 0, c.type === 'flexible') }));
  const levers = rows.filter(x => x.lv).sort((a, b) => b.lv.gain - a.lv.gain), eff = M.sum(levers.filter(x => st.efforts.has(x.c.id)).map(x => x.lv.gain));
  return { l, k, rows, levers, eff, possible: Math.max(0, k.cautious + eff), goal: target(), unk: M.mean(l.map(m => m.unknown)), left: real.avg - real.saved };
}
function advice() {
  const a = adviceData(), { k, rows, levers, goal } = a, n = a.l.filter(m => m.complete).length;
  if (n < 3) return '<section class="card"><p>Il faut au moins trois mois complets pour repérer des habitudes.</p></section>';
  const by = t => rows.filter(x => x.h.kind === t).sort((x, y) => Math.abs(y.h.gap) - Math.abs(x.h.gap)), more = a.possible - k.saved, none = rows.filter(x => !x.b && x.h.avg > 500), hit = a.l.filter(m => m.saved >= goal - 100).length;
  const tbl = (t, title, text, col) => { const l = by(t); return l.length ? `<h3>${title}</h3><p class="hint">${text}</p><div class="scroll"><table><tr><th>Catégorie<th class="n">Budget<th class="n">Moyenne<th class="n">Écart par mois<th class="n">${col}</tr>${l.map(x => `<tr><td>${h(x.c.name)}<td class="n">${money(x.b)}<td class="n">${money(x.h.avg)}<td class="n ${x.h.gap > 0 ? 'over' : 'in'}">${x.h.gap > 0 ? '+' : ''}${money(x.h.gap)}<td class="n">${t === 'spikes' ? `${h(mName(a.l[x.h.top].month, { month: 'short', year: 'numeric' }))}, ${money(vals(x.c)[x.h.top])}` : `${t === 'under' ? x.h.under : x.h.over} sur ${n}`}</tr>`).join('')}</table></div>` : ''; };
  const gaps = tbl('over', 'Dépassement régulier', 'Le budget est dépassé au moins un mois sur deux, et en moyenne. Réduisez la dépense, ou relevez le budget s’il n’est pas réaliste.', 'Mois dépassés') + tbl('spikes', 'Dépassement ponctuel', 'Quelques gros mois expliquent l’écart. Provisionnez ces dépenses plutôt que de vous restreindre chaque mois. <button class="link" data-act="tab" data-v="budget">Les prévoir dans la page Budget</button>', 'Plus gros mois') + tbl('under', 'Budget trop large', 'La dépense reste nettement sous le budget presque tous les mois. La différence peut aller à l’épargne.', 'Mois en dessous'), fine = rows.filter(x => x.b && x.h.kind === 'ok');
  const rises = M.recurring(st.txs).filter(x => x.last - x.first > 100 && ['essential', 'flexible'].includes(catOf(x.cat).type));
  return `<section class="hero"><div><p class="lab">${more >= 0 ? 'Épargne supplémentaire possible' : 'Votre épargne dépasse le montant sans risque'}</p><p class="big">${money(Math.abs(more))}</p><p class="sub">${more >= 0 ? `Par mois, en plus des ${money(k.saved)} que vous épargnez déjà${a.eff ? `, dont ${money(a.eff)} grâce aux efforts cochés` : ', sans changer vos dépenses'}.` : `Vous épargnez ${money(k.saved)} par mois, mais votre excédent ${a.possible ? `ne garantit que ${money(a.possible)}` : 'ne garantit rien'} trois mois sur quatre. Cochez des efforts ci-dessous pour combler l’écart.`}</p>${provision() ? `<p class="hint">Après ${money(provision())} par mois pour vos dépenses à prévoir.</p>` : ''}${oddNote(last12Real())}</div>
  <dl><div><dt>Épargné aujourd’hui</dt><dd>${money(k.saved)}</dd></div><div><dt>Possible sans risque</dt><dd>${money(a.possible)}</dd></div>${goal ? `<div><dt>Votre objectif</dt><dd>${money(goal)}</dd></div>` : ''}</dl></section>
  ${a.unk > 1000 ? `<p class="note">${money(a.unk)} par mois ne sont pas classés. Ces conseils seront plus justes une fois ces dépenses triées. <button class="link" data-act="go" data-v="sort">Les classer</button></p>` : ''}
  <section class="card"><h2>Où en est votre épargne ?</h2>${goal ? `<p>Objectif atteint <b>${hit} mois sur ${n}</b>. ${a.possible >= goal ? 'Il est réaliste au vu de vos dépenses' + (k.cautious < goal ? ', avec les efforts cochés.' : ' actuelles.') : `Il manque ${money(goal - a.possible)} par mois pour le tenir sans risque.`}</p>` : '<p>Fixez un montant à épargner dans l’onglet Objectifs pour le comparer à vos habitudes.</p>'}${a.left > 1000 ? `<p>En moyenne, <b>${money(a.left)} par mois restent sur votre compte</b> sans être épargnés. Un virement automatique le jour du salaire est souvent plus simple que de réduire une dépense.</p>` : a.left < -1000 ? `<p>Vous versez en moyenne ${money(-a.left)} de plus que votre excédent : le solde du compte baisse.</p>` : ''}</section>
  <section class="card"><h2>Écarts réguliers avec le budget</h2>${gaps || '<p>Aucun écart régulier sur ces mois.</p>'}${fine.length ? `<p class="hint">Conformes au budget : ${h(fine.map(x => x.c.name).join(', '))}.</p>` : ''}${none.length ? `<p class="hint">Sans budget, donc non comparées : ${h(none.map(x => x.c.name).join(', '))}.</p>` : ''}</section>
  <section class="card"><h2>Quels efforts pour épargner plus ?</h2>${levers.length ? `<p class="hint">Cochez ce qui vous paraît faisable, le total en haut se met à jour. Chaque niveau proposé est votre budget, ou un niveau que vous tenez déjà au moins un mois sur quatre. Les dépenses par à-coups, comme l’école ou les vacances, sont exclues.</p><div class="scroll"><table class="levers"><tr><th><span class="sr">Choisir</span><th>Catégorie<th class="n">Moyenne<th class="n">Niveau visé<th class="n">Gain par mois<th class="n">Gain par an<th class="n">Déjà tenu</tr>${levers.map(x => `<tr><td><input type="checkbox" id="e-${h(x.c.id)}" data-effort="${h(x.c.id)}" ${st.efforts.has(x.c.id) ? 'checked' : ''}><td><label for="e-${h(x.c.id)}">${h(x.c.name)}</label><td class="n">${money(x.h.avg)}<td class="n">${money(x.lv.goal)}<small>${x.lv.basis === 'budget' ? 'votre budget' : 'mois calmes'}</small><td class="n">${money(x.lv.gain)}<td class="n">${money(x.lv.gain * 12)}<td class="n">${x.lv.hits} mois sur ${n}</tr>`).join('')}</table></div>${a.eff ? '<button data-act="effbudget">Fixer ces niveaux comme budgets</button>' : ''}` : '<p>Aucune piste nette : vos dépenses sont stables, ou trop irrégulières pour en tirer un effort mensuel.</p>'}${rises.length ? `<h3>Paiements réguliers en hausse</h3><p class="hint">À renégocier ou à comparer.</p><ul>${rises.map(x => `<li>${h(x.key)} : ${money(x.first, 2)} → ${money(x.last, 2)}, soit ${money((x.last - x.first) * 12)} de plus par an</li>`).join('')}</ul>` : ''}</section>
  <section class="card"><h2>Aller plus loin avec Claude</h2><p>Les conseils ci-dessus sont des calculs faits dans cette page. Pour une question ouverte, par exemple comment arbitrer entre deux objectifs, copiez ce bilan dans une conversation Claude.</p><p class="hint">Le bilan contient vos <b>montants moyens par catégorie</b>, arrondis à 10, votre salaire de référence, vos objectifs et l’épargne de sécurité que vous avez saisie. Il ne contient ni transactions, ni commerçants, ni soldes de compte. Vous le relisez avant de le copier.</p><button data-act="brief">Préparer le bilan pour Claude</button></section>`;
}
// ---------- goals ----------
const rateKey = c => `${S.currency}>${c}`, inOwn = (v, c) => c === S.currency || !c ? v : S.rates[rateKey(c)] > 0 ? v / S.rates[rateKey(c)] : null; // rates are typed in: 1 unit of the app's currency = x
const inCur = (v, c) => new Intl.NumberFormat(loc, { style: 'currency', currency: c || S.currency, currencyDisplay: 'narrowSymbol', maximumFractionDigits: 0 }).format(v / 100);
const goalReady = g => g.target > 0 && /^\d{4}-\d\d$/.test(g.by) && inOwn(1, g.cur) != null;
const goalsHave = () => M.sum(S.goals.map(g => inOwn(g.have || 0, g.cur) ?? 0));
const invested = () => { const x = M.wealthAt(S.wealth, wealthNow()); return x.by.invest; };
const FUND = 'fund';
function goalList() {
  const k = M.capacity(last12()), f = M.fundRange(k), l = S.goals.filter(goalReady).map(g => ({ id: g.id, name: g.name || 'Sans titre', target: inOwn(g.target, g.cur), have: inOwn(g.have || 0, g.cur), by: g.by, own: g.cur && g.cur !== S.currency ? inCur(g.target, g.cur) : '' }));
  return k.n && f.low > 0 ? [{ id: FUND, name: 'Fonds de sécurité', target: S.plan.fund === 'high' ? f.high : f.low, have: S.plan.saved, by: M.addMonths(wealthNow(), 12), flat: true, own: '' }, ...l] : l;
}
const POTS = { saved: 'Ce que vous versez aujourd’hui', target: 'Votre épargne visée', safe: 'Le montant sans risque' };
const potOf = (kind = S.plan.pot ?? 'saved') => kind === 'target' ? target() : kind === 'safe' ? Math.max(0, M.capacity(last12(), provision()).cautious) : Math.max(0, M.capacity(last12()).saved);
const goalRun = (pot = potOf(), l = goalList()) => ({ l, f: M.forecast(l, pot, wealthNow(), S.plan.rate || 0), pot });
const lateBy = (g, o) => o.done ? Math.max(0, M.monthsUntil(g.by, o.done)) : Infinity;
const years = n => n < 24 ? pl(n, 'mois') : `${(n / 12).toLocaleString(loc, { maximumFractionDigits: 1 })} ans`;
function whenText(g, o) {
  if (g.have >= g.target) return 'Atteint.';
  const late = lateBy(g, o); if (!o.done) return `Hors de portée à ce rythme : ${money(o.at)} sur ${money(g.target)} en ${h(mName(g.by))}.`;
  return g.flat ? `Complet vers ${h(mName(o.done))}.` : late ? `Vers ${h(mName(o.done))}, soit ${years(late)} après la date voulue. En ${h(mName(g.by))}, vous auriez ${money(o.at)} sur ${money(g.target)}.` : `À temps, en ${h(mName(o.done))}.`;
}
function goalsTable(full) {
  const { l, f, pot } = goalRun(), wait = S.goals.filter(g => !goalReady(g)), used = M.sum(l.map(g => f[g.id].pay)), need = M.sum(l.map(g => f[g.id].need));
  const row = g => { const o = f[g.id], late = lateBy(g, o), q = g.target ? g.have / g.target : 0, c = !late ? ['ok', '✓', 'À temps'] : late <= 12 ? ['half', '!', 'Retard de moins d’un an'] : ['ko', '×', 'Date hors d’atteinte à ce rythme'];
    return `<tr><td><b>${h(g.name)}</b><small>${money(g.target)}${g.own ? ` (${h(g.own)})` : ''}${g.flat ? '' : `, ${h(mName(g.by, { month: 'short', year: 'numeric' }))}`}</small><td class="gbar"><div class="track wide" role="img" aria-label="${h(money(g.have))} sur ${h(money(g.target))}"><span style="width:${Math.min(100, q * 100)}%"></span></div><small>${pct(Math.floor(q * 100) / 100)}, ${money(g.have)}</small><td class="n" data-l="Attribué">${money(o.pay)}<td class="n" data-l="Nécessaire">${money(o.need)}<td class="n" data-l="Date prévue">${g.have >= g.target ? 'Atteint' : o.done ? h(mName(o.done, { month: 'short', year: 'numeric' })) : 'Plus de 50 ans'}<td class="st"><span class="pt ${c[0]}" role="img" aria-label="${c[2]}" title="${c[2]}">${c[1]}</span></tr>`; };
  return `<section class="card" id="goals"><header><h2>Vos objectifs, par ordre de priorité</h2>${full ? '' : '<button class="link" data-act="tab" data-v="goals">Modifier</button>'}</header>
  <div class="row"><label class="inline">Calculer avec <select data-in="pot">${Object.entries(POTS).map(([a, b]) => `<option value="${a}" ${(S.plan.pot ?? 'saved') === a ? 'selected' : ''}>${b}</option>`).join('')}</select></label><b>${money(pot)} par mois</b></div>
  ${l.length ? `<table class="goals"><tr><th>Objectif<th>Déjà acquis<th class="n">Attribué par mois<th class="n">Nécessaire par mois<th class="n">Date prévue<th class="st"><span class="sr">État</span></tr>${l.map(row).join('')}</table>` : ''}
  ${S.goals.length ? '' : `<p>Aucun projet pour l’instant. ${full ? 'Ajoutez-les ci-dessous.' : '<button class="primary" data-act="newgoal">Ajouter un objectif</button>'}</p>`}
  ${wait.length ? `<p class="note">${h(wait.map(g => g.name || 'Sans titre').join(', '))} : ${wait.length < 2 ? 'non calculé' : 'non calculés'}. Il manque un montant, une date ou un taux de change.${full ? '' : ' <button class="link" data-act="tab" data-v="goals">Compléter</button>'}</p>` : ''}
  ${l.length ? `<p class="hint">Chaque objectif reçoit ce qu’il lui faut pour être à l’heure, dans l’ordre du tableau, tant qu’il reste de l’épargne.${need > pot + 100 ? ` Il manque ${money(need - pot)} par mois pour tenir toutes les dates.` : pot - used > 100 ? ` ${money(pot - used)} par mois ne sont encore affectés à rien.` : ''}</p>` : ''}${full ? '' : '</section>'}`;
}
function goalsHero() {
  const { l, f } = goalRun(), need = M.sum(l.map(g => f[g.id].need)), k = M.capacity(last12(), provision()), safe = Math.max(0, k.cautious), gap = need - safe;
  return `<section class="hero"><div><p class="lab">Nécessaire chaque mois pour tenir toutes vos dates</p><p class="big">${money(need)}</p><p class="sub">${!S.goals.length ? 'Pour le fonds de sécurité seulement. Ajoutez vos projets ci-dessous.' : gap <= 100 ? 'C’est compatible avec ce qui vous reste au moins trois mois sur quatre.' : k.avg >= need ? 'Votre excédent moyen le permettrait, mais pas les mois les plus serrés.' : `C’est ${money(need - Math.max(0, k.avg))} de plus que votre excédent moyen. Il faudra choisir : repousser une date, réduire un montant, emprunter une partie, ou augmenter l’excédent.`}</p></div>
  <dl><div><dt>Versé aujourd’hui</dt><dd>${money(k.saved)}</dd></div><div><dt>Possible sans risque</dt><dd>${money(safe)}</dd></div><div><dt>Excédent moyen</dt><dd>${money(k.avg)}</dd></div></dl></section>`;
}
function overGiven() { // the same savings cannot serve two goals
  const x = M.wealthAt(S.wealth, wealthNow(), accountAt(wealthNow())?.v ?? null), have = x.by.cash + x.by.invest + Math.max(0, x.account ?? 0), given = goalsHave() + S.plan.saved;
  return S.wealth.items.length && given > have + 100 ? `<p class="note">Vous avez affecté ${money(given)} à vos objectifs, fonds de sécurité compris, mais votre épargne, vos placements et vos comptes totalisent ${money(have)}. Une même somme est sans doute comptée deux fois.</p>` : '';
}
const goalsOut = () => `${goalsHero()}${goalsTable(true)}<label class="inline">Rendement annuel supposé (%) <input type="number" class="tiny" min="0" max="15" step="0.5" inputmode="decimal" value="${S.plan.rate || ''}" placeholder="0" data-in="rate"></label><p class="hint">À 0, seuls vos versements comptent. Un rendement n’est jamais garanti, et l’inflation, non comptée, joue en sens inverse. Le fonds de sécurité est calculé sans rendement, à compléter en 12 mois.</p>${overGiven()}</section>`;
function goalsView() {
  const y0 = +thisMonth().slice(0, 4), cur = [...new Set([S.currency, 'EUR', 'GBP', 'USD', 'CHF'])], foreign = [...new Set(S.goals.map(g => g.cur).filter(c => c && c !== S.currency))], m = last12Real().at(-1), full = last12().filter(x => x.complete), k = M.capacity(last12());
  return `<div id="goalsOut">${goalsOut()}</div><section class="card" id="goalForm"><h2>Modifier vos objectifs</h2>
  ${S.goals.map((g, i) => { const [yy, mm] = (g.by || '-').split('-'); return `<div class="goal"><label class="t">Titre<input value="${h(g.name)}" placeholder="Par exemple, achat immobilier" data-g="${h(g.id)}" data-f="name"></label><label>Montant cible<input type="number" min="0" step="100" inputmode="decimal" value="${g.target / 100 || ''}" placeholder="Montant" data-g="${h(g.id)}" data-f="target"></label><label>Déjà acquis<input type="number" min="0" step="100" inputmode="decimal" value="${g.have / 100 || ''}" placeholder="0" data-g="${h(g.id)}" data-f="have"></label><label>Devise<select data-g="${h(g.id)}" data-f="cur">${[...new Set([...cur, g.cur || S.currency])].map(c => `<option ${c === (g.cur || S.currency) ? 'selected' : ''}>${c}</option>`).join('')}</select></label><label>Mois<select data-g="${h(g.id)}" data-f="mm">${Array.from({ length: 12 }, (_, n) => String(n + 1).padStart(2, '0')).map(x => `<option value="${x}" ${x === (mm || '12') ? 'selected' : ''}>${mName('2025-' + x, { month: 'long' })}</option>`).join('')}</select></label><label>Année<select data-g="${h(g.id)}" data-f="yy"><option value="">Choisir</option>${[...new Set([...(yy ? [+yy] : []), ...Array.from({ length: 41 }, (_, n) => y0 + n)])].sort().map(x => `<option ${x === +yy ? 'selected' : ''}>${x}</option>`).join('')}</select></label><div class="acts">${i ? `<button data-act="upgoal" data-v="${h(g.id)}">Monter d’un rang</button>` : ''}<button class="link" data-act="delgoal" data-v="${h(g.id)}">Supprimer</button></div></div>`; }).join('')}
  <button class="${S.goals.length ? '' : 'primary'}" data-act="newgoal">Ajouter un objectif</button>
  ${foreign.map(c => `<label class="ask">Taux de change : 1 ${h(S.currency)} vaut combien de ${h(c)} ?<input type="number" min="0" step="0.001" inputmode="decimal" value="${S.rates[rateKey(c)] || ''}" placeholder="Taux du jour" data-fx="${h(c)}"></label>`).join('')}${foreign.length ? '<p class="hint">Cherchez le taux du jour et mettez-le à jour de temps en temps. L’application ne se connecte à aucun service pour le lire. Si la livre baisse, un objectif en euros devient plus cher pour vous.</p>' : ''}<p class="hint">« Déjà acquis » ne doit compter chaque somme que pour un seul objectif. Pour un achat immobilier avec un prêt, indiquez l’apport et les frais, pas le prix du bien.</p></section>
  ${m ? `<div class="two">${targetCard(m, k, full)}${fundCard(m, k)}</div>` : ''}`;
}
// ---------- home ----------
function monthLine() {
  const m = st.months.filter(x => x.complete).at(-1); if (!m) return ''; const t = target(), d = m.saved - t;
  return `<section class="card"><header><h2>${h(mName(m.month))[0].toUpperCase() + h(mName(m.month)).slice(1)} en une ligne</h2><button class="link" data-act="tab" data-v="overview">Voir les dépenses</button></header><div class="line3"><div><span>Revenus</span><b>${money(m.income)}</b></div><i aria-hidden="true">−</i><div><span>Dépenses</span><b>${money(m.spending)}</b></div><i aria-hidden="true">=</i><div><span>Excédent</span><b class="${m.net < 0 ? 'over' : ''}">${money(m.net)}</b></div><i aria-hidden="true">→</i><div><span>Épargne versée</span><b>${money(m.saved)}</b></div></div><p>${t ? d >= -99 ? `Votre épargne visée, ${money(t)}, est atteinte.` : `Il a manqué ${money(-d)} pour atteindre votre épargne visée de ${money(t)}.` : '<button class="link" data-act="tab" data-v="goals">Fixer une épargne visée par mois</button>'}</p></section>`;
}
function brakes() {
  const { rows } = adviceData(), top = rows.filter(x => x.b && x.h.gap > 500).sort((a, b) => b.h.gap - a.h.gap).slice(0, 3), base = goalRun();
  if (!rows.some(x => x.b)) return `<section class="card"><h2>Ce qui freine vos objectifs</h2><p>Fixez des budgets par catégorie pour voir ce que chaque dépassement vous coûte en retard. <button class="link" data-act="tab" data-v="overview">Fixer les budgets</button></p></section>`;
  const effect = gap => { const more = M.forecast(base.l, base.pot + gap, wealthNow(), S.plan.rate || 0); let best = null; for (const g of base.l) { const a = base.f[g.id], b = more[g.id]; if (a.done && b.done) { const n = M.monthsUntil(b.done, a.done); if (n > (best?.n ?? 0)) best = { g, n }; } else if (b.done && !best) best = { g, n: 0 }; } return !best ? 'Pas d’effet sur vos dates' : best.n ? `${years(best.n)} de retard sur ${h(best.g.name)}` : `${h(best.g.name)} redeviendrait atteignable`; };
  return `<section class="card"><h2>Ce qui freine vos objectifs</h2>${top.length ? `<div class="scroll"><table><tr><th>Catégorie<th class="n">Au-dessus du budget<th class="pl">Ce que cela coûte</tr>${top.map(x => `<tr><td><button class="link plain" data-act="cat" data-v="${h(x.c.id)}">${h(x.c.name)}</button><td class="n over">+${money(x.h.gap)} par mois<td class="pl">${effect(x.h.gap)}</tr>`).join('')}</table></div><p class="hint">Moyenne sur 12 mois, en supposant que l’argent économisé soit vraiment épargné.</p>` : '<p>Aucune catégorie ne dépasse nettement son budget en moyenne.</p>'}</section>`;
}
// ---------- what if the allowances stop ----------
const useCash = (all) => { const c = S.wealth.items.filter(i => i.kind === 'cash').map(i => M.valueAt(S.wealth, i.id, wealthNow())).filter(Boolean); return c.length ? Math.max(0, M.sum(c.map(x => x.v)) - S.plan.reserve - (all ? 0 : Math.max(0, goalsHave() - invested()))) : null; }; // money already given to a goal is not counted again
function scenarioOut() {
  const k = M.capacity(last12()), ref = salaryNow().ref, w = M.withoutAllowances(k, ref, S.plan.deductions, S.categories, S.plan.newSalary, S.plan.extra), cash = useCash(true) ?? S.plan.saved, goal = target(), f = M.fundRange(w), row = (n, a, b, good) => `<tr><td>${n}<td class="n">${money(a)}<td class="n">${money(b)}<td class="n ${Math.abs(b - a) < 100 ? '' : b > a === good ? 'in' : 'over'}">${b - a > 0 ? '+' : ''}${money(b - a)}</tr>`;
  const months = w.net < 0 ? Math.floor(cash / -w.net) : 0;
  return `<p class="mid">${money(Math.abs(w.net))} <small>${w.net < 0 ? 'manqueraient chaque mois' : 'resteraient chaque mois'}</small></p>
  <div class="scroll"><table><tr><th>Par mois<th class="n">Aujourd’hui<th class="n">Sans primes<th class="n">Écart</tr>${row('Revenus', k.income, w.income, true)}${row('Dépenses', k.spending, w.spending, false)}${row('Excédent', k.avg, w.net, true)}</table></div>
  <ul>${w.lost ? `<li>Les primes supprimées représentent <b>${pct(w.share)}</b> de vos revenus.</li>` : ''}${w.net < 0 ? `<li>${cash ? `Votre épargne disponible, ${money(cash)}, tiendrait <b>${months < 1 ? 'moins d’un mois' : pl(months, 'mois')}</b>.` : 'Notez votre épargne disponible dans l’onglet Patrimoine pour savoir combien de temps elle tiendrait.'}</li><li>Pour tenir un an sans rien changer, il faudrait <b>${money(-w.net * 12)}</b> de côté.</li>` : ''}${goal ? `<li>${w.net >= goal ? `Votre objectif d’épargne de ${money(goal)} resterait possible en moyenne.` : `Pour garder votre objectif d’épargne de ${money(goal)}, il faudrait trouver <b>${money(goal - w.net)} par mois</b>, en salaire ou en dépenses.`}</li>` : ''}<li>Fonds de sécurité à viser alors : ${money(f.low)} à ${money(f.high)}.</li></ul>`;
}
function scenarioCard() {
  const l = S.plan.deductions.filter(d => d.amount > 0), per = d => d.per === 'year' ? d.amount / 12 : d.amount;
  return `<section class="card" id="scenario"><h2>Et si vos primes s’arrêtaient ?</h2>${l.length ? `<p class="hint">Fin d’expatriation, changement d’employeur : vos primes disparaissent, mais le loyer ou l’école restent. Ajustez chaque ligne, en montants par mois.</p>
  <div class="scroll"><table class="scen"><tr><th>Dépense<th class="n">Prime<th>Supprimée<th class="n">Coût ensuite</tr>${S.plan.deductions.map((d, i) => d.amount > 0 ? `<tr><td>${h(d.cat && cats.has(d.cat) ? catOf(d.cat).name : 'Autre')}<td class="n">${money(per(d))}<td class="oddc"><label><input type="checkbox" data-sc="${i}" data-f="gone" ${d.keep ? '' : 'checked'} aria-label="Prime supprimée"></label><td class="n"><input type="number" min="0" step="10" inputmode="decimal" value="${d.after == null ? '' : d.after / 100}" placeholder="${Math.round(per(d) / 100)}" data-sc="${i}" data-f="after" aria-label="Coût ensuite">` : '').join('')}</table></div>
  <p class="hint">Laissez vide si la dépense reste la même. Mettez 0 si elle disparaît, par exemple une école publique.</p>` : `<p>Indiquez d’abord les primes qui paient votre loyer ou l’école, dans <b>Salaire net de référence</b>. <button class="link" data-act="tab" data-v="budget">Ouvrir la page Budget</button></p>`}
  <div class="form"><label>Nouveau salaire net par mois<input type="number" min="0" step="50" inputmode="decimal" value="${S.plan.newSalary == null ? '' : S.plan.newSalary / 100}" placeholder="${Math.round(salaryNow().ref / 100)}" data-sc="plan" data-f="newSalary"></label><label>Dépenses payées directement par l’employeur<input type="number" min="0" step="50" inputmode="decimal" value="${S.plan.extra / 100 || ''}" placeholder="Par mois" data-sc="plan" data-f="extra"></label></div><p class="hint">La seconde case sert à ce qui n’apparaît pas dans vos relevés et serait ensuite à votre charge, comme une assurance santé.</p>
  <div id="scOut">${scenarioOut()}</div><p class="hint">Calcul sur vos 12 derniers mois complets, en montants nets. L’impôt, les frais de déménagement et le coût de la vie dans un autre pays ne sont pas estimés.</p></section>`;
}
// ---------- wealth: typed in by hand once a month, plus the balance read from the statements ----------
const wealthNow = () => { const last = st.months.at(-1)?.month; return st.demo && last ? last : thisMonth(); };
function accountAt(month) {
  const a = st.months[0]?.month, last = st.txs.at(-1)?.date; if (!st.bal.at || !last || S.wealth.account === false || month < a) return null;
  const end = `${month}-${new Date(Date.UTC(+month.slice(0, 4), +month.slice(5), 0)).getUTCDate()}`; return { v: st.bal.at(end < last ? end : last), d: end < last ? end : last };
}
const wMonth = () => st.wmonth ?? wealthNow();
function wealthOut() {
  const w = S.wealth, m = wMonth(), acc = accountAt(m), x = M.wealthAt(w, m, acc?.v ?? null), k = M.capacity(last12()), typed = M.wealthMonths(w).filter(q => q <= m), year = `${m.slice(0, 4) - 1}${m.slice(4)}`, a = typed.find(q => q >= year), b = typed.at(-1);
  if (!w.items.length || !typed.length) return `<section class="hero"><div><p class="lab">Patrimoine net</p><p class="big">${x.n ? money(x.net) : 'n. d.'}</p><p class="sub">${acc ? 'Pour l’instant, seul le solde lu dans vos relevés est compté. ' : ''}Ajoutez ci-dessous vos livrets, placements, biens et dettes, puis mettez-les à jour une fois par mois.</p><p><button class="primary" data-act="additem">Ajouter un élément</button></p></div></section>${goalsPart()}${spendPart()}`;
  const ch = a < b ? M.wealthChange(w, a, b) : null, accA = ch && accountAt(a), dNet = ch && ch.net + (acc && accA ? acc.v - accA.v : 0), span = ch ? st.months.filter(q => q.month > a && q.month <= b) : [], full = ch && span.length === M.monthsBetween(a, b).length - 1 && span.every(q => q.complete), paid = M.sum(span.map(q => q.saved));
  const first = typed[0], pts = M.monthsBetween(first, m).map(q => ({ d: `${q}-${new Date(Date.UTC(+q.slice(0, 4), +q.slice(5), 0)).getUTCDate()}`, v: M.wealthAt(w, q, accountAt(q)?.v ?? null).net }));
  const parts = [[acc && 'Comptes lus dans vos relevés', x.account], ...['cash', 'invest', 'locked', 'property'].map(t => [M.WEALTH[t], x.by[t]])].filter(([n, v]) => n && v), top = Math.max(1, ...parts.map(q => q[1]), x.debt);
  return `<section class="hero"><div><p class="lab">Patrimoine net, ${h(mName(m))}</p><p class="big">${money(x.net)}</p><p class="sub">Ce que vous possédez, moins ce que vous devez.${ch?.n ? ` ${dNet < 0 ? 'Baisse' : 'Hausse'} de ${money(Math.abs(dNet))} depuis ${h(mName(a))}, à éléments identiques.` : ''}</p>${m === wealthNow() && b < m ? `<p class="note">Dernière mise à jour : ${h(mName(b))}. <button class="link" data-act="toitems">Mettre à jour les montants</button></p>` : ''}</div>
  <dl><div><dt>Ce que vous possédez</dt><dd>${money(x.assets)}</dd></div><div><dt>Dettes</dt><dd>${money(x.debt ? -x.debt : 0)}</dd></div><div><dt>Disponible rapidement</dt><dd>${money(x.ready)}</dd></div></dl></section>
  ${goalsPart()}${full && ch.n ? `<section class="card"><h2>D’où vient la variation ?</h2><p class="hint">Depuis ${h(mName(a))}. Les marchés ne dépendent pas de vous, l’épargne versée si.</p><table class="why">${[['Épargne versée', paid, 'ce que vous avez mis de côté'], ['Marchés, intérêts et autres versements', ch.saved - paid, 'gains, pertes, ou argent venu d’ailleurs que ce compte'], ['Solde de vos comptes', acc && accA ? acc.v - accA.v : 0, 'argent resté sur le compte'], ['Biens et dettes', ch.net - ch.saved, 'valeur des biens, dettes remboursées']].filter((q, i) => !i || Math.abs(q[1]) >= 100).map(([n, v, t]) => `<tr><td><b>${n}</b><small>${t}</small><td class="n ${v < 0 ? 'over' : ''}">${v > 0 ? '+' : ''}${money(v)}</tr>`).join('')}<tr><td><b>Variation totale</b><td class="n"><b>${dNet > 0 ? '+' : ''}${money(dNet)}</b></tr></table></section>` : ''}${spendPart()}
  ${pts.length > 1 ? `<section class="card"><header><h2>Évolution du patrimoine net</h2></header>${lineChart('wealth', pts, 'Évolution du patrimoine net')}<p class="hint">Un mois sans saisie reprend la dernière valeur connue. Un élément ajouté en cours de route fait monter la courbe sans que ce soit un gain.</p></section>` : ''}
  <section class="card"><h2>Répartition</h2><div class="scroll"><table class="bars"><tr><th>Type<th class="wide"><th class="n">Montant<th class="n">Part</tr>${parts.map(([n, v]) => `<tr><td>${h(n)}<td class="wide"><span style="width:${Math.max(0, v / top * 100)}%"></span><td class="n">${money(v)}<td class="n">${x.assets > 0 ? pct(v / x.assets) : ''}</tr>`).join('')}${x.debt ? `<tr><td>Dettes<td class="wide"><span class="owed" style="width:${x.debt / top * 100}%"></span><td class="n">${money(-x.debt)}<td></tr>` : ''}</table></div>
  ${k.essential > 0 ? `<p>Votre épargne disponible et vos comptes couvrent <b>${(x.ready / k.essential).toLocaleString(loc, { maximumFractionDigits: 1 })} mois</b> de dépenses essentielles.</p>` : ''}</section>`;
}
const goalsPart = () => st.txs.length ? goalsTable() : '', spendPart = () => st.txs.length ? monthLine() + brakes() : '';
function wealthView() {
  const w = S.wealth, m = wMonth(), acc = accountAt(m), now = wealthNow(), list = [now]; for (let i = 1; i < 36; i++) { const [y, n] = list[i - 1].split('-').map(Number); list.push(n === 1 ? `${y - 1}-12` : `${y}-${String(n - 1).padStart(2, '0')}`); }
  return `${issues()}<div id="wealthOut">${wealthOut()}</div><section class="card" id="items"><header><h2>Vos éléments</h2><label class="inline">Valeurs à fin <select data-in="wmonth">${list.map(q => `<option value="${q}" ${q === m ? 'selected' : ''}>${h(mName(q))}</option>`).join('')}</select></label></header>
  ${st.bal.at ? `<label class="inline"><input type="checkbox" data-in="waccount" ${w.account === false ? '' : 'checked'}> Compter le solde lu dans vos relevés${acc ? ` : ${money(acc.v)} le ${h(dShort(acc.d))}` : ''}</label>${st.bal.missing.length ? `<p class="hint">Sans ${h(st.bal.missing.join(', '))} : ces relevés n’indiquent pas de solde. Ajoutez ce compte à la main.</p>` : ''}` : '<p class="hint">Vos relevés n’indiquent pas de solde : ajoutez aussi votre compte courant ci-dessous.</p>'}
  ${w.items.map(i => { const v = w.values[i.id]?.[m], old = v == null ? M.valueAt(w, i.id, m) : null; return `<div class="asset"><label>Nom<input value="${h(i.name)}" placeholder="Par exemple, Cash ISA" data-w="${h(i.id)}" data-f="name"></label><label>Type<select data-w="${h(i.id)}" data-f="kind">${Object.entries(M.WEALTH).map(([a, b]) => `<option value="${a}" ${a === i.kind ? 'selected' : ''}>${b}</option>`).join('')}</select></label><label>${i.kind === 'debt' ? 'Reste à payer' : 'Valeur'}<input type="number" min="0" step="10" inputmode="decimal" value="${v == null ? '' : v / 100}" placeholder="${old ? Math.round(old.v / 100) : 'Montant'}" data-w="${h(i.id)}" data-f="value"></label><button class="link" data-act="delitem" data-v="${h(i.id)}">Supprimer</button>${old ? `<small>Valeur reprise de ${h(mName(old.from))}</small>` : ''}</div>`; }).join('')}
  <button class="${w.items.length ? '' : 'primary'}" data-act="additem">Ajouter un élément</button><p class="hint">Un compte en euros se saisit converti dans la devise de l’application. Ces montants restent sur cet appareil et font partie du fichier de réglages : gardez ce fichier privé.</p></section>`;
}
function briefText() {
  const a = adviceData(), s = salaryNow(), n = a.l.length, r = v => money(Math.round(v / 1000) * 1000);
  return `Voici le bilan mensuel de mes finances personnelles, en ${S.currency}, moyennes sur ${n} mois. Aide-moi à trouver comment épargner davantage.

Salaire net de référence : ${r(s.ref)}
Revenus totaux : ${r(a.k.income)}
Dépenses essentielles : ${r(a.k.essential)}
Dépenses non essentielles et non classées : ${r(a.k.spending - a.k.essential)}
Épargne versée : ${r(a.k.saved)}
Objectif d’épargne : ${a.goal ? r(a.goal) : 'aucun'}
Excédent disponible au moins trois mois sur quatre${provision() ? ', après provision' : ''} : ${r(a.k.cautious)}${provision() ? `\nProvision pour les dépenses annuelles ou irrégulières : ${r(provision())}` : ''}${a.l.length && st.txs.some(t => t.odd) ? '\nLes dépenses exceptionnelles sont exclues de ces moyennes.' : ''}
Épargne de sécurité déjà constituée : ${r(S.plan.saved)}
Fonds de sécurité visé : ${r(M.fundRange(a.k).low)} à ${r(M.fundRange(a.k).high)}
${goalList().filter(g => !g.flat).map(g => `Objectif : ${g.name}, ${r(g.target)} pour ${mName(g.by)}, dont ${r(g.have)} déjà acquis\n`).join('')}
Par catégorie (type ; budget ; moyenne ; mois au-dessus du budget) :
${a.rows.filter(x => x.b || x.h.avg > 500).map(x => `- ${x.c.name} (${M.TYPES[x.c.type]}) : ${x.b ? r(x.b) : 'sans budget'} ; ${r(x.h.avg)} ; ${x.b ? `${x.h.over} sur ${n}` : 'n. d.'}`).join('\n')}

Réponds en français :
1. Les trois actions les plus efficaces, avec le gain mensuel estimé et l’effort demandé.
2. Les budgets à revoir, à la hausse ou à la baisse.
3. Les risques ou hypothèses à vérifier dans ces chiffres.
Pose-moi d’abord tes questions si une information importante manque. N’invente aucun chiffre.`;
}
function brief() {
  const d = dialog(`<h2>Bilan pour Claude</h2><p>Relisez le texte, modifiez-le si besoin, puis copiez-le.</p><textarea rows="16" spellcheck="false">${h(briefText())}</textarea><div class="row"><button class="primary" data-x="copy">Copier</button><button data-x="close">Fermer</button></div>`); d.onclose = null;
  d.onclick = async e => { const x = e.target.dataset?.x, t = $('textarea', d); if (x === 'copy') { t.select(); try { await navigator.clipboard.writeText(t.value); } catch { document.execCommand('copy'); } e.target.textContent = 'Copié'; } if (x === 'close') { d.onclick = null; d.close(); } };
}
const cumCard = () => { const c = cumulative(); return c.length > 1 && c.some(x => x.v) ? `<section class="card"><header><h2>Total versé en épargne</h2><p class="hint">${money(c.at(-1).v)} depuis ${h(mName(st.months[0].month))}</p></header>${lineChart('cum', c, 'Épargne cumulée')}<p class="hint">Versements moins retraits. Les gains et pertes des placements ne sont pas inclus.</p></section>` : ''; };
const HOW = { pair: 'virement entre vos comptes', you: 'votre correction', one: 'vous, celle-ci seulement', rule: 'mot-clé', known: 'enseigne connue', ai: 'IA' };
function txList() {
  const q = P.norm(st.q), ms = new Set(inRange().map(m => m.month)), l = st.txs.filter(t => ms.has(t.date.slice(0, 7)) && (!st.month || t.date.startsWith(st.month)) && (!st.cat || (st.cat === 'odd' ? t.odd : t.cat === st.cat)) && (!q || P.norm(t.desc).includes(q))).reverse();
  return `<p class="hint">${pl(l.length, 'transaction')}, total ${money(M.sum(l.map(t => t.cents)), 2)}</p><div class="scroll"><table class="tx"><tr><th>Date<th>Libellé<th>Catégorie<th class="n">Montant<th>Exceptionnelle</tr>${l.slice(0, st.shown).map(t => `<tr><td class="nw">${h(dShort(t.date))}<td>${h(t.desc)}<td><select data-tx="${h(t.id)}" aria-label="Catégorie">${options(t.cat)}<option value="+">Nouvelle catégorie…</option></select><small>${HOW[t.how] || ''}</small><td class="n${t.cents > 0 ? ' in' : ''}">${t.cents > 0 ? '+' : ''}${money(t.cents, 2)}<td class="oddc">${catOf(t.cat).type === 'ignore' ? '' : `<label><input type="checkbox" data-odd="${h(t.id)}" ${t.odd ? 'checked' : ''} aria-label="Exceptionnelle, ${h(t.desc)}"></label>`}</tr>`).join('')}</table></div>${l.length > st.shown ? '<button data-act="more">Afficher plus</button>' : ''}`;
}
const txView = () => `<section class="card"><div class="filters"><input type="search" placeholder="Rechercher un libellé" value="${h(st.q)}" data-in="q" aria-label="Rechercher"><select data-in="cat" aria-label="Filtrer par catégorie">${options(st.cat, `<option value="">Toutes les catégories</option><option value="odd" ${st.cat === 'odd' ? 'selected' : ''}>Exceptionnelles seulement</option>`)}</select><select data-in="month" aria-label="Mois"><option value="">Tous les mois</option>${inRange().map(m => `<option value="${m.month}" ${st.month === m.month ? 'selected' : ''}>${h(mName(m.month))}</option>`).reverse().join('')}</select></div><p class="hint">Changez une catégorie et toutes les transactions de ce commerçant suivent, y compris dans les prochains relevés. Cochez <b>Exceptionnelle</b> pour un montant qui ne se reproduira pas : il reste dans vos mois et votre solde, mais sort des moyennes, des budgets et des conseils.</p><div id="list">${txList()}</div></section>`;
function unknowns() { const m = new Map(); for (const t of st.txs) if (t.cat === 'none' && t.key !== 'unknown') { const id = M.memoryKey(t), x = m.get(id) ?? { key: t.key, dir: t.cents < 0 ? 'out' : 'in', n: 0, personal: false }; x.n++; x.personal ||= M.looksPersonal(t.desc); m.set(id, x); } return [...m.values()].sort((a, b) => b.n - a.n); }
// Sections of the categories page fold in place, without a redraw, so that text being typed survives. Closed ones are remembered.
const closed = new Set((() => { try { return JSON.parse(localStorage.getItem('finance-closed')) ?? []; } catch { return []; } })());
const keepClosed = () => { try { localStorage.setItem('finance-closed', JSON.stringify([...closed])); } catch { } };
const folding = (id, title, note, body) => `<details class="card fold" id="${id}" data-fold="${id}" ${closed.has(id) ? '' : 'open'}><summary><i aria-hidden="true"></i><h2>${title}</h2><span>${note}</span></summary>${body}</details>`;
document.addEventListener('toggle', e => { const id = e.target.dataset?.fold; if (id) { e.target.open ? closed.delete(id) : closed.add(id); keepClosed(); } }, true);
// What is left to file, one line per merchant, largest amounts first. Rows with a masked label cannot be grouped.
function toSort() { const g = new Map(); for (const t of st.txs) if (t.cat === 'none') { const masked = t.key === 'unknown', id = masked ? t.id : M.memoryKey(t), x = g.get(id) ?? { id: t.id, key: masked ? 'Libellé masqué' : t.key, masked, into: t.cents > 0, n: 0, sum: 0 }; x.n++; x.sum += Math.abs(t.cents); x.id = t.id; x.desc = t.desc; x.last = t.date; g.set(id, x); } return [...g.values()].sort((a, b) => b.sum - a.sum); }
function sortCard() {
  const l = toSort(), all = st.txs.filter(t => catOf(t.cat).type !== 'ignore'), amt = a => M.sum(a.map(t => Math.abs(t.cents))), done = all.filter(t => t.cat !== 'none'), left = M.sum(l.map(x => x.sum)), n = st.sortAll ? l.length : 10, few = !st.demo && Object.keys(S.learned).length < 20;
  const floor = v => Math.floor(v * 100) + ' %', share = left ? l.slice(0, 10).reduce((a, x) => a + x.sum, 0) / left : 0;
  if (!l.length) return '';
  return folding('sort', 'À classer', pl(l.length, 'ligne'), `<p class="mid">${floor(amt(done) / amt(all))} <small>des montants sont classés, et ${floor(done.length / all.length)} des transactions</small></p>
  <div class="track wide" role="img" aria-label="${floor(amt(done) / amt(all))} des montants classés"><span style="width:${amt(done) / amt(all) * 100}%"></span></div>
  <p>Choisissez une catégorie par commerçant : toutes ses transactions suivent, y compris dans les prochains relevés.${l.length > 10 ? ` Les 10 premiers représentent <b>${floor(share)}</b> du montant restant.` : ''}</p>
  ${few ? '<p class="note">Vous avez déjà un fichier finance-settings.json ? Chargez-le d’abord : il contient vos catégories et les commerçants déjà classés. Vos corrections faites ici sont conservées. <label class="btn">Charger mes réglages<input type="file" accept=".json" hidden data-in="settings"></label></p>' : ''}
  <div class="scroll"><table class="sorter"><tr><th>Commerçant<th class="n">Total<th>Catégorie</tr>${l.slice(0, n).map(x => `<tr><td><b>${h(x.key)}</b><small>${x.into ? 'Entrée' : 'Sortie'}, ${x.n < 2 ? `le ${h(dShort(x.last))}` : `${x.n} fois, dernière le ${h(dShort(x.last))}`}</small>${x.masked ? '' : `<small>${h(x.desc)}</small>`}<td class="n">${money(x.sum)}<td><select data-tx="${h(x.id)}" aria-label="Catégorie, ${h(x.key)}">${options('none')}<option value="+">Nouvelle catégorie…</option></select></tr>`).join('')}</table></div>${l.length > n ? `<button data-act="sortall">Tout afficher (${l.length})</button>` : ''}`);
}
function catsView() {
  const u = unknowns(), learned = Object.entries(S.learned), count = {}; st.txs.forEach(t => count[t.cat] = (count[t.cat] || 0) + 1);
  return `${sortCard()}${folding('ask', 'Faire classer le reste par Claude', u.length ? pl(u.length, 'commerçant') : '', `${u.length ? `<p>${pl(u.length, 'commerçant')} sans règle ni correction. Claude peut proposer une catégorie pour chacun. Seuls les commerçants cochés, le sens (entrée ou sortie) et le nom et le type de vos catégories sont transmis. Les montants, les dates et les soldes ne le sont pas.</p><div class="pick">${u.map(x => `<label><input type="checkbox" value="${h(x.key)}" data-dir="${x.dir}" ${x.personal ? '' : 'checked'}>${h(x.key)} <small>${x.dir === 'in' ? 'entrée' : 'sortie'}, ${x.n}×${x.personal ? ', peut-être une personne' : ''}</small></label>`).join('')}</div><ol class="steps"><li><b>Copiez la liste</b> et collez-la dans une nouvelle conversation Claude.<br><button class="primary" data-act="askcopy">Copier la liste pour Claude</button></li><li><b>Copiez la réponse de Claude</b> et collez-la ici.<br><textarea id="answer" rows="5" spellcheck="false" placeholder="commerçant = catégorie" aria-label="Réponse de Claude"></textarea><button data-act="askread">Appliquer la réponse</button></li></ol>${st.aiMsg ? `<p class="note" role="status">${h(st.aiMsg)}</p>` : ''}<details><summary>Automatiser avec une clé API</summary><div class="filters"><input type="password" autocomplete="off" placeholder="Clé API Anthropic" value="${h(st.apiKey)}" data-in="key" aria-label="Clé API Anthropic"><select data-in="model" aria-label="Modèle">${MODELS.map(([a, b]) => `<option value="${a}" ${a === st.model ? 'selected' : ''}>${b}</option>`).join('')}</select><button class="primary" data-act="ai">Envoyer les commerçants cochés</button></div><p class="hint">La clé n’est gardée que jusqu’à la fermeture ou au rechargement de cette page. L’utilisation est facturée à votre compte API, séparément de votre abonnement Claude.</p></details>` : `<p>${h(st.aiMsg)} Toutes les transactions ont une catégorie.</p>`}`)}
  ${folding('list', 'Catégories', S.categories.length, `<p class="hint">Les mots-clés sont cherchés comme mots entiers dans le libellé. Les dépenses essentielles et non essentielles déterminent votre fonds de sécurité. Le type Ignoré sert aux mouvements entre vos propres comptes.</p><div class="scroll"><table class="cats"><tr><th>Nom<th>Type<th>Mots-clés, séparés par des virgules<th class="n">Utilisée<th></tr>${S.categories.map(c => `<tr><td><input value="${h(c.name)}" data-cat="${h(c.id)}" data-f="name" aria-label="Nom"><td><select data-cat="${h(c.id)}" data-f="type" aria-label="Type">${Object.entries(M.TYPES).map(([k, v]) => `<option value="${k}" ${k === c.type ? 'selected' : ''}>${v}</option>`).join('')}</select><td><input class="kw" value="${h(c.keywords.join(', '))}" data-cat="${h(c.id)}" data-f="keywords" aria-label="Mots-clés"><td class="n">${count[c.id] || 0}<td><button class="link" data-act="delcat" data-v="${h(c.id)}">Supprimer</button></tr>`).join('')}</table></div><button data-act="addcat">Ajouter une catégorie</button>`)}
  ${folding('learned', 'Ce que l’application a appris de vous', learned.length ? pl(learned.length, 'commerçant') : '', `${learned.length || Object.keys(S.overrides).length ? `<div class="chips">${learned.slice(0, st.allLearned ? 1e6 : 40).map(([k, v]) => `<span>${h(M.memoryLabel(k))} → ${h(catOf(v).name)} <button data-act="forget" data-v="${h(k)}" aria-label="Oublier ${h(k)}">×</button></span>`).join('')}</div>${learned.length > 40 && !st.allLearned ? `<button data-act="alllearned">Tout afficher (${learned.length})</button>` : ''}${Object.keys(S.overrides).length ? `<p class="hint">${pl(Object.keys(S.overrides).length, 'correction individuelle')}. <button class="link" data-act="clearone">Les effacer</button></p>` : ''}` : '<p>Rien pour l’instant. Corrigez une catégorie dans Transactions et elle apparaîtra ici.</p>'}`)}
  ${folding('keepset', 'Conserver ces réglages', '', `<p class="hint">${st.synced ? `Enregistrés dans ce navigateur et dans ${SETTINGS_FILE}, dans votre dossier de relevés.` : 'Enregistrés dans ce navigateur seulement. Effacer les données du navigateur les supprimerait.'}</p><div class="row">${st.handle && !st.demo && !st.synced ? '<button class="primary" data-act="sync">Enregistrer aussi dans mon dossier</button>' : ''}<button data-act="export">Télécharger les réglages</button><label class="btn">Charger des réglages<input type="file" accept=".json" hidden data-in="settings"></label><label class="inline">Devise <select data-in="currency">${[...new Set([S.currency, 'GBP', 'EUR', 'USD', 'CHF', 'CAD', 'AUD', 'SEK', 'NOK', 'DKK', 'PLN'])].map(c => `<option ${c === S.currency ? 'selected' : ''}>${c}</option>`).join('')}</select></label></div>`)}`;
}
const BADGE = { ok: ['✓', 'Vérifié'], unchecked: ['?', 'Non vérifiable'], mismatch: ['!', 'Total incohérent'], error: ['!', 'Non lu'], 'needs-columns': ['!', 'Colonnes à choisir'] };
function filesView() {
  return `<section class="card"><header><h2>Relevés (${h(st.dir)})</h2><div class="row">${pickers('')}</div></header>${st.bal.gaps.map(g => `<p class="note">Les soldes ne se suivent pas entre le ${h(dShort(g.after))} et ${h(g.before ? 'le ' + dShort(g.before) : 'la fin')} : ${money(Math.abs(g.diff), 2)} d’écart inexpliqué. Cherchez un relevé manquant ou décoché.</p>`).join('')}<div class="scroll"><table class="files"><tr><th>Actif<th>Fichier<th>Compte<th>Période<th class="n">Lignes<th>Contrôle</tr>${st.files.map((f, i) => { const d = f.txs.map(t => t.date).sort(), dup = st.dup?.get(f.id) || 0; return `<tr><td><input type="checkbox" data-use="${i}" ${f.use ? 'checked' : ''} ${f.txs.length ? '' : 'disabled'} aria-label="Utiliser ${h(f.name)}"><td>${h(f.name)}<td><select data-acc="${i}" aria-label="Compte, ${h(f.name)}">${[...new Set([MAIN, 'Revolut', ...st.files.map(x => x.account)])].map(a => `<option ${a === f.account ? 'selected' : ''}>${h(a)}</option>`).join('')}<option value="+">Nouveau compte…</option></select><td>${d.length ? `<span class="nw">${h(dShort(d[0]))}</span> <span class="nw">au ${h(dShort(d.at(-1)))}</span>` : ''}<td class="n">${f.txs.length}<td><b class="b-${f.status}">${BADGE[f.status].join(' ')}</b><br><small>${h([f.note, f.diff ? `Écart : ${money(f.diff, 2)}.` : '', dup ? `${pl(dup, 'ligne')} déjà dans un autre fichier, comptée${dup < 2 ? '' : 's'} une seule fois.` : '', st.shift?.get(f.id) ? `Ses dates étaient décalées de ${pl(Math.abs(st.shift.get(f.id)), 'jour')} par rapport à un autre fichier de ce compte. Elles ont été alignées.` : '', ...f.warnings].filter(Boolean).join(' '))}</small><br>${f.rows ? `<button class="link" data-act="cols" data-v="${i}">Colonnes</button> ` : ''}${f.fail ? '' : `<button class="link" data-act="mask" data-v="${i}">Extrait anonymisé</button>`}</tr>`; }).join('')}</table></div><p class="hint">Un relevé est vérifié quand son solde initial plus ses transactions donnent son solde final. S’il est incohérent, il est écarté tant que vous ne le cochez pas. Les doublons sont cherchés à l’intérieur d’un même compte : donnez donc le même nom de compte à tous ses fichiers.</p>${st.demo ? '' : `<label class="inline"><input type="checkbox" data-in="keep" ${kept() ? 'checked' : ''}> Garder une copie de ces relevés dans ce navigateur</label><p class="hint">Pratique sur iPad, où il faut sinon choisir les fichiers à chaque fois. Toute personne ayant accès à ce navigateur pourrait les ouvrir.</p>`}</section>`;
}
function render() {
  $('#top').hidden = !st.files.length || !!st.busy; $('#demoFlag').hidden = !st.demo;
  if (st.busy) return void (app.innerHTML = `<p class="busy" role="status">${h(st.busy)}</p>`);
  if (!st.files.length) return void (app.innerHTML = start());
  const tabs = (l, on) => l.map(([k, v]) => `<button data-act="tab" data-v="${k}" ${on === k ? 'aria-current="page"' : ''}>${v}</button>`).join(''), grp = groupOf(st.tab);
  $('#tabs').innerHTML = tabs(GROUPS.map(([n, l]) => [l[0][0], n]), grp[1][0][0]); $('#subs').hidden = grp[1].length < 2; $('#subs').innerHTML = tabs(grp[1], st.tab);
  for (const t of [$('#tabs'), $('#subs')]) { const c = $('[aria-current]', t); if (c && t.scrollWidth > t.clientWidth) t.scrollLeft = c.offsetLeft - t.offsetLeft - (t.clientWidth - c.offsetWidth) / 2; }
  const ys = [...new Set(st.months.map(m => m.month.slice(0, 4)))].reverse();
  $('#range').innerHTML = [['3', '3 derniers mois'], ['6', '6 derniers mois'], ['12', '12 derniers mois'], ['24', '24 derniers mois'], ...ys.map(y => ['y' + y, y]), ['all', 'Tout']].map(([k, v]) => `<option value="${k}" ${k === st.range ? 'selected' : ''}>${v}</option>`).join('');
  $('#range').hidden = !['overview', 'savings', 'tx'].includes(st.tab);
  app.innerHTML = !st.txs.length && !['wealth', 'cats', 'files'].includes(st.tab) ? `${issues()}<div class="card"><p>Aucune transaction utilisable pour l’instant. Ouvrez Réglages, puis Relevés, pour voir ce qui s’est passé pour chaque fichier.</p></div>` : { overview, budget: budgetView, savings, wealth: wealthView, goals: goalsView, scenario: scenarioCard, advice, tx: txView, cats: catsView, files: filesView }[st.tab]();
}

// ---------- actions ----------
let toastTimer;
function toast(msg, label, fn) { const t = $('#toast'); t.innerHTML = `<span>${h(msg)}</span>${label ? `<button>${h(label)}</button>` : ''}`; t.hidden = false; if (label) $('button', t).onclick = () => { t.hidden = true; fn(); }; clearTimeout(toastTimer); toastTimer = setTimeout(() => t.hidden = true, label ? 12000 : 7000); }
const keepY = () => { save(); const y = scrollY; render(); scrollTo(0, y); };
const keepAll = () => { recompute(); keepY(); }; // for changes that alter the monthly figures
const update = () => { save(); recompute(); render(); };
// iPad: the share sheet offers Save to Files; elsewhere, an ordinary download
async function download(name, text) {
  const f = new File([text], name, { type: name.endsWith('.json') ? 'application/json' : 'text/plain' });
  if (navigator.maxTouchPoints > 1 && navigator.canShare?.({ files: [f] })) try { return await navigator.share({ files: [f] }); } catch (e) { if (e.name === 'AbortError') return; }
  saveAs(name, text);
}
const saveAs = (name, text) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text])); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
function dialog(html) { const d = $('#dlg'); d.innerHTML = html; d.showModal(); return d; }
function newCategory() { const name = prompt('Nom de la nouvelle catégorie')?.trim(); if (!name) return null; const id = 'c' + Date.now().toString(36); S.categories.push({ id, name, type: 'flexible', keywords: [] }); return id; }
function correct(id, cat) {
  if (cat === '+' && !(cat = newCategory())) return render();
  const t = st.txs.find(x => x.id === id), k = M.memoryKey(t), before = S.learned[k]; delete S.overrides[id];
  const n = st.txs.filter(x => M.memoryKey(x) === k).length, one = () => { if (before) S.learned[k] = before; else delete S.learned[k]; if (cats.has(cat)) S.overrides[id] = cat; update(); };
  if (t.key === 'unknown') { if (cats.has(cat) || S.categories.some(c => c.id === cat)) S.overrides[id] = cat; update(); return toast('Enregistré pour cette transaction seulement, car son libellé est masqué.'); }
  if (cat === 'none') { delete S.learned[k]; delete S.ai[k]; update(); return toast(`Correction supprimée pour « ${t.key} ». Les mots-clés peuvent encore s’appliquer.`); }
  S.learned[k] = cat; update(); if (catOf(cat).id !== st.txs.find(x => x.id === id)?.cat) { S.overrides[id] = cat; update(); }
  toast(`${n > 1 ? `Les ${n} transactions de` : 'Enregistré pour'} « ${M.memoryLabel(k)} » : ${catOf(cat).name}.`, n > 1 ? 'Seulement celle-ci' : '', one);
}
function columns(i) {
  const f = st.files[i], m = f.map, head = f.rows[Math.max(0, m.header)], opt = v => `<option value="-1">Aucune</option>` + head.map((c, j) => `<option value="${j}" ${j === v ? 'selected' : ''}>${h(c || 'Colonne ' + (j + 1))}</option>`).join('');
  const d = dialog(`<h2>Colonnes de ${h(f.name)}</h2><p class="hint">Premières lignes du fichier :</p><div class="scroll"><table>${f.rows.slice(0, Math.max(0, m.header) + 4).map((r, j) => `<tr><td>${j + 1}${r.map(c => `<td>${h(c)}`).join('')}</tr>`).join('')}</table></div><form method="dialog" class="form"><label>Ligne des en-têtes (0 si aucune)<input type="number" name="header" min="0" value="${m.header + 1}"></label>${[['date', 'Date'], ['d0', 'Libellé'], ['amount', 'Montant (une seule colonne avec signe)'], ['debit', 'Débit'], ['credit', 'Crédit'], ['balance', 'Solde']].map(([k, l]) => `<label>${l}<select name="${k}">${opt(k === 'd0' ? m.desc[0] ?? -1 : m[k])}</select></label>`).join('')}<label class="inline"><input type="checkbox" name="flip" ${m.flip ? 'checked' : ''}> Les montants positifs sont des débits</label><div class="row"><button class="primary" value="ok">Utiliser ces colonnes</button><button value="">Annuler</button></div></form>`);
  d.onclose = () => { if (d.returnValue !== 'ok') return; const v = Object.fromEntries(new FormData($('form', d))), sig = P.csvSignature(f.rows, P.guessCsvMap(f.rows)); const keep = m.desc.length > 1 && +v.d0 === m.desc[0]; S.csvMaps[sig] = { header: +v.header - 1, date: +v.date, desc: keep ? m.desc : +v.d0 >= 0 ? [+v.d0] : [], amount: +v.amount, debit: +v.debit, credit: +v.credit, balance: +v.balance, flip: !!v.flip }; save(); reparse(); render(); };
}
function mask(i) {
  const f = st.files[i], text = f.kind === 'pdf' ? P.maskPdf(f.lines) : P.maskCsv(f.text);
  const d = dialog(`<h2>Extrait anonymisé</h2><p>Chaque chiffre est remplacé par 9 et chaque lettre par x, sauf dans les en-têtes de colonnes et les noms de mois. Relisez-le avant de le partager : c’est le texte exact.</p><textarea readonly rows="16" spellcheck="false">${h(text)}</textarea><div class="row"><button class="primary" data-x="copy">Copier</button><button data-x="save">Télécharger</button><button data-x="close">Fermer</button></div>`); d.onclose = null;
  d.onclick = async e => { const x = e.target.dataset?.x; if (x === 'copy') { const a = $('textarea', d); a.select(); try { await navigator.clipboard.writeText(text); } catch { document.execCommand('copy'); } e.target.textContent = 'Copié'; } if (x === 'save') download(`extrait-${f.kind}.txt`, text); if (x === 'close') { d.onclick = null; d.close(); } };
}
const ticked = () => [...document.querySelectorAll('.pick input:checked')].map(x => ({ key: x.value, dir: x.dataset.dir }));
async function askCopy() {
  const items = ticked(); if (!items.length) return toast('Cochez au moins un commerçant.');
  const text = M.askText(items, S.categories);
  try { await navigator.clipboard.writeText(text); toast(`${pl(items.length, 'commerçant copié')}. Collez la liste dans une conversation Claude.`); }
  catch { const d = dialog(`<h2>Liste pour Claude</h2><p>La copie automatique n’a pas fonctionné. Sélectionnez tout le texte et copiez-le.</p><textarea readonly rows="16">${h(text)}</textarea><form method="dialog"><button class="primary">Fermer</button></form>`); d.onclose = null; $('textarea', d).select(); }
}
function askRead() {
  const text = $('#answer').value; if (!text.trim()) return toast('Collez d’abord la réponse de Claude.');
  const { result, unknown, bad } = M.readAnswer(text, unknowns(), S.categories), n = Object.keys(result).length;
  if (!n && !unknown) return toast('Aucune ligne « commerçant = catégorie » reconnue. Copiez la réponse complète de Claude.');
  Object.assign(S.ai, result);
  st.aiMsg = `${pl(n, 'commerçant classé')}.${unknown ? ` ${pl(unknown, 'commerçant')} que Claude n’a pas reconnu${unknown < 2 ? '' : 's'}.` : ''}${bad.length ? ` ${pl(bad.length, 'ligne ignorée')}, car le commerçant ou la catégorie ne correspond pas : ${bad.slice(0, 3).join(' ; ')}${bad.length > 3 ? '…' : '.'}` : ''}${n ? ' Vérifiez le résultat dans Transactions.' : ''}`;
  const y = scrollY; update(); scrollTo(0, y);
}
async function runAi() {
  if (!st.apiKey) return toast('Saisissez d’abord une clé API Anthropic.');
  const items = ticked(); if (!items.length) return toast('Cochez au moins un commerçant.');
  const b = $('[data-act=ai]'); b.disabled = true; b.textContent = 'Envoi en cours…';
  try { const r = await classify({ apiKey: st.apiKey, model: st.model, items, categories: S.categories, onProgress: n => b.textContent = `${n} sur ${items.length}` }); Object.assign(S.ai, r); const n = Object.keys(r).length; st.aiMsg = `Claude a classé ${n} commerçant${n < 2 ? '' : 's'} sur ${items.length}. Vérifiez-les dans Transactions.`; update(); }
  catch (e) { st.aiMsg = e.status === 401 ? 'Anthropic a refusé cette clé API.' : e.status === 429 ? 'Limite d’utilisation ou de dépense atteinte. Réessayez plus tard.' : 'Échec de la demande : ' + e.message; render(); }
}
const ACT = {
  folder: () => openFolder(), reopen: () => openFolder(st.saved),
  demo: () => loadFiles(DEMO.map(d => new File([Uint8Array.from(atob(d.b64), c => c.charCodeAt(0))], d.name)), 'relevés fictifs', true),
  close: () => { Object.assign(st, { files: [], txs: [], handle: null, synced: false, demo: false, tab: 'wealth', month: null, bmonth: null, cat: '', q: '' }); render(); },
  tab: v => { st.tab = v; st.aiMsg = ''; st.shown = 100; if (v !== 'tx') { st.cat = ''; st.q = ''; } render(); scrollTo(0, 0); },
  go: v => { if (v === 'sort') { closed.delete('sort'); keepClosed(); } st.tab = v === 'sort' ? 'cats' : v; render(); scrollTo(0, 0); },
  month: v => { st.month = st.month === v || !v ? null : v; const y = scrollY; render(); scrollTo(0, y); }, cat: (v, b) => { st.tab = 'tx'; st.cat = v; if (b?.dataset.m) { st.month = b.dataset.m; if (!inRange().some(x => x.month === st.month)) st.range = 'all'; } render(); scrollTo(0, 0); },
  more: () => { st.shown += 200; $('#list').innerHTML = txList(); },
  kept: () => openKept().catch(e => toast('Impossible de les ouvrir : ' + e.message)), sortall: () => { st.sortAll = true; const y = scrollY; render(); scrollTo(0, y); }, allmovers: () => { st.allMovers = true; render(); }, alllearned: () => { st.allLearned = true; render(); },
  fillbudget: () => { const f = last12(); for (const c of S.categories) if ((c.type === 'essential' || c.type === 'flexible') && !c.budget) c.budget = Math.max(0, Math.round(M.mean(f.map(x => spent(x, c))) / 1000) * 1000); keepY(); },
  addcat: () => { if (newCategory()) update(); }, delcat: v => { if (!confirm(`Supprimer « ${catOf(v).name} » ? Ses transactions ne seront plus classées, sauf si une autre règle s’applique.`)) return; S.categories = S.categories.filter(c => c.id !== v); for (const d of S.plan.deductions) if (d.cat === v) d.cat = ''; for (const k of ['learned', 'overrides', 'ai']) for (const [a, b] of Object.entries(S[k])) if (b === v) delete S[k][a]; update(); },
  newgoal: () => { const id = 'g' + Date.now().toString(36); S.goals.push({ id, name: '', target: 0, have: 0, by: '', cur: S.currency }); st.tab = 'goals'; keepY(); const e = $(`[data-g="${id}"]`); e?.focus({ preventScroll: true }); e?.scrollIntoView({ block: 'center' }); },
  delgoal: v => { const g = S.goals.find(x => x.id === v); if (!confirm(`Supprimer « ${g.name || 'cet objectif'} » ?`)) return; S.goals = S.goals.filter(x => x !== g); keepY(); }, upgoal: v => { const i = S.goals.findIndex(x => x.id === v); S.goals.splice(i - 1, 0, S.goals.splice(i, 1)[0]); keepY(); }, toitems: () => $('#items').scrollIntoView(),
  additem: () => { const id = 'w' + Date.now().toString(36); S.wealth.items.push({ id, name: '', kind: 'cash' }); S.wealth.values[id] = {}; keepY(); { const e = $(`[data-w="${id}"]`); e?.focus({ preventScroll: true }); e?.scrollIntoView({ block: 'center' }); } },
  delitem: v => { const i = S.wealth.items.find(x => x.id === v); if (!confirm(`Supprimer « ${i.name || 'cet élément'} » et tout son historique ?`)) return; S.wealth.items = S.wealth.items.filter(x => x !== i); delete S.wealth.values[v]; keepY(); }, usecash: () => { S.plan.saved = useCash(); keepY(); },
  addbill: v => { const x = suggestions().find(q => q.key === v); if (!x) return; S.plan.bills.push({ id: billId(), key: v, name: v[0].toUpperCase() + v.slice(1), amount: Math.ceil(x.amount / 100) * 100, months: x.months }); keepAll(); toast('Ajoutée aux dépenses à prévoir.'); },
  newbill: () => { S.plan.bills.push({ id: billId(), key: '', name: '', amount: 0, months: [+M.nextMonth(planFrom()).slice(5)] }); keepAll(); }, delbill: v => { S.plan.bills = S.plan.bills.filter(b => b.id !== v); keepAll(); },
  oddkey: v => { const x = suggestions().find(q => q.key === v); if (!x) return; x.ids.forEach(id => S.exceptional[id] = 1); keepAll(); toast(`${pl(x.ids.length, 'transaction')} hors des moyennes.`, 'Annuler', () => { x.ids.forEach(id => delete S.exceptional[id]); keepAll(); }); },
  skipbill: v => { S.plan.skipBills[v] = 1; keepAll(); toast('Elle ne sera plus proposée.', 'Annuler', () => { delete S.plan.skipBills[v]; keepAll(); }); }, addded: () => { S.plan.deductions.push({ cat: S.categories.find(c => c.type === 'essential')?.id ?? '', amount: 0, per: 'month' }); keepY(); }, delded: v => { S.plan.deductions.splice(+v, 1); keepY(); }, usesplit: () => { S.plan.target = Math.round(S.split.saving / 1e4 * salaryNow().ref) * 100; keepY(); },
  forget: v => { delete S.learned[v]; update(); }, clearone: () => { S.overrides = {}; update(); }, export: () => download(SETTINGS_FILE, JSON.stringify(S, null, 1)),
  sync: async () => { try { if (await st.handle.requestPermission({ mode: 'readwrite' }) !== 'granted') return; S.updatedAt ??= new Date().toISOString(); await writeSettings(); st.synced = true; render(); } catch (e) { toast('Impossible d’écrire dans le dossier : ' + e.message); } },
  cols: v => columns(+v), mask: v => mask(+v), ai: runAi, askcopy: askCopy, askread: askRead, brief, fold, effbudget: () => { const l = adviceData().levers.filter(x => st.efforts.has(x.c.id)); for (const x of l) x.c.budget = Math.round(x.lv.goal / 100) * 100; st.efforts.clear(); keepY(); toast(`${pl(l.length, 'budget mis')} à jour.`); },
};
document.addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (b) ACT[b.dataset.act](b.dataset.v, b); });
document.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('g[data-act],tr[data-act]')) { e.preventDefault(); ACT[e.target.dataset.act](e.target.dataset.v); } });
document.addEventListener('input', e => {
  const d = e.target.dataset;
  if (d.in === 'q') { st.q = e.target.value; st.shown = 100; $('#list').innerHTML = txList(); }
  if (d.in === 'key') st.apiKey = e.target.value.trim();
  if (d.cut) { S.plan.cuts[d.cut] = +e.target.value; const x = flex().find(f => f.c.id === d.cut); e.target.nextElementSibling.textContent = +e.target.value ? '-' + money(x.avg * e.target.value / 100) : 'Inchangé'; save(); $('#plan').innerHTML = planOut(); }
  if (d.plan) { const v = e.target.value; S.plan[d.plan] = Math.round(Math.max(0, +v || 0) * 100); save(); $('#plan').innerHTML = planOut(); }
});
document.addEventListener('change', async e => {
  const t = e.target, d = t.dataset;
  if (d.in === 'files' && t.files.length) { const l = [...t.files]; st.handle = null; loadFiles(l, l[0].webkitRelativePath?.split('/')[0] || 'vos fichiers'); }
  if (d.in === 'settings' && t.files[0]) try { adopt(merge(JSON.parse(await t.files[0].text()))); reparse(); render(); } catch (x) { toast('Impossible de charger ce fichier : ' + x.message); }
  if (d.in === 'cat') { st.cat = t.value; $('#list').innerHTML = txList(); } if (d.in === 'month') { st.month = t.value || null; $('#list').innerHTML = txList(); }
  if (d.in === 'bmonth') { st.bmonth = t.value; render(); }
  if (d.budget) { catOf(d.budget).budget = Math.round(Math.max(0, +t.value || 0) * 100); save(); const y = scrollY; render(); scrollTo(0, y); }
  if (d.odd) { t.checked ? S.exceptional[d.odd] = 1 : delete S.exceptional[d.odd]; save(); recompute(); if (st.cat === 'odd') $('#list').innerHTML = txList(); }
  if (d.bill) { const b = S.plan.bills.find(x => x.id === d.bill), m = +d.mon; if (d.f === 'name') b.name = t.value.trim(); if (d.f === 'amount') b.amount = Math.round(Math.max(0, +t.value || 0) * 100); if (m) { b.months = t.checked ? [...b.months, m].sort((x, y) => x - y) : b.months.filter(x => x !== m); } const id = t.id; keepAll(); document.getElementById(id)?.focus({ preventScroll: true }); }
  // only the results are redrawn, so the keyboard stays open while going from one field to the next
  if (d.sc) { const o = d.sc === 'plan' ? S.plan : S.plan.deductions[d.sc], v = t.value === '' ? null : Math.round(Math.max(0, +t.value || 0) * 100); if (d.f === 'gone') { if (t.checked) delete o.keep; else o.keep = true; } else o[d.f] = d.f === 'extra' ? v ?? 0 : v; save(); $('#scOut').innerHTML = scenarioOut(); }
  if (d.in === 'wmonth') { st.wmonth = t.value; const y = scrollY; render(); scrollTo(0, y); } if (d.in === 'waccount') { S.wealth.account = t.checked; keepY(); }
  if (d.w) { const i = S.wealth.items.find(x => x.id === d.w); if (d.f === 'value') { const v = S.wealth.values[d.w] ??= {}; if (t.value === '') delete v[wMonth()]; else v[wMonth()] = Math.round(Math.max(0, +t.value || 0) * 100); t.closest('.asset').querySelector('small')?.remove(); } else i[d.f] = d.f === 'name' ? t.value.trim() : t.value; if (d.f === 'kind') return keepY(); save(); $('#wealthOut').innerHTML = wealthOut(); }
  if (d.g) { const g = S.goals.find(x => x.id === d.g), num = Math.round(Math.max(0, +t.value || 0) * 100); if (d.f === 'yy' || d.f === 'mm') { const v = f => $(`[data-g="${d.g}"][data-f="${f}"]`).value; g.by = v('yy') ? `${v('yy')}-${v('mm')}` : ''; } else g[d.f] = d.f === 'name' ? t.value.trim() : d.f === 'cur' ? t.value : num; if (d.f === 'cur') return keepY(); save(); $('#goalsOut').innerHTML = goalsOut(); }
  if (d.fx) { S.rates[rateKey(d.fx)] = Math.max(0, +t.value || 0); save(); $('#goalsOut').innerHTML = goalsOut(); }
  if (d.in === 'pot') { S.plan.pot = t.value; keepY(); } if (d.in === 'rate') { S.plan.rate = Math.min(15, Math.max(0, +t.value || 0)); save(); $('#goalsOut').innerHTML = goalsOut(); }
  if (d.effort) { t.checked ? st.efforts.add(d.effort) : st.efforts.delete(d.effort); const y = scrollY; render(); scrollTo(0, y); }
  if (d.bplan) { S.plan[d.bplan] = Math.round(Math.max(0, +t.value || 0) * 100); save(); const y = scrollY; render(); scrollTo(0, y); }
  if (d.in === 'targetpct') { S.plan.target = Math.round(Math.max(0, +t.value || 0) / 1e4 * salaryNow().ref) * 100; keepY(); }
  if (d.ded) { S.plan.deductions[d.ded][d.f] = d.f === 'amount' ? Math.round(Math.max(0, +t.value || 0) * 100) : t.value; keepY(); }
  if (d.in === 'fund') { S.plan.fund = t.value; save(); $('#plan').innerHTML = planOut(); }
  if (d.split) { S.split[d.split] = Math.min(100, Math.max(0, +t.value || 0)); save(); const y = scrollY; render(); scrollTo(0, y); }
  if (d.acc) { const f = st.files[d.acc], v = t.value === '+' ? prompt('Nom du compte')?.trim() : t.value; if (v) { S.accounts[f.name] = v; f.account = v; update(); } else render(); }
  if (d.in === 'keep') { try { localStorage.setItem('finance-keep', t.checked ? '1' : '0'); } catch { } if (t.checked) keepFiles(); else { st.hasKept = false; idb('readwrite', s => s.delete('files')).catch(() => { }); } }
  if (d.in === 'model') st.model = t.value; if (d.in === 'currency') { S.currency = t.value; update(); }
  if (t.id === 'range') { st.range = t.value; st.month = null; render(); }
  if (d.tx) { const y = scrollY; correct(d.tx, t.value); scrollTo(0, y); }
  if (d.use) { const f = st.files[d.use]; f.use = t.checked; S.included[f.name] = t.checked; update(); }
  if (d.cat) { const c = catOf(d.cat), v = t.value; if (d.f === 'keywords') c.keywords = v.split(',').map(s => s.trim()).filter(Boolean); else if (v.trim()) c[d.f] = v.trim(); save(); recompute(); if (d.f !== 'keywords') return; const n = {}; st.txs.forEach(x => n[x.cat] = (n[x.cat] || 0) + 1); document.querySelectorAll('.cats [data-act=delcat]').forEach(b => b.closest('tr').children[3].textContent = n[b.dataset.v] || 0); }
});
const tip = $('#tip');
function showTip(html, x, y) { tip.innerHTML = html; tip.hidden = false; const r = tip.getBoundingClientRect(); tip.style.left = Math.max(8, Math.min(innerWidth - r.width - 8, x + 14)) + 'px'; tip.style.top = Math.max(8, y - r.height - 10) + 'px'; }
const point = e => {
  const g = e.target.closest?.('[data-tip]'); if (g) return showTip(g.dataset.tip, e.clientX, e.clientY);
  if (e.target.classList?.contains('linehit')) { const svg = e.target.closest('svg'), r = svg.getBoundingClientRect(), p = lines[svg.dataset.line], w = W(), x = (e.clientX - r.left) * w / r.width, d0 = P.dayNum(p[0].d), day = d0 + (x - 66) / (w - 76) * (P.dayNum(p.at(-1).d) - d0), q = p.findLast(k => P.dayNum(k.d) <= day) ?? p[0], c = $('.cross', svg); c.removeAttribute('hidden'); c.setAttribute('x1', x); c.setAttribute('x2', x); return showTip(`<b>${h(dShort(q.d))}</b><br>${money(q.v, 2)}`, e.clientX, e.clientY); }
  tip.hidden = true; document.querySelectorAll('.cross').forEach(c => c.setAttribute('hidden', ''));
};
for (const ev of ['pointermove', 'pointerdown']) document.addEventListener(ev, point); // a tap on an iPad has no move
document.addEventListener('focusin', e => { if (e.target.matches('g[data-tip]')) { const r = e.target.getBoundingClientRect(); showTip(e.target.dataset.tip, r.left, r.top + 60); } else tip.hidden = true; });
let rw = innerWidth; addEventListener('resize', () => { if (innerWidth !== rw && ['overview', 'budget', 'savings', 'wealth', 'goals'].includes(st.tab)) { rw = innerWidth; render(); } });
render();
if (kept()) idb('readonly', s => s.count('files')).then(n => { if (n && !st.files.length && !st.busy) { st.hasKept = true; render(); } }).catch(() => { });
if ('serviceWorker' in navigator && document.querySelector('link[rel=manifest]')) navigator.serviceWorker.register('sw.js').catch(() => { });
if (canPick) idb('readonly', s => s.get('dir')).then(x => { if (x && !st.files.length && !st.busy) { st.saved = x; render(); } }).catch(() => { });
