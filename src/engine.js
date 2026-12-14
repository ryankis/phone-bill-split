// Bill-split engine: reads a T-Mobile bill (text items with positions, as pdf.js gives them)
// and splits every cent among people. No DOM here, so the same code runs in tests.

const PHONE = /^\(\d{3}\) \d{3}-\d{4}$/;
const MONEY = /^\(?-?\$[\d,]+\.\d{2}\)?(CR)?$/;
const MON = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
const MONTHS = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const digits = s => String(s).replace(/\D/g, '');
export const fmtPhone = d => d && d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : String(d);
export const shortPhone = d => d && d.length === 10 ? `${d.slice(3, 6)}-${d.slice(6)}` : String(d);

export function cents(s) {
  if (s == null) return null;
  const t = String(s).trim();
  if (!MONEY.test(t)) return null;
  const neg = t.startsWith('-') || t.startsWith('(') || t.endsWith('CR');
  const n = Math.round(parseFloat(t.replace(/[^\d.]/g, '')) * 100);
  return neg ? -n : n;
}

export function usd(c, opts = {}) {
  const sign = c < 0 ? '−' : (opts.plus && c > 0 ? '+' : '');
  const v = Math.abs(c) / 100;
  return sign + '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

const norm = s => String(s).toUpperCase().replace(/[^A-Z]/g, '');
export const normDesc = s => String(s).toLowerCase().replace(/\(id\d+\)/g, '').replace(/\s+/g, ' ').trim();
const isCaps = s => /[A-Z]/.test(s) && !/[a-z]/.test(s);
const parseDate = s => {
  const m = /([A-Z][a-z]{2}) (\d{1,2}), (\d{4})/.exec(s || '');
  return m ? { y: +m[3], m: MON[m[1]], d: +m[2], text: m[0] } : null;
};

// Group positioned text items into rows (top to bottom, left to right).
function rows(items, tol = 3) {
  const sorted = [...items].sort((a, b) => a.y - b.y || a.x - b.x);
  const out = [];
  for (const it of sorted) {
    const r = out[out.length - 1];
    if (r && it.y - r.y <= tol) r.cells.push(it);
    else out.push({ y: it.y, cells: [it] });
  }
  for (const r of out) r.cells.sort((a, b) => a.x - b.x);
  return out;
}

// pages: [{ width, height, items: [{ str, x, y, w }] }]  (y measured from the top)
export function parseBill(pages) {
  const warnings = [];
  const p1 = pages[0].items.map(i => i.str).join(' ').replace(/\s+/g, ' ');
  const all = pages.map(p => p.items.map(i => i.str).join(' ')).join(' ').replace(/\s+/g, ' ');
  if (!/T-Mobile|T‑Mobile/i.test(all) || !/THIS BILL SUMMARY/.test(all)) {
    throw new Error("This doesn't look like a T-Mobile bill (no “This bill summary” table found).");
  }
  const per = /([A-Z][a-z]{2} \d{1,2}, \d{4}) - ([A-Z][a-z]{2} \d{1,2}, \d{4})/.exec(all);
  const start = parseDate(per && per[1]), end = parseDate(per && per[2]);
  if (!end) throw new Error('Could not find the bill period on the first page.');
  const key = `${end.y}-${String(end.m).padStart(2, '0')}`;
  const due = parseDate((/due by ([A-Z][a-z]{2} \d{1,2}, \d{4})/.exec(p1) || [])[1]);
  const td = /TOTAL DUE\s*\$\s*([\d,]+)\s*(\.\d{2})/.exec(p1);
  const totalDue = td ? cents('$' + td[1] + td[2]) : null;
  const lp = /last bill of (\$[\d,]+\.\d{2})\s*on ([A-Z][a-z]{2} \d{1,2}, \d{4})/.exec(p1);
  const acct = (/Account\s+(\d{6,})/.exec(all) || [])[1] || '';

  // ---- 1. "This bill summary" table: per-line totals by category ----
  const sp = pages.findIndex(p => p.items.some(i => i.str.trim() === 'THIS BILL SUMMARY'));
  const page = pages[sp];
  const topY = page.items.find(i => i.str.trim() === 'THIS BILL SUMMARY').y;
  const dc = page.items.find(i => i.str.trim() === 'DETAILED CHARGES');
  const botY = dc ? dc.y : Infinity;
  const srows = rows(page.items.filter(i => i.y > topY && i.y < botY && i.str.trim()));
  const hdr = srows.find(r => r.cells.some(c => c.str.trim() === 'Line Type'));
  if (!hdr) throw new Error('Could not read the bill summary table header.');
  const typeCell = hdr.cells.find(c => c.str.trim() === 'Line Type');
  const cols = hdr.cells.filter(c => c.x > typeCell.x + 5).map(c => ({ name: c.str.trim(), right: c.x + c.w }));
  const catCols = cols.filter(c => norm(c.name) !== 'TOTAL');
  const lines = [];
  let account = null, totals = null;
  for (const r of srows) {
    if (r === hdr || r.y < hdr.y) continue;
    const label = r.cells[0].str.trim();
    const isPhone = PHONE.test(label);
    if (!isPhone && label !== 'Account' && label !== 'Totals') continue;
    const vals = {};
    let type = '', removed = false;
    for (const c of r.cells.slice(1)) {
      const s = c.str.trim();
      if (/Removed/i.test(s)) { removed = true; continue; }
      const right = c.x + c.w;
      const col = cols.reduce((b, k) => Math.abs(k.right - right) < Math.abs(b.right - right) ? k : b, cols[0]);
      if (Math.abs(col.right - right) > 12) { if (/^[A-Za-z ]+$/.test(s)) type = s; continue; }
      if (s === 'Included') vals[col.name] = { c: 0, inc: true };
      else if (s === '-' || s === '–') vals[col.name] = { c: 0 };
      else { const v = cents(s); if (v != null) vals[col.name] = { c: v }; }
    }
    const rowTotal = (vals.Total || vals[cols[cols.length - 1].name] || { c: 0 }).c;
    const row = { vals, total: rowTotal };
    if (label === 'Totals') totals = row;
    else if (label === 'Account') account = row;
    else lines.push({ id: digits(label), type: type || 'Voice', removed, hasPlan: planIncluded(vals), ...row });
  }
  if (!totals) throw new Error('Could not find the Totals row in the bill summary.');
  account = account || { vals: {}, total: 0 };

  // ---- 2. Detailed charges: one entry per charge or credit, with its notes ----
  const items = [];
  let started = false, stop = false, sec = null, sub = null, owner = null, cur = null, skip = false;
  for (let pi = sp; pi < pages.length && !stop; pi++) {
    const pg = pages[pi];
    const scale = pg.width / 612;
    const brk = pg.items.find(i => /^TAXES & FEES BREAKDOWN/.test(i.str.trim()));
    const startY = !started ? (dc && pi === sp ? dc.y : -1) : -1;
    if (!started && pi === sp && !dc) break;
    started = true;
    const main = pg.items.filter(i => i.str.trim() && i.x < 415 * scale && i.y > 50 * scale && i.y > startY && (!brk || i.y < brk.y));
    for (const r of rows(main)) {
      const cells = r.cells.map(c => ({ ...c, s: c.str.trim() }));
      if (cells.some(c => /DETAILED CHARGES|CONTINUED/.test(c.s))) continue;
      const left = cells.filter(c => c.x < 70 * scale);
      const mid = cells.filter(c => c.x >= 70 * scale && cents(c.s) == null && c.s !== 'Included');
      const amts = cells.filter(c => cents(c.s) != null || c.s === 'Included');
      const secAmt = amts.find(c => c.x + c.w > 355 * scale);
      const itemAmt = amts.find(c => c.x + c.w <= 355 * scale);
      const L = left.map(c => c.s).join(' ');
      if (L && isCaps(L) && !PHONE.test(L) && secAmt) { sec = L; sub = null; owner = null; cur = null; skip = false; continue; }
      if (L && isCaps(L) && !PHONE.test(L)) { sub = L; owner = null; cur = null; skip = /TAXES & FEES/.test(L); continue; }
      if (skip || !sec) continue;
      if (L && (PHONE.test(L) || L === 'Account')) { owner = L === 'Account' ? 'Account' : digits(L); cur = null; }
      else if (L) continue; // stray notes like "Balances shown are as of…"
      const text = mid.map(c => c.s).join(' ');
      if (itemAmt && owner) {
        cur = {
          sec, sub, owner, desc: text || sub || sec, notes: [],
          c: itemAmt.s === 'Included' ? 0 : cents(itemAmt.s), inc: itemAmt.s === 'Included',
        };
        items.push(cur);
      } else if (text && cur) {
        // continuation: join wrapped lines (a line that starts with "(" or lowercase continues the previous one)
        const last = cur.notes.length - 1;
        if (last >= 0 && /^[(a-z]/.test(text)) cur.notes[last] += ' ' + text; else cur.notes.push(text);
      }
    }
    if (brk) stop = true;
  }
  for (const it of items) enrich(it);
  for (let i = items.length - 1; i >= 0; i--) if (items[i].inc && !items[i].c && items[i].owner !== 'Account') items.splice(i, 1);
  const vl = /(\d+) VOICE LINES? =/.exec(p1);

  // ---- 3. Taxes & fees breakdown: names of the line-level taxes (for explanations) ----
  const taxNames = {};
  const bp = pages.findIndex(p => p.items.some(i => /^TAXES & FEES BREAKDOWN/.test(i.str.trim())));
  if (bp >= 0) {
    let group = null, cat = null, last = null;
    for (let pi = bp; pi < pages.length; pi++) {
      const pg = pages[pi], scale = pg.width / 612;
      const brk = pg.items.find(i => /^TAXES & FEES BREAKDOWN/.test(i.str.trim()));
      const end = pg.items.find(i => /^WHAT YOU NEED TO KNOW/.test(i.str.trim()));
      if (pi > bp && !pg.items.some(i => /TAXES & FEES/.test(i.str))) break;
      const its = pg.items.filter(i => i.str.trim() && i.y > (brk ? brk.y + 1 : 50 * scale) && (!end || i.y < end.y));
      const bounds = [0, 207 * scale, 405 * scale, Infinity];
      for (let k = 0; k < 3; k++) {
        const colItems = its.filter(i => i.x >= bounds[k] && i.x < bounds[k + 1]);
        if (!colItems.length) continue;
        const x0 = Math.min(...colItems.map(i => i.x));
        for (const r of rows(colItems, 2.5)) {
          const cs = r.cells.map(c => ({ ...c, s: c.str.trim() }));
          const T = cs.filter(c => cents(c.s) == null).map(c => c.s).join(' ');
          const amt = cs.find(c => cents(c.s) != null);
          if (/^INCLUDED TAXES/.test(T)) { group = 'included'; cat = null; continue; }
          if (/^(\.\.\.)?CONTINUED - /.test(T)) { group = /INCLUDED/.test(T) ? 'included' : 'additional'; continue; }
          if (/^ADDITIONAL /.test(T)) { group = 'additional'; cat = null; continue; }
          if (group !== 'additional') continue;
          if (isCaps(T) && amt) { cat = norm(T); last = null; continue; }
          if (/\d{5}(-\d{4})?$/.test(T) && !amt) continue; // service address
          const first = cs[0];
          const ownerLabel = first.x - x0 < 10 && (PHONE.test(first.s) || first.s === 'Account') ? first.s : null;
          if (ownerLabel && amt && cat) {
            const name = cs.filter(c => c !== first && c !== amt).map(c => c.s).join(' ');
            const own = ownerLabel === 'Account' ? 'Account' : digits(ownerLabel);
            last = { name, c: cents(amt.s) };
            (taxNames[`${own}|${cat}`] ||= []).push(last);
          } else if (!amt && last && T && !ownerLabel) last.name += ' ' + T;
        }
      }
    }
  }

  // ---- 4. Reconcile details against the summary; the difference is taxes & fees ----
  const owners = [{ id: 'Account', row: account }, ...lines.map(l => ({ id: l.id, row: l }))];
  const out = [];
  for (const it of items) out.push(it);
  for (const o of owners) {
    for (const col of catCols) {
      const cat = norm(col.name);
      const want = (o.row.vals[col.name] || { c: 0 }).c;
      const mine = items.filter(i => i.owner === o.id && norm(i.sec) === cat);
      const have = mine.reduce((s, i) => s + i.c, 0);
      const diff = want - have;
      if (!diff) continue;
      if (mine.length) {
        const names = taxNames[`${o.id}|${cat}`] || [];
        const sum = names.reduce((s, n) => s + n.c, 0);
        out.push({
          sec: secName(col.name, items), sub: 'TAXES & FEES', owner: o.id, desc: `Taxes & fees on ${col.name.toLowerCase()}`, kind: 'tax', synthetic: true, c: diff,
          notes: sum === diff && names.length ? names.map(n => `${n.name} ${usd(n.c)}`) : [],
        });
      } else {
        out.push({ sec: secName(col.name, items), sub: null, owner: o.id, desc: `${col.name} (from bill summary)`, kind: diff < 0 ? 'credit' : 'charge', synthetic: true, c: diff, notes: ['Detail for this charge could not be read; amount taken from the summary table.'] });
        warnings.push(`Used the summary amount for ${o.id === 'Account' ? 'Account' : fmtPhone(o.id)} · ${col.name}.`);
      }
    }
  }
  // detail sections that have no summary column (e.g. a separate credits section)
  for (const it of items) if (!catCols.some(c => norm(c.name) === norm(it.sec))) warnings.push(`“${it.sec}” has no column in the summary table; its items are included as read.`);

  const sumItems = out.reduce((s, i) => s + i.c, 0);
  if (sumItems !== totals.total) {
    out.push({ sec: 'OTHER', owner: 'Account', desc: 'Unexplained difference', kind: 'other', synthetic: true, c: totals.total - sumItems, notes: ['The detailed charges did not add up to the summary total; this balances it. Check the bill.'] });
    warnings.push('Detailed charges did not add up to the summary total; a balancing item was added.');
  }
  const bf = parseBalanceForward(pages, end, key);
  if (!bf && totalDue != null && totalDue !== totals.total) {
    out.push({ sec: 'OTHER', owner: 'Account', desc: 'Balance carried from earlier bills', kind: 'other', synthetic: true, c: totalDue - totals.total, notes: ['Total due differs from this month’s charges (past-due balance or payment adjustment).'] });
    warnings.push('Total due includes an amount from earlier bills.');
  }

  const final = out.map((it, i) => ({
    id: `${norm(it.sec).slice(0, 4)}-${it.owner === 'Account' ? 'A' : it.owner.slice(-4)}-${i}`,
    sec: it.sec, owner: it.owner, desc: it.desc, c: it.c,
    kind: it.kind || (it.c < 0 ? (norm(it.sec) === 'EQUIPMENT' ? 'promo' : 'credit') : 'charge'),
    notes: it.notes || [], info: it.info || {}, inc: !!it.inc, synthetic: !!it.synthetic,
  }));

  return {
    v: 2, key, acct4: acct.slice(-4), usage: parseUsage(pages), bf,
    label: `${MONTHS[end.m]} ${end.y}`,
    period: `${start ? start.text.replace(/, \d{4}$/, '') : ''} – ${end.text}`,
    due: due ? due.text : '', totalDue: totalDue ?? totals.total, chargesTotal: totals.total,
    lastPaid: lp ? { c: cents(lp[1]), on: lp[2] } : null,
    cols: catCols.map(c => c.name),
    lines: lines.map(l => ({ id: l.id, type: l.type, removed: l.removed, hasPlan: l.hasPlan, total: l.total })),
    voiceLinesBilled: vl ? +vl[1] : null,
    accountTotal: account.total,
    items: final, warnings, parsedAt: new Date().toISOString(),
  };
}

// A line takes a share of the account plan only when its Plans cell says "Included".
function planIncluded(vals) {
  const k = Object.keys(vals).find(n => /^plans?$/i.test(n.trim()));
  return k ? !!vals[k].inc : !!Object.values(vals).find(v => v.inc);
}

// "Balance forward" (page 2): previous balance, payments, and credits & adjustments T-Mobile
// applied between bills. A credit applied before the autopay already lowered what was paid;
// one applied after it lowers this bill's total due.
const isoMD = (md, end) => {
  const m = /^([A-Z][a-z]{2}) (\d{1,2})$/.exec(md || ''); if (!m || !end) return '';
  const mo = MON[m[1]], y = mo > end.m ? end.y - 1 : end.y;
  return `${y}-${String(mo).padStart(2, '0')}-${String(+m[2]).padStart(2, '0')}`;
};
function parseBalanceForward(pages, end, key) {
  for (let pi = 0; pi < Math.min(pages.length, 4); pi++) {
    const pg = pages[pi];
    const prev = pg.items.find(i => i.str.trim() === 'Previous balance');
    if (!prev) continue;
    const head = pg.items.filter(i => i.str.trim() === 'BALANCE FORWARD' && i.y <= prev.y + 1).sort((a, b) => b.y - a.y)[0];
    const stop = pg.items.filter(i => i.str.trim() === 'THIS BILL SUMMARY' && i.y > prev.y).sort((a, b) => a.y - b.y)[0];
    const sel = pg.items.filter(i => i.str.trim() && i.y >= (head ? head.y : prev.y) - 1 && i.y < (stop ? stop.y : prev.y + 300));
    const bf = { amount: null, prev: null, payments: [], credits: [] };
    for (const r of rows(sel, 3)) {
      const cells = r.cells.map(c => ({ ...c, s: c.str.trim() }));
      const first = cells[0].s;
      const amt = [...cells].reverse().find(c => cents(c.s) != null);
      const date = cells.find(c => /^[A-Z][a-z]{2} \d{1,2}$/.test(c.s));
      if (!amt) continue;
      if (/^BALANCE FORWARD/.test(first)) bf.amount = cents(amt.s);
      else if (/^Previous balance/i.test(first)) bf.prev = cents(amt.s);
      else if (/^Payment/i.test(first)) bf.payments.push({ date: isoMD(date && date.s, end), c: Math.abs(cents(amt.s)) });
      else if (/^Credits? (&|and) adjustments?/i.test(first)) {
        const own = cells.find((c, k) => k > 0 && (PHONE.test(c.s) || c.s === 'Account'));
        const label = cells.filter((c, k) => k > 0 && c !== own && c !== date && c !== amt).map(c => c.s).join(' ');
        bf.credits.push({ date: isoMD(date && date.s, end), owner: !own || own.s === 'Account' ? 'Account' : digits(own.s), label: label || 'Credit', c: cents(amt.s) });
      }
    }
    if (bf.amount == null && !bf.credits.length) continue;
    bf.payDate = bf.payments.map(p => p.date).filter(Boolean).sort().pop() || '';
    const seen = {};
    for (const cr of bf.credits) {
      cr.pre = !!(bf.payDate && cr.date && cr.date <= bf.payDate);
      let id = `CR-${key}-${(cr.date || '').slice(5).replace('-', '')}-${Math.abs(cr.c)}-${cr.owner === 'Account' ? 'A' : cr.owner.slice(-4)}`;
      seen[id] = (seen[id] || 0) + 1; if (seen[id] > 1) id += '-' + seen[id];
      cr.id = id;
    }
    // what's left of the balance forward once the credits applied after the payment are counted
    bf.residue = (bf.amount || 0) - bf.credits.filter(c => !c.pre).reduce((t, c) => t + c.c, 0);
    return bf;
  }
  return null;
}

const shortIso = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ''); return m ? `${MONTHS[+m[2]]} ${+m[3]}` : ''; };

