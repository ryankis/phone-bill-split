// Stand-in for @azure/storage-blob used by the dev server and tests: an in-memory container
// with only the methods api/src/lib/store.js uses. Data is lost when the process stops.
const blobs = new Map();
class BlockBlob {
  constructor(name) { this.name = name; }
  async downloadToBuffer() {
    if (!blobs.has(this.name)) { const e = new Error('BlobNotFound'); e.statusCode = 404; throw e; }
    return Buffer.from(blobs.get(this.name).data);
  }
  async uploadData(buf, o) { blobs.set(this.name, { data: Buffer.from(buf), type: o && o.blobHTTPHeaders && o.blobHTTPHeaders.blobContentType }); }
  async deleteIfExists() { return { succeeded: blobs.delete(this.name) }; }
}
class Container {
  async createIfNotExists() { return {}; }
  getBlockBlobClient(name) { return new BlockBlob(name); }
  async *listBlobsFlat({ prefix }) { for (const k of [...blobs.keys()].sort()) if (k.startsWith(prefix)) yield { name: k }; }
}
module.exports = {
  BlobServiceClient: { fromConnectionString(c) { if (!c) throw new Error('no connection string'); return { getContainerClient: () => new Container() }; } },
  __blobs: blobs,
};
