// Restauration sur un autre appareil (3.31.2) : une sauvegarde faite sur l'appareil A,
// tirée sur un appareil B vide, redonne exactement les mêmes données et les mêmes chiffres.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

const read = p => fs.readFileSync(p, 'utf8');
const DAY = 86400000;
const OCT = new Date(2026, 9, 10).getTime(), NOV = new Date(2026, 10, 5).getTime();

function store(init = {}) {
  const data = new Map(Object.entries(init).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
  return { data, getItem: k => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), removeItem: k => data.delete(k) };
}
const copy = ls => store(Object.fromEntries(ls.data));

// Un appareil : core + registre des données + synchronisation, connecté au même compte.
function device(ls) {
  const context = { console, localStorage: ls, sessionStorage: store(), window: {}, TextEncoder, TextDecoder, btoa, atob,
    crypto: webcrypto, setTimeout, clearTimeout };
  vm.createContext(context);
  vm.runInContext(read('js/core.js') + '\n' + read('js/hub-data.js') + '\n' + read('js/hub-sync.js') + '\n' +
    ';globalThis.parts={Auth,GH,HubData,HubSync,autoBackup}', context);
  const p = context.parts;
  p.Auth.ok = () => true; p.Auth.token = () => 'test-token'; p.Auth.user = () => ({ login: 'owner' });
  return p;
}

// Les modules de calcul (Facturation, temps, Finances) sur une copie des données d'un appareil.
function finance(ls) {
  const ctx = { window: null, document: { getElementById: () => null, querySelector: () => null }, localStorage: copy(ls), setInterval: () => 0,
    setTimeout: () => 0, showToast: () => {}, confirm: () => true, prompt: () => '', Date, Math, Number, String, JSON, Object, Array, Map, Set,
    Promise, URL, RegExp, Blob: class {}, crypto: { randomUUID: () => 'u' + Math.random().toString(36).slice(2, 12) } };
  ctx.window = ctx; vm.createContext(ctx);
  for (const f of ['js/business.js', 'js/mission-pay.js', 'js/finance.js']) vm.runInContext(read(f), ctx);
  return ctx;
}

const PRIVATE = {
  hub_invoices: [
    { id: 'i1', number: 'F-2026-001', name: 'Site vitrine', client: 'Studio Nord', workspaceId: 'abc', price: 450, status: 'acompte', createdAt: OCT,
      payments: [{ id: 'p1', amount: 150, date: OCT + DAY, method: 'Virement', createdAt: OCT + DAY }, { id: 'p2', amount: 150, date: NOV, method: 'Virement', createdAt: NOV }] },
    { id: 'i2', number: 'F-2026-002', name: 'Logo', client: 'Studio Nord', price: 300, status: 'paid', paidAt: NOV, createdAt: OCT },
    { id: 'i3', number: 'F-2026-003', name: 'Annulée', client: 'Studio Nord', price: 200, status: 'cancelled', createdAt: OCT },
  ],
  hub_expenses: [{ id: 'e1', label: 'Hébergement', amount: 40, date: OCT, project: 'own:sankai' }],
  hub_finance: { projects: [{ id: 'sankai', name: 'Sankai Life', type: 'app' }], incomes: [{ id: 'r1', label: 'AdMob', amount: 12.5, status: 'estimated', date: NOV, project: 'own:sankai' }],
    terms: { 'ws:abc': { models: ['deposit'], agreed: 450, deposit: 150 } }, seeded: { sankai: true, hub: true } },
  hub_workspaces: [{ token: 'abc', client: 'Studio Nord', title: 'Site vitrine', refs: { invoices: ['i1'] } }],
  hub_clients: [{ id: 'c1', name: 'Studio Nord' }],
  hub_jobs: { apps: [{ id: 'j1', title: 'Mission freelance', status: 'applied' }] },
  hub_mission_pay: { 'ws:abc': { rate: 40, entries: [{ min: 90, date: OCT }] } },
};
const COLLECTIONS = { invoices: 'hub_invoices', expenses: 'hub_expenses', finance: 'hub_finance', workspaces: 'hub_workspaces', clients: 'hub_clients', jobs: 'hub_jobs', missionpay: 'hub_mission_pay' };