// Turn the Balance forward credits into items of the split (and drop the older lump-sum item).
export function withCredits(bill) {
  if (!bill || bill._cr) return bill;
  if (!bill.bf) return { ...bill, _cr: true, preCredits: 0 };
  const bf = bill.bf;
  const items = (bill.items || []).filter(i => !(i.synthetic && /^Balance carried/.test(i.desc)));
  for (const cr of bf.credits || []) {
    items.push({ id: cr.id, sec: 'CREDITS', owner: cr.owner, desc: cr.label, c: cr.c, kind: cr.c < 0 ? 'credit' : 'charge', bfCredit: true, synthetic: true, date: cr.date, pre: cr.pre, info: {},
      notes: [`Applied ${shortIso(cr.date)}${bf.payDate ? `, ${cr.pre ? 'before' : 'after'} the ${shortIso(bf.payDate)} payment` : ''}${cr.c < 0 ? (cr.pre ? ', so it already lowered that payment and is passed on here' : ', lowering this bill’s total due') : ''}`] });
  }
  if (bf.residue) items.push({ id: 'BFR-' + bill.key, sec: 'OTHER', owner: 'Account', desc: 'Balance carried from the last bill', c: bf.residue, kind: 'other', synthetic: true, info: {}, notes: ['Part of the previous balance not explained by a payment or credit.'] });
  const pre = (bf.credits || []).filter(c => c.pre).reduce((t, c) => t - c.c, 0);
  return { ...bill, items, _cr: true, preCredits: pre };
}
export const expand = b => withCredits(withKickback(b));

