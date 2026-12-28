// Turns CSV text and PDF text lines into transactions. Amounts are integer cents.
export const norm = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const MONTHS = {};
[['jan','january','janv','janvier','januar','januari','enero','ene','gennaio','gen','janeiro'],['feb','february','fev','fevr','fevrier','februar','februari','febrero','febbraio','fevereiro'],
 ['mar','march','mars','marz','maerz','mrz','maart','mrt','marzo','marco'],['apr','april','avr','avril','abr','abril','aprile'],['may','mai','mei','mayo','maggio','mag','maio'],
 ['jun','june','juin','juni','junio','giugno','giu','junho'],['jul','july','juil','juillet','juli','julio','luglio','lug','julho'],['aug','august','aout','augustus','agosto','ago'],
 ['sep','sept','september','septembre','septiembre','settembre','set','setembro'],['oct','october','octobre','oktober','okt','octubre','ottobre','ott','outubro','out'],
 ['nov','november','novembre','noviembre','novembro'],['dec','december','decembre','dezember','dez','diciembre','dic','dicembre','dezembro']]
  .forEach((l, i) => l.forEach(n => MONTHS[n] = i + 1));
export const MONTH_WORDS = Object.keys(MONTHS);

const pad = n => String(n).padStart(2, '0');
export const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
export const dayNum = s => Math.round(Date.parse(s + 'T00:00:00Z') / 864e5);
export const addDays = (s, n) => new Date((dayNum(s) + n) * 864e5).toISOString().slice(0, 10);
const valid = (y, m, d) => m >= 1 && m <= 12 && d >= 1 && d <= new Date(Date.UTC(y ?? 2024, m, 0)).getUTCDate();

const RE_ISO = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/;
const RE_NUM = /^(\d{1,2})([-/.])(\d{1,2})(?:\2(\d{4}|\d{2}))?(?![\d,]|[./-]\d)/;
const RE_DMON = /^(\d{1,2})(?:st|nd|rd|th|er)?[ .\-/]*([a-z]{3,10})\.?(?:[ \-/,]*(\d{4}|\d{2})(?![\d.,:]))?(?![a-z])/;
const RE_MOND = /^([a-z]{3,10})\.? (\d{1,2})(?:st|nd|rd|th)?(?:,? (\d{4}))?(?![\d.,])/;
const yr = y => y == null ? null : +y < 100 ? 2000 + +y : +y;

// Date at the start of s, or null. order: 'dmy' | 'mdy'
export function readDate(s, order = 'dmy') {
  const t = norm(s); let m, r;
  if ((m = RE_ISO.exec(t))) r = { y: +m[1], m: +m[2], d: +m[3] };
  else if ((m = RE_NUM.exec(t))) r = order === 'mdy' ? { y: yr(m[4]), m: +m[1], d: +m[3] } : { y: yr(m[4]), m: +m[3], d: +m[1] };
  else if ((m = RE_DMON.exec(t)) && MONTHS[m[2]]) r = { y: yr(m[3]), m: MONTHS[m[2]], d: +m[1] };
  else if ((m = RE_MOND.exec(t)) && MONTHS[m[1]]) r = { y: yr(m[3]), m: MONTHS[m[1]], d: +m[2] };
  if (!r || !valid(r.y, r.m, r.d)) return null;
  r.len = m[0].length; r.numeric = RE_NUM.test(t); return r;
}
// Day-first or month-first, decided from the data. Ambiguous files assume day-first and say so.
export function dateOrder(strings) {
  let a = 0, b = 0, n = 0;
  for (const s of strings) { const m = RE_NUM.exec(norm(s)); if (m && !RE_ISO.test(norm(s))) { n++; a = Math.max(a, +m[1]); b = Math.max(b, +m[3]); } }
  if (b > 12 && a <= 12) return { order: 'mdy', sure: true };
  return { order: 'dmy', sure: !n || a > 12 };
}

