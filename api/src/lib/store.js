'use strict';
// Azure Blob Storage, reached with the connection string saved in the Static Web App's environment variables.

const { BlobServiceClient } = require('@azure/storage-blob');

let containerP = null;
function container() {
  if (!containerP) {
    containerP = (async () => {
      const conn = process.env.STORAGE_CONNECTION_STRING;
      if (!conn) throw new Error('STORAGE_CONNECTION_STRING isn’t set. Add it under Environment variables in the Static Web App (setup step 4)');
      const c = BlobServiceClient.fromConnectionString(conn).getContainerClient(process.env.STORAGE_CONTAINER || 'billsplit');
      await c.createIfNotExists();   // private: no anonymous access
      return c;
    })().catch(e => { containerP = null; throw e; });
  }
  return containerP;
}

const blobStore = {
  async list(prefix) {
    const c = await container();
    const names = [];
    for await (const b of c.listBlobsFlat({ prefix })) names.push(b.name);
    return names;
  },
  async get(name) {
    const c = await container();
    try { return await c.getBlockBlobClient(name).downloadToBuffer(); }
    catch (e) { if (e && e.statusCode === 404) return null; throw e; }
  },
  async put(name, buf, contentType) {
    const c = await container();
    await c.getBlockBlobClient(name).uploadData(buf, { blobHTTPHeaders: { blobContentType: contentType } });
  },
  async del(name) {
    const c = await container();
    await c.getBlockBlobClient(name).deleteIfExists();
  },
};

module.exports = { blobStore };
