// Rewrites test/fixtures/expected.json from the current engine.
// Only run this when a change to the split math is intended, and say why in the commit.
//   npm run snapshot
import { readFileSync, writeFileSync } from 'node:fs';
import { computeSplit, flows } from '../src/engine.js';

const at = p => new URL('../test/fixtures/' + p, import.meta.url);
const fx = JSON.parse(readFileSync(at('bills.json'), 'utf8'));
const out = {}; let prev = null;
for (const k of Object.keys(fx.bills).sort()) {
  const s = computeSplit(fx.bills[k], fx.settings, prev); prev = fx.bills[k];
  out[k] = { target: s.target, balanced: s.balanced, people: Object.fromEntries(s.people.map(p => [p.name, p.total])), flows: flows(s, fx.settings).map(f => [f.from, f.to, f.due]) };
}
writeFileSync(at('expected.json'), JSON.stringify(out, null, 1) + '\n');
console.log('test/fixtures/expected.json updated for', Object.keys(out).join(', '));
