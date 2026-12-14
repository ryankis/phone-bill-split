// Tests for the backend (api/). Run: npm test
// Loads the real endpoint code with in-memory stand-ins for Azure, then calls it like Static Web Apps would.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { routes, blobs } = require('./stubs/use-stubs.cjs');
require(path.join(__dirname, '../api/src/functions/api.js'));

const who = roles => Buffer.from(JSON.stringify({ identityProvider: 'aad', userId: 'u1', userDetails: 'test@example.com', userRoles: roles })).toString('base64');
async function call(method, sub, { body, roles = ['anonymous', 'authenticated', 'family'] } = {}) {
  for (const r of routes) {
    const a = r.route.split('/'), b = sub.split('/');
    if (a.length !== b.length || !r.methods.includes(method)) continue;
    const params = {}; let ok = true;
    a.forEach((seg, i) => { const m = seg.match(/^\{(\w+)\}$/); if (m) params[m[1]] = b[i]; else if (seg !== b[i]) ok = false; });
    if (!ok) continue;
    const headers = new Headers(); if (roles) headers.set('x-ms-client-principal', who(roles));
    const buf = body === undefined ? Buffer.alloc(0) : Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
    return r.handler({ method, params, headers, arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length) }, { error() {} });
  }
  throw new Error('no route for ' + method + ' ' + sub);
}

test('people without the family role are turned away', async () => {
  assert.equal((await call('GET', 'all', { roles: ['anonymous', 'authenticated'] })).status, 403);
  assert.equal((await call('GET', 'all', { roles: null })).status, 403);
});

test('items save, load and delete', async () => {
  blobs.clear();
  let r = await call('GET', 'all');
  assert.deepEqual(r.jsonBody, { settings: {}, bills: {}, payments: {}, notes: {}, creditnotes: {} });
  assert.equal((await call('PUT', 'doc/payments/p1', { body: { id: 'p1', c: 4000 } })).status, 200);
  assert.equal((await call('PUT', 'doc/settings/main', { body: { collector: 'Parents' } })).status, 200);
  r = await call('GET', 'all');
  assert.deepEqual(r.jsonBody.payments.p1, { id: 'p1', c: 4000 });
  assert.equal(r.jsonBody.settings.main.collector, 'Parents');
  await call('DELETE', 'doc/payments/p1');
  assert.deepEqual((await call('GET', 'all')).jsonBody.payments, {});
});

test('bad items are refused', async () => {
  assert.equal((await call('PUT', 'doc/secrets/x', { body: {} })).status, 400);
  assert.equal((await call('PUT', 'doc/bills/..%2Fx', { body: {} })).status, 400);
  assert.equal((await call('PUT', 'doc/bills/2026-01', { body: Buffer.from('not json') })).status, 400);
  assert.equal((await call('PUT', 'doc/bills/2026-01', { body: [1, 2] })).status, 400);
});

test('PDFs are kept, opened and deleted, and only PDFs are accepted', async () => {
  blobs.clear();
  assert.equal((await call('POST', 'pdf', { body: Buffer.from('hello') })).status, 415);
  const pdf = Buffer.from('%PDF-1.4\n%test\n');
  const up = await call('POST', 'pdf', { body: pdf });
  assert.equal(up.status, 200);
  assert.match(up.jsonBody.id, /^[0-9a-f]{32}$/);
  assert.equal(up.jsonBody.sizeBytes, pdf.length);
  const got = await call('GET', 'pdf/' + up.jsonBody.id);
  assert.equal(got.headers['Content-Type'], 'application/pdf');
  assert.ok(Buffer.from(got.body).equals(pdf));
  await call('DELETE', 'pdf/' + up.jsonBody.id);
  assert.equal((await call('GET', 'pdf/' + up.jsonBody.id)).status, 404);
  assert.equal((await call('GET', 'pdf/..%2Fsecrets')).status, 400);
});
