/*
 * Storage for the Azure version of Phone bill split.
 *
 * The page was written against a small storage interface (window.claude.use('db' | 'assets' | 'downloads')).
 * This file provides that same interface on top of this site's own API (/api), which keeps everything in a
 * private Azure Storage container. Load it before the page's main script.
 */
(function () {
  'use strict';

  window.BILL_BLOB_BASE = '/api/pdf/';
  window.BILL_STORE_NOTE = 'Bills, names, rules and the bill PDFs are saved in your family’s private Azure storage, so they’re there on every phone and computer. Only people invited to this site can sign in and see them. The PDFs show the full account number and service address.';

  var COLLECTIONS = ['settings', 'bills', 'payments', 'notes', 'creditnotes'];
  var POLL_MS = 120000;   // look for changes from other people every 2 minutes while the page is open
  var docL = new Map();   // 'coll/id' -> [{ cb, err }]
  var collL = new Map();  // 'coll'    -> [{ cb, err }]
  var cache = null, pending = 0, seq = 0, loading = false, again = false, soonT = null, started = false;

  function go(url) { if (location.pathname !== url) location.href = url; }

  async function call(method, path, body, type) {
    var init = { method: method, credentials: 'same-origin', cache: 'no-store', headers: {} };
    if (body !== undefined) { init.headers['Content-Type'] = type || 'application/json'; init.body = type ? body : JSON.stringify(body); }
    var r;
    try { r = await fetch('/api/' + path, init); }
    catch (e) { throw new Error('can’t reach the site — check your connection'); }
    if (r.status === 401 || (r.redirected && /\/login\.html/.test(r.url))) { go('/login.html'); throw new Error('please sign in again'); }
    if (r.status === 403) { go('/not-invited.html'); throw new Error('this account hasn’t been invited'); }
    if (!r.ok) {
      var msg = '';
      try { msg = (await r.json()).error || ''; } catch (e) { }
      throw new Error(msg || ('the server answered ' + r.status));
    }
    return r;
  }

  function normalize(data) {
    var out = {};
    COLLECTIONS.forEach(function (c) { out[c] = (data && typeof data[c] === 'object' && data[c]) || {}; });
    return out;
  }
  function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }
  function docSnap(path) {
    var parts = path.split('/'), v = cache && cache[parts[0]] ? cache[parts[0]][parts[1]] : undefined;
    return { id: parts[1], exists: v !== undefined, data: function () { return clone(v); }, metadata: { fromCache: false } };
  }
  function collSnap(c) {
    var m = (cache && cache[c]) || {};
    var docs = Object.keys(m).map(function (id) { return { id: id, exists: true, data: function () { return clone(m[id]); } }; });
    return { docs: docs, size: docs.length, empty: !docs.length, metadata: { fromCache: false } };
  }
  function deliver(l, snap) { try { l.cb(snap); } catch (e) { console.error(e); } }
  function dispatch() {
    docL.forEach(function (ls, path) { ls.forEach(function (l) { deliver(l, docSnap(path)); }); });
    collL.forEach(function (ls, c) { ls.forEach(function (l) { deliver(l, collSnap(c)); }); });
  }
  function failAll(e) {
    [docL, collL].forEach(function (map) { map.forEach(function (ls) { ls.forEach(function (l) { if (l.err) try { l.err(e); } catch (x) { } }); }); });
  }

  function soon(ms) { clearTimeout(soonT); soonT = setTimeout(refresh, ms); }
  async function refresh() {
    if (loading) { again = true; return; }
    if (pending) return;                       // a refresh is scheduled once the writes finish
    var s0 = seq; loading = true;
    try {
      var data = await (await call('GET', 'all')).json();
      if (!pending && seq === s0) { cache = normalize(data); dispatch(); }
    } catch (e) {
      if (!cache) failAll(e);
      else console.warn('Refresh failed:', e && e.message);
    } finally {
      loading = false;
      if (again) { again = false; soon(0); }
    }
  }
  function start() {
    if (started) return; started = true;
    soon(0);
    setInterval(function () { if (document.visibilityState === 'visible') refresh(); }, POLL_MS);
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') refresh(); });
  }
  async function write(fn) {
    pending++; seq++;
    try { return await fn(); }
    finally { pending--; if (!pending) soon(1500); }   // pick up the saved state (and anyone else's changes)
  }
  function listen(map, key, cb, err, snap) {
    var l = { cb: cb, err: err };
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(l);
    start();
    if (cache) setTimeout(function () { deliver(l, snap()); }, 0);
    return function () { var ls = map.get(key) || []; var i = ls.indexOf(l); if (i >= 0) ls.splice(i, 1); };
  }

  var db = {
    doc: function (path) {
      var parts = String(path).split('/');
      return {
        set: function (v) {
          return write(function () { return call('PUT', 'doc/' + parts[0] + '/' + encodeURIComponent(parts[1]), v); }).then(function () {
            if (cache) { cache[parts[0]] = cache[parts[0]] || {}; cache[parts[0]][parts[1]] = clone(v); }
          });
        },
        delete: function () {
          return write(function () { return call('DELETE', 'doc/' + parts[0] + '/' + encodeURIComponent(parts[1])); }).then(function () {
            if (cache && cache[parts[0]]) delete cache[parts[0]][parts[1]];
          });
        },
        onSnapshot: function (cb, err) { return listen(docL, path, cb, err, function () { return docSnap(path); }); },
      };
    },
    collection: function (c) {
      return { onSnapshot: function (cb, err) { return listen(collL, c, cb, err, function () { return collSnap(c); }); } };
    },
  };

  var assets = {
    upload: async function (file) {
      var r = await call('POST', 'pdf', file, 'application/pdf');
      return r.json();   // { id, sizeBytes }
    },
    delete: async function (id) { await call('DELETE', 'pdf/' + encodeURIComponent(id)); },
  };

  var downloads = {
    save: async function (o) {
      var data = o.data instanceof Blob ? o.data : new Blob([o.data], { type: /\.csv$/i.test(o.filename) ? 'text/csv' : 'application/octet-stream' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(data); a.download = o.filename || 'download';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 60000);
    },
  };

  var services = { db: db, assets: assets, downloads: downloads };
  window.claude = { use: async function (name) { return services[name] || null; } };

  // "Signed in as … · Sign out" at the foot of the page
  document.addEventListener('DOMContentLoaded', function () {
    fetch('/.auth/me', { credentials: 'same-origin', cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (me) {
      var p = me && me.clientPrincipal; if (!p) return;
      var f = document.createElement('p');
      f.id = 'signedIn';
      f.style.cssText = 'max-width:1100px;margin:0 auto;padding:18px 20px 40px;font:14px/1.5 Figtree,system-ui,sans-serif;color:var(--mute,#596070)';
      f.textContent = 'Signed in as ' + (p.userDetails || 'you') + ' · ';
      var a = document.createElement('a'); a.href = '/.auth/logout?post_logout_redirect_uri=/login.html'; a.textContent = 'Sign out';
      a.style.color = 'var(--link,#0a5cff)';
      f.appendChild(a); document.body.appendChild(f);
    }).catch(function () { });
  });
})();
