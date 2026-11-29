// 3.31.6-3.31.7 : démarrage depuis l'appareil, sans jamais garder de données ni mélanger deux versions.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { buildDistribution } from '../scripts/prepare-deploy.mjs';

const SOURCE = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
const SCOPE = 'https://hub.test/';
const FONT_CSS = /const FONT_CSS = '([^']+)'/.exec(SOURCE)[1];

/** Un « navigateur » partagé : stockage des caches et réseau, utilisés par une ou plusieurs versions du worker. */
function browser(network = {}, { quota = false } = {}) {
  const stores = new Map(), fetched = [];
  const abs = k => new URL(typeof k === 'string' ? k : k.url, SCOPE).href;
  const open = name => { if (!stores.has(name)) stores.set(name, new Map()); const m = stores.get(name);
    return { match: async k => { const r = m.get(abs(k)); return r ? r.clone() : undefined; },
      put: async (k, r) => { if (quota && name.startsWith('souanpt-shell-')) { const e = new Error('QuotaExceededError'); e.name = 'QuotaExceededError'; throw e; } m.set(abs(k), r); },
      addAll: async list => { for (const u of list) m.set(abs(u), new Response('static ' + u)); },
      keys: async () => [...m.keys()].map(url => ({ url })), delete: async k => m.delete(abs(k)) }; };
  const caches = { open: async n => open(n), has: async n => stores.has(n), keys: async () => [...stores.keys()], delete: async n => stores.delete(n),
    match: async (k, o = {}) => { for (const n of o.cacheName ? [o.cacheName] : [...stores.keys()]) { if (!stores.has(n)) continue; const r = await open(n).match(k); if (r) return r; } } };
  const fetchFn = async req => {
    const url = typeof req === 'string' ? new URL(req, SCOPE).href : req.url, key = url.replace(SCOPE, '').split('?')[0];
    fetched.push(url.replace(SCOPE, ''));
    const body = network[key] ?? network[url];
    if (body === undefined) throw new TypeError('offline');
    return new Response(body, { status: 200 });
  };
  return { stores, fetched, caches, fetch: fetchFn, network };
}
function worker(source, env) {
  const listeners = {}; let skipped = 0;
  const self = { registration: { scope: SCOPE }, location: { origin: 'https://hub.test' }, addEventListener: (t, f) => { listeners[t] = f; },
    skipWaiting: async () => { skipped++; }, clients: { claim: async () => {} } };
  const ctx = { self, caches: env.caches, fetch: env.fetch, Request, Response, URL, Map, Set, Promise, Array, JSON, String, Error, console };
  vm.createContext(ctx); vm.runInContext(source, ctx);
  const fire = async (type, data) => { let wait = Promise.resolve(); listeners[type]({ waitUntil: p => { wait = p; }, data }); await wait; };
  const request = async (url, init = {}) => {
    let responded = null; const req = new Request(new URL(url, SCOPE).href, init);
    Object.defineProperty(req, 'mode', { value: init.navigate ? 'navigate' : 'cors' });
    listeners.fetch({ request: req, respondWith: p => { responded = p; }, waitUntil: () => {} });
    return responded ? await (await responded).text() : null;   // null = laissé au navigateur (réseau)
  };
  return { fire, request, skipped: () => skipped };
}
const version = (v, shell) => SOURCE.replace("'__SW_VERSION__'", JSON.stringify(v)).replace('/*__SW_SHELL__*/[]', JSON.stringify(shell));

function stamped() {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'souanpt-sw-test-')), out = path.join(parent, 'dist');
  try {
    buildDistribution({ channel: 'github-pages', output: out, commitSha: 'b'.repeat(40), builtAt: '2026-11-29T00:00:00.000Z' });
    return { sw: fs.readFileSync(path.join(out, 'sw.js'), 'utf8'), app: fs.readFileSync(path.join(out, 'app.html'), 'utf8') };
  } finally { fs.rmSync(parent, { recursive: true, force: true }); }
}

