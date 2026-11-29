import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
function storage(init) { const m = new Map(Object.entries(init || {}).map(([k, v]) => [k, JSON.stringify(v)])); return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; }

test('published site: sound button and “Made by” badge share one strip (no overlap), click sound on every click', () => {
  const core = read('js/core.js');
  assert.match(core, /\.dock\{position:fixed;right:16px;bottom:16px;z-index:200;display:flex;align-items:center;gap:8px;pointer-events:none\}/);
  assert.doesNotMatch(core, /\.site-sound\{position:fixed/, 'no more pixel-positioned sound button');
  assert.doesNotMatch(core, /right:190px|right:167px/);
  assert.match(core, /<div class="dock">\$\{musicUrl \|\| clickSoundUrl \? '<button type="button" class="site-sound"[^']*'[^}]*\}<a class="made"/, 'button and badge inside the same strip');
  assert.match(core, /@media\(max-width:420px\)\{\.made\{font-size:0;gap:0;padding:6px\}/, 'badge shrinks to its icon on small phones');
  assert.match(core, /e\.target\.closest&&e\.target\.closest\('input,textarea,select,\[contenteditable="true"\]'\)\)\)return;/, 'every click sounds, except typing in fields');
  assert.doesNotMatch(core, /!e\.target\.closest\('a,button,\[role="button"\]'\)/, 'no longer limited to real buttons');
});

test('notifications: full date and time on every item, grouped by day, any timestamp format', () => {
  const q = read('js/quote.js');
  const when = q.slice(q.indexOf('  _when(ts) {'), q.indexOf('  /** Fenêtre intégrée de lancement'));
  const chunk = q.slice(q.indexOf('  _ms(ts) {'), q.indexOf('  renderInbox() {'));
  const ctx = { Date, Number, Math, String }; vm.createContext(ctx);
  vm.runInContext('var QuoteUI={' + when + '};var N={' + chunk + '};this.N=N;', ctx);
  const N = ctx.N, now = Date.now();
  assert.equal(N._ms(1795900000000), 1795900000000);
  assert.equal(N._ms({ seconds: 1795900000 }), 1795900000000, 'Firestore timestamp');
  assert.equal(N._ms({ toMillis: () => 42 }), 42);
  assert.equal(N._ms('2026-11-28T10:00:00Z'), Date.parse('2026-11-28T10:00:00Z'));
  assert.equal(N._ms('nope'), 0); assert.equal(N._stamp(null), 'date inconnue');
  assert.match(N._stamp(now - 3 * 3600e3), /^il y a 3 h · \d{1,2} \S+ 20\d\d,? \d{2}:\d{2}$/, 'recent: relative + absolute');
  assert.match(N._stamp(now - 5 * 86400e3), /^\d{1,2} \S+ 20\d\d,? \d{2}:\d{2}$/, 'older: absolute date and time');
  assert.equal(N._day(now), 'Aujourd’hui');
  assert.equal(N._day(now - 86400e3), 'Hier');
  assert.match(q, /<time class="nt-d" datetime="/, 'machine-readable date');
  assert.match(q, /<div class="nt-day">\$\{esc\(day\)\}<\/div>/, 'day headers');
});

test('payments: a double click cannot record the same payment twice; Business and Finances agree', () => {
  const now = Date.now();
  const ls = storage({ hub_workspaces: [{ token: 'w1', projectName: 'Site', clientName: 'A', status: 'active', refs: {} }],
    hub_invoices: [{ id: 'i1', name: 'Site', client: 'A', price: 900, status: 'pending', createdAt: now, workspaceId: 'w1' }, { id: 'i2', name: 'Logo', client: 'B', price: 200, status: 'paid', paidAt: now, createdAt: now }] });
  const ctx = { window: null, document: { getElementById: () => null, querySelector: () => null }, localStorage: ls, setInterval: () => 0, setTimeout: () => 0, showToast: () => {}, Date, Math, Number, String, JSON, Object, Array, Map, Set, Promise, URL, RegExp, Blob: class {} };
  ctx.window = ctx; vm.createContext(ctx);
  for (const f of ['js/business.js', 'js/mission-pay.js', 'js/finance.js']) vm.runInContext(read(f), ctx);
  const B = ctx.Biz, F = ctx.HubFinance;
  assert.equal(B.addPayment('i1', { amount: '300', date: now, method: 'Virement' }).rest, 600);
  assert.equal(B.addPayment('i1', { amount: '300', date: now, method: 'Virement' }).duplicate, true, 'second identical entry within 15 s refused');
  assert.equal(B.invoices().find(i => i.id === 'i1').payments.length, 1);
  assert.equal(B.addPayment('i1', { amount: '300', date: now, method: 'PayPal' }).rest, 300, 'a different payment is still accepted');
  const year = { k: 'year' };
  const biz = B.periodStats(year, now).income;
  const fin = F.overview({ year: String(new Date(now).getFullYear()) }).totals.byFlow.client.received;
  assert.equal(biz, 800); assert.equal(fin, 800, 'same rule (Biz.receipts) → same cashed amount in Facturation and Finances');
  assert.match(read('js/business.js'), /if \(ok\.disabled\) return; ok\.disabled = true;/, 'the button locks while recording');
});

test('startup: import and phone pairing load on demand; the phone QR link still works at once', () => {
  const app = read('app.html'), lazy = read('js/lazy.js');
  assert.doesNotMatch(app, /<script src="js\/client-import\.js"><\/script>/); assert.doesNotMatch(app, /<script src="js\/device-pair\.js"><\/script>/);
  assert.match(lazy, /clientImport: 'js\/client-import\.js', devicePair: 'js\/device-pair\.js'/);
  assert.match(lazy, /if \(\/\^#pair=\/\.test\(location\.hash\)\) needAll\(\['qrcode', 'devicePair'\]\)/);
  assert.match(read('js/device-pair.js'), /if \(document\.readyState === 'loading'\) document\.addEventListener\('DOMContentLoaded', \(\) => DevicePair\.fromHash\(\)\);\s*else DevicePair\.fromHash\(\);/, 'loaded late, it still reads #pair= immediately');
});
