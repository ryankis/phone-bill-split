// Tests for the splitting engine (src/engine.js). Run: npm test
// Uses test/fixtures/bills.json: real bill structure and amounts, with fake 555 numbers and household names.
// Optional: BACKUP="/path/to/Phone bill split backup.json" npm test  also checks every bill in a real backup.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { computeSplit, flows, ledgers, billDate, roundTo, controlledRound, expand, cents, usd } from '../src/engine.js';

const fx = JSON.parse(readFileSync(new URL('./fixtures/bills.json', import.meta.url), 'utf8'));
const expected = JSON.parse(readFileSync(new URL('./fixtures/expected.json', import.meta.url), 'utf8'));
const keys = Object.keys(fx.bills).sort();
const splits = {};
{ let prev = null; for (const k of keys) { splits[k] = computeSplit(fx.bills[k], fx.settings, prev); prev = fx.bills[k]; } }
const total = s => s.people.reduce((a, p) => a + p.total, 0);
const person = (s, name) => s.people.find(p => p.name === name);

test('every bill splits to the cent', () => {
  for (const k of keys) {
    const s = splits[k];
    assert.equal(s.balanced, true, `${k} not balanced`);
    assert.equal(total(s), s.target, `${k}: people add to ${total(s)}, target ${s.target}`);
  }
});

test('results match the saved snapshot (update test/fixtures/expected.json only for intended changes)', () => {
  for (const k of keys) {
    const s = splits[k], e = expected[k];
    assert.equal(s.target, e.target, `${k} target`);
    assert.deepEqual(Object.fromEntries(s.people.map(p => [p.name, p.total])), e.people, `${k} people`);
    assert.deepEqual(flows(s, fx.settings).map(f => [f.from, f.to, f.due]), e.flows, `${k} flows`);
  }
});

test('credits posted before the autopay are passed on in the bill that lists them', () => {
  // June: $35 and $140 adjustments came before the payment, so the split total is the amount due minus $175
  const b = fx.bills['2026-06'];
  const pre = b.bf.credits.filter(c => c.pre).reduce((a, c) => a + c.c, 0);
  assert.equal(pre, -17500);
  assert.equal(splits['2026-06'].target, b.totalDue + pre);
});

test('a per-bill override sends a credit to the chosen line', () => {
  // June $140 dispute credit goes to Household D (line 5550100009), which leaves them negative for the month
  assert.ok(person(splits['2026-06'], 'Household D').total < 0);
  const it = expand(fx.bills['2026-06']).items.find(i => i.id === 'CR-2026-06-0609-14000-A');
  assert.ok(it && it.bfCredit, 'June $140 credit is an item');
});

test('the Kickback credit goes to the first line in the priority list', () => {
  const ex = expand(fx.bills['2026-07']);
  const kb = ex.items.filter(i => /-KB$/.test(i.id));
  assert.equal(kb.length, 1);
  assert.equal(kb[0].c, -1000);
});

test('removed lines and lines without "Included" get no plan share', () => {
  // April: line 5550100005 was removed and 5550100006 had its own plan, so the $305 plan is shared by 8 lines
  const apr = fx.bills['2026-04'];
  const sharing = apr.lines.filter(l => l.hasPlan && !l.removed).length;
  assert.equal(sharing, 8);
});

test('payments count against what each payer owes', () => {
  const rows = keys.map(k => ({ key: k, label: fx.bills[k].label, date: billDate(fx.bills[k]), split: splits[k] }));
  const pay = [{ date: '2026-05-01', from: 'Household B', to: 'Parents', c: 2558 }];
  const L = ledgers(rows, pay, fx.settings).find(l => l.from === 'Household B');
  const billed = rows.reduce((a, r) => a + (flows(r.split, fx.settings).find(f => f.from === 'Household B')?.due || 0), 0);
  assert.equal(L.balance, billed - 2558);   // positive = still owed
});

test('rounding helpers keep totals exact', () => {
  assert.deepEqual(roundTo([33.333, 33.333, 33.334], 100).reduce((a, b) => a + b, 0), 100);
  const E = [[33.3333, 10.5], [33.3333, 10.5], [33.3334, 0]];
  const R = controlledRound(E, [100, 21], [roundTo([43.8333, 43.8333, 33.3334], 121)].flat());
  for (let j = 0; j < 2; j++) assert.equal(R.reduce((a, r) => a + r[j], 0), [100, 21][j]);
  assert.equal(cents('$1,234.56'), 123456);
  assert.equal(usd(-1234), '−$12.34');
});

test('every bill in a real backup splits to the cent (set BACKUP to run)', { skip: !process.env.BACKUP && 'BACKUP not set' }, () => {
  assert.ok(existsSync(process.env.BACKUP), 'BACKUP file not found');
  const bk = JSON.parse(readFileSync(process.env.BACKUP, 'utf8'));
  const ks = Object.keys(bk.bills).sort(); let prev = null;
  for (const k of ks) {
    const s = computeSplit(bk.bills[k], bk.settings, prev); prev = bk.bills[k];
    assert.equal(s.balanced, true, `${k} not balanced`);
    assert.equal(total(s), s.target, `${k} doesn't add up`);
  }
});
