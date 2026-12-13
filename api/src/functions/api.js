'use strict';
// HTTP endpoints for the page. Static Web Apps serves them under /api and only lets invited, signed-in people reach them.
//   GET    /api/all                  everything except PDFs
//   PUT    /api/doc/{coll}/{id}      save one item (settings, bills, payments, notes, creditnotes)
//   DELETE /api/doc/{coll}/{id}      delete one item
//   POST   /api/pdf                  keep a bill PDF, returns { id, sizeBytes }
//   GET    /api/pdf/{id}             open a kept PDF
//   DELETE /api/pdf/{id}             delete a kept PDF

const { app } = require('@azure/functions');
const { handle } = require('../lib/core');
const { blobStore } = require('../lib/store');

function wrap(name) {
  return async (request, context) => {
    const req = {
      method: request.method,
      params: request.params || {},
      headers: request.headers,
      bytes: async () => Buffer.from(await request.arrayBuffer()),
    };
    return handle(name, req, blobStore, e => context.error(e));
  };
}

app.http('all', { methods: ['GET'], authLevel: 'anonymous', route: 'all', handler: wrap('all') });
app.http('doc', { methods: ['PUT', 'DELETE'], authLevel: 'anonymous', route: 'doc/{coll}/{id}', handler: wrap('doc') });
app.http('pdfNew', { methods: ['POST'], authLevel: 'anonymous', route: 'pdf', handler: wrap('pdfNew') });
app.http('pdf', { methods: ['GET', 'DELETE'], authLevel: 'anonymous', route: 'pdf/{id}', handler: wrap('pdf') });
