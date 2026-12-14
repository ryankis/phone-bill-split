// Runs the site on your computer: the page from web/ and the real backend code from api/, with
// in-memory storage in place of Azure and a pretend sign-in. Nothing touches your Azure data.
//   npm run dev            then open http://localhost:8790
//   PORT=9000 npm run dev  to use another port
// Data starts empty and is lost when you stop the server. Use "Restore from a backup" on the page to load some.
// Pretend sign-in states, for checking the sign-in pages:
//   /__mode?m=family     signed in and invited (default)
//   /__mode?m=nofamily   signed in but not invited
//   /__mode?m=none       signed out
const http = require('http'), fs = require('fs'), path = require('path');
const { routes, blobs } = require('../test/stubs/use-stubs.cjs');
const ROOT = path.join(__dirname, '..');
require(path.join(ROOT, 'api/src/functions/api.js'));

const PORT = Number(process.env.PORT) || 8790;
let mode = 'family';
const principal = () => mode === 'none' ? null : {
  identityProvider: 'aad', userId: 'dev', userDetails: 'you@localhost',
  userRoles: mode === 'family' ? ['anonymous', 'authenticated', 'family'] : ['anonymous', 'authenticated'],
};
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.css': 'text/css' };
const PUBLIC = new Set(['/login.html', '/not-invited.html']);

function match(route, sub) {
  const a = route.split('/'), b = sub.split('/');
  if (a.length !== b.length) return null;
  const params = {};
  for (let i = 0; i < a.length; i++) {
    const m = a[i].match(/^\{(\w+)\}$/);
    if (m) params[m[1]] = decodeURIComponent(b[i]); else if (a[i] !== b[i]) return null;
  }
  return params;
}

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    const chunks = []; for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);

    if (p === '/__mode') { mode = url.searchParams.get('m') || 'family'; res.end('sign-in mode: ' + mode); return; }
    if (p === '/__blobs') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify([...blobs.entries()].map(([k, v]) => [k, v.data.length, v.type]))); return; }
    if (p === '/.auth/me') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ clientPrincipal: principal() })); return; }
    if (p.startsWith('/.auth/login/')) { mode = 'family'; res.writeHead(302, { Location: '/' }); res.end(); return; }
    if (p.startsWith('/.auth/logout')) { mode = 'none'; res.writeHead(302, { Location: url.searchParams.get('post_logout_redirect_uri') || '/login.html' }); res.end(); return; }

    // the same rules as web/staticwebapp.config.json
    const pr = principal();
    if (!PUBLIC.has(p) && !(pr && pr.userRoles.includes('family'))) {
      if (!pr) { res.writeHead(302, { Location: '/login.html' }); res.end(); return; }
      res.writeHead(403, { 'Content-Type': TYPES['.html'] }); res.end(fs.readFileSync(path.join(ROOT, 'web/not-invited.html'))); return;
    }

    if (p.startsWith('/api/')) {
      const sub = p.slice(5);
      for (const r of routes) {
        const params = match(r.route, sub);
        if (!params || !r.methods.includes(req.method)) continue;
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
        headers.set('x-ms-client-principal', Buffer.from(JSON.stringify(pr)).toString('base64'));
        const out = await r.handler(
          { method: req.method, params, headers, arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.length) },
          { error: e => console.error('[api]', e) });
        const h = { ...(out.headers || {}) };
        let data = out.body;
        if (out.jsonBody !== undefined) { data = JSON.stringify(out.jsonBody); h['Content-Type'] = 'application/json'; }
        res.writeHead(out.status || 200, h); res.end(data); return;
      }
      res.writeHead(404, { 'Content-Type': 'application/json' }); res.end('{"error":"No such API route"}'); return;
    }

    const file = path.join(ROOT, 'web', p === '/' ? 'index.html' : p);
    if (!file.startsWith(path.join(ROOT, 'web') + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(fs.readFileSync(file));
  } catch (e) {
    console.error(e); res.writeHead(500); res.end(String(e && e.message || e));
  }
}).listen(PORT, () => {
  console.log(`Phone bill split (local) → http://localhost:${PORT}`);
  console.log('Storage is in memory and starts empty. Run "npm run build" after editing src/, then reload the page.');
});