// "You used" sidebar: data used per line this bill period, in GB
function parseUsage(pages) {
  const usage = {};
  for (const pg of pages) {
    const sc = pg.width / 612;
    const side = pg.items.filter(i => i.x > 418 * sc && i.str.trim());
    for (const ph of side.filter(i => PHONE.test(i.str.trim()))) {
      const num = side.find(i => /^\d+(\.\d+)?$/.test(i.str.trim()) && Math.abs(i.y - ph.y) < 3 && i.x > ph.x + 60 * sc);
      const unit = num && side.find(i => /^(GB|MB|KB)$/.test(i.str.trim()) && Math.abs(i.y - num.y) < 6 && i.x > num.x);
      if (!unit) continue;
      const u = unit.str.trim(), v = parseFloat(num.str) / (u === 'MB' ? 1024 : u === 'KB' ? 1048576 : 1);
      usage[digits(ph.str)] = Math.round(v * 100) / 100;
    }
  }
  return usage;
}

function secName(colName, items) {
  const hit = items.find(i => norm(i.sec) === norm(colName));
  return hit ? hit.sec : colName.toUpperCase();
}

// Pull structured facts out of an item's notes.
function enrich(it) {
  const t = it.notes.join(' ');
  const info = {};
  const ins = /Installment (\d+) of (\d+)/.exec(t);
  if (ins) { info.n = +ins[1]; info.of = +ins[2]; }
  const bal = /Balance: (\$[\d,]+\.\d{2})/.exec(t);
  if (bal) info.balance = cents(bal[1]);
  const w = /(\$[\d,]+\.\d{2}) installment with (\$[\d,]+\.\d{2}) (.+?)(?: \(ID\d+\))?(?: ID:|$)/.exec(t);
  if (w) { info.gross = cents(w[1]); info.promo = cents(w[2]); info.promoName = w[3].trim(); }
  const inc = [...t.matchAll(/Includes (\$[\d,]+\.\d{2}) ([A-Za-z0-9 ]+?(Discount|Credit))/g)];
  if (inc.length) info.includes = inc.map(m => ({ c: cents(m[1]), what: m[2] }));
  it.info = info;
  it.notes = it.notes.filter(n => !/^Promotional credits apply/.test(n));
}