test('deploy writes the exact list of public files with a fingerprint each, and stamps app.html with the same version', () => {
  const { sw, app } = stamped();
  assert.match(sw, /const VERSION = "bbbbbbbbbbbb";/);
  assert.match(app, /<meta charset="UTF-8">\n<meta name="hub-build" content="bbbbbbbbbbbb">/, 'the page knows its version');
  const shell = JSON.parse(/const SHELL = (\[[^\n]*\]);/.exec(sw)[1]);
  for (const f of ['app.html', 'js/core.js', 'js/finance.js', 'js/toolbox.js', 'js/vendor/qrcode.min.js', 'firebase/firebase-config.js', 'manifest.webmanifest', 'offline.html'])
    assert.ok(shell.some(([x]) => x === f), f + ' kept for an instant start');
  assert.ok(shell.every(([f, rev]) => /^[0-9a-f]{12}$/.test(rev) && !/^(api|c|u)\/|build-info|portal|index\.html|site-config/.test(f)), 'only public app code, no data, no API');
  assert.ok(fs.readFileSync(new URL('../app.html', import.meta.url), 'utf8').includes('href="' + FONT_CSS + '"'), 'fonts kept at install = the stylesheet the page loads');
  assert.match(fs.readFileSync(new URL('../js/lazy.js', import.meta.url), 'utf8'), /s\.src = BUILD \? src \+ '\?build=' \+ encodeURIComponent\(BUILD\) : src;/, 'on-demand modules ask for their own version');
});

test('shortcut launch: everything from the device, fonts included; API, portal and version marker always use the network', async () => {
  const env = browser({ 'app.html': 'APP v2', 'js/core.js': 'core v2', 'js/finance.js': 'finance v2', 'offline.html': 'offline',
    [FONT_CSS]: '@font-face{src:url(https://fonts.gstatic.com/s/syne/a.woff2)}', 'https://fonts.gstatic.com/s/syne/a.woff2': 'FONT' });
  const old = await env.caches.open('souanpt-shell-v1'); await old.put(SCOPE + 'js/finance.js?__rev=ccc333', new Response('finance unchanged'));
  const w = worker(version('v2', [['app.html', 'aaa111'], ['js/core.js', 'bbb222'], ['js/finance.js', 'ccc333']]), env);
  await w.fire('install');
  assert.deepEqual(env.fetched.filter(u => /^(app|js)/.test(u)).sort(), ['app.html', 'js/core.js'], 'unchanged file copied from the previous version, not downloaded again');
  assert.ok(env.stores.get('souanpt-fonts-v1').has('https://fonts.gstatic.com/s/syne/a.woff2'), 'fonts stored at install: available offline');
  assert.equal(w.skipped(), 0, 'the open page keeps its own version until the next launch');
  await w.fire('activate');
  for (const k of Object.keys(env.network)) delete env.network[k];   // plus de réseau du tout
  env.fetched.length = 0;
  assert.equal(await w.request('app', { navigate: true }), 'APP v2', 'Cloudflare address /app opens from the device');
  assert.equal(await w.request('app.html?apercu=x', { navigate: true }), 'APP v2');
  assert.equal(await w.request('js/core.js'), 'core v2');
  assert.equal(await w.request('js/finance.js'), 'finance unchanged');
  assert.equal(await w.request(FONT_CSS), '@font-face{src:url(https://fonts.gstatic.com/s/syne/a.woff2)}');
  assert.deepEqual(env.fetched, [FONT_CSS], 'network cut: app and scripts never asked the network; fonts served from the device, only a silent background refresh was attempted');
  for (const u of ['api/auth?op=status', 'c/abc', 'build-info.json?ts=1', 'site-config.json', 'https://api.github.com/user'])
    assert.equal(await w.request(u), null, u + ' left to the network');
  assert.equal(await w.request('js/core.js', { method: 'POST', body: 'x' }), null, 'only reads');
  await w.fire('message', { type: 'SKIP_WAITING' });
  assert.equal(w.skipped(), 1, '“Nouvelle version prête” touched → the new version takes over');
});

