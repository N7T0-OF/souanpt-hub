// Audit de fiabilité (3.31.2) : sécurité, finances, compatibilité, parcours complets.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const plain = v => JSON.parse(JSON.stringify(v));
const DAY = 86400000;
function storage(init) { const m = new Map(Object.entries(init || {}).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)])); return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), keys: () => [...m.keys()], _m: m }; }
function loadCore(ls) {
  const context = { console, setTimeout, localStorage: ls || storage(), sessionStorage: storage(), window: {}, document: {}, showToast: () => {} };
  vm.createContext(context);
  vm.runInContext(read('js/core.js') + ';globalThis.exported={GH,Auth,SiteConfig,generateSite,connectGitHubSafe};', context);
  return { ...context.exported, context };
}
function hub(data) {
  const ls = storage(data);
  const ctx = { window: null, document: { getElementById: () => null, querySelector: () => null }, localStorage: ls, setInterval: () => 0, setTimeout: () => 0, showToast: () => {}, confirm: () => true, prompt: () => '',
    Date, Math, Number, String, JSON, Object, Array, Map, Set, Promise, URL, RegExp, Blob: class {}, crypto: { randomUUID: () => 'u' + Math.random().toString(36).slice(2, 12) } };
  ctx.window = ctx; vm.createContext(ctx);
  for (const f of ['js/business.js', 'js/mission-pay.js', 'js/finance.js']) vm.runInContext(read(f), ctx);
  return ctx;
}

/* ═════ 1. Sécurité ═════ */