// Human-readable detail for an item
export function includesOf(it) {
  const t = (it.notes || []).filter(n => /^Includes /.test(n)).join(' ');
  const m = [...t.matchAll(/(\$[\d,]+\.\d{2}) ([A-Z][A-Za-z0-9 ]*? (?:Discount|Credit))/g)].map(x => ({ c: cents(x[1]), what: x[2] }));
  const all = m.length ? m : ((it.info || {}).includes || []);
  return it.kbSplit ? all.filter(x => !/kickback/i.test(x.what)) : all;
}

// T-Mobile folds the Kickback into the account plan charge. Show it as its own credit so it
// can go to the line that earned it. Works on saved bills too; the stored data is not changed.
export function withKickback(bill) {
  if (!bill || bill._kb) return bill;
  if ((bill.items || []).some(i => i.kickback)) return { ...bill, _kb: true };
  const items = [];
  for (const it of bill.items || []) {
    if (it.owner === 'Account' && norm(it.sec) === 'PLANS' && it.c > 0) {
      const kb = includesOf(it).filter(x => /kickback/i.test(x.what)).reduce((s, x) => s + x.c, 0);
      if (kb) {
        items.push({ ...it, c: it.c + kb, kbSplit: kb });
        items.push({ id: it.id + '-KB', sec: it.sec, owner: 'Account', desc: 'Kickback discount', c: -kb, kind: 'credit', synthetic: true, kickback: true, info: {}, notes: ['On the bill this is folded into the plan charge; shown here on its own so it goes to the line that earned it.'] });
        continue;
      }
    }
    items.push(it);
  }
  return { ...bill, items, _kb: true };
}