// Money to cents, or null. signed = the text itself says which direction.
export function readAmount(raw) {
  let s = String(raw ?? '').replace(/[\u2212\u2013]/g, '-').replace(/[\s\u00a0\u202f]/g, '');
  if (!/\d/.test(s)) return null;
  let sign = 0, m;
  if ((m = /(CR|DR|C|D|S|H)$/i.exec(s))) { sign = /^(CR|C|H)$/i.test(m[1]) ? 1 : -1; s = s.slice(0, -m[1].length); }
  s = s.replace(/[€$£¥]|EUR|GBP|USD|CHF|CAD|AUD|SEK|NOK|DKK|PLN/gi, '');
  if (/^\(.*\)$/.test(s)) { sign = -1; s = s.slice(1, -1); }
  if (/^-|-$/.test(s)) sign = -1; else if (/^\+|\+$/.test(s)) sign = 1;
  s = s.replace(/^[+-]|[+-]$/g, '').replace(/['’]/g, '');
  if (!/^\d[\d.,]*$|^[.,]\d+$/.test(s)) return null;
  const last = Math.max(s.lastIndexOf('.'), s.lastIndexOf(','));
  let int = s, dec = '';
  if (last >= 0) {
    const tail = s.length - last - 1, many = s.split(s[last]).length > 2;
    if (tail !== 3 && !many) { int = s.slice(0, last); dec = s.slice(last + 1); }
  }
  int = int.replace(/[.,]/g, '');
  const cents = Math.round(+(`${int || 0}.${dec || 0}`) * 100);
  return { cents: sign < 0 ? -cents : cents, signed: sign !== 0 };
}

const ROLE = {
  balance: /\b(balance|solde|saldo|kontostand|running)\b/,
  debit: /\b(debits?|paid out|money out|withdrawals?|soll|cargos?|uscite|out|spent|payments out|lastschrift)\b/,
  credit: /\b(credits?|paid in|money in|deposits?|haben|abonos?|entrate|in|received|gutschrift)\b/,
  amount: /\b(amount|montant|betrag|importe|importo|bedrag|valor|umsatz|value|eur|gbp|usd|chf)\b/,
  date: /\b(date|datum|fecha|data|buchungstag|valuta|posted|day)\b/,
  desc: /\b(description|libelle|label|details?|narrative|merchant|payee|memo|concepto|omschrijving|verwendungszweck|beneficiary|beneficiaire|name|counterparty|communication|operations?|descrizione|descricao|transactions?|particulars|nature|buchungstext|auftraggeber|empfanger|reference|naam|mededelingen)\b/,
};
export function roleOf(h) {
  const t = norm(h).replace(/[_/().:£€$-]+/g, ' ').replace(/ +/g, ' ').trim(), tight = t.replace(/ /g, '');
  if (!t || t.length > 45) return null;
  // some bank PDFs space their headings out letter by letter
  if (tight === 'paidout') return 'debit'; if (tight === 'paidin') return 'credit'; if (tight === 'paymenttypeanddetails') return 'desc'; if (tight === 'balance') return 'balance';
  if (/^(debit credit|credit debit)$/.test(t)) return 'amount'; // one signed column
  if (/\bdate\b|datum|fecha/.test(t)) return /value|valeur|valuta|valor/.test(t) ? 'valuedate' : 'date';
  if (/^(currency|devise|wahrung|type|state|status|category|categorie|fee)$/.test(t)) return null;
  for (const r of ['balance', 'debit', 'credit', 'amount', 'date', 'desc']) if (ROLE[r].test(t)) return r;
  return null;
}

// ---------- CSV ----------
export function decodeText(buf) {
  const b = new Uint8Array(buf);
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('windows-1252').decode(b); }
}
export function csvRows(text) {
  text = text.replace(/^\ufeff/, '');
  const head = text.split(/\r?\n/).slice(0, 40);
  let delim = ',', best = -1;
  for (const d of [';', '\t', ',', '|']) {
    const c = head.map(l => l.replace(/"[^"]*"/g, '').split(d).length - 1).filter(Boolean), f = {};
    c.forEach(n => f[n] = (f[n] || 0) + 1);
    const score = Math.max(0, ...Object.entries(f).map(([n, k]) => k * Math.min(+n, 8)));
    if (score > best) { best = score; delim = d; }
  }
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"' && !cur.trim()) { q = true; cur = ''; }
    else if (c === delim) { row.push(cur.trim()); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur.trim()); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur.trim()); rows.push(row); }
  return rows.filter(r => r.some(Boolean));
}
export function guessCsvMap(rows) {
  let header = -1;
  for (let i = 0; i < Math.min(rows.length, 40); i++) {
    const r = rows[i].map(roleOf);
    if (r.some(x => x === 'date' || x === 'valuedate') && r.some(x => ['amount', 'debit', 'credit'].includes(x))) { header = i; break; }
  }
  const map = { header, date: -1, desc: [], amount: -1, debit: -1, credit: -1, balance: -1, flip: false };
  if (header >= 0) {
    const roles = rows[header].map(roleOf), find = r => roles.indexOf(r);
    map.date = find('date') >= 0 ? find('date') : find('valuedate');
    map.balance = find('balance'); map.amount = find('amount');
    if (find('debit') >= 0 && find('credit') >= 0) { map.debit = find('debit'); map.credit = find('credit'); map.amount = -1; }
    map.desc = roles.map((r, i) => r === 'desc' ? i : -1).filter(i => i >= 0).slice(0, 4);
  } else {
    // no headings (HSBC UK exports are like this): decide from the contents
    const w = Math.max(...rows.map(r => r.length)), share = (i, f) => rows.filter(r => f(r[i] ?? '')).length / rows.length, cols = [...Array(w).keys()];
    const date = cols.find(i => share(i, c => readDate(c)?.y || readDate(c, 'mdy')?.y) > .9), nums = cols.filter(i => i !== date && share(i, c => readAmount(c) && /[.,]\d{1,2}\D*$/.test(c)) > .9);
    const text = cols.filter(i => i !== date && !nums.includes(i) && share(i, c => /\p{L}{2}/u.test(c)) > .7);
    // two number columns without headings could mean several things, so ask instead of guessing
    if (date != null && nums.length === 1 && text.length) Object.assign(map, { date, amount: nums[0], desc: text.slice(0, 3) });
  }
  return map;
}
export const csvSignature = (rows, map) => map.header >= 0 ? rows[map.header].map(norm).join('|') : 'cols' + (rows[0] || []).length;
export function parseCsv(rows, map) {
  const warnings = [], body = rows.slice(map.header + 1);
  if (map.date < 0 || (map.amount < 0 && (map.debit < 0 || map.credit < 0)))
    return { txs: [], warnings, status: 'needs-columns', note: 'Impossible de trouver les colonnes de la date et du montant.' };
  const ord = dateOrder(body.map(r => r[map.date]));
  if (!ord.sure) warnings.push('L’ordre du jour et du mois est ambigu dans les dates. Le jour a été supposé en premier.');
  const txs = []; let bad = 0;
  for (const r of body) {
    const d = readDate(r[map.date], ord.order);
    let c = null;
    if (map.amount >= 0) c = readAmount(r[map.amount])?.cents ?? null;
    else { const o = readAmount(r[map.debit]), i = readAmount(r[map.credit]); if (o || i) c = Math.abs(i?.cents || 0) - Math.abs(o?.cents || 0); }
    if (!d || d.y == null || c == null) { bad++; continue; }
    const bal = map.balance >= 0 ? readAmount(r[map.balance]) : null;
    txs.push({ date: iso(d.y, d.m, d.d), cents: map.flip ? -c : c, desc: [...new Set(map.desc.map(i => r[i]).filter(Boolean))].join(' ') || '(no description)', bal: bal?.cents ?? null });
  }
  if (bad) warnings.push(`${bad} ligne${bad > 1 ? 's' : ''} sans date ni montant utilisables, ignorée${bad > 1 ? 's' : ''}.`);
  if (!txs.length) return { txs, warnings, status: 'needs-columns', note: 'Aucune transaction n’a pu être lue avec ces colonnes.' };
  if (map.amount >= 0 && !map.flip && txs.every(t => t.cents >= 0)) warnings.push('Tous les montants sont positifs : des dépenses sont peut-être lues comme des entrées. Vérifiez les colonnes.');
  // newest-first files are reversed so the order is chronological
  if (txs[0].date > txs.at(-1).date || (txs[0].date === txs.at(-1).date && chainBreaks(txs) > chainBreaks([...txs].reverse()))) txs.reverse();
  let status = 'unchecked', note = 'Pas de colonne de solde, le total ne peut donc pas être vérifié.', opening = null, closing = null;
  if (txs.length > 1 && txs.every(t => t.bal != null)) {
    const breaks = chainBreaks(txs);
    status = breaks ? 'mismatch' : 'ok';
    note = breaks ? `Le solde ne correspond pas aux montants à ${breaks} endroit${breaks > 1 ? 's' : ''}.` : 'Tous les montants concordent avec le solde.';
    opening = txs[0].bal - txs[0].cents; closing = txs.at(-1).bal;
  }
  return { txs, warnings, status, note, opening, closing };
}
const chainBreaks = t => t.reduce((n, x, i) => n + (i && x.bal != null && t[i - 1].bal != null && t[i - 1].bal + x.cents !== x.bal ? 1 : 0), 0);

