// Makes require('@azure/functions') and require('@azure/storage-blob') load the stand-ins above,
// even if the real packages are installed in api/node_modules.
const Module = require('module');
const path = require('path');
const stubs = {
  '@azure/functions': path.join(__dirname, 'azure-functions.cjs'),
  '@azure/storage-blob': path.join(__dirname, 'azure-storage-blob.cjs'),
};
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) { return stubs[request] || resolve.call(this, request, ...rest); };
process.env.STORAGE_CONNECTION_STRING = process.env.STORAGE_CONNECTION_STRING || 'UseDevelopmentStorage=true';
module.exports = {
  routes: require(stubs['@azure/functions']).__routes,
  blobs: require(stubs['@azure/storage-blob']).__blobs,
};
