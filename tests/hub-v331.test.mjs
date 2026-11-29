import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const plain = v => JSON.parse(JSON.stringify(v));
function storage(init) { const m = new Map(Object.entries(init || {}).map(([k, v]) => [k, JSON.stringify(v)])); return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), _m: m }; }
const DAY = 86400000;
/** Hub minimal : Biz (business.js) + MissionPay + Finance, sur un stockage en mémoire. */
function hub(data) {
  const ls = storage(data);
  const ctx = { window: null, document: { getElementById: () => null, querySelector: () => null }, localStorage: ls, setInterval: () => 0, setTimeout: () => 0, showToast: () => {},
    Date, Math, Number, String, JSON, Object, Array, Map, Set, Promise, URL, RegExp, Blob: class {}, crypto: { randomUUID: () => 'uuid-' + Math.random().toString(36).slice(2) } };
  ctx.window = ctx; vm.createContext(ctx);
  for (const f of ['js/business.js', 'js/mission-pay.js', 'js/finance.js']) vm.runInContext(read(f), ctx);
  return ctx;
}

test('brief example: visual identity — budget 450, deposit 150 paid, expense 20, 8 h → remaining 300, net 130, 16,25 €/h', () => {
  const now = Date.now();
  const H = hub({
    hub_workspaces: [{ token: 'tok1', projectName: 'Identité visuelle', clientName: 'Entreprise', stage: 'production', status: 'active', refs: {} }],
    hub_invoices: [{ id: 'i1', name: 'Acompte identité', client: 'Entreprise', price: 150, status: 'paid', paidAt: now - DAY, createdAt: now - 2 * DAY, workspaceId: 'tok1' },
      { id: 'i2', name: 'Solde identité', client: 'Entreprise', price: 300, status: 'pending', createdAt: now, workspaceId: 'tok1' }],
    hub_expenses: [{ id: 'e1', label: 'Police', amount: 20, date: now, category: 'Logiciels & abonnements', project: 'ws:tok1' }],
    hub_mission_pay: { tok1: { mode: 'forfait', rate: 30, minutes: 480 } },
  });
  const F = H.HubFinance;
  F.setTerms('ws:tok1', { models: ['deposit'], budget: '450', agreed: '450', deposit: '150' });
  const s = F.summary('ws:tok1');
  assert.deepEqual(plain({ agreed: s.agreed, invoiced: s.invoiced, received: s.received, pending: s.pending, remaining: s.remaining, expenses: s.expenses, netReal: s.netReal, netEstimated: s.netEstimated, hours: s.hours, perHour: s.perHour }),
    { agreed: 450, invoiced: 450, received: 150, pending: 300, remaining: 300, expenses: 20, netReal: 130, netEstimated: 430, hours: 8, perHour: 16.25 });
});

test('cashed ≠ invoiced ≠ estimated: partial payments are typed in, never inferred; paid only on explicit action', () => {
  const now = Date.now();
  const H = hub({ hub_invoices: [{ id: 'i1', name: 'Site', client: 'A', price: 1000, status: 'pending', createdAt: now }] });
  const B = H.Biz, F = H.HubFinance;
  assert.equal(B.paidAmount(B.invoices()[0]), 0);
  assert.equal(B.addPayment('i1', { amount: '1200' }), null, 'never more than what is due');
  assert.equal(B.addPayment('i1', { amount: '-5' }), null);
  assert.deepEqual(plain(B.addPayment('i1', { amount: '400', date: now, method: 'Virement' })), { paid: 400, rest: 600 });
  assert.equal(B.invoices()[0].status, 'acompte', 'partially paid, still not paid');
  B.addPayment('i1', { amount: '600', date: now, method: 'PayPal' });
  assert.equal(B.invoices()[0].status, 'acompte', 'full amount typed in, yet marking it paid stays an explicit user action');
  B.markPaid('i1');
  assert.equal(B.invoices()[0].status, 'paid');
  assert.deepEqual(plain(B.receipts(B.invoices()[0]).map(r => r.amount)), [400, 600], 'no double counting once paid');
  const t = F.totals(F.movements({}));
  assert.equal(t.received, 1000); assert.equal(t.pending, 0);
  F.addIncome({ project: '', category: 'ads', status: 'estimated', amount: '12,40', date: now });
  const t2 = F.totals(F.movements({}));
  assert.equal(t2.received, 1000, 'an estimate never counts as cashed'); assert.equal(t2.estimated, 12.4); assert.equal(t2.netEstimated, 1012.4);
  const src = read('js/business.js');
  assert.doesNotMatch(src, /payLink[^\n]*status\s*=\s*'paid'/, 'opening a payment link never marks an invoice paid');
});

