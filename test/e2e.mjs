// End-to-end check in a real browser against the local dev server (in-memory storage, pretend sign-in).
// Needs Playwright once:  npm i -D playwright && npx playwright install chromium
// Run:  npm run test:e2e
// Optional: BILL_PDF="/path/to/a T-Mobile bill.pdf" npm run test:e2e   also tests adding a bill PDF.
// Never commit a real bill PDF; keep it outside the repo.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const root = new URL('..', import.meta.url).pathname;
const PORT = 8799, B = `http://localhost:${PORT}`;
const tmp = mkdtempSync(join(tmpdir(), 'billsplit-e2e-'));
const step = (n, msg) => console.log(`ok ${n} - ${msg}`);

// a backup made from the anonymized fixture, with a tiny stand-in PDF on two bills
const fx = JSON.parse(readFileSync(join(root, 'test/fixtures/bills.json'), 'utf8'));
const fakePdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n').toString('base64');
const bills = structuredClone(fx.bills);
bills['2026-11'].pdf = { id: 'pdfnov0000000001', name: 'nov.pdf', bytes: 40 };
bills['2026-09'].pdf = { id: 'pdfsep0000000001', name: 'sep.pdf', bytes: 40 };
const backup = { format: 'phone-bill-split-backup', version: 1, exported: new Date().toISOString(), settings: fx.settings, bills,
  payments: { t1: { id: 't1', date: '2026-05-01', from: 'Household C', to: 'Parents', c: 17928, kind: 'payment', note: 'Test payment' } },
  notes: { n1: { id: 'n1', bill: '2026-11', text: 'Test note', date: '2026-12-01', at: new Date().toISOString() } },
  creditnotes: { 'CR-2026-06-0609-14000-A': { id: 'CR-2026-06-0609-14000-A', basis: 'Confirmed with T-Mobile', text: 'Test credit comment' } },
  pdfs: { pdfnov0000000001: fakePdf, pdfsep0000000001: fakePdf } };
const backupPath = join(tmp, 'test backup.json');
writeFileSync(backupPath, JSON.stringify(backup));

const server = spawn(process.execPath, [join(root, 'scripts/dev-server.cjs')], { env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
const blobs = async () => (await fetch(B + '/__blobs')).json();
const count = (bl, prefix) => bl.filter(b => b[0].startsWith(prefix)).length;
let browser;
try {
  for (let i = 0; i < 50; i++) { try { await fetch(B + '/__blobs'); break; } catch { await new Promise(r => setTimeout(r, 100)); } }
  browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 420, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));

  await page.goto(B + '/'); await page.waitForTimeout(1200);
  assert.ok(await page.isVisible('#empty')); assert.match(await page.textContent('#signedIn'), /Signed in as/);
  step(1, 'empty site loads, signed in');

  await page.setInputFiles('#bkFile', backupPath); await page.click('#bkGo');
  await page.waitForFunction(() => /Restored/.test(document.querySelector('#bkMsg').textContent), null, { timeout: 30000 });
  let bl = await blobs();
  assert.equal(count(bl, 'data/bills/'), Object.keys(bills).length); assert.equal(count(bl, 'pdfs/'), 2); assert.equal(count(bl, 'data/payments/'), 1);
  step(2, 'backup restores bills, PDFs, payments, notes and comments');

  await page.reload(); await page.waitForTimeout(2000);
  const months = await page.$$eval('#billSel option', os => os.map(o => o.value));
  assert.equal(months.length, Object.keys(bills).length);
  const href = await page.getAttribute('#hero a[href*="/api/pdf/"]', 'href');
  const pdf = await page.evaluate(async h => { const r = await fetch(h); return [r.status, r.headers.get('content-type'), (await r.text()).slice(0, 5)]; }, href);
  assert.deepEqual(pdf, [200, 'application/pdf', '%PDF-']);
  assert.match(await page.textContent('#payBand'), /179\.28/);
  step(3, 'after reload, months, PDF link and payments come back from the API');

  const p2 = await ctx.newPage(); await p2.goto(B + '/'); await p2.waitForTimeout(1200);
  await p2.evaluate(async () => { const db = await window.claude.use('db'); await db.doc('payments/sync1').set({ id: 'sync1', date: '2026-12-01', from: 'Household B', to: 'Parents', c: 12345, kind: 'payment', note: 'Sync check' }); });
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await page.waitForTimeout(1500);
  assert.match(await page.textContent('#payBand'), /123\.45/); await p2.close();
  step(4, "one person's change shows up for another");

  if (process.env.BILL_PDF) {
    await page.setInputFiles('#file', process.env.BILL_PDF);
    await page.waitForFunction(() => /Added/.test(document.querySelector('#status')?.textContent || ''), null, { timeout: 30000 });
    step('4b', 'adding a bill PDF works: ' + (await page.textContent('#status')).trim().slice(0, 80));
  }

  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#bkDown')]);
  const out = join(tmp, 'download.json'); await dl.saveAs(out);
  const got = JSON.parse(readFileSync(out, 'utf8'));
  assert.equal(got.format, 'phone-bill-split-backup'); assert.ok(Object.keys(got.pdfs).length >= 2); assert.ok(got.payments.sync1);
  step(5, 'backup download has everything');

  const before = count(await blobs(), 'pdfs/');
  await page.selectOption('#billSel', '2026-09'); await page.waitForTimeout(300);
  await page.click('#hero button.trash'); await page.click('#hero button.trash'); await page.waitForTimeout(1500);
  bl = await blobs(); assert.equal(count(bl, 'pdfs/'), before - 1); assert.ok(!bl.some(b => b[0] === 'data/bills/2026-09.json'));
  step(6, 'deleting a bill also deletes its PDF');

  await fetch(B + '/__mode?m=none'); const p3 = await ctx.newPage(); await p3.goto(B + '/');
  assert.equal(new URL(p3.url()).pathname, '/login.html');
  await fetch(B + '/__mode?m=nofamily'); await p3.goto(B + '/'); await p3.waitForTimeout(500);
  assert.match(await p3.textContent('h1'), /isn’t invited/);
  await fetch(B + '/__mode?m=family');
  step(7, 'signed-out people get the sign-in page; uninvited people get the not-invited page');

  assert.deepEqual(errors, []);
  console.log('All end-to-end checks passed.');
} catch (e) {
  console.error('not ok -', e.message); process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  server.kill(); rmSync(tmp, { recursive: true, force: true });
}