// Le dépôt privé tel que l'appareil A l'a écrit, servi en lecture seule à l'appareil B.
async function backupFrom(lsA) {
  const files = await device(lsA).HubData.buildFiles();
  return new Map(files.map(f => [f.path, f.content]));
}
function serve(B, files) {
  const reads = [], writes = [];
  B.GH.api = async (_token, path, opts = {}) => {
    if (opts.method) { writes.push(path); throw new Error('unexpected write'); }
    reads.push(path);
    const name = path.split('/contents/')[1];
    if (!files.has(name)) { const e = new Error('missing'); e.status = 404; throw e; }
    return { content: B.GH.b64enc(files.get(name)) };
  };
  return { reads, writes };
}

test('restore on an empty device: every private collection comes back identical, with the same Finances numbers, and nothing is written', async () => {
  const lsA = store(PRIVATE), lsB = store();
  const files = await backupFrom(lsA);
  for (const name of ['data/invoices.json', 'data/expenses.json', 'data/finance.json', 'data/jobs.json', 'data/mission-pay.json', 'data/manifest.json'])
    assert.ok(files.has(name), name + ' is part of the backup');

  const B = device(lsB);
  const { reads, writes } = serve(B, files);
  const res = await B.HubSync.boot();
  assert.deepEqual(Array.from(res.conflicts), [], 'an empty device has nothing to defend');
  for (const [key, ls] of Object.entries(COLLECTIONS)) {
    assert.ok(res.pulled.includes(key), key + ' pulled');
    assert.deepEqual(JSON.parse(lsB.getItem(ls)), JSON.parse(lsA.getItem(ls)), ls + ' identical after restore');
  }
  assert.ok(reads.length && reads.every(p => p.startsWith('/repos/owner/owner-hub-data/contents/')), 'only the private data repo is read');
  const saved = await B.autoBackup({ force: true });
  assert.equal(saved.skipped, true, 'restored = already in agreement: no backup to send');
  assert.deepEqual(writes, [], 'restoring never writes to GitHub');

  const FA = finance(lsA), FB = finance(lsB);
  for (const month of ['10', '11']) {
    assert.deepEqual(JSON.parse(JSON.stringify(FB.HubFinance.overview({ year: '2026', month }).totals)),
      JSON.parse(JSON.stringify(FA.HubFinance.overview({ year: '2026', month }).totals)), 'month ' + month + ': same totals on both devices');
  }
  const oct = FB.HubFinance.overview({ year: '2026', month: '10' }).totals;
  assert.equal(oct.received, 150, 'October: first 150 € instalment only');
  assert.equal(oct.pending, 150, 'today: 450 − 300 received on the first invoice, the second is paid');
  assert.equal(oct.pendingAtEnd, 600, 'on 31 October: 300 + 300 still due; the cancelled invoice never counts');
  assert.equal(FB.HubFinance.overview({ year: '2026', month: '11' }).totals.received, 450, 'November: second instalment + the paid invoice');
  const sum = H => H.Biz.invoices().reduce((n, inv) => n + H.Biz.paidAmount(inv), 0);
  assert.equal(sum(FB), sum(FA), 'same cash in Facturation on both devices');
});

test('a backup file altered on GitHub is refused before anything is applied, and no backup is sent afterwards', async () => {
  const files = await backupFrom(store(PRIVATE));
  files.set('data/invoices.json', files.get('data/invoices.json').replace('"price": 450', '"price": 4500'));
  const lsB = store(), B = device(lsB);
  const { writes } = serve(B, files);
  const res = await B.HubSync.boot();
  assert.match(String(res.error), /checksum mismatch/);
  for (const ls of Object.values(COLLECTIONS)) assert.equal(lsB.getItem(ls), null, ls + ': nothing half-restored');
  const saved = await B.autoBackup({ force: true });
  assert.equal(saved.blocked, true, 'an empty device never overwrites the remote backup after a failed read');
  assert.deepEqual(writes, []);
});
