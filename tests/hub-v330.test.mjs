import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { target, mapJob, pickHimalayas, onRequest } from '../functions/api/jobs.js';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const plain = v => JSON.parse(JSON.stringify(v));
function storage() { const m = new Map(); return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; }
function loadJobs(extra) {
  const ctx = { window: null, document: { getElementById: () => null }, location: { hostname: 'n7t0-of.github.io', origin: 'https://n7t0-of.github.io' }, localStorage: storage(), setTimeout: () => 0,
    Date, Math, String, Number, Map, Set, Array, Object, JSON, Promise, URL, RegExp, encodeURIComponent, decodeURIComponent, ...(extra || {}) };
  ctx.window = ctx; vm.createContext(ctx);
  vm.runInContext(read('js/jobs.js'), ctx);
  return ctx;
}

test('jobs: every source is normalised, credited and linked back; duplicates across boards removed', () => {
  const J = loadJobs().HubJobs;
  const h = J.normalize('himalayas', { title: 'Graphic Designer', companyName: 'Acme', applicationLink: 'https://himalayas.app/companies/acme/jobs/graphic-designer', pubDate: 1795870810, categories: ['Graphic-Designer'], excerpt: 'Brand and print design', minSalary: 40, maxSalary: 60, currency: 'USD', salaryPeriod: 'hourly' });
  assert.equal(h.source, 'himalayas'); assert.equal(h.url, 'https://himalayas.app/companies/acme/jobs/graphic-designer'); assert.deepEqual(plain(h.tags), ['Graphic Designer']); assert.match(h.salary, /40–60 USD\/h/);
  const r = J.normalize('remoteok', { position: 'Graphic Designer', company: 'ACME', url: 'https://remoteOK.com/remote-jobs/x', epoch: 1795737603, tags: ['design'], location: 'Worldwide' });
  assert.equal(r.remote, true);
  const a = J.normalize('arbeitnow', { title: 'Designer (m/w/d)', company_name: 'GmbH', url: 'https://www.arbeitnow.com/jobs/companies/x', remote: false, tags: [], created_at: 1795891219 });
  assert.equal(a.remote, false, 'Arbeitnow says when a job is not remote');
  assert.equal(J.normalize('remoteok', { position: 'X', url: 'javascript:alert(1)' }), null, 'no unsafe link');
  assert.equal(J.normalize('unknown', {}), null);
  assert.equal(J.dedupe([h, r, a]).length, 2, 'same title + company on two boards = one offer');
});