// Which line(s) earned a Kickback: lines that used 2 GB or less. T-Mobile credits it on the
// following bill, so the previous bill's usage is checked first, then this bill's.
// Your Kickback order comes first (e.g. one $10 credit → 1st choice, two → 1st and 2nd);
// any credits beyond it go to other lines that used 2 GB or less.
export function kickbackMatch(bill, prev, amount, priority = []) {
  const n = Math.round(Math.abs(amount) / 1000);
  if (!n) return null;
  const onBill = id => bill.lines.some(l => l.id === id && !l.removed);
  const pri = [...new Set(priority)].filter(onBill);
  if (n <= pri.length) return { lines: pri.slice(0, n), basis: 'priority', usage: {} };
  const need = n - pri.length;
  for (const [src, basis] of [[prev, 'prev'], [bill, 'same']]) {
    if (!src || !src.usage || !Object.keys(src.usage).length) continue;
    const c = Object.entries(src.usage).filter(([id, gb]) => gb <= 2 && onBill(id) && !pri.includes(id)).sort((a, b) => a[1] - b[1]);
    if (c.length === need) return { lines: [...pri, ...c.map(x => x[0])], basis, label: src.label, usage: Object.fromEntries(c), pri };
  }
  return null;
}

export function itemDetail(it) {
  const f = it.info || {}, bits = [];
  if (f.gross != null) bits.push(`${usd(f.gross)} installment − ${usd(f.promo)} promo credit`);
  if (f.n) bits.push(`${it.c < 0 ? 'promo credit' : 'payment'} ${f.n} of ${f.of}`);
  if (f.balance != null) bits.push(`${usd(f.balance)} left to pay`);
  const inc = includesOf(it);
  if (inc.length) bits.push('after ' + inc.map(x => `${usd(x.c)} ${x.what.replace(/ Discount$/, ' discount').replace(/ Credit$/, ' credit')}`).join(' and '));
  if (norm(it.sec) === 'PLANS' && it.owner === 'Account' && it.c > 0) bits.push('taxes & fees included in the price');
  if (norm(it.sec) === 'PLANS' && it.owner !== 'Account' && it.c) bits.push('this line’s own plan charge, not shared');
  if (it.kind === 'tax' && it.notes.length) bits.push(it.notes.join(', '));
  if (it.synthetic && it.kind !== 'tax' && (it.notes || []).length) bits.push(it.notes.join(' '));
  if (!bits.length && !it.synthetic) {
    const n = it.notes.filter(x => !/^ID: \d/.test(x)).join(' ');
    if (n) bits.push(n);
  }
  return bits.join(' · ');
}

// ---------------- Allocation ----------------
export const GROUPS = { PLANS: 'Plan share', EQUIPMENT: 'Device payments', SERVICES: 'Services & add-ons', ONETIMECHARGES: 'One-time charges', CREDIT: 'Credits & adjustments', OTHER: 'Other' };

export function groupOf(it) {
  const s = norm(it.sec);
  if (it.kind === 'credit' && s !== 'EQUIPMENT') return GROUPS.CREDIT;
  return GROUPS[s] || it.sec.charAt(0) + it.sec.slice(1).toLowerCase();
}

export function defaultSettings() {
  return { v: 1, names: {}, planMode: 'line', creditMode: 'plan', itemRules: {}, order: [], kickbackPriority: [], collector: '', payTo: {}, ledgerStart: '', ledgerStarts: {} };
}

export function personOf(lineId, settings) {
  const n = (settings.names || {})[lineId];
  return n && n.trim() ? n.trim() : `Unassigned · ${shortPhone(lineId)}`;
}

// Decided by each month's bill alone: on the bill, not removed, and "Included" under Plans.
export function sharesPlan(line) {
  return !!line && !line.removed && !!line.hasPlan;
}

export function planStatus(line, bill) {
  if (line.removed) return { yes: false, text: 'removed on this bill — no plan share' };
  if (line.hasPlan) return { yes: true, text: '“Included” on this bill — pays a plan share' };
  const own = (bill.items || []).filter(i => i.owner === line.id && norm(i.sec) === 'PLANS' && i.c);
  if (own.length) return { yes: false, text: `billed its own plan (${usd(own.reduce((s, i) => s + i.c, 0))}) — no share of the account plan` };
  return { yes: false, text: 'not “Included” on this bill — no plan share' };
}

export function defaultRule(it, settings, ctx) {
  if (it.owner !== 'Account') return { t: 'owner' };
  if (it.kind === 'tax') return { t: 'follow' };
  // a credit from the Balance forward section is decided one by one, never by an "every month" rule
  const r = it.bfCredit ? null : (settings.itemRules || {})[normDesc(it.desc)];
  if (r) return r;
  if (it.kickback) {
    const m = ctx && ctx.bill ? kickbackMatch(ctx.bill, ctx.prev, it.c, settings.kickbackPriority || []) : null;
    if (m) return { t: 'lines', lines: m.lines, auto: true, basis: m.basis, label: m.label, usage: m.usage };
    return { t: 'plan', unmatched: true };
  }
  if (it.c < 0) return settings.creditMode === 'person' ? { t: 'people' } : { t: 'plan' };
  return { t: 'plan' };
}

// Largest-remainder rounding: integer parts that add up to exactly `target`.
export function roundTo(exacts, target) {
  const r = exacts.map((x, i) => { const b = Math.floor(x + 1e-7); return { i, b, f: x - b }; });
  let left = target - r.reduce((s, e) => s + e.b, 0);
  const order = [...r].sort((a, b) => b.f - a.f || a.i - b.i);
  for (let k = 0; left > 0 && k < order.length; k++, left--) order[k].b++;
  for (let k = order.length - 1; left < 0 && k >= 0; k--, left++) order[k].b--;
  return r.map(e => e.b);
}

