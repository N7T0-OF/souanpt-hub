// Conflits entre appareils : 3.31.5 (choix de version), 3.31.7 (réunion élément par élément,
// transaction avec journal, annulation, reprise, vérification sur GitHub).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

const read = p => fs.readFileSync(p, 'utf8');
function store(init = {}, { quotaFor = () => false } = {}) {
  const data = new Map(Object.entries(init).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
  return { data, getItem: k => (data.has(k) ? data.get(k) : null), removeItem: k => data.delete(k),
    setItem: (k, v) => { if (quotaFor(k, v)) { const e = new Error('QuotaExceededError'); e.name = 'QuotaExceededError'; throw e; } data.set(k, String(v)); } };
}
function device(ls) {
  const context = { console, localStorage: ls, sessionStorage: store(), window: {}, TextEncoder, TextDecoder, btoa, atob, crypto: webcrypto, setTimeout, clearTimeout };
  vm.createContext(context);
  vm.runInContext(read('js/core.js') + '\n' + read('js/hub-data.js') + '\n' + read('js/hub-sync.js') + '\n;globalThis.parts={Auth,GH,HubData,HubSync,autoBackup}', context);
  const p = context.parts;
  p.Auth.ok = () => true; p.Auth.token = () => 'test-token'; p.Auth.user = () => ({ login: 'owner' });
  return p;
}
const clone = v => JSON.parse(JSON.stringify(v));
const inv = (id, price, extra = {}) => ({ id, number: 'F-' + id, client: 'A', price, status: 'pending', createdAt: 1, ...extra });

/**
 * Un conflit réel : GitHub (autre appareil) et cet appareil ont changé les mêmes
 * données depuis une base commune ancienne. `remote` sert de faux dépôt privé.
 */
async function conflict(localState, remoteState, keys, { quotaFor } = {}) {
  const built = await device(store(remoteState)).HubData.buildFiles();
  const files = new Map(built.map(f => [f.path, f.content]));
  const hashes = Object.fromEntries(built.map(f => [f.path, f.sha256]));
  for (const k of keys) for (const f of built.filter(x => x.key === k)) hashes[f.path] = 'old';
  const ls = store({ ...localState, souanpt_sync_hashes: hashes }, { quotaFor });
  const net = { down: false, refuse: false, pushed: [] };
  const wire = B => {
    B.GH.api = async (_t, path, opts = {}) => {
      if (net.down) throw new TypeError('Failed to fetch');
      if (opts.method) throw new Error('unexpected raw write ' + path);
      const name = path.split('/contents/')[1];
      if (!files.has(name)) { const e = new Error('missing'); e.status = 404; throw e; }
      return { content: B.GH.b64enc(files.get(name)) };
    };
    B.GH.ensurePrivate = async () => true;
    B.GH.dataPaths = async () => [...files.keys()];
    B.GH.commitFiles = async (_t, _o, _r, list) => {
      if (net.down) throw new TypeError('Failed to fetch');
      if (net.refuse) { const e = new Error('Forbidden'); e.status = 403; throw e; }
      list.forEach(f => { net.pushed.push(f.path); files.set(f.path, f.content); });
      return true;
    };
    return B;
  };
  const B = wire(device(ls));
  const res = await B.HubSync.boot();
  assert.deepEqual([...res.conflicts].sort(), [...keys].sort(), 'conflict detected');
  return { B, ls, files, net, again: () => wire(device(ls)), remoteOf: key => JSON.parse(files.get('data/' + key + '.json')) };
}
const BASE = { souanpt_site_cfg: { siteName: 'Studio', accent: '#C8FF00', bio: 'Graphiste' }, hub_invoices: [inv('i1', 100)], hub_clients: [{ id: 'c1', name: 'A' }] };

test('choices per data item: GitHub for one, this device for the other; backup verified on GitHub', async () => {
  const local = clone(BASE), remote = clone(BASE);
  local.souanpt_site_cfg.siteName = 'Studio Nord'; local.hub_invoices[0].price = 150;
  remote.souanpt_site_cfg.accent = '#FF5500'; remote.hub_invoices[0].price = 120;
  const { B, ls, files, net } = await conflict(local, remote, ['config', 'invoices']);
  assert.equal((await B.autoBackup({ force: true })).blocked, true, 'nothing overwritten while the choice is pending');

  const cfg = B.HubData.LIST.find(e => e.key === 'config');
  const d = B.HubSync.diffSummary(cfg, B.HubData.read(cfg), B.HubSync._valueOf(cfg, (await B.HubSync._remoteGroup('config')).map));
  assert.deepEqual(clone(d.keys), [{ k: 'siteName', label: 'Nom du site', here: 'Studio Nord', there: 'Studio' }, { k: 'accent', label: 'Couleur d’accent', here: '#C8FF00', there: '#FF5500' }]);

  await assert.rejects(B.HubSync.resolve({ config: 'remote' }), /Choisis une version pour chaque donnée/);
  const r = await B.HubSync.resolve({ config: 'remote', invoices: 'local' });
  assert.equal(r.done, true, 'finished only once GitHub is verified');
  assert.deepEqual(JSON.parse(ls.getItem('souanpt_site_cfg')), remote.souanpt_site_cfg, 'the whole GitHub version of the settings');
  assert.ok(net.pushed.includes('data/invoices.json') && !net.pushed.includes('data/config.json'));
  assert.equal(JSON.parse(files.get('data/invoices.json'))[0].price, 150);
  assert.equal(B.HubSync.blocked('owner'), null);
  assert.equal(ls.getItem('souanpt_sync_resolution'), null, 'journal closed');
  const last = JSON.parse(ls.getItem('souanpt_sync_last_resolution'));
  assert.deepEqual(JSON.parse(last.originals.invoices.local)[0].price, 150, 'both original versions kept after the resolution…');
  assert.ok(last.originals.invoices.remote['data/invoices.json'].includes('120'), '…GitHub’s too');
  B.HubSync._done = false;
  assert.deepEqual([...(await B.HubSync.boot({ force: true })).conflicts], [], 'no conflict next session');
});

test('deleted on one device, modified on the other: never erased silently', async () => {
  const local = clone(BASE), remote = clone(BASE);
  local.hub_invoices = [inv('i1', 100), inv('i2', 50)];                 // i3 supprimée ici
  remote.hub_invoices = [inv('i1', 100), inv('i2', 50), inv('i3', 999)]; // i3 modifiée là-bas
  local.hub_clients.push({ id: 'cX', name: 'local change' });
  const { B, ls, remoteOf } = await conflict(local, remote, ['invoices', 'clients']);
  const m = B.HubSync.merge(local.hub_invoices, remote.hub_invoices);
  assert.equal(m.onlyThere, 1); assert.equal(m.conflicts.length, 0);
  const r = await B.HubSync.resolve({ invoices: { mode: 'merge', choices: {} }, clients: { mode: 'merge', choices: {} } });
  assert.equal(r.done, true);
  assert.deepEqual(JSON.parse(ls.getItem('hub_invoices')).map(x => x.id), ['i1', 'i2', 'i3'], 'i3 comes back rather than being lost');
  assert.deepEqual(remoteOf('invoices').map(x => x.id), ['i1', 'i2', 'i3']);
});

test('two different items added at the same time on both devices: both kept', async () => {
  const local = clone(BASE), remote = clone(BASE);
  local.hub_invoices.push(inv('iA', 10)); remote.hub_invoices.push(inv('iB', 20));
  local.hub_clients.push({ id: 'cA', name: 'A2' }); remote.hub_clients.push({ id: 'cB', name: 'B2' });
  const { B, ls } = await conflict(local, remote, ['invoices', 'clients']);
  await B.HubSync.resolve({ invoices: { mode: 'merge', choices: {} }, clients: { mode: 'merge', choices: {} } });
  assert.deepEqual(JSON.parse(ls.getItem('hub_invoices')).map(x => x.id), ['i1', 'iA', 'iB']);
  assert.deepEqual(JSON.parse(ls.getItem('hub_clients')).map(x => x.id), ['c1', 'cA', 'cB']);
});

test('two different invoices modified, one on each device: chosen one by one, none lost, never a field-by-field mix', async () => {
  const local = clone(BASE), remote = clone(BASE);
  local.hub_invoices = [inv('i1', 111, { status: 'paid' }), inv('i2', 200)];
  remote.hub_invoices = [inv('i1', 100), inv('i2', 222, { client: 'B' })];
  local.hub_clients.push({ id: 'cL', name: 'L' }); remote.hub_clients.push({ id: 'cR', name: 'R' });
  const { B, ls } = await conflict(local, remote, ['invoices', 'clients']);
  const m = B.HubSync.merge(local.hub_invoices, remote.hub_invoices);
  assert.deepEqual(clone(m.conflicts.map(c => c.path.join('/'))), ['i1', 'i2'], 'whole invoices compared');
  assert.deepEqual(clone(B.HubSync.conflictFields(m.conflicts[0]).map(f => f.k)), ['price', 'status']);
  await assert.rejects(B.HubSync.resolve({ invoices: { mode: 'merge', choices: { 0: 'here' } }, clients: { mode: 'merge', choices: {} } }), /chaque élément modifié/);
  const r = await B.HubSync.resolve({ invoices: { mode: 'merge', choices: { 0: 'here', 1: 'there' } }, clients: { mode: 'merge', choices: {} } });
  assert.equal(r.done, true);
  assert.deepEqual(JSON.parse(ls.getItem('hub_invoices')), [local.hub_invoices[0], remote.hub_invoices[1]]);
});

test('network failure during resolution: applied here but not finished, both versions kept, automatic resume without duplicates', async () => {
  const local = clone(BASE), remote = clone(BASE);
  local.hub_invoices.push(inv('iA', 10)); remote.hub_invoices.push(inv('iB', 20));
  local.hub_clients[0].name = 'A local'; remote.hub_clients[0].name = 'A remote';
  const { B, ls, net, files, again, remoteOf } = await conflict(local, remote, ['invoices', 'clients']);
  net.refuse = true;   // GitHub refuse l'écriture
  const r = await B.HubSync.resolve({ invoices: { mode: 'merge', choices: {} }, clients: { mode: 'merge', choices: { 0: 'there' } } });
  assert.equal(r.pending, true, 'never reported as finished');
  assert.equal(B.HubSync.blocked('owner').reason, 'resolving', 'still identifiable as a conflict in progress');
  const j = JSON.parse(ls.getItem('souanpt_sync_resolution'));
  assert.ok(JSON.parse(j.originals.invoices.local).some(x => x.id === 'iA') && j.originals.invoices.remote['data/invoices.json'].includes('iB'), 'both originals recoverable');
  assert.deepEqual(remoteOf('invoices').map(x => x.id), ['i1', 'iB'], 'GitHub untouched');
  const normal = await B.autoBackup({ force: true });
  assert.equal(normal.blocked, true, 'regular backups stay blocked'); assert.equal(normal.reason, 'resolving');

  net.refuse = false; net.down = true;   // puis plus de réseau du tout
  assert.equal((await B.HubSync.resume()).pending, true);

  // Fermeture pendant la résolution, puis relance avec le réseau revenu : reprise automatique.
  net.down = false;
  const C = again();
  ls.setItem('hub_invoices', j.originals.invoices.local);   // fermé au milieu de l'application
  const boot = await C.HubSync.boot();
  assert.equal(boot.resolved, true, 'resumed at the next launch');
  assert.deepEqual(JSON.parse(ls.getItem('hub_invoices')).map(x => x.id), ['i1', 'iA', 'iB'], 'result re-applied, no duplicate');
  assert.deepEqual(remoteOf('invoices').map(x => x.id), ['i1', 'iA', 'iB']);
  assert.equal(JSON.parse(ls.getItem('hub_clients'))[0].name, 'A remote');
  assert.equal(C.HubSync.blocked('owner'), null);
  assert.deepEqual(clone(await C.HubSync.resume()), { nothing: true }, 'resuming again does nothing');
  assert.equal(JSON.parse(files.get('data/invoices.json')).length, 3, 'still no duplicate after several resumes');
});

test('cancel an unconfirmed resolution: this device’s originals come back and the conflict is open again', async () => {
  const local = clone(BASE), remote = clone(BASE);
  local.hub_invoices[0].price = 1; remote.hub_invoices[0].price = 2;
  local.hub_clients.push({ id: 'cL', name: 'L' }); remote.hub_clients.push({ id: 'cR', name: 'R' });
  const { B, ls, net } = await conflict(local, remote, ['invoices', 'clients']);
  net.refuse = true;   // GitHub lisible mais l'envoi est refusé (les clients de cet appareil doivent partir)
  assert.equal((await B.HubSync.resolve({ invoices: 'remote', clients: 'local' })).pending, true);
  assert.equal(JSON.parse(ls.getItem('hub_invoices'))[0].price, 2);
  assert.equal(B.HubSync.cancelResolution(), true);
  assert.equal(JSON.parse(ls.getItem('hub_invoices'))[0].price, 1, 'original back');
  assert.deepEqual(JSON.parse(ls.getItem('hub_clients')).map(x => x.id), ['c1', 'cL']);
  assert.equal(B.HubSync.blocked('owner').reason, 'conflict');
  assert.equal(ls.getItem('souanpt_sync_resolution'), null);
});

test('storage full: nothing is changed (journal impossible) or everything is put back (failure while applying)', async () => {
  const local = clone(BASE), remote = clone(BASE);
  local.hub_invoices[0].price = 1; remote.hub_invoices[0].price = 2;
  local.hub_clients.push({ id: 'cL', name: 'L' }); remote.hub_clients.push({ id: 'cR', name: 'R' });
  let full = 'journal';
  const quotaFor = k => (full === 'journal' && k === 'souanpt_sync_resolution') || (full === 'apply' && k === 'hub_clients');
  const { B, ls } = await conflict(local, remote, ['invoices', 'clients'], { quotaFor });
  await assert.rejects(B.HubSync.resolve({ invoices: 'remote', clients: 'remote' }), /Stockage plein : libère de la place, rien n’a été modifié/);
  assert.equal(JSON.parse(ls.getItem('hub_invoices'))[0].price, 1);
  assert.equal(B.HubSync.blocked('owner').reason, 'conflict');
  full = 'apply';
  await assert.rejects(B.HubSync.resolve({ invoices: 'remote', clients: 'remote' }), /tout a été remis comme avant/);
  assert.equal(JSON.parse(ls.getItem('hub_invoices'))[0].price, 1, 'invoices written then put back');
  assert.deepEqual(JSON.parse(ls.getItem('hub_clients')).map(x => x.id), ['c1', 'cL']);
  assert.equal(B.HubSync.blocked('owner').reason, 'conflict'); assert.equal(ls.getItem('souanpt_sync_resolution'), null);
});

test('one resolution at a time; the interface explains the consequences of each option', async () => {
  const local = clone(BASE), remote = clone(BASE);
  local.hub_invoices[0].price = 1; remote.hub_invoices[0].price = 2;
  local.hub_clients.push({ id: 'cL', name: 'L' }); remote.hub_clients.push({ id: 'cR', name: 'R' });
  const { B } = await conflict(local, remote, ['invoices', 'clients']);
  const first = B.HubSync.resolve({ invoices: 'local', clients: 'local' });
  await assert.rejects(B.HubSync.resolve({ invoices: 'local', clients: 'local' }), /déjà en cours/);
  assert.equal((await first).done, true);

  const sync = read('js/hub-sync.js');
  assert.match(sync, /<b>Réunir les deux<\/b> \(conseillé\) — rien n’est effacé/);
  assert.match(sync, /<b>Garder tout cet appareil<\/b> — remplace la version de GitHub/);
  assert.match(sync, /qui n’existent que sur GitHub seront perdus/);
  assert.match(sync, /<b>Prendre tout GitHub<\/b> — remplace cet appareil/);
  assert.match(sync, /data-all="here">Tout : cet appareil<\/button>/);
  assert.match(sync, /Exporter les deux versions/);
  assert.match(sync, /Annuler et revenir à mes versions/);
  assert.match(sync, /showToast\('⚠ Sauvegarde en pause : ' \+ res\.conflicts\.map\(k => this\.label\(k\)\)\.join\(', '\) \+\s*' a changé sur 2 appareils\. Touche ici pour choisir la version à garder\.', '#e4b24a', 10000, \(\) => this\.openResolver\(\)\)/);
  const app = read('app.html');
  assert.match(app, /<div id="int-sync-state" role="status" hidden><\/div>/);
  assert.match(app, /if \(\(r\.reason === 'conflict' \|\| r\.reason === 'resolving'\) && window\.HubSync\) \{ HubSync\.openResolver\(\); return; \}/);
  assert.match(read('js/ui.js'), /if \(\(result\.reason === 'conflict' \|\| result\.reason === 'resolving'\) && window\.HubSync\) \{ HubSync\.openResolver\(\); return; \}/);
  assert.match(read('js/core.js'), /function showToast\(msg, color, dur, onTap\) \{[\s\S]{0,200}el\.onclick = typeof onTap === 'function'/);
});