test('jobs: ranking by profile, language detection, matching projects, filtered portfolio tag, message', () => {
  const J = loadJobs().HubJobs;
  const words = J.profileWords({ profile: ['graphiste'], job: 'Graphiste miniatures YouTube', tags: ['Branding', 'Motion'] });
  assert.ok(words.includes('graphic') && words.includes('branding') && words.includes('miniatures'));
  const good = { title: 'Graphic Designer — Branding', tags: ['design'], excerpt: 'logo and brand identity' };
  const bad = { title: 'Senior Java Engineer', tags: ['backend'], excerpt: 'microservices' };
  assert.ok(J.score(good, words) > J.score(bad, words)); assert.equal(J.score(bad, []), 0);
  assert.equal(J.langOf('Nous recherchons un graphiste pour notre équipe, vous serez en charge des visuels'), 'fr');
  assert.equal(J.langOf('We are looking for a designer to join our team and you will own the brand'), 'en');
  const projects = [{ id: 1, title: 'Recettes', tags: ['food'] }, { id: 2, title: 'Identité Nova', tags: ['branding', 'logo'] }, { id: 3, title: 'Reel', tags: ['motion'] }];
  assert.equal(J.pickProjects(good, projects, 1)[0].id, 2, 'the closest project comes first');
  assert.equal(J.bestTag(good, ['Motion', 'Branding']), 'Branding');
  assert.equal(J.bestTag(bad, ['Motion']), '');
  const m = J.compose({ title: 'Graphic Designer', company: 'Acme', excerpt: 'we are hiring', tags: [] }, { lang: 'en', name: 'Souanpt', job: 'graphic designer', email: 'hi@example.com', projects: [{ title: 'Identité Nova', link: 'https://site.test/projets/nova/' }], portfolio: 'https://site.test/#tag=branding' });
  assert.equal(m.subject, 'Application — Graphic Designer · Souanpt');
  assert.match(m.body, /at Acme/); assert.match(m.body, /• Identité Nova — https:\/\/site\.test\/projets\/nova\//); assert.match(m.body, /https:\/\/site\.test\/#tag=branding/); assert.match(m.body, /hi@example\.com$/);
  const fr = J.compose({ title: 'Graphiste', company: '', excerpt: '', tags: [] }, { lang: 'fr', name: 'S', template: { fr: { subject: 'Pour {poste}' } } });
  assert.equal(fr.subject, 'Pour Graphiste', 'the saved template wins');
  const now = Date.now(), D = 86400000;
  const due = J.followUps([{ id: 'a', status: 'sent', sentAt: now - 8 * D }, { id: 'b', status: 'sent', sentAt: now - 2 * D }, { id: 'c', status: 'sent', sentAt: now - 9 * D, followedAt: now - D }, { id: 'd', status: 'interview', sentAt: now - 30 * D }], now);
  assert.deepEqual(plain(due.map(x => x.id)), ['a'], 'follow-up 7 days after sending, then weekly');
  const src = read('js/jobs.js');
  assert.match(src, /via \$\{esc\(SOURCES\[j\.source\]\.label\)\} ↗/, 'each offer credits its source and links back');
  assert.doesNotMatch(src, /location\.href = 'mailto:[^']*' \+ [^;]*;\s*\w+\.status = 'sent'/, 'never marked sent automatically');
});

test('relay /api/jobs: Remotive and Himalayas only, filtered params, attribution kept, 6 h cache', async () => {
  const p = q => new URLSearchParams(q);
  assert.equal(target(p('search=graphic designer')), 'https://remotive.com/api/remote-jobs?search=graphic+designer&limit=60');
  assert.equal(target(p('src=himalayas&search=motion designer')), 'https://himalayas.app/jobs/api/search?q=motion%20designer');
  assert.equal(target(p('src=evil&search=x')), null); assert.equal(target(p('search=<script>')), null); assert.equal(target(p('category=../../x')), null); assert.equal(target(p('src=himalayas')), null);
  assert.equal(mapJob({ url: 'https://evil.test/x', title: 'x' }), null);
  assert.equal(mapJob({ url: 'https://remotive.com/remote-jobs/design/x', title: '<b>Designer</b>', company_name: 'A', tags: ['ui'] }).title, 'Designer');
  assert.equal(pickHimalayas({ applicationLink: 'https://evil.test/x' }), null);
  const realFetch = globalThis.fetch; const seen = [];
  globalThis.fetch = async (url, init) => { seen.push({ url, ua: init.headers['user-agent'] }); return new Response(JSON.stringify({ jobs: [{ url: 'https://remotive.com/remote-jobs/design/1', title: 'Designer', company_name: 'A' }] }), { status: 200 }); };
  try {
    const req = (q, origin) => new Request('https://souanptjub.pages.dev/api/jobs?' + q, { headers: origin ? { origin } : {} });
    let r = await onRequest({ request: req('search=designer', 'https://n7t0-of.github.io'), env: {} });
    assert.equal(r.status, 200); assert.equal(r.headers.get('cache-control'), 'public, max-age=21600');
    const d = await r.json(); assert.equal(d.source, 'Remotive'); assert.equal(d.jobs[0].url, 'https://remotive.com/remote-jobs/design/1');
    assert.doesNotMatch(seen[0].ua, /Mozilla|Chrome|Safari/);
    r = await onRequest({ request: req('search=designer', 'https://evil.test'), env: {} }); assert.equal(r.status, 403);
    r = await onRequest({ request: req('src=nope&search=x', 'https://n7t0-of.github.io'), env: {} }); assert.equal(r.status, 400);
    assert.equal(seen.length, 1);
  } finally { globalThis.fetch = realFetch; }
});

test('pay per mission: planned, cashed, remaining, real hourly rate, profitable or not', () => {
  const ctx = { window: null, localStorage: storage(), setInterval: () => 0, document: { getElementById: () => null }, Date, Math, Number, String, JSON, Object };
  ctx.window = ctx; vm.createContext(ctx); vm.runInContext(read('js/mission-pay.js'), ctx);
  const { compute, minutesOf } = ctx.MissionPay, now = Date.now();
  const f = compute({ mode: 'forfait', rate: 40, minutes: 600 }, { mission: 500, paid: 300 }, now);
  assert.deepEqual(plain({ planned: f.planned, due: f.due, real: f.real, ok: f.ok }), { planned: 500, due: 200, real: 30, ok: false }, '300 € cashed for 10 h = 30 €/h, under the 40 €/h target');
  const h = compute({ mode: 'heure', rate: 50, minutes: 90 }, { paid: 0 }, now);
  assert.equal(h.planned, 75); assert.equal(h.real, 50); assert.equal(h.ok, true);
  const j = compute({ mode: 'jour', rate: 350, minutes: 14 * 60 }, { paid: 700 }, now);
  assert.equal(j.planned, 700); assert.equal(j.due, 0);
  assert.equal(minutesOf({ minutes: 30, running: now - 15 * 60000 }, now), 45, 'running timer counted');
  assert.match(read('js/client-workspace.js'), /MissionPay\.section\(w, d\)/, 'shown in every client folder');
  assert.match(read('js/hub-data.js'), /key: 'missionpay', ls: 'hub_mission_pay'/);
});

test('get paid: invoices carry a pay-online link + QR code, PayPal.me gets the amount, reminders include it', () => {
  const src = read('js/business.js');
  const chunk = src.slice(src.indexOf('    payLink(inv) {'), src.indexOf('    print(id, win) {'));
  const ctx = { cfg: {}, URL, Math, Number, String };
  vm.createContext(ctx);
  vm.runInContext('var SiteConfig={get:()=>cfg};var B={' + chunk + '};this.B=B;', ctx);
  ctx.cfg = { paypalLink: 'https://paypal.me/souanpt' };
  assert.deepEqual(plain(ctx.B.payLink({ price: 120.5 })), { url: 'https://paypal.me/souanpt/120.5EUR', label: 'PayPal' });
  ctx.cfg = { paypalLink: 'https://paypal.me/souanpt', stripeLink: 'https://buy.stripe.com/abc' };
  assert.equal(ctx.B.payLink({ price: 10 }).url, 'https://buy.stripe.com/abc', 'Stripe first');
  ctx.cfg = { stripeLink: 'http://insecure.test' }; assert.equal(ctx.B.payLink({ price: 10 }), null);
  assert.match(src, /<h3>Payer en ligne<\/h3>/); assert.match(src, /q\.addData\(pay\.url\)/, 'QR code of the pay link');
  assert.match(src, /'\\nPayer en ligne : ' \+ this\.payLink\(inv\)\.url/);
});

test('ecosystem: Sankai Life gateway (Android repo untouched), sharing the hub, Emploi page wired everywhere', () => {
  const app = read('app.html');
  assert.match(app, /settingsTab\('sankai',this\)">📱 Sankai Life/); assert.match(app, /async function settingsRenderSankai\(\)/);
  assert.match(app, /'\/repos\/' \+ repo \+ '\/releases\/latest'/, 'latest version read with the owner\'s GitHub session, read-only');
  assert.match(app, /function settingsShareHub\(native\)/);
  assert.match(app, /data-page="jobs" onclick="showPage\('jobs'\)"/); assert.match(app, /<div class="page" id="page-jobs">/);
  // 3.31 : Emploi est chargé à la demande (js/lazy.js), plus au démarrage.
  assert.doesNotMatch(app, /<script src="js\/jobs\.js"><\/script>/); assert.match(app, /<script src="js\/lazy\.js"><\/script>/);
  assert.match(read('js/lazy.js'), /jobs: 'js\/jobs\.js'/);
  assert.match(read('js/ui.js'), /if \(id === 'jobs'\) \(window\.HubLazy \? HubLazy\.need\('jobs'\) : Promise\.resolve\(\)\)\.then\(\(\) => window\.HubJobs && HubJobs\.render\(\)\)/);
  assert.match(read('js/shortcuts.js'), /j: \['jobs', 'Emploi'\]/);
  assert.match(read('js/hub-data.js'), /key: 'jobs', ls: 'hub_jobs'/);
  assert.match(read('js/core.js'), /\/\^#tag=\(\[\^&\]\+\)\/\.exec\(location\.hash/, 'published sites open already filtered with #tag=');
});