// Round a people × charges table of exact shares to cents so that every charge's parts add to
// the charge and every person's parts add to their (already rounded) total. Each cell moves < 1¢.
export function controlledRound(E, colTotals, rowTotals) {
  const I = E.length, J = colTotals.length, eps = 1e-7;
  const F = E.map(r => r.map(x => Math.floor(x + eps)));
  const R = E.map((r, i) => r.map((x, j) => x - F[i][j]));
  const colLeft = colTotals.map((a, j) => a - F.reduce((s, r) => s + r[j], 0));
  const rowLeft = rowTotals.map((t, i) => t - F[i].reduce((s, x) => s + x, 0));
  const X = E.map(r => r.map(() => 0));
  const fallback = () => { // charges stay exact; a person may be off their rounded total by a cent or two
    const out = F.map(r => r.slice());
    for (let j = 0; j < J; j++) {
      const need = colTotals[j] - F.reduce((s, r) => s + r[j], 0);
      const order = [...Array(I).keys()].filter(i => R[i][j] > eps).sort((a, b) => R[b][j] - R[a][j]);
      for (let k = 0; k < need && k < order.length; k++) out[order[k]][j]++;
    }
    return out;
  };
  if (rowLeft.some(v => v < 0) || colLeft.some(v => v < 0)) return fallback();
  // augmenting paths: column j -> row i over an unused fractional cell; a full row passes it on
  // by giving up one of its used cells (i, j2), which re-opens column j2.
  const augment = j0 => {
    const seenC = new Set([j0]), seenR = new Set();
    const prevR = new Map(), prevC = new Map(); // row -> col it was reached from; col -> row
    let frontier = [j0];
    while (frontier.length) {
      const next = [];
      for (const j of frontier) {
        const rows = [...Array(I).keys()].filter(i => !seenR.has(i) && !X[i][j] && R[i][j] > eps).sort((a, b) => R[b][j] - R[a][j]);
        for (const i of rows) {
          seenR.add(i); prevR.set(i, j);
          if (rowLeft[i] > 0) {
            // apply path
            let ii = i;
            for (;;) {
              const jj = prevR.get(ii); X[ii][jj] = 1;
              if (jj === j0) break;
              const i2 = prevC.get(jj); X[i2][jj] = 0; ii = i2;
            }
            rowLeft[i]--; colLeft[j0]--;
            return true;
          }
          for (let j2 = 0; j2 < J; j2++) if (X[i][j2] && !seenC.has(j2)) { seenC.add(j2); prevC.set(j2, i); next.push(j2); }
        }
      }
      frontier = next;
    }
    return false;
  };
  for (let j = 0; j < J; j++) while (colLeft[j] > 0) if (!augment(j)) return fallback();
  if (rowLeft.some(v => v !== 0)) return fallback();
  return F.map((r, i) => r.map((f, j) => f + X[i][j]));
}

// Exact (fractional-cent) split by weights.
function splitExact(total, weights) {
  const W = [...weights.values()].reduce((s, w) => s + w, 0);
  const m = new Map();
  if (W) for (const [k, w] of weights) if (w > 0) m.set(k, total * w / W);
  return m;
}

export function each(c, n) {
  if (!n) return usd(c);
  const v = Math.abs(c) / n / 100;
  const two = Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, three = Math.abs(v * 1000 - Math.round(v * 1000)) < 1e-6;
  const d = two ? 2 : 3;
  return (two || three ? '' : '≈') + (c < 0 ? '−' : '') + '$' + v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
}

const RULE_TEXT = { line: 'given to one line', lines: 'given to the lines that earned it', owner: 'line owner', plan: 'split like the plan', people: 'split equally by person', some: 'split among chosen people', one: 'assigned to one person', follow: 'follows the charge it’s on' };
export const ruleText = r => RULE_TEXT[r.t] || r.t;

