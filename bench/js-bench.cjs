// Mesures réelles (Node, même moteur V8 que Chrome) des traitements les plus lourds du hub.
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = process.argv[2];
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
function store(init) { const m = new Map(Object.entries(init || {}).map(([k, v]) => [k, JSON.stringify(v)])); return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; }
function ctxWith(files, data) {
  const ctx = { window: null, document: { getElementById: () => null, querySelector: () => null }, location: { hostname: 'x' }, localStorage: store(data), setInterval: () => 0, setTimeout: () => 0, showToast: () => {},
    Date, Math, Number, String, JSON, Object, Array, Map, Set, Promise, URL, RegExp, Uint8ClampedArray, encodeURIComponent, decodeURIComponent, crypto: { randomUUID: () => Math.random().toString(36).slice(2) } };
  ctx.window = ctx; vm.createContext(ctx); files.forEach(f => vm.runInContext(read(f), ctx)); return ctx;
}
function time(label, fn, runs = 7) {
  const t = []; let out;
  for (let i = 0; i < runs; i++) { const a = process.hrtime.bigint(); out = fn(); t.push(Number(process.hrtime.bigint() - a) / 1e6); }
  t.sort((x, y) => x - y);
  return { label, medianMs: +t[Math.floor(t.length / 2)].toFixed(2), minMs: +t[0].toFixed(2), out };
}
const res = [];
// 1. Import CSV : 50 000 lignes (≈ 4 ans d'export AdMob journalier par bloc d'annonces).
const csv = 'Date,Ad unit,Estimated earnings (EUR)\n' + Array.from({ length: 20000 }, (_, i) => `2026-${String(1 + i % 12).padStart(2, '0')}-${String(1 + i % 28).padStart(2, '0')},Bloc ${i % 7},"${(i % 97) / 10},${i % 10}"`).join('\n');
const F1 = ctxWith(['js/business.js', 'js/mission-pay.js', 'js/finance.js']);
res.push(time('parseCSV 20 000 lignes (plafond de sécurité) (' + Math.round(csv.length / 1024) + ' Ko)', () => F1.HubFinance.parseCSV(csv).rows.length, 5));
// 2. Vue d'ensemble : 3 000 factures, 5 000 revenus, 3 000 dépenses, 200 dossiers.
const now = Date.now(), D = 86400000;
const data = {
  hub_workspaces: Array.from({ length: 200 }, (_, i) => ({ token: 't' + i, projectName: 'Projet ' + i, clientName: 'Client ' + (i % 40), stage: 'production', status: 'active', refs: {} })),
  hub_invoices: Array.from({ length: 3000 }, (_, i) => ({ id: 'i' + i, name: 'Facture ' + i, client: 'Client ' + (i % 40), price: 100 + i % 900, status: i % 3 ? 'paid' : 'pending', paidAt: now - (i % 700) * D, createdAt: now - (i % 720) * D, workspaceId: 't' + (i % 200) })),
  hub_expenses: Array.from({ length: 3000 }, (_, i) => ({ id: 'e' + i, label: 'Dépense ' + i, amount: 5 + i % 200, date: now - (i % 700) * D, category: 'Autre', project: i % 2 ? 't' + (i % 200) : undefined })),
  hub_finance: { projects: [], terms: {}, incomes: Array.from({ length: 5000 }, (_, i) => ({ id: 'x' + i, project: '', flow: 'apps', category: 'ads', amount: 1 + i % 50, fee: 0, date: now - (i % 700) * D, status: i % 4 ? 'received' : 'estimated', source: 'csv:admob' })), seeded: { sankai: true, hub: true } },
};
data.hub_expenses.forEach(x => { if (x.project) x.project = 'ws:' + x.project; });
const F2 = ctxWith(['js/business.js', 'js/mission-pay.js', 'js/finance.js'], data);
res.push(time('Finances : vue d’ensemble (11 000 mouvements, 200 projets)', () => F2.HubFinance.overview({ year: String(new Date().getFullYear()) }).count, 5));
// 3. Emploi : classement + dédoublonnage de 5 000 offres.
const J = ctxWith(['js/jobs.js']).HubJobs;
const jobs = Array.from({ length: 5000 }, (_, i) => J.normalize('remoteok', { position: (i % 3 ? 'Graphic Designer ' : 'Backend Engineer ') + (i % 900), company: 'Company ' + (i % 700), url: 'https://remoteok.com/j/' + i, tags: ['design', 'brand', 'ui'], description: 'We are looking for a designer to create visual identities, logos and brand guidelines.', epoch: 1795737603 }));
const words = J.profileWords({ profile: ['graphiste', 'motion'], job: 'Graphiste miniatures', tags: ['Branding', 'Motion', '3D'] });
res.push(time('Emploi : dédoublonnage + classement de 5 000 offres', () => J.dedupe(jobs).map(j => J.score(j, words)).length, 5));
// 4. Palette de couleurs d'une image 1 mégapixel (Outils).
const T = ctxWith(['js/toolbox.js']).Toolbox;
const px = new Uint8ClampedArray(1000 * 1000 * 4); for (let i = 0; i < px.length; i += 4) { px[i] = (i / 4) % 256; px[i + 1] = (i / 1024) % 256; px[i + 2] = 128; px[i + 3] = 255; }
res.push(time('Palette : image 1 000 × 1 000 px', () => T.calc.palette(px, 6).length, 5));
console.log(JSON.stringify({ node: process.version, results: res.map(({ label, medianMs, minMs, out }) => ({ label, medianMs, minMs, processed: out })) }, null, 1));