// ---------- PDF ----------
// items: [{t, x0, x1, y, h, page}] with y growing downwards
export function toLines(items) {
  const lines = [];
  for (const it of [...items].sort((a, b) => a.page - b.page || a.y - b.y || a.x0 - b.x0)) {
    if (!it.t.trim()) continue;
    const l = lines.at(-1);
    if (l && l.page === it.page && Math.abs(l.y - it.y) < Math.max(2, it.h * 0.4)) l.items.push(it);
    else lines.push({ page: it.page, y: it.y, h: it.h, items: [it] });
  }
  for (const l of lines) {
    l.items.sort((a, b) => a.x0 - b.x0); l.cells = [];
    for (const it of l.items) {
      const c = l.cells.at(-1), gap = c ? it.x0 - c.x1 : 99;
      if (c && gap < it.h * 0.75) { c.t += (gap > it.h * 0.12 ? ' ' : '') + it.t; c.x1 = it.x1; } else l.cells.push({ t: it.t, x0: it.x0, x1: it.x1 });
    }
    l.cells.forEach(c => c.t = c.t.replace(/\s+/g, ' ').trim()); l.cells = l.cells.filter(c => c.t);
    delete l.items;
  }
  return lines;
}
const RE_MONEY = /^[-+(]?\s?[€$£]?\s?[-+]?(\d{1,3}([ .,'’\u00a0\u202f]\d{3})+|\d+)[.,]\d{2}\)?\s?[€$£]?\s?[-+]?\s?(CR|DR|C|D|S|H|EUR|GBP|USD|CHF)?$/i;
const RE_OPEN = /(opening|previous|start(ing)?|beginning|initial) balance|brought forward|ancien solde|solde (initial|precedent|d.ouverture|anterieur)|anfangssaldo|alter (konto)?(saldo|stand)|saldo (anterior|inicial|iniziale|precedente)|beginsaldo|vorig saldo/;
const RE_CLOSE = /(closing|new|ending|final) balance|carried forward|nouveau solde|solde (final|de cloture|actuel)|neuer (konto)?(saldo|stand)|endsaldo|saldo (final|finale|actual)|eindsaldo|nieuw saldo/;
const RE_BAL = /^(solde|balance|saldo|kontostand)\b/;
const RE_TOTAL = /^(sub ?)?totals?\b(?! ?energ)( (of|des|der|de|debits?|credits?|money|paid|payments?|mouvements|operations|amount|in|out|withdrawals|deposits).*)?[ :]*$|^summe\b|^totaux\b/;

// HSBC UK marks each transaction with a payment-type code; its details can run over several lines
const RE_CODE = /^(VIS|\){2,3}|DD|BP|OBP|CR|SO|ATM|TFR|CHQ|IAP|DR|PIM|MAE|INT)(?= |$)/;

export function parsePdfLines(lines) {
  const warnings = [];
  if (!lines.length) return { txs: [], warnings, status: 'error', note: 'Ce PDF ne contient pas de texte, c’est sans doute un scan. La reconnaissance de texte n’est pas encore prise en charge.' };
  const starts = lines.flatMap(l => l.cells.map(c => c.t)).filter(t => readDate(t) || readDate(t, 'mdy'));
  const ord = dateOrder(starts); if (!ord.sure) warnings.push('L’ordre du jour et du mois est ambigu dans les dates. Le jour a été supposé en premier.');
  // statement end: latest complete date printed anywhere, used when rows omit the year
  let ref = null;
  for (const l of lines) for (const c of l.cells) {
    const words = c.t.split(' ');
    for (let i = 0; i < words.length; i++) { const d = readDate(words.slice(i, i + 3).join(' '), ord.order); if (d?.y > 1999 && d.y < 2100) { const s = iso(d.y, d.m, d.d); if (!ref || s > ref) ref = s; } }
  }
  const full = d => {
    if (d.y != null) return iso(d.y, d.m, d.d);
    if (!ref) return null;
    const y = +ref.slice(0, 4), s = iso(y, d.m, d.d);
    return dayNum(s) > dayNum(ref) + 5 ? iso(y - 1, d.m, d.d) : s;
  };
  let cols = null, cur = null, date = null, opening = null, closing = null; const raw = [], loose = [];
  const nearest = c => {
    if (!cols) return null;
    let best = null, bd = 1e9;
    for (const h of cols) { const d = Math.min(Math.abs(c.x1 - h.x1), Math.abs(c.x0 - h.x0), Math.abs((c.x0 + c.x1 - h.x0 - h.x1) / 2)); if (d < bd) { bd = d; best = h; } }
    return best.role;
  };
  const coded = lines.filter(l => l.cells.slice(0, 3).some(c => RE_CODE.test(c.t))).length >= 3;
  const left = c => !cols || c.x1 < Math.min(...cols.map(h => h.x0));
  for (const l of lines) {
    // "16.12" looks like money too: leading cells that read as dates are dates
    let lead = 0; while (lead < 2 && lead < l.cells.length - 1 && left(l.cells[lead]) && readDate(l.cells[lead].t, ord.order)) lead++;
    const isMoney = (c, i) => i >= lead && RE_MONEY.test(c.t);
    const roles = l.cells.map(c => roleOf(c.t)), money = l.cells.filter(isMoney);
    if (!money.length && roles.some(r => ['date', 'valuedate', 'desc'].includes(r)) && roles.some(r => ['amount', 'debit', 'credit'].includes(r))) {
      cols = l.cells.map((c, i) => ({ role: roles[i], x0: c.x0, x1: c.x1 })).filter(c => ['amount', 'debit', 'credit', 'balance'].includes(c.role));
      cur = null; continue;
    }
    let texts = l.cells.filter((c, i) => !isMoney(c, i)).map(c => c.t), d = null;
    if (texts.length && l.cells[0].t === texts[0] && (d = readDate(texts[0], ord.order))) {
      texts[0] = texts[0].slice(d.len).trim();
      if (!texts[0]) texts.shift();
      const d2 = texts.length && readDate(texts[0], ord.order); // second (value) date
      if (d2) { texts[0] = texts[0].slice(d2.len).trim(); if (!texts[0]) texts.shift(); }
    }
    const text = texts.join(' ').trim(), n = norm(text);
    const vals = money.map(c => ({ ...readAmount(c.t), role: nearest(c) }));
    const isOpen = RE_OPEN.test(n), isClose = RE_CLOSE.test(n);
    if (isOpen || isClose || RE_BAL.test(n)) {
      if (vals.length) {
        const v = vals.at(-1), b = v.role === 'debit' && !v.signed ? -v.cents : v.cents;
        if (isOpen) opening ??= b; else if (isClose) closing = b; else loose.push(b);
      }
      cur = null; continue;
    }
    if (RE_TOTAL.test(n)) { cur = null; continue; }
    const code = coded && RE_CODE.exec(text)?.[1];
    if (code && !d && date) { cur = { date, desc: text, vals: [], l }; raw.push(cur); }
    else if (coded && !d && cur && text && l.page === cur.l.page) { cur.desc += ' ' + text; cur.l = l; }
    else if (d) { date = full(d); cur = date ? { date, desc: text, vals: [], l } : null; if (cur) raw.push(cur); }
    else if (cur && !cur.vals.length && l.page === cur.l.page) { if (text) cur.desc += ' ' + text; cur.l = l; }
    else if (vals.length && text && date && cur) { cur = { date, desc: text, vals: [], l }; raw.push(cur); }
    else if (cur && text && !vals.length && l.page === cur.l.page && l.y - cur.l.y < l.h * 1.9) { cur.desc += ' ' + text; cur.l = l; }
    else { if (!vals.length) cur = null; continue; }
    if (cur && vals.length) cur.vals.push(...vals);
  }
  if (loose.length) { opening ??= loose[0]; if (closing == null && loose.length > 1) closing = loose.at(-1); }
  const rows = raw.filter(r => r.vals.length), hasBal = cols ? cols.some(c => c.role === 'balance') : rows.filter(r => r.vals.length > 1).length > rows.length / 2;
  const txs = []; let prev = opening, unsure = 0, anySigned = rows.some(r => r.vals.some(v => v.signed && v.role !== 'balance'));
  let group = [];
  for (const r of rows) {
    const pick = role => r.vals.find(v => v.role === role);
    let bal = pick('balance') ?? (!cols && hasBal && r.vals.length > 1 ? r.vals.at(-1) : null);
    const o = pick('debit'), i = pick('credit'), a = pick('amount') ?? (!cols ? r.vals[0] : null);
    let cents = null, sure = true;
    if (o || i) cents = Math.abs(i?.cents || 0) - Math.abs(o?.cents || 0);
    else if (a) { cents = a.cents; sure = a.signed || anySigned; }
    if (cents == null) continue;
    const t = { date: r.date, cents, desc: r.desc || '(no description)', bal: bal?.cents ?? null }; txs.push(t); group.push([t, sure]);
    if (t.bal != null) {
      // an unsigned amount takes its direction from the change in balance
      if (prev != null && group.length === 1 && !sure && Math.abs(t.bal - prev) === Math.abs(cents)) { t.cents = t.bal - prev; group[0][1] = true; }
      unsure += group.filter(g => !g[1]).length; prev = t.bal; group = [];
    }
  }
  unsure += group.filter(g => !g[1]).length;
  if (!txs.length) return { txs, warnings, status: 'error', note: 'Aucun tableau de transactions trouvé dans ce PDF. Cette mise en page demande un lecteur adapté.' };
  if (closing == null && hasBal) closing = txs.findLast(t => t.bal != null)?.bal ?? null;
  const sum = txs.reduce((s, t) => s + t.cents, 0); let status, note, diff = null;
  if (opening != null && closing != null) {
    diff = closing - opening - sum; status = diff ? 'mismatch' : 'ok';
    note = diff ? 'Le solde initial plus les transactions ne donne pas le solde final.' : 'Le solde initial plus les transactions donne bien le solde final.';
  } else { status = 'unchecked'; note = 'Soldes initial et final introuvables, le total ne peut donc pas être vérifié.'; }
  if (unsure && status !== 'ok') { status = 'mismatch'; note = `${unsure} montant${unsure > 1 ? 's' : ''} sans indication d’entrée ou de sortie sur le relevé.`; }
  return { txs, warnings, status, note, diff, opening, closing };
}

// ---------- merging overlapping files ----------
// Two exports of one account can date everything a day or so apart. Find that constant shift, or 0.
export function dateShift(txs, ref) {
  const lo = ref.reduce((m, t) => t.date < m ? t.date : m, '9'), hi = ref.reduce((m, t) => t.date > m ? t.date : m, '0');
  const mine = txs.filter(t => t.date >= lo && t.date <= hi); if (mine.length < 8) return 0;
  const a = mine[0] && mine.reduce((m, t) => t.date < m ? t.date : m, '9'), z = mine.reduce((m, t) => t.date > m ? t.date : m, '0'), size = Math.min(mine.length, ref.filter(t => t.date >= a && t.date <= z).length);
  const hits = d => { const c = new Map(); for (const t of ref) { const k = dayNum(t.date) + '|' + t.cents; c.set(k, (c.get(k) || 0) + 1); } let n = 0; for (const t of mine) { const k = dayNum(t.date) + d + '|' + t.cents, v = c.get(k); if (v) { c.set(k, v - 1); n++; } } return n; };
  const zero = hits(0); let best = 0, bn = zero;
  for (const d of [-1, 1, -2, 2, -3, 3, -4, 4]) { const n = hits(d); if (n > bn) { bn = n; best = d; } }
  return best && bn >= 8 && bn >= size * .6 && zero < bn * .5 ? best : 0;
}
// One-to-one matching inside one account: a row is dropped only when another file already holds
// its twin, so two identical purchases inside one file both survive.
export function mergeFiles(files, keyOf) {
  const out = [], acc = f => f.account ?? '', span = f => [f.txs.reduce((m, t) => t.date < m ? t.date : m, '9'), f.txs.reduce((m, t) => t.date > m ? t.date : m, '0')];
  const order = [...files].sort((a, b) => (a.kind === 'pdf') - (b.kind === 'pdf') || (span(a)[0] < span(b)[0] ? -1 : 1));
  const index = new Map(), dup = new Map(order.map(f => [f.id, 0])), shift = new Map();
  const same = t => index.get(t.account + '|' + t.cents) ?? [];
  const add = t => { out.push(t); const k = t.account + '|' + t.cents; (index.get(k) ?? index.set(k, []).get(k)).push(t); };
  const spans = [], pending = [], claimedByPdf = new Set(), done = [];
  for (const f of order) {
    const s = done.filter(o => acc(o) === acc(f)).map(o => dateShift(f.txs, o.dated)).find(Boolean) ?? 0; shift.set(f.id, s);
    const dated = f.txs.map(t => ({ ...t, date: s ? addDays(t.date, s) : t.date, file: f.id, kind: f.kind, account: acc(f) }));
    const claimed = new Set(), left = [];
    for (const t of dated) {
      const twin = same(t).find(o => o.file !== f.id && o.date === t.date && !claimed.has(o));
      if (twin) { claimed.add(twin); if (f.kind === 'pdf' && twin.kind === 'csv') claimedByPdf.add(twin); dup.set(f.id, dup.get(f.id) + 1); } else left.push(t);
    }
    if (f.kind === 'pdf') pending.push(...left); else if (dated.length) spans.push([acc(f), ...span({ txs: dated })]);
    left.forEach(add); done.push({ account: acc(f), dated });
  }
  // PDFs may print a different (value) date than the CSV: allow a few days' slack
  const drop = new Set(), words = d => new Set(keyOf(d).split(' ').filter(w => w.length > 2));
  for (const t of pending) {
    const n = dayNum(t.date), inside = spans.some(([k, a, b]) => k === t.account && t.date >= a && t.date <= b);
    const c = same(t).filter(o => o.kind === 'csv' && !claimedByPdf.has(o) && Math.abs(dayNum(o.date) - n) <= 4)
      .filter(o => inside || [...words(o.desc)].some(w => words(t.desc).has(w))).sort((a, b) => Math.abs(dayNum(a.date) - n) - Math.abs(dayNum(b.date) - n))[0];
    if (c) { claimedByPdf.add(c); drop.add(t); dup.set(t.file, dup.get(t.file) + 1); }
  }
  const txs = out.filter(t => !drop.has(t)).map((t, i) => [t, i]).sort((a, b) => a[0].date < b[0].date ? -1 : a[0].date > b[0].date ? 1 : a[1] - b[1]).map(x => x[0]);
  const seen = {};
  for (const t of txs) { const k = `${t.date}|${t.cents}|${keyOf(t.desc)}`; seen[k] = (seen[k] || 0) + 1; t.id = `${k}|${seen[k]}`; }
  return { txs, dup, shift };
}
// Money leaving one of your accounts and arriving in another is neither income nor spending.
const RE_MOVE = /\b(transfer|tfr|top ?-?up|revolut|hsbc|monzo|starling|sent (from|to)|payment from|to savings|from savings|obp|own account|virement)\b/;
// pots and savings funds inside one account (Revolut lists both sides in one file)
const RE_POT = /\b(flexible|vault|pockets?|savings|fonds|money market|exchange)\b/;
export function pairTransfers(txs) {
  const into = new Map(), pairs = new Set();
  for (const t of txs) if (t.cents > 0) (into.get(t.cents) ?? into.set(t.cents, []).get(t.cents)).push(t);
  for (const t of txs) if (t.cents < 0) {
    const m = (into.get(-t.cents) ?? []).filter(o => !pairs.has(o.id) && Math.abs(dayNum(o.date) - dayNum(t.date)) <= 3 && (o.account !== t.account ? RE_MOVE.test(norm(o.desc)) || RE_MOVE.test(norm(t.desc)) : o.date === t.date && o.desc === t.desc && RE_POT.test(norm(t.desc)))).sort((a, b) => Math.abs(dayNum(a.date) - dayNum(t.date)) - Math.abs(dayNum(b.date) - dayNum(t.date)))[0];
    if (m) { pairs.add(m.id); pairs.add(t.id); }
  }
  return pairs;
}
// Do balances printed in different files agree once everything is merged? A gap means missing or misread rows.
export function balanceCheck(files, txs, shift = new Map()) {
  const per = [], names = [...new Set(files.map(f => f.account ?? ''))], gaps = [];
  for (const account of names) {
    const anchors = [], own = txs.filter(t => (t.account ?? '') === account);
    for (const f of files) if ((f.account ?? '') === account && f.opening != null && f.closing != null && f.txs.length) {
      const ds = f.txs.map(t => addDays(t.date, shift.get(f.id) || 0)).sort();
      anchors.push({ date: addDays(ds[0], -1), bal: f.opening }, { date: ds.at(-1), bal: f.closing });
    }
    if (!anchors.length) continue;
    anchors.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
    const last = anchors.at(-1), at = d => last.bal + own.reduce((s, t) => s + (t.date > d && t.date <= last.date ? -t.cents : t.date > last.date && t.date <= d ? t.cents : 0), 0);
    let off = 0, next = null;
    for (const a of [...anchors].reverse()) { const diff = a.bal - at(a.date); if (diff !== off) { gaps.push({ after: a.date, before: next, diff: diff - off, account }); off = diff; } next = a.date; }
    per.push({ account, at });
  }
  if (!per.length) return { series: null, gaps, accounts: [] };
  return { at: d => per.reduce((s, p) => s + p.at(d), 0), gaps, accounts: per.map(p => p.account), missing: names.filter(n => !per.some(p => p.account === n)) };
}

// ---------- masking, for sharing a layout without its contents ----------
const KEEP = new Set(('vis dd bp obp so atm tfr type and date datum fecha data description details libelle montant amount betrag importe importo bedrag debit debits credit credits balance solde saldo kontostand opening closing previous new brought carried forward ' +
  'paid out in money withdrawals deposits valeur value valuta operation operations nature ancien nouveau soll haben buchungstag total totals totaux page statement releve compte account period from to du au transaction transactions type currency devise eur gbp usd chf cr dr reference').split(' ').concat(MONTH_WORDS));
export const maskText = s => String(s).replace(/[\p{L}\p{M}]+|\d/gu, w => /^\d$/.test(w) ? '9' : KEEP.has(norm(w)) ? w : w.replace(/\p{M}/gu, '').replace(/\p{Lu}/gu, 'X').replace(/[^X]/gu, 'x'));
export function maskPdf(lines) {
  const pages = Math.max(...lines.map(l => l.page)), o = dateOrder(lines.flatMap(l => l.cells.map(c => c.t)));
  return [`PDF, ${pages} pages, dates ${o.order}${o.sure ? '' : ' (unsure)'}. Format: page/y | x0-x1 text`,
    ...lines.filter(l => l.page <= 2 || l.page === pages).map(l => `${l.page}/${Math.round(l.y)} | ` + l.cells.map(c => `${Math.round(c.x0)}-${Math.round(c.x1)} "${maskText(c.t)}"`).join('  '))].join('\n');
}
export function maskCsv(text) {
  const rows = csvRows(text), m = guessCsvMap(rows), o = dateOrder(rows.map(r => r[m.date]));
  const all = text.replace(/^\ufeff/, '').split(/\r?\n/);
  return [`CSV, ${all.length} lines, dates ${o.order}${o.sure ? '' : ' (unsure)'}`, ...all.slice(0, Math.max(12, m.header + 11)).map(maskText)].join('\n');
}