test('token login: only ever handed to the relay (HttpOnly cookie); relay down or cookie blocked → refused, nothing kept in the browser', async () => {
  const run = async ({ available = true, importUser = { login: 'moi' }, statusUser = { login: 'moi' }, importStatus = 200 } = {}) => {
    const ls = storage();
    const { connectGitHubSafe, context } = loadCore(ls);
    const calls = [];
    context.GhSession = {
      available, base: 'https://relay.test', probe: async () => {},
      _post: async (op, body) => { calls.push(op + ':' + (body.token ? 'token' : '')); if (importStatus !== 200) { const e = new Error('x'); e.status = importStatus; throw e; } return { user: importUser }; },
      logout: async () => { calls.push('logout'); },
    };
    context.fetch = async () => ({ ok: true, json: async () => ({ relay: true, user: statusUser }) });
    context.connectGitHubRelay = async u => { calls.push('relay-session'); return u; };
    context.URL = URL;
    let res, err; try { res = await connectGitHubSafe('ghp_secret'); } catch (e) { err = e.message; }
    return { mode: res && res.mode, calls, err, leaked: JSON.stringify(Object.fromEntries(ls._m || [])).includes('ghp_secret') };
  };
  const ok = await run();
  assert.deepEqual(plain({ mode: ok.mode, calls: ok.calls }), { mode: 'relay', calls: ['import:token', 'relay-session'] }, 'token leaves the browser');
  const blocked = await run({ statusUser: null });
  assert.deepEqual(plain(blocked.calls), ['import:token', 'logout'], 'cookie blocked → useless cookie closed, no local fallback');
  assert.match(blocked.err, /bloque le cookie du relais \(relay\.test\) : le token n’est pas gardé ici/);
  const down = await run({ available: false });
  assert.deepEqual(plain(down.calls), [], 'relay down → the token is not even sent');
  assert.match(down.err, /Relais GitHub injoignable : le token n’est jamais gardé dans ce navigateur/);
  assert.equal((await run({ importStatus: 401 })).err, 'Token invalide (401)', 'an invalid token is refused, not stored');
  for (const r of [ok, blocked, down]) assert.equal(r.leaked, false, 'the pasted token never reaches localStorage');
  const core = read('js/core.js');
  assert.doesNotMatch(core, /async function connectGitHub\(/, 'the old “token in localStorage” login path is gone');
  assert.doesNotMatch(core, /Auth\.set\(t,/, 'no pasted token is written by the login code');
  assert.doesNotMatch(read('app.html') + read('js/ui.js'), /token gardé dans ce navigateur/, 'no UI message offers the old mode');
});

test('an old token session is moved to the relay at startup; a browser that blocks the cookie loses the token, a relay outage changes nothing', async () => {
  const load = ({ statusOk = true, statusUser = null, statusThrows = false, migrate } = {}) => {
    let cleared = 0, session = null;
    const ctx = { console, window: {}, setTimeout, showToast: () => {},
      Auth: { isRelay: () => false, token: () => 'ghp_old', ok: () => true, clear: () => { cleared++; }, setSession: u => { session = u; } },
      fetch: async (url, opts) => {
        if (/op=import/.test(url)) return { ok: true, json: async () => ({ user: { login: 'moi' } }) };
        if (/op=status/.test(url)) { if (statusThrows) throw new Error('offline'); return { ok: statusOk, json: async () => ({ relay: true, user: statusUser }) }; }
        return { ok: true, json: async () => ({}) };
      } };
    vm.createContext(ctx);
    vm.runInContext(read('js/gh-auth.js') + ';globalThis.G = GhSession;', ctx);
    ctx.G.available = true; ctx.G.base = 'https://relay.test';
    if (migrate) ctx.G.migrate = migrate;
    return { G: ctx.G, state: () => ({ cleared, session }) };
  };
  let t = load({ statusUser: { login: 'moi' } });
  assert.equal(await t.G.autoSecure(), 'relay'); assert.equal(t.state().session.login, 'moi', 'token replaced by a relay session');
  t = load({ statusUser: null });
  assert.equal(await t.G.autoSecure(), 'cleared', 'the relay answered without our cookie: blocked browser');
  assert.equal(t.state().cleared, 1, 'token removed (local data untouched: only the auth key is cleared)');
  t = load({ statusThrows: true });
  assert.equal(await t.G.autoSecure(), null, 'relay unreachable: transient, try again next start');
  assert.equal(t.state().cleared, 0);
  t = load({ statusOk: false });
  assert.equal(await t.G.autoSecure(), null, 'relay error: transient'); assert.equal(t.state().cleared, 0);
  assert.match(read('js/gh-auth.js'), /GhSession\.probe\(\)\)\.then\(\(\) => GhSession\.autoSecure\(\)\)/, 'runs at every start');
  assert.match(read('js/core.js'), /clear\(\) \{\s*const relay = this\.isRelay\(\);\s*localStorage\.removeItem\(this\._K\);/, 'Auth.clear only removes the auth key');
});

test('logout clears the stored token, the relay address and the relay cookie', () => {
  const core = read('js/core.js');
  assert.match(core, /clear\(\) \{\s*const relay = this\.isRelay\(\);\s*localStorage\.removeItem\(this\._K\);\s*try \{ localStorage\.removeItem\('souanpt_relay_base'\); \} catch \{\}\s*if \(relay && typeof GhSession !== 'undefined'\) \{ try \{ GhSession\.logout\(\); \} catch \{\} \}/);
  assert.match(read('functions/api/auth.js'), /if \(op === 'logout'\)  return new Response\('\{\}', \{/);
});

test('OAuth / redirects: device flow only, no redirect built from a parameter; the only redirects stay on our site or the creator’s own address', () => {
  const auth = read('functions/api/auth.js');
  assert.doesNotMatch(auth, /Response\.redirect|redirect_uri|[?&](next|return|returnTo|redirect)=/i, 'no OAuth redirect parameter to hijack');
  assert.match(auth, /if \(op === 'device'\) return await deviceOp/);
  assert.match(read('functions/c/[token].js'), /Response\.redirect\(new URL\('\/portal\.html\?id=' \+ encodeURIComponent\(token\), ctx\.request\.url\)/, 'same-site redirect, token validated before');
  assert.match(read('functions/c/[token].js'), /if \(!\/\^\[A-Za-z0-9_-\]\{4,64\}\$\/\.test\(token\)\)/);
});

test('private backups: never written to a repository that is public, and checked only when something must be written', async () => {
  const { GH, context } = loadCore();
  let visibility = false; const writes = [];
  GH.api = async (_t, path, opts = {}) => {
    if (opts.method) { writes.push(path); return {}; }
    if (/\/repos\/[^/]+\/[^/]+$/.test(path)) return { private: visibility };
    const e = new Error('missing'); e.status = 404; throw e;
  };
  await assert.rejects(GH.ensurePrivate('t', 'moi', 'moi-hub-data'), /est public/, 'public repo refused');
  assert.equal(writes.length, 0);
  visibility = true;
  assert.equal(await GH.ensurePrivate('t', 'moi', 'moi-hub-data'), true);
  const core = read('js/core.js');
  assert.ok(core.indexOf("3.31.2 : vérifié juste avant d'écrire") > core.indexOf('return { pushed: 0, deleted: 0, skipped: true };'), 'nothing to write → no extra request');
  assert.match(core, /if \(isPriv\) await GH\.ensurePrivate\(token, owner, repo\);/, 'private files too');
  assert.equal((read('js/hub-images.js').match(/await GH\.ensurePrivate\(token, login, repo\);/g) || []).length, 2, 'cover images too');
  void context;
});

test('financial data never reaches the published site unless explicitly chosen', () => {
  const ls = storage({ hub_invoices: [{ id: 'i1', name: 'FACTURE-SECRETE', client: 'Client Privé SA', price: 4321, status: 'paid', paidAt: Date.now(), createdAt: Date.now() }],
    hub_expenses: [{ id: 'e1', label: 'DEPENSE-SECRETE', amount: 99, date: Date.now() }], hub_finance: { projects: [], terms: {}, incomes: [{ id: 'x', label: 'REVENU-SECRET', amount: 77 }], seeded: {} } });
  const { SiteConfig, generateSite } = loadCore(ls);
  const html = generateSite({ ...SiteConfig.defaults(), layoutStyle: 'float' }, [{ id: 'p1', title: 'Projet', tags: [] }], []);
  for (const s of ['FACTURE-SECRETE', 'Client Privé SA', '4321', 'DEPENSE-SECRETE', 'REVENU-SECRET']) assert.ok(!html.includes(s), s + ' not published');
  assert.match(read('js/canvas.js'), /if \(id === 'revenue' && !confirm\('« CA encaissé » sera VISIBLE PUBLIQUEMENT/, 'publishing revenue is an explicit, confirmed choice');
  const list = read('js/hub-data.js');
  for (const k of ['business', 'expenses', 'jobs', 'missionpay', 'finance']) assert.match(list, new RegExp(`key: '${k}',[^\\n]*sync: null`), k + ': private GitHub backup only');
});

/* ═════ 2. Finances ═════ */

test('“still to collect today” vs “at the end of the period” vs “received in the period”', () => {
  const oct = new Date(2026, 9, 10).getTime(), nov = new Date(2026, 10, 5).getTime();
  const H = hub({ hub_invoices: [{ id: 'i1', name: 'Site', client: 'A', price: 900, status: 'acompte', createdAt: oct, payments: [{ id: 'p1', amount: 300, date: oct + DAY, method: 'Virement' }, { id: 'p2', amount: 600, date: nov, method: 'Virement' }] }] });
  const octT = H.HubFinance.overview({ year: '2026', month: '10' }).totals;
  assert.equal(octT.received, 300, 'only October money in October');
  assert.equal(octT.pending, 0, 'today the invoice is fully paid');
  assert.equal(octT.pendingAtEnd, 600, 'on 31 October, 600 € were still due — and this stays true later');
  const novT = H.HubFinance.overview({ year: '2026', month: '11' }).totals;
  assert.equal(novT.received, 600); assert.equal(novT.invoiced, 0, 'the invoice belongs to October');
});

test('partial payments: 3 × 150 on a 450 € invoice, paid without payments, partial then paid, removal, cancelled — never counted twice', () => {
  const now = Date.now();
  const H = hub({ hub_invoices: [
    { id: 'a', name: 'Identité', client: 'X', price: 450, status: 'pending', createdAt: now - 10 * DAY },
    { id: 'b', name: 'Logo', client: 'X', price: 200, status: 'paid', paidAt: now - DAY, createdAt: now - 5 * DAY },
    { id: 'c', name: 'Charte', client: 'X', price: 300, status: 'pending', createdAt: now - 3 * DAY },
    { id: 'd', name: 'Annulée', client: 'X', price: 999, status: 'cancelled', createdAt: now - 2 * DAY },
  ] });
  const B = H.Biz, F = H.HubFinance;
  assert.equal(B.addPayment('a', { amount: 150, date: now - 9 * DAY, method: 'Virement' }).rest, 300);
  assert.equal(B.addPayment('a', { amount: 150, date: now - 6 * DAY, method: 'Virement' }).rest, 150, 'same amount on another date = a real instalment');
  assert.equal(B.addPayment('a', { amount: 150, date: now - 6 * DAY, method: 'Virement' }).duplicate, true, 'same day, same amount, seconds later = probable double entry');
  assert.equal(B.addPayment('a', { amount: 150, date: now - 6 * DAY, method: 'Virement', force: true }).rest, 0, 'confirmed by the user → accepted');
  assert.equal(B.addPayment('a', { amount: 1, date: now }), null, 'nothing more than the total');
  assert.equal(B.invoices().find(i => i.id === 'a').status, 'acompte', 'fully received but marked paid only on explicit action');
  assert.equal(B.paidAmount(B.invoices().find(i => i.id === 'b')), 200, 'marked paid without any payment = its total');
  B.addPayment('c', { amount: 100, date: now - DAY, method: 'PayPal' }); B.markPaid('c');
  assert.deepEqual(plain(B.receipts(B.invoices().find(i => i.id === 'c')).map(r => r.amount)), [100, 200], 'partial then paid = the payment + the rest, not the total again');
  const before = B.invoices().find(i => i.id === 'a').payments.length;
  B.removePayment('a', B.invoices().find(i => i.id === 'a').payments[0].id);
  assert.equal(B.invoices().find(i => i.id === 'a').payments.length, before - 1, 'a payment can be removed while the invoice is not paid');
  B.removePayment('c', B.invoices().find(i => i.id === 'c').payments[0].id);
  assert.equal(B.invoices().find(i => i.id === 'c').payments.length, 1, 'locked once the invoice is paid');
  const t = F.totals(F.movements({}));
  const expected = 300 /* a: 2 payments left */ + 200 /* b */ + 300 /* c */;
  assert.equal(t.received, expected, 'Finances');
  assert.equal(B.periodStats({ k: '12m' }, now).income, expected, 'Facturation shows the same amount');
  assert.equal(t.invoiced, 950, 'cancelled invoice neither invoiced nor due');
});

/* ═════ 3. Compatibilité ═════ */

test('old data (before 3.31) gives exactly the same Facturation figures; nothing else is rewritten', () => {
  const y = new Date().getFullYear(), t = new Date(y, 0, 20).getTime();
  const old = { hub_invoices: [{ id: '1', name: 'A', client: 'C', price: 120, status: 'paid', paidAt: t, createdAt: t }, { id: '2', name: 'B', client: 'C', price: 80, status: 'pending', createdAt: t }, { id: '3', name: 'D', client: 'C', price: 50, status: 'cancelled', createdAt: t }],
    hub_expenses: [{ id: 'e', label: 'Adobe', amount: 20, date: t, category: 'Logiciels & abonnements' }], hub_clients: [{ id: 'c', name: 'C' }] };
  const H = hub(old), before = new Map(H.localStorage._m);
  const legacyIncome = old.hub_invoices.filter(i => i.status === 'paid').reduce((n, i) => n + i.price, 0);
  assert.equal(H.Biz.periodStats({ k: 'year' }, t).income, legacyIncome, 'same income as the old formula');
  H.HubFinance.overview({ year: String(y) });
  for (const [k, v] of before) assert.equal(H.localStorage.getItem(k), v, k + ' untouched by the new modules');
  assert.deepEqual(plain(JSON.parse(H.localStorage.getItem('hub_finance')).projects.map(p => p.id)), ['sankai', 'hub'], 'only the new private register is created');
});

/* ═════ 4. Parcours complet ═════ */

test('journey: freelance mission found → client + project → deposit invoice → partial payments → paid → same figures everywhere', () => {
  const now = Date.now();
  const H = hub({});
  // Dossiers clients : implémentation minimale fidèle (ensure/get/all) pour le passage Emploi → Business.
  H.ClientWorkspace = { all: () => JSON.parse(H.localStorage.getItem('hub_workspaces') || '[]'), get(t) { return this.all().find(w => w.token === t) || null; },
    ensure(token, patch) { const l = this.all(); l.unshift({ token, stage: 'request', status: 'active', refs: {}, createdAt: now, ...patch }); H.localStorage.setItem('hub_workspaces', JSON.stringify(l)); return l[0]; }, open() {} };
  H.showPage = () => {}; H.location = { hostname: 'x' }; H.encodeURIComponent = encodeURIComponent; H.decodeURIComponent = decodeURIComponent;
  vm.runInContext(read('js/jobs.js'), H);
  const J = H.HubJobs;
  const offer = J.normalize('himalayas', { title: 'Brand designer (freelance)', companyName: 'Studio Nova', applicationLink: 'https://himalayas.app/companies/nova/jobs/brand', employmentType: 'Contractor' });
  assert.equal(offer.kind, 'mission');
  const app = J.track(offer, true);
  J.toProject(app.id);
  const ws = H.ClientWorkspace.all()[0];
  assert.equal(ws.projectName, 'Brand designer (freelance)'); assert.equal(ws.clientName, 'Studio Nova'); assert.equal(ws.localOnly, true);
  assert.equal(JSON.parse(H.localStorage.getItem('hub_clients'))[0].name, 'Studio Nova');
  assert.equal(JSON.parse(H.localStorage.getItem('hub_jobs')).apps[0].workspace, ws.token, 'the mission keeps its link');
  // Conditions, facture, règlements.
  H.HubFinance.setTerms('ws:' + ws.token, { models: ['deposit'], agreed: '450', deposit: '150' });
  H.localStorage.setItem('hub_invoices', JSON.stringify([{ id: 'f1', name: 'Identité Nova', client: 'Studio Nova', price: 450, status: 'pending', createdAt: now, workspaceId: ws.token }]));
  H.Biz.addPayment('f1', { amount: 150, date: now, method: 'Virement' });
  let s = H.HubFinance.summary('ws:' + ws.token);
  assert.deepEqual(plain({ received: s.received, remaining: s.remaining, pending: s.pending }), { received: 150, remaining: 300, pending: 300 }, 'after the deposit');
  H.Biz.addPayment('f1', { amount: 300, date: now + DAY, method: 'Carte (Stripe)' }); H.Biz.markPaid('f1');
  s = H.HubFinance.summary('ws:' + ws.token);
  assert.deepEqual(plain({ received: s.received, remaining: s.remaining, pending: s.pending }), { received: 450, remaining: 0, pending: 0 }, 'paid in full');
  assert.equal(H.HubFinance.totals(H.HubFinance.movements({})).received, H.Biz.periodStats({ k: '12m' }, now + DAY).income, 'Finances = Facturation');
  // Un emploi salarié reste une candidature.
  const job = J.track(J.normalize('remoteok', { position: 'Graphic Designer', company: 'Corp', url: 'https://remoteok.com/j/1', tags: [], epoch: 1 }), true);
  const nWs = H.ClientWorkspace.all().length; J.toProject(job.id);
  assert.equal(H.ClientWorkspace.all().length, nWs, 'salaried job never converted');
});