test('three flows stay distinct; own projects (Sankai Life, souanpt.hub) are seeded once; filters and losing projects', () => {
  const now = new Date(2026, 10, 15).getTime();
  const H = hub({ hub_expenses: [{ id: 'e1', label: 'Play Console', amount: 25, date: now, category: 'Publication (stores)', project: 'own:sankai' }, { id: 'e2', label: 'Adobe', amount: 30, date: now, category: 'Logiciels & abonnements' }] });
  const F = H.HubFinance;
  assert.deepEqual(plain(F.projects().map(p => p.key)), ['own:sankai', 'own:hub']);
  F.addIncome({ project: 'own:sankai', category: 'ads', status: 'estimated', amount: '8', date: now });
  F.addIncome({ project: 'own:hub', category: 'donations', status: 'received', amount: '5', fee: '0.25', date: now });
  F.addIncome({ project: 'own:hub', category: 'digital_sales', status: 'received', amount: '20', fee: '1', date: now });
  const o = F.overview({ year: '2026', month: '' });
  assert.equal(o.totals.byFlow.apps.estimated, 8); assert.equal(o.totals.byFlow.support.received, 5); assert.equal(o.totals.byFlow.products.received, 20);
  assert.equal(o.totals.fees, 1.25, 'platform fees counted apart');
  const sankai = o.projects.find(r => r.key === 'own:sankai');
  assert.equal(sankai.losing, true, 'Sankai Life costs 25 € and has only estimated income → flagged');
  assert.ok(o.projects.find(r => r.key === '_general'), 'expenses without project = general costs');
  assert.equal(F.overview({ year: '2025' }).count, 0, 'year filter');
  assert.equal(F.movements({ project: 'own:hub' }).length, 2, 'project filter');
  assert.equal(F.movements({ flow: 'apps' }).length, 2, 'source filter (income + its expense)');
  F.setTerms('own:hub', {}); H.HubFinance.updateProject('hub', { models: ['donations'] });
  assert.equal(F.movements({ model: 'donations' }).every(m => m.project === 'own:hub'), true, 'model filter');
  const st = F.load(); st.projects = st.projects.filter(p => p.id !== 'sankai'); H.localStorage.setItem('hub_finance', JSON.stringify(st));
  assert.ok(!F.projects().some(p => p.key === 'own:sankai'), 'a deleted seeded project is never recreated');
});

test('CSV import: AdMob-like export (estimated), duplicates skipped, unsafe cells neutralised on export', () => {
  const H = hub({}), F = H.HubFinance;
  const csv = '﻿Date,Ad unit,Estimated earnings (EUR),Impressions\n2026-11-01,Récompense,"1,20",340\n2026-11-02,Récompense,0.95,300\n2026-11-03,Récompense,,0\nbad,,x,\n';
  const p = F.parseCSV(csv);
  assert.deepEqual(plain(p.header), ['Date', 'Ad unit', 'Estimated earnings (EUR)', 'Impressions']);
  const g = F.guessColumns(p.header);
  assert.equal(g.date, 0); assert.equal(g.amount, 2); assert.equal(g.label, 1);
  const r1 = F.importRows(p, { ...g, fee: -1 }, { project: 'own:sankai', category: 'ads', flow: 'apps', status: 'estimated', source: 'admob' });
  assert.deepEqual(plain(r1), { added: 2, skipped: 0, invalid: 2 });
  assert.deepEqual(plain(F.importRows(p, { ...g, fee: -1 }, { project: 'own:sankai', category: 'ads', flow: 'apps', status: 'estimated', source: 'admob' })), { added: 0, skipped: 2, invalid: 2 }, 're-importing the same file adds nothing');
  assert.equal(F.load().incomes.every(i => i.status === 'estimated' && i.source === 'csv:admob'), true, 'imported AdMob figures stay flagged as estimates');
  assert.equal(F.parseCSV('a;b\n"x;y";"he said ""hi"""\n').rows[0][1], 'he said "hi"');
  assert.equal(F.csvCell('=HYPERLINK("http://evil")'), `"'=HYPERLINK(""http://evil"")"`);
  assert.equal(F.csvCell('-12,5'), '"-12,5"', 'negative numbers stay numbers');
  assert.equal(H.Biz.csvCell('@SUM(A1)'), `"'@SUM(A1)"`);
  assert.match(F.exportCSV({}), /^﻿"Date";"Projet"/);
});

