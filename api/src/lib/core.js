'use strict';
// The API's rules, kept separate from Azure so they're easy to read and test.
// Data lives as JSON files under data/<collection>/<id>.json and bill PDFs under pdfs/<id>.pdf.

const crypto = require('crypto');

const COLLECTIONS = new Set(['settings', 'bills', 'payments', 'notes', 'creditnotes']);
const ID_RE = /^[A-Za-z0-9_-]{1,120}$/;
const PDF_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const MAX_DOC_BYTES = 2 * 1024 * 1024;   // one bill is ~15 KB
const MAX_PDF_BYTES = 25 * 1024 * 1024;  // Static Web Apps refuses requests over 30 MB anyway
const ROLE = process.env.ALLOWED_ROLE || 'family';

const json = (status, body) => ({ status, jsonBody: body, headers: { 'Cache-Control': 'no-store' } });
const fail = (status, error) => json(status, { error });

// Static Web Apps signs users in and passes who they are in this header.
function principal(headers) {
  const raw = headers && (typeof headers.get === 'function' ? headers.get('x-ms-client-principal') : headers['x-ms-client-principal']);
  if (!raw) return null;
  try { return JSON.parse(Buffer.from(raw, 'base64').toString('utf8')); } catch (e) { return null; }
}
function allowed(headers) {
  const p = principal(headers);
  return !!(p && Array.isArray(p.userRoles) && p.userRoles.includes(ROLE));
}

// req: { method, params, headers, bytes() }   store: { list, get, put, del }
const handlers = {
  async all(req, store) {
    const names = (await store.list('data/')).filter(n => /^data\/[a-z]+\/[A-Za-z0-9_-]+\.json$/.test(n));
    const out = {};
    for (const c of COLLECTIONS) out[c] = {};
    await Promise.all(names.map(async name => {
      const [, coll, file] = name.split('/');
      if (!COLLECTIONS.has(coll)) return;
      const buf = await store.get(name);
      if (!buf) return;
      try { out[coll][file.slice(0, -5)] = JSON.parse(buf.toString('utf8')); } catch (e) { /* skip a damaged file */ }
    }));
    return json(200, out);
  },

  async doc(req, store) {
    const { coll, id } = req.params || {};
    if (!COLLECTIONS.has(coll) || !ID_RE.test(id || '')) return fail(400, 'Unknown item.');
    const name = `data/${coll}/${id}.json`;
    if (req.method === 'DELETE') { await store.del(name); return json(200, { ok: true }); }
    const body = await req.bytes();
    if (body.length > MAX_DOC_BYTES) return fail(413, 'That item is too large to save.');
    let value;
    try { value = JSON.parse(body.toString('utf8')); } catch (e) { return fail(400, 'That item isn’t valid JSON.'); }
    if (!value || typeof value !== 'object' || Array.isArray(value)) return fail(400, 'That item isn’t valid.');
    await store.put(name, Buffer.from(JSON.stringify(value)), 'application/json');
    return json(200, { ok: true });
  },

  async pdfNew(req, store) {
    const body = await req.bytes();
    if (!body.length) return fail(400, 'The PDF was empty.');
    if (body.length > MAX_PDF_BYTES) return fail(413, 'That PDF is too large to keep (25 MB limit).');
    if (body.subarray(0, 5).toString('latin1') !== '%PDF-') return fail(415, 'Only PDF files can be kept.');
    const id = crypto.randomBytes(16).toString('hex');
    await store.put(`pdfs/${id}.pdf`, body, 'application/pdf');
    return json(200, { id, sizeBytes: body.length });
  },

  async pdf(req, store) {
    const { id } = req.params || {};
    if (!PDF_ID_RE.test(id || '')) return fail(400, 'Unknown PDF.');
    const name = `pdfs/${id}.pdf`;
    if (req.method === 'DELETE') { await store.del(name); return json(200, { ok: true }); }
    const buf = await store.get(name);
    if (!buf) return fail(404, 'That PDF isn’t saved.');
    return {
      status: 200,
      body: buf,
      headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="T-Mobile bill.pdf"', 'Cache-Control': 'private, max-age=86400' },
    };
  },
};

async function handle(name, req, store, log) {
  if (!allowed(req.headers)) return fail(403, 'This account hasn’t been invited to the site.');
  try {
    return await handlers[name](req, store);
  } catch (e) {
    if (log) log(e);
    return fail(500, (e && e.message) || 'Something went wrong on the server.');
  }
}

module.exports = { handle, handlers, principal, allowed, COLLECTIONS };