export function computeSplit(rawBill, settings, prevBill) {
  settings = { ...defaultSettings(), ...(settings || {}) };
  const bill = expand(rawBill);
  const ctx = { bill, prev: prevBill || null };
  const ov = bill.overrides || {};
  const planLines = bill.lines.filter(l => sharesPlan(l, settings));
  const planW = new Map();
  for (const l of planLines) {
    const p = personOf(l.id, settings);
    planW.set(p, settings.planMode === 'person' ? 1 : (planW.get(p) || 0) + 1);
  }
  const planCount = [...planW.values()].reduce((s, w) => s + w, 0);
  const unit = settings.planMode === 'person' ? 'people' : 'lines';
  const alloc = new Map(), how = new Map(), rules = new Map();
  const ruleFor = it => ov[it.id] || defaultRule(it, settings, ctx);

  const apply = (it, rule) => {
    let w = new Map(), h = '', share = p => '';
    if (rule.t === 'owner' && it.owner !== 'Account') { w.set(personOf(it.owner, settings), 1); h = `your line ${shortPhone(it.owner)}`; }
    else if (rule.t === 'one' && rule.who) { w.set(rule.who, 1); h = 'assigned to you'; }
    else if (rule.t === 'line' && rule.line) { w.set(personOf(rule.line, settings), 1); h = `given to line ${shortPhone(rule.line)}`; }
    else if (rule.t === 'lines' && (rule.lines || []).length) {
      for (const id of rule.lines) { const p = personOf(id, settings); w.set(p, (w.get(p) || 0) + 1); }
      h = rule.auto
        ? `goes to ${rule.lines.map(id => (rule.usage || {})[id] != null ? `${shortPhone(id)} (${rule.usage[id]} GB ${rule.basis === 'prev' ? 'on the ' + rule.label + ' bill' : 'on this bill'})` : `${shortPhone(id)} (your Kickback order)`).join(', ')}`
        : `given to line${rule.lines.length > 1 ? 's' : ''} ${rule.lines.map(shortPhone).join(', ')}`;
      if (rule.lines.length > 1) share = p => `${w.get(p)} of ${rule.lines.length} lines`;
    }
    else if (rule.t === 'some' && (rule.who || []).length) { rule.who.forEach(p => w.set(p, 1)); h = `split ${w.size} ways among chosen people`; share = () => `1 of ${w.size} people`; }
    else if (rule.t === 'people' && planW.size) { planW.forEach((_, p) => w.set(p, 1)); h = `split equally, ${w.size} people`; share = () => `1 of ${w.size} people`; }
    if (!w.size) {
      w = new Map(planW);
      h = `${usd(it.c)} ÷ ${planCount} ${unit} = ${each(it.c, planCount)} each`;
      share = p => settings.planMode === 'person' ? `1 of ${planCount} people` : `${w.get(p)} of ${planCount} lines`;
    }
    alloc.set(it.id, splitExact(it.c, w));
    how.set(it.id, { text: h, share });
  };

  for (const it of bill.items) { const r = ruleFor(it); rules.set(it.id, r); if (r.t !== 'follow') apply(it, r); }
  for (const it of bill.items) {
    if (rules.get(it.id).t !== 'follow') continue;
    const sib = bill.items.filter(s => s !== it && s.owner === it.owner && s.sec === it.sec && rules.get(s.id).t !== 'follow' && s.c > 0);
    const w = new Map();
    for (const s of sib) for (const [p, c] of alloc.get(s.id)) w.set(p, (w.get(p) || 0) + c);
    if (sib.length && [...w.values()].some(v => v > 0)) {
      alloc.set(it.id, splitExact(it.c, w));
      const names = sib.filter(s => s.c).map(s => s.desc.replace(/\s*\(ID\d+\)/, '').replace(/ with T-Mobile Discount$/, ''));
      how.set(it.id, { text: it.owner === 'Account' ? `same split as ${names.join(' + ')}` : `your line ${shortPhone(it.owner)}`, share: () => '' });
    } else apply(it, { t: 'plan' });
  }

  // people with exact shares, then rounding that keeps every charge AND every person's total exact
  const people = new Map();
  const get = p => { if (!people.has(p)) people.set(p, { name: p, exact: 0, rows: [], lines: [] }); return people.get(p); };
  for (const l of bill.lines) if (!l.removed || l.total || sharesPlan(l, settings)) get(personOf(l.id, settings)).lines.push(l.id);
  const its = bill.items.filter(it => it.c);
  for (const it of its) {
    for (const [p, x] of alloc.get(it.id)) {
      const P = get(p), h = how.get(it.id);
      P.exact += x;
      P.rows.push({ id: it.id, grp: groupOf(it), owner: it.owner, desc: it.desc, kind: it.kind, x, full: it.c, how: h.text, share: h.share(p), rule: rules.get(it.id).t, detail: itemDetail(it), key: `${groupOf(it)}|${it.owner}|${normDesc(it.desc)}` });
    }
  }
  const list = [...people.values()].filter(P => P.rows.length || P.lines.length);
  const target = its.reduce((s, i) => s + i.c, 0);
  const tot = roundTo(list.map(P => P.exact), target);
  const col = new Map(its.map((it, j) => [it.id, j]));
  const E = list.map(P => { const r = new Array(its.length).fill(0); for (const w of P.rows) r[col.get(w.id)] += w.x; return r; });
  const M = controlledRound(E, its.map(i => i.c), tot);
  list.forEach((P, i) => {
    for (const r of P.rows) r.c = M[i][col.get(r.id)];
    P.total = P.rows.reduce((s, r) => s + r.c, 0);
  });
  list.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  const sum = list.reduce((s, P) => s + P.total, 0);
  return { people: list, planCount, unit, planLines: planLines.map(l => l.id), sum, target, balanced: sum === target, pre: bill.preCredits || 0, rules, bill };
}

// What changed for each person versus an earlier bill's split
export function deltas(cur, prev) {
  if (!prev) return null;
  const byName = new Map(prev.people.map(P => [P.name, P]));
  const res = new Map();
  for (const P of cur.people) {
    const Q = byName.get(P.name);
    const a = new Map(), b = new Map(), lab = new Map();
    for (const r of P.rows) { a.set(r.key, (a.get(r.key) || 0) + r.c); lab.set(r.key, r); }
    if (Q) for (const r of Q.rows) { b.set(r.key, (b.get(r.key) || 0) + r.c); if (!lab.has(r.key)) lab.set(r.key, r); }
    const drivers = [];
    for (const k of new Set([...a.keys(), ...b.keys()])) {
      const d = (a.get(k) || 0) - (b.get(k) || 0);
      if (!d) continue;
      const r = lab.get(k);
      const state = !b.has(k) || !b.get(k) ? 'new' : (!a.has(k) || !a.get(k) ? 'gone' : 'changed');
      drivers.push({ d, state, desc: r.desc, owner: r.owner, grp: r.grp, before: b.get(k) || 0, after: a.get(k) || 0 });
    }
    drivers.sort((x, y) => Math.abs(y.d) - Math.abs(x.d));
    res.set(P.name, { d: P.total - (Q ? Q.total : 0), isNew: !Q, drivers });
  }
  for (const Q of prev.people) if (!res.has(Q.name)) res.set(Q.name, { d: -Q.total, gone: true, drivers: [] });
  return res;
}