test('jobs: salaried vs freelance; only a freelance mission can become a client project (with confirmation)', () => {
  const ctx = { window: null, document: { getElementById: () => null }, location: { hostname: 'x' }, localStorage: storage(), setTimeout: () => 0, Date, Math, String, Number, Map, Set, Array, Object, JSON, Promise, URL, RegExp, encodeURIComponent, decodeURIComponent };
  ctx.window = ctx; vm.createContext(ctx); vm.runInContext(read('js/jobs.js'), ctx);
  const J = ctx.HubJobs;
  assert.equal(J.kindOf({ type: 'Contractor', title: 'Motion designer' }), 'mission');
  assert.equal(J.kindOf({ type: '', title: 'Graphiste freelance — miniatures' }), 'mission');
  assert.equal(J.kindOf({ type: 'Full Time', title: 'Graphic Designer' }), 'job');
  assert.equal(J.kindOf({ type: '', title: 'Alternance — Designer graphique' }), 'job');
  assert.equal(J.normalize('himalayas', { title: 'Brand designer', companyName: 'A', applicationLink: 'https://himalayas.app/x', employmentType: 'Contractor' }).kind, 'mission');
  const src = read('js/jobs.js');
  assert.match(src, /if \(!a \|\| a\.kind !== 'mission' \|\| !window\.ClientWorkspace\) return;/, 'a salaried application is never converted');
  assert.match(src, /if \(!confirm\('Créer le projet « '/, 'explicit confirmation before creating client and project');
  assert.match(src, /ClientWorkspace\.ensure\(token, \{[^}]*localOnly: true \}\)/, 'the project is private (no public link)');
});

test('wiring: Finances page, client folder section, lazy Emploi, Firebase SDK only when enabled', () => {
  const app = read('app.html');
  assert.match(app, /data-page="finances" onclick="showPage\('finances'\)"/); assert.match(app, /<div class="page" id="page-finances">/); assert.match(read('js/lazy.js'), /finance: 'js\/finance\.js'/, 'Finances loaded on demand (3.31.3)');
  assert.doesNotMatch(app, /^<script src="https:\/\/www\.gstatic\.com\/firebasejs/m, 'no static Firebase SDK tag any more');
  assert.match(app, /if \(!c \|\| c\.disabled \|\| !c\.apiKey \|\| String\(c\.apiKey\)\.indexOf\('TON_'\) === 0\) return;/);
  assert.ok(app.indexOf('firebase/firebase-config.js') < app.indexOf('firebasejs/10.12.2'), 'config read before deciding');
  assert.match(read('js/client-workspace.js'), /HubFinance\.section\(w\)/);
  assert.match(read('js/hub-data.js'), /key: 'finance', ls: 'hub_finance'/);
  assert.match(read('js/shortcuts.js'), /r: \['finances', 'Finances'\]/);
  const fin = read('js/finance.js');
  assert.match(fin, /GH\.api\(Auth\.token\(\), '\/repos\/' \+ repo \+ '\/releases\?per_page=6'\)/, 'Sankai versions read-only');
  assert.doesNotMatch(fin, /method:\s*'(POST|PUT|PATCH|DELETE)'/, 'the Sankai gateway never writes to the Android repo');
  assert.match(fin, /'intent:\/\/#Intent;package=com\.sankailife;S\.browser_fallback_url=' \+ encodeURIComponent\('https:\/\/github\.com\/' \+ SANKAI_REPO \+ '\/releases\/latest'\) \+ ';end'/, 'standard Android launch link (no invented deep link), GitHub download page if the app is missing');
  assert.match(fin, /\/Android\/i\.test\(navigator\.userAgent\)/, 'button shown on Android only');
});
