// 3.31.3 : icône de son seulement s'il y a un son lisible, sections fusionnées, script de déploiement.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
function storage() { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; }
function site(cfgPatch) {
  const context = { console, setTimeout, localStorage: storage(), sessionStorage: storage(), window: {}, document: {}, showToast: () => {} };
  vm.createContext(context);
  vm.runInContext(read('js/core.js') + ';globalThis.exported={SiteConfig,generateSite};', context);
  const { SiteConfig, generateSite } = context.exported;
  return generateSite({ ...SiteConfig.defaults(), layoutStyle: 'float', ...cfgPatch }, [{ id: 'p1', title: 'Projet', tags: [] }], []);
}
// Exécute le script du son du site publié avec un faux navigateur et de faux fichiers audio.
function runSound(html, { audio = {}, connection = null } = {}) {
  const script = html.match(/<script>\s*(\(function\(\)\{\s*var musicUrl=[\s\S]*?\}\)\(\);)/);
  assert.ok(script, 'sound runtime present');
  const button = { hidden: true, textContent: '🔇', attrs: {}, listeners: {}, setAttribute(k, v) { this.attrs[k] = v; }, addEventListener(t, f) { this.listeners[t] = f; }, contains: () => false };
  const audios = [];
  class FakeAudio {
    constructor() { this.listeners = {}; this.volume = 1; this.paused = true; audios.push(this); }
    addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); }
    set src(u) { this._src = u; const r = audio[u]; queueMicrotask(() => (this.listeners[r === 'ok' ? 'loadedmetadata' : 'error'] || []).forEach(f => f())); }
    get src() { return this._src; }
    play() { this.paused = false; return Promise.resolve(); }
    pause() { this.paused = true; }
  }
  const ctx = { document: { getElementById: () => button, addEventListener() {} }, navigator: { connection }, Audio: FakeAudio, performance: { now: () => 0 },
    requestAnimationFrame: () => 0, cancelAnimationFrame() {}, addEventListener() {} };
  vm.createContext(ctx); vm.runInContext(script[1], ctx);
  return { button, audios, flush: () => new Promise(r => setTimeout(r, 0)) };
}

test('no sound configured → no sound button and no sound script at all', () => {
  const html = site({ backgroundMusic: '', clickSound: '' });
  assert.doesNotMatch(html, /id="site-sound"/);
  assert.doesNotMatch(html, /var musicUrl=/);
});

test('the sound icon only appears once a sound is really playable', async () => {
  const M = 'https://cdn.test/m.mp3', C = 'https://cdn.test/c.mp3';
  const html = site({ backgroundMusic: M, clickSound: C });
  assert.match(html, /<button type="button" class="site-sound" id="site-sound" hidden /, 'hidden until proven playable');

  let r = runSound(html, { audio: { [M]: 'ok', [C]: 'ok' } }); await r.flush();
  assert.equal(r.button.hidden, false, 'both files load → icon shown');

  r = runSound(html, { audio: { [M]: 'missing', [C]: 'missing' } }); await r.flush();
  assert.equal(r.button.hidden, true, 'both files broken (404, wrong format) → no icon');

  r = runSound(html, { audio: { [M]: 'missing', [C]: 'ok' } }); await r.flush();
  assert.equal(r.button.hidden, false, 'only the click sound works → icon for the click sound');

  r = runSound(html, { audio: { [M]: 'ok', [C]: 'ok' }, connection: { saveData: true, addEventListener() {} } }); await r.flush();
  assert.equal(r.button.hidden, true, 'data saver: sound never plays → no icon');
  assert.equal(r.audios.length, 0, 'and nothing is downloaded');
});

test('“Retirer tout le son” clears music and click sound, so the icon disappears', () => {
  const lite = read('js/editor-lite.js');
  assert.match(lite, /data-el="audio-off"\]'\)\.onclick = \(\) => \{ setCfg\('backgroundMusic', ''\); setCfg\('clickSound', ''\);/);
  assert.match(lite, /'Aucun son — pas d’icône sur le site'/);
});