test('several successive updates, update ignored: never a mix of versions; the previous version is kept for pages still open', async () => {
  const env = browser({ 'offline.html': 'offline' });
  const install = async (v, files) => { Object.assign(env.network, Object.fromEntries(files.map(([f]) => [f, f + ' ' + v]))); const w = worker(version(v, files), env); await w.fire('install'); return w; };
  const v1 = await install('v1', [['app.html', 'a1'], ['js/core.js', 'c1'], ['js/finance.js', 'f1']]);
  await v1.fire('activate');
  // v2 installée en arrière-plan, l'utilisateur ignore « Nouvelle version prête » : v1 sert toujours, en entier.
  const v2 = await install('v2', [['app.html', 'a2'], ['js/core.js', 'c2'], ['js/finance.js', 'f2']]);
  assert.equal(await v1.request('app.html', { navigate: true }), 'app.html v1');
  assert.equal(await v1.request('js/finance.js'), 'js/finance.js v1', 'old page, old module');
  await v2.fire('activate');
  assert.equal(await v2.request('js/finance.js?build=v1'), 'js/finance.js v1', 'a page still open on v1 keeps getting v1 modules after the switch');
  assert.equal(await v2.request('js/finance.js?build=v2'), 'js/finance.js v2');
  const v3 = await install('v3', [['app.html', 'a3'], ['js/core.js', 'c2'], ['js/finance.js', 'f3']]);
  await v3.fire('activate');
  assert.deepEqual([...env.stores.keys()].filter(k => k.startsWith('souanpt-shell-')).sort(), ['souanpt-shell-v2', 'souanpt-shell-v3'], 'current + previous kept, older removed');
  assert.equal(await v3.request('js/core.js'), 'js/core.js v2', 'unchanged file carried over from v2 (same fingerprint)');
  assert.equal(await v3.request('js/finance.js?build=v1'), 'js/finance.js v3', 'version long gone → current version');
});

test('incomplete or failing cache: safe return to the network; a version that cannot be fully stored never replaces the working one', async () => {
  const env = browser({ 'app.html': 'APP', 'js/core.js': 'core', 'offline.html': 'offline' });
  const w = worker(version('v4', [['app.html', 'a'], ['js/core.js', 'b']]), env);
  await w.fire('install'); await w.fire('activate');
  env.stores.get('souanpt-shell-v4').delete(SCOPE + 'js/core.js?__rev=b');   // entrée perdue (nettoyage, corruption)
  env.fetched.length = 0;
  assert.equal(await w.request('js/core.js'), 'core', 'served from the network instead');
  assert.deepEqual(env.fetched, ['js/core.js']);

  const missing = worker(version('v5', [['app.html', 'a'], ['js/gone.js', 'z']]), browser({ 'app.html': 'APP', 'offline.html': 'offline' }));
  await assert.rejects(missing.fire('install'), /offline|precache/, 'a missing file aborts the install');
  const full = worker(version('v6', [['app.html', 'a']]), browser({ 'app.html': 'APP', 'offline.html': 'offline' }, { quota: true }));
  await assert.rejects(full.fire('install'), /Quota/, 'storage full: install aborted, the previous version stays');

  const dev = worker(SOURCE, browser({ 'app.html': 'APP dev', 'offline.html': 'offline' }));
  await dev.fire('install');
  assert.equal(dev.skipped(), 1);
  assert.equal(await dev.request('js/core.js'), null, 'local development: scripts straight from the server');
});

test('installed app asks the browser to keep its data (no eviction to free space)', () => {
  const sh = fs.readFileSync(new URL('../js/install-shortcut.js', import.meta.url), 'utf8');
  assert.match(sh, /if \(installed\(\) && navigator\.storage && navigator\.storage\.persist\) navigator\.storage\.persisted\(\)\.then\(p => p \|\| navigator\.storage\.persist\(\)\)/);
});