const lineWho = (id, settings) => (settings.names || {})[id] ? `${personOf(id, settings)} · ${shortPhone(id)}` : fmtPhone(id);
// Things that will change on coming bills
export function headsUp(rawBill, settings, prevBill) {
  const bill = expand(rawBill);
  const out = [];
  for (const it of bill.items.filter(i => i.kickback)) {
    const r = (bill.overrides || {})[it.id] || defaultRule(it, settings, { bill, prev: prevBill });
    if (r.unmatched) out.push({ who: 'Kickback', text: `The ${usd(-it.c)} Kickback couldn’t be matched to a line${(settings.kickbackPriority || []).length ? ` (more credits than your Kickback order covers${bill.usage ? ', and no single set of other lines used 2 GB or less' : '; add this bill’s PDF again so the page can read each line’s data use'})` : ' (set a Kickback order in People & lines)'}, so it’s shared like the plan for now. Choose its line in Every charge.` });
  }
  for (const it of bill.items) {
    const f = it.info || {};
    const who = it.owner === 'Account' ? 'Account' : lineWho(it.owner, settings);
    if (norm(it.sec) === 'EQUIPMENT' && f.n && f.of) {
      const left = f.of - f.n;
      if (it.c > 0 && left === 0) out.push({ who, text: `${it.desc}: final payment is on this bill — ${usd(it.c)} drops off next month.` });
      else if (it.c > 0 && left === 1) out.push({ who, text: `${it.desc}: 1 payment left${f.balance != null ? ` (${usd(f.balance)})` : ''}, then it’s paid off.` });
      if (it.c < 0 && left <= 1) out.push({ who, text: `${it.desc}: promo credit ${left ? 'has 1 month left' : 'ends with this bill'} — the line will owe the full installment if payments continue.` });
    }
    if (/Device Connection Charge/i.test(it.desc)) out.push({ who, text: 'New device connected. If it was financed through T-Mobile, expect a monthly installment to start on a coming bill.' });
  }
  const removed = bill.lines.filter(l => l.removed);
  for (const l of removed) out.push({ who: lineWho(l.id, settings), text: `Removed on this bill, so it pays no plan share${l.total ? ` (it still owes ${usd(l.total)} in its own charges)` : ''}.` });
  for (const l of bill.lines.filter(l => !l.removed && !l.hasPlan)) {
    const own = bill.items.filter(i => i.owner === l.id && norm(i.sec) === 'PLANS' && i.c).reduce((s, i) => s + i.c, 0);
    out.push({ who: lineWho(l.id, settings), text: own ? `Billed its own plan charge (${usd(own)}) this month, so it doesn’t share the account plan.` : 'Not “Included” under Plans this month, so it pays no plan share.' });
  }
  if (bill.voiceLinesBilled) {
    const active = bill.lines.filter(l => !l.removed).length;
    const inc = bill.lines.filter(l => sharesPlan(l)).length;
    if (bill.voiceLinesBilled !== inc) out.unshift({ who: 'Plan', text: `T-Mobile’s summary counts ${bill.voiceLinesBilled} voice lines; ${inc} are “Included” in the plan this month and share it${active !== inc ? ` (${active - inc} active line${active - inc > 1 ? 's are' : ' is'} billed separately)` : ''}${bill.voiceLinesBilled - active ? `, ${bill.voiceLinesBilled - active} removed` : ''}.` });
  }
  return out;
}

// ---------------- Who pays whom, super balances and the payment ledger ----------------
// settings.collector: the household that pays T-Mobile (Mom). settings.payTo: { household: household it pays }.
// Anyone without a payTo entry pays the collector. A household that others pay through owes its
// own share plus theirs (its "super balance").
export function payParent(name, settings) {
  const col = settings.collector || null, to = settings.payTo || {};
  if (!name || name === col) return null;
  const first = to[name] && to[name] !== name ? to[name] : col;
  // follow the chain; a loop or dead end falls back to paying the collector
  const seen = new Set([name]);
  let q = first;
  while (q && q !== col) { if (seen.has(q)) return col; seen.add(q); q = to[q] && to[q] !== q ? to[q] : col; }
  return first;
}

export function flows(split, settings) {
  const own = new Map(split.people.map(P => [P.name, P.total]));
  const names = [...own.keys()];
  const parent = new Map(names.map(n => [n, payParent(n, settings)]));
  const kids = n => names.filter(m => parent.get(m) === n);
  const sub = n => (own.get(n) || 0) + kids(n).reduce((s, k) => s + sub(k), 0);
  return names.filter(n => parent.get(n)).map(n => ({
    from: n, to: parent.get(n), own: own.get(n) || 0,
    kids: kids(n).map(k => ({ name: k, amt: sub(k) })).filter(k => k.amt), due: sub(n),
  }));
}

export function isoOf(text) {
  const d = parseDate(text);
  return d ? `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}` : '';
}
export function billDate(bill) {
  return isoOf(bill.due) || isoOf((bill.period || '').split('–').pop()) || `${bill.key}-28`;
}

// rows: [{ key, label, date, split }] for the bills being tracked; payments: [{ id, date, from, to, c, kind, note }]
export function ledgers(rows, payments, settings) {
  const L = new Map();
  const get = (from, to) => { const k = from + '→' + to; if (!L.has(k)) L.set(k, { key: k, from, to, entries: [] }); return L.get(k); };
  // each payer→payee can start counting at its own bill (settings.ledgerStarts), else the shared start
  const startOf = (from, to) => (settings.ledgerStarts || {})[from + '\u2192' + to] || settings.ledgerStart || '';
  for (const r of rows) for (const f of flows(r.split, settings)) {
    if (!f.due) continue;
    const st = startOf(f.from, f.to);
    if (st && r.key < st) continue;
    get(f.from, f.to).entries.push({ date: r.date, kind: 'bill', bill: r.key, what: `${r.label} bill`, amt: f.due,
      detail: f.kids.length ? `${usd(f.own)} own + ${f.kids.map(k => `${k.name} ${usd(k.amt)}`).join(' + ')}` : '' });
  }
  for (const p of payments) {
    if (!p || !p.from || !p.to || !p.c) continue;
    const adj = p.kind === 'adjust';
    get(p.from, p.to).entries.push({ date: p.date || '', kind: adj ? 'adjust' : 'payment', id: p.id, what: p.note || (adj ? 'Balance adjustment' : 'Payment'), amt: adj ? p.c : -Math.abs(p.c) });
  }
  for (const l of L.values()) {
    l.entries.sort((a, b) => a.date.localeCompare(b.date) || (a.kind === 'bill' ? -1 : 1) - (b.kind === 'bill' ? -1 : 1));
    let bal = 0;
    for (const e of l.entries) { bal += e.amt; e.bal = bal; }
    l.balance = bal;
    l.billed = l.entries.filter(e => e.kind === 'bill').reduce((s, e) => s + e.amt, 0);
    l.paid = -l.entries.filter(e => e.kind === 'payment').reduce((s, e) => s + e.amt, 0);
    l.lastPay = [...l.entries].reverse().find(e => e.kind === 'payment') || null;
  }
  for (const l of L.values()) l.start = startOf(l.from, l.to);
  return [...L.values()].sort((a, b) => a.to.localeCompare(b.to) || a.from.localeCompare(b.from));
}