test('deploy-cloudflare.ps1 follows the production workflow: main only, Pages config, run from the root, verified marker', () => {
  const ps = read('deploy-cloudflare.ps1');
  assert.match(ps, /Set-Location \$PSScriptRoot/, 'Wrangler runs from the repo root (functions\/ included)');
  assert.match(ps, /if \(\$sha -ne \$main\) \{ Stop-Deploy "Production = main\./, 'refuses a commit that is not origin/main');
  assert.match(ps, /node scripts\/prepare-deploy\.mjs --channel=cloudflare "--output=\$dist"/);
  assert.match(ps, /node scripts\/write-pages-config\.mjs \$dist/, 'KV binding (HUB_PAIR) kept');
  assert.match(ps, /pages deploy \$dist --project-name=\$Project --branch=main --commit-hash=\$sha/, 'production, not a preview');
  assert.match(ps, /node scripts\/verify-site-deploy\.mjs/);
  assert.doesNotMatch(ps.split('\n').filter(l => !l.trim().startsWith('#')).join('\n'), /[^\x00-\x7F]/, 'no accents outside comments (PowerShell 5.1 reads it as ANSI)');
});

test('merged spaces: Facturation inside Finances, Outils inside Fichiers & outils, Clients & Projets unchanged', () => {
  const nav = read('js/business-nav.js');
  assert.match(nav, /\{ id: 'money', lead: 'finances', title: 'Finances'/);
  assert.match(nav, /\{ page: 'facturation', icon: '🧾', label: 'Factures & dépenses', badge: 'fac-badge' \},\s*\{ page: 'finances', sub: 'overview'[^\n]*\n\s*\{ page: 'finances', sub: 'projects'[^\n]*\n\s*\{ page: 'finances', sub: 'incomes'/, 'the Finances views become tabs of the space');
  assert.match(nav, /\{ id: 'files', lead: 'storage', title: 'Fichiers & outils', navLabel: 'Fichiers & outils'/);
  assert.match(nav, /mirror: \{ from: 'fac-badge', id: 'fin-fac-badge'/, 'invoices to follow stay visible on the sidebar');
  assert.match(nav, /lead\.addEventListener\('click', \(\) => this\.openGroup\(g\.id\)\)/, 'the sidebar entry reopens the last tab');
  assert.match(read('js/finance.js'), /const merged = !!\(window\.BizNav && BizNav\.is\('finances'\)\);/, 'no second row of tabs inside Finances');
  const bar = read('js/mobile-tabbar.js');
  assert.match(bar, /tabs: \[\['editor', 'Éditeur'\], \['storage', 'Fichiers & outils'\]\] \}/);
  assert.match(bar, /tabs: \[\['cp', 'Clients & Projets'\], \['finances', 'Finances'\], \['jobs', 'Emploi'\], \['avis', 'Avis'\]\]/);
  const app = read('app.html');
  for (const id of ['page-facturation', 'page-finances', 'page-storage', 'page-tools']) assert.match(app, new RegExp(`id="${id}"`), id + ' kept: shortcuts and links keep working');
});

test('Finances and Outils leave the startup: loaded with their page, otherwise in the background', () => {
  const app = read('app.html'), lazy = read('js/lazy.js');
  assert.doesNotMatch(app, /<script src="js\/(finance|toolbox)\.js"><\/script>/);
  assert.match(lazy, /finance: 'js\/finance\.js', toolbox: 'js\/toolbox\.js'/);
  assert.match(lazy, /Lazy\.idle\(\(\) => \{ \['finance', 'toolbox', 'storageUi', 'qrcode'\]\.forEach\(n => Lazy\.need\(n\)\.catch\(\(\) => \{\}\)\); \}, 6000\)/);
  assert.match(read('js/ui.js'), /if \(id === 'finances'\) \(window\.HubLazy \? HubLazy\.need\('finance'\)/);
  assert.match(read('js/client-workspace.js'), /: window\.HubLazy \? this\._sec\('Finances du projet', '📊', this\._finLater\(w\), ''\)/, 'client folder: placeholder filled when the module arrives');
  assert.match(read('js/business.js'), /if \(!window\.HubFinance && window\.HubLazy && !opts\._waited\) return HubLazy\.need\('finance'\)/, 'expense form waits for the project list');
  assert.match(app, /onclick="BizNav\.open\('finances','projects','sankai'\)"/, 'Sankai Life card works before Finances is loaded');
  assert.match(read('js/command-palette.js'), /const tool = name => \(window\.HubLazy \? HubLazy\.need\('toolbox'\)/);
});

test('3.31.4: Stockage and the QR library load on demand; every QR waits for it; invoice print keeps its window', async () => {
  const app = read('app.html'), lazy = read('js/lazy.js');
  assert.doesNotMatch(app, /<script src="js\/(storage-ui|vendor\/qrcode\.min)\.js"><\/script>/);
  assert.match(lazy, /storageUi: 'js\/storage-ui\.js', qrcode: 'js\/vendor\/qrcode\.min\.js'/);
  assert.match(read('js/ui.js'), /if\(id==='storage'\)  \(window\.HubLazy \? HubLazy\.need\('storageUi'\)/);
  assert.match(app, /if \(typeof qrcode !== 'function' && window\.HubLazy && !_loaded\) \{ const go = \(\) => showQR\(url, title, true\);/, 'share QR');
  assert.match(app, /if \(typeof qrcode !== 'function' && window\.HubLazy\) await HubLazy\.need\('qrcode'\)/, 'Sankai Life QR');

  // Facture : la fenêtre s'ouvre pendant le clic (sinon le navigateur la bloque), la facture y est écrite ensuite.
  const writes = []; let opened = 0, resolveLoad;
  const ctx = { window: null, document: { getElementById: () => null, querySelector: () => null }, localStorage: { getItem: k => k === 'hub_business' ? JSON.stringify({ name: 'Moi' }) : k === 'hub_invoices' ? JSON.stringify([{ id: 'i1', number: 'F-1', client: 'A', price: 100, status: 'pending', createdAt: 1 }]) : null, setItem() {}, removeItem() {} },
    setTimeout: () => 0, showToast: () => {}, Date, Math, Number, String, JSON, Object, Array, Map, Set, Promise, URL, RegExp, Blob: class {},
    SiteConfig: { get: () => ({ stripeLink: 'https://buy.stripe.com/test' }) },
    HubLazy: { need: () => new Promise(r => { resolveLoad = r; }) } };
  ctx.window = ctx;
  ctx.open = () => { opened++; return { document: { open() {}, write: h => writes.push(h), close() {} } }; };
  vm.createContext(ctx); vm.runInContext(read('js/business.js'), ctx);
  ctx.Biz.print('i1');
  assert.equal(opened, 1, 'window opened synchronously, inside the click');
  assert.match(writes[0], /Préparation de la facture/);
  ctx.qrcode = () => ({ addData() {}, make() {}, createSvgTag: () => '<svg id="qr"></svg>' });
  resolveLoad(); await new Promise(r => setImmediate(r));
  assert.equal(opened, 1, 'no second window');
  assert.match(writes[writes.length - 1], /<svg id="qr"><\/svg>/, 'the invoice is written with its payment QR');
});

test('merged spaces: no duplicated page title under the tabs', () => {
  assert.match(read('js/business-nav.js'), /pages\.forEach\(p => p\.classList\.add\('pg-merged'\)\)/);
  const app = read('app.html');
  assert.match(app, /\.page\.pg-merged>\.section-header>\.section-title,\.page\.pg-merged>\.section-header>\.section-line\{display:none\}/);
  assert.match(app, /\.page\.pg-merged>\.section-header:not\(:has\(\.btn,button,select,input\)\)\{display:none\}/, 'a header left without controls disappears');
});
