/* ══════════════════════════════════════════════════════════════
   FINANCES (v3.31) — combien chaque projet rapporte et coûte.
   UNE source de vérité par donnée, rien n'est dupliqué :
     • projets clients      → hub_workspaces (dossiers, ClientWorkspace)
     • projets propres       → hub_finance.projects (applis, produits, Sankai
                                Life, souanpt.hub…) — jamais des clients
     • factures, règlements  → hub_invoices (Biz) ; « encaissé » = facture
                                marquée payée ou règlements saisis (jamais un
                                lien de paiement ouvert)
     • dépenses              → hub_expenses (Biz), champ `project` facultatif
     • temps passé           → hub_mission_pay (MissionPay)
     • autres revenus        → hub_finance.incomes (ventes, publicité, dons…)
                                avec un statut : encaissé / estimé / prévu
     • conditions financières→ hub_finance.terms[clé du projet]
   Clé de projet : « ws:<jeton> » (dossier client) ou « own:<id> ».
   Trois flux distincts, une vue d'ensemble : clients · créations & produits
   · applications (+ soutien). Encaissé, en attente et estimé ne sont JAMAIS
   additionnés ensemble. Tout reste privé (sauvegarde GitHub privée).
══════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  const KEY = 'hub_finance';
  const DAY = 86400000;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
  const eur = n => { const v = r2(n); return v.toLocaleString('fr-FR', { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 }) + ' €'; };
  const num = v => r2(Number(String(v == null ? '' : v).replace(/\s| /g, '').replace(/[€$£]/g, '').replace(',', '.')) || 0);
  const toast = (m, c, d) => { try { showToast(m, c, d); } catch {} };
  const uid = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const readJSON = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v == null ? d : v; } catch { return d; } };

  const FLOWS = { client: ['Clients', '💼'], products: ['Créations & produits', '🛍'], apps: ['Applications', '📱'], support: ['Soutien', '💖'] };
  /* Modèles de rémunération : [id, libellé, flux par défaut]. */
  const MODELS = [
    ['fixed', 'Tarif fixe', 'client'], ['hourly', 'À l’heure', 'client'], ['daily', 'Journalier', 'client'], ['milestones', 'Par étapes', 'client'],
    ['deposit', 'Acompte + solde', 'client'], ['commission', 'Commission', 'client'], ['sales_pct', '% sur les ventes', 'products'], ['royalties', 'Redevances', 'products'],
    ['digital_sales', 'Ventes numériques', 'products'], ['ads', 'Publicité', 'apps'], ['iap', 'Achats intégrés', 'apps'], ['subscriptions', 'Abonnements', 'apps'], ['donations', 'Dons & soutien', 'support'],
  ];
  const MODEL = Object.fromEntries(MODELS.map(m => [m[0], m]));
  const STATUS = { received: 'Encaissé', estimated: 'Estimé', planned: 'Prévu' };
  const KINDS = { app: 'Application', product: 'Produit / créations', service: 'Offre / service', personal: 'Projet personnel' };
  const PSTATES = { idea: 'Idée', active: 'En cours', paused: 'En pause', live: 'Publié', done: 'Terminé' };
  const SANKAI_REPO = 'N7T0-OF/sankai-life';
  /* Lien « intent » Android (mécanisme standard de Chrome, pas un lien profond propre à l'app) :
     application installée → elle s'ouvre (écran d'accueil) ; absente → page de téléchargement
     GitHub (S.browser_fallback_url) au lieu d'une fiche Play Store qui n'existe pas encore.
     Ailleurs qu'Android, ce lien ne fait rien : le bouton n'est donc affiché que sur Android. */
  const SANKAI_INTENT = 'intent://#Intent;package=com.sankailife;S.browser_fallback_url=' + encodeURIComponent('https://github.com/' + SANKAI_REPO + '/releases/latest') + ';end';
  const SANKAI_INTENT_OK = () => { try { return /Android/i.test(navigator.userAgent); } catch { return false; } };

  /* ── stockage ── */
  function load() {
    const v = readJSON(KEY, {}) || {};
    return { projects: Array.isArray(v.projects) ? v.projects : [], terms: v.terms && typeof v.terms === 'object' ? v.terms : {}, incomes: Array.isArray(v.incomes) ? v.incomes : [], seeded: v.seeded || {} };
  }
  function save(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); return true; } catch { toast('Stockage plein — non enregistré', '#c0392b', 3000); return false; } }
  /** Projets propres connus, créés une seule fois (jamais recréés si supprimés). */
  function seed(s) {
    let changed = false;
    if (!s.seeded.sankai) { s.projects.push({ id: 'sankai', name: 'Sankai Life', kind: 'app', status: 'active', models: ['ads'], budget: 0, links: { repo: 'https://github.com/' + SANKAI_REPO }, sheet: {}, createdAt: Date.now() }); s.seeded.sankai = true; changed = true; }
    if (!s.seeded.hub) { s.projects.push({ id: 'hub', name: 'souanpt.hub', kind: 'service', status: 'live', models: ['donations'], budget: 0, links: { site: 'https://souanptjub.pages.dev/' }, sheet: {}, createdAt: Date.now() }); s.seeded.hub = true; changed = true; }
    if (changed) save(s);
    return s;
  }
  const state = () => seed(load());

  /* ── sources externes au module (lues, jamais recopiées) ── */
  const invoices = () => (window.Biz ? Biz.invoices() : readJSON('hub_invoices', [])).filter(i => i && i.status !== 'cancelled' && !i.draft);
  const expenses = () => (window.Biz ? Biz.expenses() : (readJSON('hub_expenses', []) || []).filter(x => x && Number(x.amount) > 0));
  const workspaces = () => (window.ClientWorkspace ? ClientWorkspace.all() : readJSON('hub_workspaces', [])).filter(w => w && w.token && w.status !== 'trashed');
  const minutes = key => { try { const m = (readJSON('hub_mission_pay', {}) || {})[key.startsWith('ws:') ? key.slice(3) : key]; return m && window.MissionPay ? MissionPay.minutesOf(m, Date.now()) : Math.round(Number(m && m.minutes) || 0); } catch { return 0; } };
  /** Règlements datés d'une facture : saisis un par un, sinon le total à la date de paiement. */
  function receipts(inv) {
    if (window.Biz && Biz.receipts) return Biz.receipts(inv);   // une seule règle, partagée avec Facturation
    const list = (Array.isArray(inv.payments) ? inv.payments : []).filter(p => Number(p.amount) > 0).map(p => ({ date: Number(p.date) || Number(inv.createdAt) || 0, amount: r2(p.amount), method: p.method || '' }));
    if (inv.status === 'paid') {
      const got = list.reduce((n, p) => n + p.amount, 0), rest = r2((Number(inv.price) || 0) - got);
      if (rest > 0) list.push({ date: Number(inv.paidAt) || Number(inv.createdAt) || 0, amount: rest, method: '' });
    }
    return list;
  }
  const keyOfInvoice = (inv, wsList) => {
    if (inv.workspaceId) return 'ws:' + inv.workspaceId;
    const w = wsList.find(x => Array.isArray(x.refs && x.refs.invoices) && x.refs.invoices.includes(inv.id));
    return w ? 'ws:' + w.token : '';
  };

  /** Tous les projets (dossiers clients + projets propres), sans doublon. */
  function projects() {
    const s = state();
    return [
      ...workspaces().map(w => ({ key: 'ws:' + w.token, name: w.projectName || 'Projet sans nom', client: w.clientName || '', kind: 'client', status: w.stage || '', total: Number(w.total) || 0, models: ((s.terms['ws:' + w.token] || {}).models) || [] })),
      ...s.projects.map(p => ({ key: 'own:' + p.id, name: p.name, client: '', kind: p.kind || 'product', status: p.status || 'active', total: 0, models: p.models || ((s.terms['own:' + p.id] || {}).models) || [] })),
    ];
  }

  /** Période : { year, month } (month 1–12 ou vide) → [début, fin[. Sans année : tout. */
  function range(f) {
    if (!f || !f.year) return [0, Infinity];
    const y = +f.year, m = f.month ? +f.month - 1 : null;
    return m == null ? [new Date(y, 0, 1).getTime(), new Date(y + 1, 0, 1).getTime()] : [new Date(y, m, 1).getTime(), new Date(y, m + 1, 1).getTime()];
  }

  /** Mouvements normalisés (une ligne = un fait daté) : base de tous les calculs et de l'export. */
  function movements(f) {
    f = f || {};
    const s = state(), wsList = workspaces(), [a, b] = range(f), inP = t => t >= a && t < b;
    const byKey = Object.fromEntries(projects().map(p => [p.key, p]));
    const out = [];
    invoices().forEach(inv => {
      const key = keyOfInvoice(inv, wsList), p = byKey[key];
      const client = inv.client || (p && p.client) || '';
      const issued = Number(inv.createdAt) || 0;
      if (inP(issued)) out.push({ date: issued, project: key, projectName: p ? p.name : 'Sans projet', client, flow: 'client', type: 'invoiced', category: 'invoice', label: (inv.number ? inv.number + ' · ' : '') + (inv.name || 'Facture'), amount: r2(inv.price), fee: 0, status: inv.status === 'paid' ? 'paid' : 'pending', source: 'facture', due: r2(Math.max(0, (Number(inv.price) || 0) - receipts(inv).reduce((n, rc) => n + rc.amount, 0))), dueAtEnd: r2(Math.max(0, (Number(inv.price) || 0) - receipts(inv).filter(rc => rc.date < b).reduce((n, rc) => n + rc.amount, 0))) });
      receipts(inv).forEach(rc => { if (inP(rc.date)) out.push({ date: rc.date, project: key, projectName: p ? p.name : 'Sans projet', client, flow: 'client', type: 'income', category: 'invoice', label: 'Règlement ' + (inv.number || inv.name || ''), amount: rc.amount, fee: 0, status: 'received', source: 'facture' + (rc.method ? ' · ' + rc.method : '') }); });
    });
    s.incomes.forEach(x => {
      const t = Number(x.date) || 0; if (!inP(t)) return;
      const p = byKey[x.project];
      out.push({ date: t, project: x.project || '', projectName: p ? p.name : 'Sans projet', client: '', flow: FLOWS[x.flow] ? x.flow : 'products', type: 'income', category: x.category || 'other', label: x.label || (MODEL[x.category] ? MODEL[x.category][1] : 'Revenu'), amount: r2(x.amount), fee: r2(x.fee), status: STATUS[x.status] ? x.status : 'received', source: x.source || 'manuel', id: x.id });
    });
    expenses().forEach(x => {
      const t = Number(x.date) || 0; if (!inP(t)) return;
      const p = byKey[x.project];
      out.push({ date: t, project: x.project || '', projectName: p ? p.name : 'Frais généraux', client: p ? p.client : '', flow: p ? (p.kind === 'client' ? 'client' : p.kind === 'app' ? 'apps' : 'products') : 'general', type: 'expense', category: x.category || 'Autre', label: x.label, amount: r2(x.amount), fee: 0, status: 'paid', source: 'dépense' });
    });
    return out.filter(m => (!f.project || m.project === f.project) && (!f.client || (m.client || '').toLocaleLowerCase('fr') === String(f.client).toLocaleLowerCase('fr'))
      && (!f.flow || m.flow === f.flow) && (!f.model || (byKey[m.project] && byKey[m.project].models.includes(f.model)))).sort((x, y) => x.date - y.date);
  }

  /** Totaux d'un ensemble de mouvements : encaissé, en attente, estimé, dépenses, frais, nets. */
  function totals(ms) {
    const t = { received: 0, pending: 0, pendingAtEnd: 0, invoiced: 0, estimated: 0, planned: 0, expenses: 0, fees: 0, byFlow: {} };
    Object.keys(FLOWS).forEach(k => { t.byFlow[k] = { received: 0, estimated: 0 }; });
    ms.forEach(m => {
      if (m.type === 'invoiced') { t.invoiced += m.amount; t.pending += m.due || 0; t.pendingAtEnd += m.dueAtEnd == null ? (m.due || 0) : m.dueAtEnd; }
      else if (m.type === 'income') {
        if (m.status === 'received') { t.received += m.amount; t.fees += m.fee; if (t.byFlow[m.flow]) t.byFlow[m.flow].received += m.amount; }
        else if (m.status === 'estimated') { t.estimated += m.amount; if (t.byFlow[m.flow]) t.byFlow[m.flow].estimated += m.amount; }
        else t.planned += m.amount;
      } else if (m.type === 'expense') {
        if (/plateforme/i.test(m.category)) t.fees += m.amount; else t.expenses += m.amount;
      }
    });
    t.netReal = t.received - t.expenses - t.fees;
    t.netEstimated = t.netReal + t.pending + t.estimated;
    for (const k of ['received', 'pending', 'pendingAtEnd', 'invoiced', 'estimated', 'planned', 'expenses', 'fees', 'netReal', 'netEstimated']) t[k] = r2(t[k]);
    return t;
  }

  /** Fiche financière d'un projet (sur toute sa durée). */
  function summary(key) {
    const s = state(), p = projects().find(x => x.key === key) || { key, name: '?', kind: '', total: 0, models: [] };
    const terms = s.terms[key] || {};
    const ms = movements({ project: key });
    const t = totals(ms);
    const hours = minutes(key) / 60;
    const agreed = num(terms.agreed) || p.total || 0;
    const milestones = Array.isArray(terms.milestones) ? terms.milestones : [];
    const clientCash = ms.filter(m => m.type === 'income' && m.category === 'invoice').reduce((n, m) => n + m.amount, 0);
    return {
      ...t, key, name: p.name, kind: p.kind, client: p.client || '', models: terms.models || p.models || [],
      budget: num(terms.budget), agreed: r2(agreed), deposit: num(terms.deposit), milestones,
      remaining: r2(Math.max(0, agreed - clientCash)), hours: Math.round(hours * 10) / 10,
      perHour: hours > 0.05 ? r2(t.netReal / hours) : null, history: ms.filter(m => m.type !== 'invoiced').slice().reverse(),
    };
  }

  /** Vue d'ensemble filtrée : totaux, série mensuelle, classement des projets. */
  function overview(f) {
    f = f || {};
    const ms = movements(f), t = totals(ms);
    const y = +(f.year || new Date().getFullYear());
    const months = Array.from({ length: 12 }, (_, i) => ({ m: i + 1, received: 0, expenses: 0, estimated: 0 }));
    movements({ ...f, year: y, month: '' }).forEach(m => {
      const d = new Date(m.date); if (d.getFullYear() !== y) return;
      const row = months[d.getMonth()];
      if (m.type === 'income' && m.status === 'received') row.received += m.amount;
      else if (m.type === 'income' && m.status === 'estimated') row.estimated += m.amount;
      else if (m.type === 'expense') row.expenses += m.amount;
    });
    const per = {};
    ms.forEach(m => {
      const k = m.project || (m.type === 'expense' ? '_general' : '_none');
      const o = per[k] = per[k] || { key: k, name: m.projectName, received: 0, estimated: 0, costs: 0 };
      if (m.type === 'income' && m.status === 'received') o.received += m.amount - m.fee;
      else if (m.type === 'income' && m.status === 'estimated') o.estimated += m.amount;
      else if (m.type === 'expense') o.costs += m.amount;
    });
    const rows = Object.values(per).map(o => { const h = o.key.includes(':') ? minutes(o.key) / 60 : 0; const net = r2(o.received - o.costs); return { ...o, received: r2(o.received), costs: r2(o.costs), estimated: r2(o.estimated), net, hours: Math.round(h * 10) / 10, perHour: h > 0.05 ? r2(net / h) : null, losing: net < 0 && o.costs > 0 }; })
      .sort((a, b) => b.net - a.net);
    return { totals: t, months: months.map(x => ({ ...x, received: r2(x.received), expenses: r2(x.expenses), estimated: r2(x.estimated) })), projects: rows, count: ms.length };
  }

  /* ── import CSV (AdMob, Ko-fi, Gumroad… ou tableur) ── */
  /** Lecteur CSV sûr : guillemets, séparateur « , » ou « ; » détecté, rien n'est exécuté. */
  function parseCSV(text) {
    const src = String(text || '').replace(/^﻿/, '');
    const first = src.split(/\r?\n/, 1)[0] || '';
    const sep = (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ';' : (first.includes('\t') && !first.includes(',') ? '\t' : ',');
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < src.length; i++) {
      const c = src[i];
      if (q) { if (c === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
      else if (c === '"') q = true;
      else if (c === sep) { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && src[i + 1] === '\n') i++; row.push(cell); if (row.some(x => x.trim())) rows.push(row); row = []; cell = ''; }
      else cell += c;
      if (rows.length > 20000) break;
    }
    row.push(cell); if (row.some(x => x.trim())) rows.push(row);
    return { sep, header: (rows.shift() || []).map(h => h.trim()), rows };
  }
  /** Colonnes probables : date, montant, frais, libellé. */
  function guessColumns(header) {
    const find = re => header.findIndex(h => re.test(h));
    return { date: find(/date|jour|day|time|mois|month/i), amount: find(/estimated earnings|revenus estim|earnings|gains|amount|montant|received|gross|total|net|revenue|revenu|prix|price/i),
      fee: find(/fee|frais|commission|platform/i), label: find(/item|product|produit|app|ad unit|bloc|description|libell|type|name|nom/i) };
  }
  function parseDate(v) {
    const s = String(v || '').trim(); if (!s) return 0;
    let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return new Date(+m[1], +m[2] - 1, +m[3]).getTime();
    m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/); if (m) return new Date(+m[3], +m[2] - 1, +m[1]).getTime();
    m = s.match(/^(\d{4})(\d{2})(\d{2})$/); if (m) return new Date(+m[1], +m[2] - 1, +m[3]).getTime();
    const t = Date.parse(s); return isNaN(t) ? 0 : t;
  }
  /** Lignes CSV → revenus (doublons d'un import précédent ignorés). */
  function importRows(parsed, map, opts) {
    const s = state(), seen = new Set(s.incomes.map(x => x.importKey).filter(Boolean));
    let added = 0, skipped = 0, invalid = 0;
    parsed.rows.forEach(r => {
      const amount = num(r[map.amount]), date = parseDate(r[map.date]);
      if (!(amount > 0) || !date) { invalid++; return; }
      const label = map.label >= 0 ? String(r[map.label] || '').trim().slice(0, 120) : '';
      const fee = map.fee >= 0 ? Math.abs(num(r[map.fee])) : 0;
      const importKey = [opts.source, opts.project, date, amount, fee, label].join('|');
      if (seen.has(importKey)) { skipped++; return; }
      seen.add(importKey);
      s.incomes.push({ id: uid('i'), project: opts.project || '', flow: opts.flow, category: opts.category, label: label || (MODEL[opts.category] ? MODEL[opts.category][1] : 'Import'), amount, fee, date, status: opts.status, source: 'csv:' + opts.source, importKey, createdAt: Date.now() });
      added++;
    });
    save(s);
    return { added, skipped, invalid };
  }
  /** Export CSV : valeurs neutralisées contre l'injection de formules (=, +, -, @). */
  function csvCell(v) {
    let s = String(v == null ? '' : v);
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+([.,]\d+)?$/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }
  function exportCSV(f) {
    const head = ['Date', 'Projet', 'Client', 'Flux', 'Type', 'Catégorie', 'Libellé', 'Montant', 'Frais', 'Statut', 'Source'];
    const type = { income: 'Revenu', expense: 'Dépense', invoiced: 'Facturé' }, st = { received: 'Encaissé', estimated: 'Estimé', planned: 'Prévu', paid: 'Réglé', pending: 'En attente' };
    const rows = movements(f).map(m => [new Date(m.date).toISOString().slice(0, 10), m.projectName, m.client, (FLOWS[m.flow] || ['Frais généraux'])[0], type[m.type], MODEL[m.category] ? MODEL[m.category][1] : m.category === 'invoice' ? 'Facture' : m.category, m.label, String(m.amount).replace('.', ','), String(m.fee || 0).replace('.', ','), st[m.status] || m.status, m.source]);
    return '﻿' + [head, ...rows].map(r => r.map(csvCell).join(';')).join('\r\n');
  }

  /* ── mutations ── */
  function setTerms(key, patch) {
    const s = state(), p = { ...patch };
    ['budget', 'agreed', 'deposit'].forEach(k => { if (k in p) p[k] = p[k] === '' ? '' : num(p[k]); });   // montants toujours numériques
    if ('models' in p) p.models = (p.models || []).filter(m => MODEL[m]);
    s.terms[key] = { ...(s.terms[key] || {}), ...p }; return save(s);
  }
  function addIncome(x) {
    const amount = num(x.amount); if (!(amount > 0)) return null;
    const s = state();
    const cat = MODEL[x.category] ? x.category : 'other';
    const it = { id: uid('i'), project: String(x.project || ''), flow: FLOWS[x.flow] ? x.flow : (MODEL[cat] ? MODEL[cat][2] : 'products'), category: cat, label: String(x.label || '').trim().slice(0, 120), amount, fee: Math.abs(num(x.fee)), date: Number(x.date) || Date.now(), status: STATUS[x.status] ? x.status : 'received', source: 'manuel', createdAt: Date.now() };
    s.incomes.push(it); save(s); return it;
  }
  function removeIncome(id) { const s = state(); s.incomes = s.incomes.filter(x => x.id !== id); save(s); }
  function addProject(x) {
    const name = String(x.name || '').trim().slice(0, 80); if (!name) return null;
    const s = state(); const p = { id: uid('p'), name, kind: KINDS[x.kind] ? x.kind : 'product', status: 'active', models: (x.models || []).filter(m => MODEL[m]), budget: num(x.budget), links: {}, sheet: {}, createdAt: Date.now() };
    s.projects.push(p); save(s); return p;
  }
  function updateProject(id, patch) { const s = state(), p = s.projects.find(x => x.id === id); if (!p) return null; Object.assign(p, patch); save(s); return p; }

  /* ════════ Interface ════════ */
  const FIN = {
    FLOWS, MODELS, STATUS, KINDS, load, state, projects, movements, totals, summary, overview, range, parseCSV, guessColumns, parseDate, importRows, exportCSV, csvCell, receipts,
    setTerms, addIncome, removeIncome, addProject, updateProject,
    _tab: 'overview', _f: { year: String(new Date().getFullYear()), month: '' }, _open: null,

    render() {
      const root = document.getElementById('finances-root'); if (!root) return;
      const tabs = [['overview', '📊', 'Vue d’ensemble'], ['projects', '📁', 'Projets & produits'], ['incomes', '💶', 'Revenus & import']];
      // 3.31.3 : dans l'espace « Finances » fusionné, les vues sont des onglets de la barre commune (js/business-nav.js).
      const merged = !!(window.BizNav && BizNav.is('finances'));
      root.innerHTML = `<div class="tb-tabs" role="tablist">${merged ? '' : tabs.map(([k, i, l]) => `<button type="button" role="tab" aria-selected="${this._tab === k}" class="${this._tab === k ? 'on' : ''}" data-tab="${k}">${i} ${l}</button>`).join('')}<span class="tb-safe">Privé : rien n’est publié</span></div><div class="gc tb-panel" id="fin-panel"></div>`;
      root.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { this._tab = b.dataset.tab; this._open = null; this.render(); });
      if (this._tab === 'projects') this._open ? this.sheet(this._open) : this._projects();
      else if (this._tab === 'incomes') this._incomes();
      else this._overview();
      try { if (window.BizNav && document.getElementById('page-finances')?.classList.contains('active')) BizNav.sync('finances'); } catch {}
    },
    _filters() {
      const f = this._f, years = new Set([new Date().getFullYear()]);
      movements({}).forEach(m => years.add(new Date(m.date).getFullYear()));
      const ps = projects(), clients = [...new Set(ps.map(p => p.client).filter(Boolean))].sort();
      const sel = (id, opts, val, label) => `<label class="fin-f"><span>${label}</span><select class="prop-input" data-filter="${id}">${opts.map(([v, l]) => `<option value="${esc(v)}"${String(val || '') === String(v) ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
      return `<div class="fin-filters">${sel('year', [['', 'Toutes les années'], ...[...years].sort((a, b) => b - a).map(y => [String(y), String(y)])], f.year, 'Année')}
        ${sel('month', [['', 'Toute l’année'], ...Array.from({ length: 12 }, (_, i) => [String(i + 1), new Date(2000, i, 1).toLocaleDateString('fr-FR', { month: 'long' })])], f.month, 'Mois')}
        ${sel('project', [['', 'Tous les projets'], ...ps.map(p => [p.key, (p.kind === 'client' ? '💼 ' : '📁 ') + p.name])], f.project, 'Projet')}
        ${sel('client', [['', 'Tous les clients'], ...clients.map(c => [c, c])], f.client, 'Client')}
        ${sel('flow', [['', 'Toutes les sources'], ...Object.entries(FLOWS).map(([k, v]) => [k, v[1] + ' ' + v[0]])], f.flow, 'Source')}
        ${sel('model', [['', 'Tous les modèles'], ...MODELS.map(m => [m[0], m[1]])], f.model, 'Rémunération')}</div>`;
    },
    _overview() {
      const p = document.getElementById('fin-panel'), o = overview(this._f), t = o.totals;
      const maxM = Math.max(1, ...o.months.map(m => Math.max(m.received + m.estimated, m.expenses)));
      const bars = o.months.map((m, i) => { const x = 8 + i * 30, h = v => Math.round(v / maxM * 110); return `<g><title>${new Date(2000, i, 1).toLocaleDateString('fr-FR', { month: 'long' })} : ${eur(m.received)} encaissé${m.estimated ? ', ' + eur(m.estimated) + ' estimé' : ''}, ${eur(m.expenses)} de dépenses</title>
        <rect x="${x}" y="${120 - h(m.received)}" width="11" height="${h(m.received)}" rx="2" class="fin-b-in"/><rect x="${x}" y="${120 - h(m.received) - h(m.estimated)}" width="11" height="${h(m.estimated)}" rx="2" class="fin-b-est"/>
        <rect x="${x + 13}" y="${120 - h(m.expenses)}" width="9" height="${h(m.expenses)}" rx="2" class="fin-b-out"/><text x="${x + 11}" y="134" class="fin-b-l">${new Date(2000, i, 1).toLocaleDateString('fr-FR', { month: 'narrow' })}</text></g>`; }).join('');
      const flowTotal = Object.values(t.byFlow).reduce((n, v) => n + v.received, 0) || 1;
      p.innerHTML = this._filters() + `
        <div class="fin-kpis">
          <div class="fin-k ok"><small>Encaissé sur la période</small><b>${eur(t.received)}</b><i>argent réellement reçu pendant la période</i></div>
          <div class="fin-k"><small>Reste à encaisser aujourd’hui</small><b>${eur(t.pending)}</b><i>solde actuel des factures émises sur la période</i></div>
          ${range(this._f)[1] <= Date.now() ? `<div class="fin-k"><small>Reste à encaisser au ${new Date(range(this._f)[1] - 1).toLocaleDateString('fr-FR')}</small><b>${eur(t.pendingAtEnd)}</b><i>situation à la fin de la période (historique figé)</i></div>` : ''}
          <div class="fin-k est"><small>Estimé</small><b>${eur(t.estimated)}</b><i>non confirmé (ex. AdMob)</i></div>
          <div class="fin-k"><small>Dépenses</small><b>${eur(t.expenses)}</b><i>coûts saisis</i></div>
          <div class="fin-k"><small>Frais de plateforme</small><b>${eur(t.fees)}</b><i>commissions, frais</i></div>
          <div class="fin-k ${t.netReal < 0 ? 'bad' : 'ok'}"><small>Bénéfice net réel</small><b>${eur(t.netReal)}</b><i>encaissé − dépenses − frais</i></div>
          <div class="fin-k est"><small>Bénéfice net estimé</small><b>${eur(t.netEstimated)}</b><i>net réel + reste à encaisser aujourd’hui + estimé</i></div></div>
        <div class="fin-two"><div class="fin-card"><div class="lk-h">Mois par mois · ${esc(this._f.year || new Date().getFullYear())}</div>
            <svg viewBox="0 0 370 140" class="fin-chart" role="img" aria-label="Encaissements et dépenses par mois">${bars}</svg>
            <div class="fin-leg"><span><i class="fin-b-in"></i> Encaissé</span><span><i class="fin-b-est"></i> Estimé</span><span><i class="fin-b-out"></i> Dépenses</span></div></div>
          <div class="fin-card"><div class="lk-h">Répartition des encaissements</div>${Object.entries(FLOWS).map(([k, [l, ic]]) => { const v = t.byFlow[k].received; return `<div class="fin-share"><span>${ic} ${l}</span><b>${eur(v)}</b><div class="fin-bar"><i style="width:${Math.round(v / flowTotal * 100)}%"></i></div></div>`; }).join('')}</div></div>
        <div class="fin-card"><div class="lk-h">Projets · rentabilité <small class="jb-hint">${o.count} mouvement${o.count > 1 ? 's' : ''}</small></div>
          <div class="fin-table" role="table"><div class="fin-tr fin-th" role="row"><span>Projet</span><span>Encaissé net</span><span>Coûts</span><span>Bénéfice</span><span>Temps</span><span>€/h</span></div>
          ${o.projects.map(r => `<div class="fin-tr${r.losing ? ' losing' : ''}" role="row"><span>${r.key.includes(':') ? `<button type="button" class="fin-link" data-open="${esc(r.key)}">${esc(r.name)}</button>` : esc(r.name)}${r.losing ? ' <em>coûte plus qu’il ne rapporte</em>' : ''}${r.estimated ? ` <em class="est">+ ${eur(r.estimated)} estimé</em>` : ''}</span><span>${eur(r.received)}</span><span>${eur(r.costs)}</span><b>${eur(r.net)}</b><span>${r.hours ? r.hours + ' h' : '—'}</span><span>${r.perHour != null ? eur(r.perHour) : '—'}</span></div>`).join('') || '<p class="jb-hint">Aucun mouvement sur cette période.</p>'}</div></div>
        <div class="sys-row"><button type="button" class="btn btn-ghost" style="font-size:10px" id="fin-csv">⬇ Export CSV</button><button type="button" class="btn btn-ghost" style="font-size:10px" id="fin-pdf">🖨 PDF / imprimer</button></div>`;
      this._bindFilters(p);
      p.querySelectorAll('[data-open]').forEach(b => b.onclick = () => this.openProject(b.dataset.open));
      p.querySelector('#fin-csv').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([exportCSV(this._f)], { type: 'text/csv;charset=utf-8' })); a.download = 'finances-' + (this._f.year || 'tout') + (this._f.month ? '-' + String(this._f.month).padStart(2, '0') : '') + '.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1500); };
      p.querySelector('#fin-pdf').onclick = () => this.printReport();
    },
    _bindFilters(p) { p.querySelectorAll('[data-filter]').forEach(s => s.onchange = () => { this._f = { ...this._f, [s.dataset.filter]: s.value }; this.render(); }); },
    openProject(key) {
      if (key.startsWith('ws:')) { const t = key.slice(3); if (window.ClientWorkspace) { showPage('cp'); ClientWorkspace.open(t); } return; }
      this._tab = 'projects'; this._open = key.slice(4); this.render();
    },
    printReport() {
      const o = overview(this._f), t = o.totals, w = window.open('', '_blank');
      if (!w) return toast('Autorise les fenêtres pour imprimer', '#e4b24a', 3000);
      const per = (this._f.month ? new Date(2000, this._f.month - 1, 1).toLocaleDateString('fr-FR', { month: 'long' }) + ' ' : '') + (this._f.year || 'toutes années');
      w.document.write(`<!DOCTYPE html><html lang="fr"><head><meta charset="UTF-8"><title>Finances — ${esc(per)}</title><style>body{font:12px/1.5 system-ui,sans-serif;color:#141414;padding:24px}h1{font-size:20px;margin:0 0 4px}table{width:100%;border-collapse:collapse;margin-top:14px}td,th{padding:6px;border-bottom:1px solid #ddd;text-align:left}td.n,th.n{text-align:right}.k{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-top:12px}.k div{border:1px solid #ddd;border-radius:8px;padding:8px}.k b{display:block;font-size:15px}small{color:#666}@media print{button{display:none}}</style></head><body>
        <button onclick="print()">🖨 Imprimer / PDF</button><h1>Finances — ${esc(per)}</h1><small>Document privé généré par souanpt.hub. Encaissé = réellement reçu ; estimé = non confirmé.</small>
        <div class="k"><div><small>Encaissé</small><b>${eur(t.received)}</b></div><div><small>En attente</small><b>${eur(t.pending)}</b></div><div><small>Estimé</small><b>${eur(t.estimated)}</b></div><div><small>Dépenses + frais</small><b>${eur(t.expenses + t.fees)}</b></div><div><small>Bénéfice net réel</small><b>${eur(t.netReal)}</b></div><div><small>Bénéfice net estimé</small><b>${eur(t.netEstimated)}</b></div></div>
        <table><tr><th>Projet</th><th class="n">Encaissé net</th><th class="n">Coûts</th><th class="n">Bénéfice</th><th class="n">Temps</th></tr>${o.projects.map(r => `<tr><td>${esc(r.name)}</td><td class="n">${eur(r.received)}</td><td class="n">${eur(r.costs)}</td><td class="n">${eur(r.net)}</td><td class="n">${r.hours ? r.hours + ' h' : '—'}</td></tr>`).join('')}</table></body></html>`);
      w.document.close();
    },

    /* ── Projets propres ── */
    _projects() {
      const p = document.getElementById('fin-panel'), s = state();
      p.innerHTML = `<p class="jb-hint">Tes applications, produits et projets personnels. Les projets clients restent dans Clients & Projets (leurs finances sont dans chaque dossier).</p>
        <div class="fin-grid">${s.projects.map(x => { const m = summary('own:' + x.id); return `<button type="button" class="fin-proj" data-p="${esc(x.id)}"><span class="fin-pk">${x.id === 'sankai' ? '📱' : x.kind === 'app' ? '📱' : x.kind === 'service' ? '🧩' : x.kind === 'personal' ? '🌱' : '🛍'} ${esc(KINDS[x.kind] || 'Projet')} · ${esc(PSTATES[x.status] || '')}</span><b>${esc(x.name)}</b>
            <span class="fin-pm"><span>Encaissé <b>${eur(m.received)}</b></span><span>Coûts <b>${eur(m.expenses + m.fees)}</b></span><span class="${m.netReal < 0 ? 'bad' : 'ok'}">Net <b>${eur(m.netReal)}</b></span>${m.estimated ? `<span class="est">Estimé <b>${eur(m.estimated)}</b></span>` : ''}</span></button>`; }).join('')}</div>
        <form class="el-form fin-add" id="fin-addp" autocomplete="off"><div class="lk-h">＋ Nouveau projet ou produit</div><div class="lk-fields"><input class="prop-input" id="np-name" maxlength="80" placeholder="Nom (ex. Pack miniatures, Templates Notion)" required>
          <select class="prop-input" id="np-kind">${Object.entries(KINDS).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></div><div class="sys-row"><button type="submit" class="btn btn-accent" style="font-size:10px">Créer</button></div></form>`;
      p.querySelectorAll('[data-p]').forEach(b => b.onclick = () => { this._open = b.dataset.p; this.render(); });
      p.querySelector('#fin-addp').onsubmit = ev => { ev.preventDefault(); const it = addProject({ name: p.querySelector('#np-name').value, kind: p.querySelector('#np-kind').value }); if (it) { this._open = it.id; this.render(); } };
    },
    /** Fiche d'un projet propre (Sankai Life : fiche enrichie). */
    sheet(id) {
      const p = document.getElementById('fin-panel'), s = state(), pr = s.projects.find(x => x.id === id);
      if (!pr) { this._open = null; return this._projects(); }
      const m = summary('own:' + id), sh = pr.sheet || {}, isSankai = id === 'sankai';
      const list = (k, ph) => { const items = Array.isArray(sh[k]) ? sh[k] : []; return `<div class="fin-list" data-list="${k}">${items.map((it, i) => `<label class="fin-li${it.done ? ' done' : ''}"><input type="checkbox" data-li="${k}:${i}"${it.done ? ' checked' : ''}><span>${esc(it.t)}</span><button type="button" data-lirm="${k}:${i}" aria-label="Retirer">✕</button></label>`).join('')}<form class="el-inline fin-lf" data-lf="${k}"><input class="prop-input" maxlength="160" placeholder="${esc(ph)}"><button type="submit" class="btn btn-ghost" style="font-size:10px">＋</button></form></div>`; };
      const field = (k, label, ph, rows) => `<label class="biz-f"><span>${label}</span>${rows ? `<textarea class="prop-input" data-sh="${k}" rows="${rows}" placeholder="${esc(ph || '')}">${esc(sh[k] || '')}</textarea>` : `<input class="prop-input" data-sh="${k}" value="${esc(sh[k] || '')}" placeholder="${esc(ph || '')}">`}</label>`;
      const incomes = s.incomes.filter(x => x.project === 'own:' + id).sort((a, b) => b.date - a.date);
      const exps = expenses().filter(x => x.project === 'own:' + id).sort((a, b) => b.date - a.date);
      const repo = isSankai ? SANKAI_REPO : '';
      p.innerHTML = `<button type="button" class="bq-link" data-back>← Tous les projets</button>
        <div class="fin-sh-h"><input class="prop-input fin-sh-name" data-pf="name" value="${esc(pr.name)}" maxlength="80" aria-label="Nom du projet">
          <select class="prop-input" data-pf="kind">${Object.entries(KINDS).map(([k, l]) => `<option value="${k}"${pr.kind === k ? ' selected' : ''}>${l}</option>`).join('')}</select>
          <select class="prop-input" data-pf="status">${Object.entries(PSTATES).map(([k, l]) => `<option value="${k}"${pr.status === k ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
        <div class="fin-kpis fin-kpis-s"><div class="fin-k ok"><small>Encaissé</small><b>${eur(m.received)}</b></div><div class="fin-k est"><small>Estimé</small><b>${eur(m.estimated)}</b></div><div class="fin-k"><small>Dépenses</small><b>${eur(m.expenses)}</b></div><div class="fin-k"><small>Frais</small><b>${eur(m.fees)}</b></div><div class="fin-k ${m.netReal < 0 ? 'bad' : 'ok'}"><small>Net réel</small><b>${eur(m.netReal)}</b></div><div class="fin-k"><small>Temps</small><b>${m.hours ? m.hours + ' h' : '—'}</b>${m.perHour != null ? `<i>${eur(m.perHour)}/h</i>` : ''}</div></div>
        <div class="lk-h">Modèles de revenus</div><div class="el-chips">${MODELS.filter(x => x[2] !== 'client' || x[0] === 'commission').map(x => `<button type="button" class="el-chip${(pr.models || []).includes(x[0]) ? ' on' : ''}" data-model="${x[0]}">${esc(x[1])}</button>`).join('')}</div>
        ${isSankai ? `<div class="fin-two"><div class="fin-card"><div class="lk-h">Version et publication</div><div class="sk-ver" id="fs-ver">Dernière version : vérification…</div><div id="fs-rel"></div>
              <div class="sys-row"><a class="btn btn-ghost" style="font-size:10px" href="https://github.com/${repo}" target="_blank" rel="noopener">GitHub</a><a class="btn btn-ghost" style="font-size:10px" href="https://github.com/${repo}/releases" target="_blank" rel="noopener">Versions</a><a class="btn btn-ghost" style="font-size:10px" href="https://github.com/${repo}/issues" target="_blank" rel="noopener">Tickets</a><a class="btn btn-ghost" style="font-size:10px" href="https://github.com/${repo}/blob/main/CHANGELOG.md" target="_blank" rel="noopener">Changelog</a><a class="btn btn-ghost" style="font-size:10px" href="https://github.com/${repo}/actions" target="_blank" rel="noopener">Compilations</a>${SANKAI_INTENT_OK() ? `<a class="btn btn-ghost" style="font-size:10px" href="${SANKAI_INTENT}" title="Ouvre l’application si elle est installée ; sinon la page de téléchargement GitHub">Ouvrir l’app</a>` : ''}</div>
              ${field('store', 'Publication (canal, statut Play Console, lien)', 'ex. APK GitHub · fiche Play en préparation')}${field('progress', 'Avancement', 'ex. 70 % — module Vie terminé')}</div>
            <div class="fin-card"><div class="lk-h">Tickets ouverts sur GitHub <small class="jb-hint">lecture seule</small></div><div id="fs-issues" class="jb-hint">—</div></div></div>` : ''}
        <div class="fin-two"><div class="fin-card">${field('pitch', 'Présentation', 'À quoi sert le projet, pour qui', 3)}${field('goals', 'Objectifs et fonctionnalités', 'Une ligne par objectif ou fonctionnalité', 4)}${field('docs', 'Liens et documentation', 'Un lien par ligne', 2)}</div>
          <div class="fin-card"><div class="lk-h">Feuille de route</div>${list('roadmap', 'Étape à venir')}<div class="lk-h">Tâches</div>${list('tasks', 'Tâche à faire')}<div class="lk-h">Bugs et améliorations</div>${list('bugs', 'Bug ou idée d’amélioration')}</div></div>
        <div class="fin-two"><div class="fin-card"><div class="lk-h">Revenus <small class="jb-hint">${incomes.length}</small></div>
            ${incomes.slice(0, 30).map(x => `<div class="fin-mv"><span>${new Date(x.date).toLocaleDateString('fr-FR')}</span><span>${esc(x.label || (MODEL[x.category] || [, , ''])[1])}</span><b>${eur(x.amount)}</b><em class="${STATUS[x.status] ? x.status : 'received'}">${STATUS[x.status]}${x.source && x.source !== 'manuel' ? ' · importé' : ' · saisi'}</em><button type="button" data-irm="${esc(x.id)}" aria-label="Retirer">✕</button></div>`).join('') || '<p class="jb-hint">Aucun revenu saisi.</p>'}
            <div class="sys-row"><button type="button" class="btn btn-accent" style="font-size:10px" data-addinc>＋ Revenu</button><button type="button" class="btn btn-ghost" style="font-size:10px" data-import>⬆ Importer un CSV${isSankai ? ' (AdMob…)' : ''}</button></div></div>
          <div class="fin-card"><div class="lk-h">Dépenses <small class="jb-hint">${exps.length}</small></div>
            ${exps.slice(0, 30).map(x => `<div class="fin-mv"><span>${new Date(x.date).toLocaleDateString('fr-FR')}</span><span>${esc(x.label)}</span><b>${eur(x.amount)}</b><em>${esc(x.category)}</em></div>`).join('') || '<p class="jb-hint">Aucune dépense liée.</p>'}
            <div class="sys-row"><button type="button" class="btn btn-ghost" style="font-size:10px" data-addexp>＋ Dépense</button></div></div></div>
        <div class="sys-row"><button type="button" class="btn btn-ghost" style="font-size:10px;color:var(--red)" data-delp>Supprimer ce projet</button></div>`;
      const persist = patch => updateProject(id, patch);
      p.querySelector('[data-back]').onclick = () => { this._open = null; this.render(); };
      p.querySelectorAll('[data-pf]').forEach(el => el.onchange = () => { persist({ [el.dataset.pf]: el.value.trim() || pr[el.dataset.pf] }); });
      p.querySelectorAll('[data-sh]').forEach(el => el.onchange = () => { const cur = state().projects.find(x => x.id === id); persist({ sheet: { ...(cur.sheet || {}), [el.dataset.sh]: el.value.slice(0, 4000) } }); });
      p.querySelectorAll('[data-model]').forEach(b => b.onclick = () => { const cur = state().projects.find(x => x.id === id), ms = new Set(cur.models || []); ms.has(b.dataset.model) ? ms.delete(b.dataset.model) : ms.add(b.dataset.model); persist({ models: [...ms] }); b.classList.toggle('on'); });
      const editList = (k, fn) => { const cur = state().projects.find(x => x.id === id), sheet = { ...(cur.sheet || {}) }; sheet[k] = fn(Array.isArray(sheet[k]) ? sheet[k].slice() : []); persist({ sheet }); this.sheet(id); };
      p.querySelectorAll('[data-lf]').forEach(f => f.onsubmit = ev => { ev.preventDefault(); const v = f.querySelector('input').value.trim(); if (v) editList(f.dataset.lf, l => [...l, { t: v.slice(0, 160), done: false, at: Date.now() }].slice(0, 200)); });
      p.querySelectorAll('[data-li]').forEach(c => c.onchange = () => { const [k, i] = c.dataset.li.split(':'); editList(k, l => { if (l[i]) l[i] = { ...l[i], done: c.checked }; return l; }); });
      p.querySelectorAll('[data-lirm]').forEach(b => b.onclick = ev => { ev.preventDefault(); const [k, i] = b.dataset.lirm.split(':'); editList(k, l => l.filter((_, j) => j !== +i)); });
      p.querySelectorAll('[data-irm]').forEach(b => b.onclick = () => { if (confirm('Retirer ce revenu ?')) { removeIncome(b.dataset.irm); this.sheet(id); } });
      p.querySelector('[data-addinc]').onclick = () => this.incomeForm('own:' + id, isSankai ? 'ads' : (pr.models || [])[0]);
      p.querySelector('[data-import]').onclick = () => this.importWizard('own:' + id, isSankai ? 'ads' : (pr.models || [])[0] || 'digital_sales');
      p.querySelector('[data-addexp]').onclick = () => { if (window.Biz) Biz.openExpense({ project: 'own:' + id, onSaved: () => this.sheet(id) }); };
      p.querySelector('[data-delp]').onclick = () => { if (!confirm('Supprimer « ' + pr.name + ' » ? Ses revenus saisis restent dans l’historique, sans projet.')) return; const st = state(); st.projects = st.projects.filter(x => x.id !== id); save(st); this._open = null; this.render(); };
      if (isSankai) this._github(repo);
    },
    /** Sankai Life : versions et tickets lus sur GitHub avec la session du propriétaire (lecture seule). */
    async _github(repo) {
      const ver = document.getElementById('fs-ver'), rel = document.getElementById('fs-rel'), iss = document.getElementById('fs-issues');
      if (!window.Auth || !Auth.ok() || typeof GH === 'undefined') { if (ver) ver.textContent = 'Dernière version : connecte GitHub pour l’afficher'; if (iss) iss.textContent = 'Connecte GitHub pour voir les tickets.'; return; }
      try {
        const list = await GH.api(Auth.token(), '/repos/' + repo + '/releases?per_page=6');
        const arr = Array.isArray(list) ? list : [];
        if (ver) ver.innerHTML = arr[0] ? 'Version actuelle : <b>' + esc(arr[0].tag_name || arr[0].name) + '</b> · ' + new Date(arr[0].published_at || arr[0].created_at).toLocaleDateString('fr-FR') : 'Aucune version publiée';
        if (rel) rel.innerHTML = arr.map(r => `<details class="fin-rel"><summary>${esc(r.tag_name || r.name)} · ${new Date(r.published_at || r.created_at).toLocaleDateString('fr-FR')}</summary><p>${esc(String(r.body || '').slice(0, 700))}</p></details>`).join('');
      } catch { if (ver) ver.textContent = 'Versions indisponibles (accès au dépôt requis)'; }
      try {
        const list = await GH.api(Auth.token(), '/repos/' + repo + '/issues?state=open&per_page=15');
        const arr = (Array.isArray(list) ? list : []).filter(i => !i.pull_request);
        if (iss) iss.innerHTML = arr.length ? arr.map(i => `<a class="fin-issue" href="${esc(i.html_url)}" target="_blank" rel="noopener"><span>#${i.number}</span> ${esc(i.title)}${(i.labels || []).slice(0, 2).map(l => ` <i>${esc(l.name)}</i>`).join('')}</a>`).join('') : 'Aucun ticket ouvert.';
      } catch { if (iss) iss.textContent = 'Tickets indisponibles.'; }
    },

    /* ── Revenus & import ── */
    _incomes() {
      const p = document.getElementById('fin-panel'), s = state(), byKey = Object.fromEntries(projects().map(x => [x.key, x]));
      const list = s.incomes.slice().sort((a, b) => b.date - a.date);
      p.innerHTML = `<p class="jb-hint">Revenus hors factures : ventes (Ko-fi, packs, templates), publicité, achats intégrés, abonnements, dons. Les factures clients sont comptées automatiquement depuis Facturation.</p>
        <div class="sys-row"><button type="button" class="btn btn-accent" style="font-size:10px" data-addinc>＋ Revenu</button><button type="button" class="btn btn-ghost" style="font-size:10px" data-import>⬆ Importer un CSV (AdMob, Ko-fi, Gumroad…)</button></div>
        <div class="fin-table"><div class="fin-tr fin-th fin-tr-i"><span>Date</span><span>Projet</span><span>Libellé</span><span>Montant</span><span>Frais</span><span>Statut</span><span></span></div>
          ${list.slice(0, 200).map(x => `<div class="fin-tr fin-tr-i"><span>${new Date(x.date).toLocaleDateString('fr-FR')}</span><span>${esc(byKey[x.project] ? byKey[x.project].name : '—')}</span><span>${esc(x.label)} <em>${esc((FLOWS[x.flow] || [''])[0])}</em></span><b>${eur(x.amount)}</b><span>${x.fee ? eur(x.fee) : '—'}</span><em class="${STATUS[x.status] ? x.status : 'received'}">${STATUS[x.status]} · ${x.source === 'manuel' ? 'saisi' : 'importé'}</em><button type="button" class="fin-x" data-irm="${esc(x.id)}" aria-label="Retirer">✕</button></div>`).join('') || '<p class="jb-hint">Aucun revenu saisi pour l’instant.</p>'}</div>`;
      p.querySelector('[data-addinc]').onclick = () => this.incomeForm('', 'digital_sales');
      p.querySelector('[data-import]').onclick = () => this.importWizard('', 'digital_sales');
      p.querySelectorAll('[data-irm]').forEach(b => b.onclick = () => { if (confirm('Retirer ce revenu ?')) { removeIncome(b.dataset.irm); this._incomes(); } });
    },
    _modal(title, body, onMount) {
      document.getElementById('fin-modal')?.remove();
      const m = document.createElement('div'); m.id = 'fin-modal'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true');
      m.innerHTML = `<div class="biz-card biz-card-w"><div class="biz-card-h"><b>${title}</b><button class="btn btn-ghost" data-x aria-label="Fermer">✕</button></div>${body}</div>`;
      document.body.appendChild(m);
      m.addEventListener('click', ev => { if (ev.target === m || ev.target.closest('[data-x]')) m.remove(); });
      m.addEventListener('keydown', ev => { if (ev.key === 'Escape') m.remove(); });
      onMount(m);
    },
    _projectSelect(id, val) { return `<select class="prop-input" id="${id}"><option value="">— Sans projet —</option>${projects().map(x => `<option value="${esc(x.key)}"${x.key === val ? ' selected' : ''}>${x.kind === 'client' ? '💼 ' : '📁 '}${esc(x.name)}</option>`).join('')}</select>`; },
    incomeForm(project, category) {
      const today = new Date().toISOString().slice(0, 10);
      this._modal('💶 Nouveau revenu', `<label class="biz-f"><span>Projet</span>${this._projectSelect('fi-p', project)}</label>
        <div class="biz-row"><label class="biz-f"><span>Type</span><select class="prop-input" id="fi-c">${MODELS.filter(x => x[2] !== 'client' || x[0] === 'commission').map(x => `<option value="${x[0]}"${x[0] === category ? ' selected' : ''}>${esc(x[1])}</option>`).join('')}</select></label>
          <label class="biz-f"><span>Statut</span><select class="prop-input" id="fi-s"><option value="received">Encaissé (reçu)</option><option value="estimated">Estimé (non confirmé)</option><option value="planned">Prévu</option></select></label></div>
        <label class="biz-f"><span>Libellé</span><input class="prop-input" id="fi-l" maxlength="120" placeholder="Pack miniatures, AdMob novembre…"></label>
        <div class="biz-row"><label class="biz-f"><span>Montant brut (€) *</span><input class="prop-input" id="fi-a" inputmode="decimal"></label><label class="biz-f"><span>Frais de plateforme (€)</span><input class="prop-input" id="fi-f" inputmode="decimal" placeholder="0"></label><label class="biz-f"><span>Date</span><input class="prop-input" type="date" id="fi-d" value="${today}"></label></div>
        <div class="biz-card-f"><button class="btn btn-accent" data-ok>Ajouter</button></div>`, m => {
        const v = id => m.querySelector('#' + id).value;
        m.querySelector('[data-ok]').onclick = () => {
          const it = addIncome({ project: v('fi-p'), category: v('fi-c'), status: v('fi-s'), label: v('fi-l'), amount: v('fi-a'), fee: v('fi-f'), date: Date.parse(v('fi-d')) || Date.now() });
          if (!it) return toast('Montant positif requis', '#c0392b', 2200);
          m.remove(); this.render(); toast('Revenu ajouté ✓', 'var(--green)', 1500);
        };
        setTimeout(() => m.querySelector('#fi-a').focus(), 30);
      });
    },
    /** Import CSV : fichier ou collage → colonnes devinées (modifiables) → aperçu → import. */
    importWizard(project, category) {
      this._modal('⬆ Importer des revenus (CSV)', `<p class="jb-hint">Exporte le rapport depuis la plateforme (AdMob : Rapports → Exporter en CSV ; Ko-fi : Payments → Export), puis dépose-le ici. Le fichier est lu sur cet appareil, rien n’est envoyé.</p>
        <input type="file" id="fx-file" accept=".csv,text/csv,text/plain" data-max="5" data-label="Dépose le fichier CSV ou clique pour parcourir">
        <div id="fx-map"></div>`, m => {
        const box = m.querySelector('#fx-map');
        m.querySelector('#fx-file').onchange = async ev => {
          const f = ev.target.files[0]; if (!f) return;
          if (f.size > 5 * 1048576) return toast('Fichier trop lourd (5 Mo max)', '#c0392b', 2500);
          const parsed = parseCSV(await f.text());
          if (!parsed.header.length || !parsed.rows.length) { box.innerHTML = '<p class="jb-hint jb-warn">Fichier vide ou illisible.</p>'; return; }
          const g = guessColumns(parsed.header), col = (id, val, opt) => `<select class="prop-input" id="${id}">${opt ? '<option value="-1">— aucune —</option>' : ''}${parsed.header.map((h, i) => `<option value="${i}"${i === val ? ' selected' : ''}>${esc(h || 'Colonne ' + (i + 1))}</option>`).join('')}</select>`;
          const isAdmob = /admob|estimated earnings|ad unit|bloc d'annonces/i.test(parsed.header.join(' '));
          box.innerHTML = `<p class="jb-hint">${parsed.rows.length} ligne${parsed.rows.length > 1 ? 's' : ''} · séparateur « ${parsed.sep === '\t' ? 'tab' : parsed.sep} »${isAdmob ? ' · format AdMob reconnu' : ''}</p>
            <div class="biz-row"><label class="biz-f"><span>Date</span>${col('fx-d', g.date)}</label><label class="biz-f"><span>Montant</span>${col('fx-a', g.amount)}</label><label class="biz-f"><span>Frais</span>${col('fx-f', g.fee, true)}</label><label class="biz-f"><span>Libellé</span>${col('fx-l', g.label, true)}</label></div>
            <div class="biz-row"><label class="biz-f"><span>Projet</span>${this._projectSelect('fx-p', project)}</label>
              <label class="biz-f"><span>Type</span><select class="prop-input" id="fx-c">${MODELS.filter(x => x[2] !== 'client' || x[0] === 'commission').map(x => `<option value="${x[0]}"${x[0] === (isAdmob ? 'ads' : category) ? ' selected' : ''}>${esc(x[1])}</option>`).join('')}</select></label>
              <label class="biz-f"><span>Statut</span><select class="prop-input" id="fx-s"><option value="estimated"${isAdmob ? ' selected' : ''}>Estimé (ex. gains AdMob non versés)</option><option value="received"${isAdmob ? '' : ' selected'}>Encaissé (reçu)</option></select></label></div>
            <div id="fx-prev" class="fin-prev"></div><div class="biz-card-f"><button class="btn btn-accent" id="fx-go">Importer</button></div>`;
          const map = () => ({ date: +m.querySelector('#fx-d').value, amount: +m.querySelector('#fx-a').value, fee: +m.querySelector('#fx-f').value, label: +m.querySelector('#fx-l').value });
          const prev = () => { const mp = map(); m.querySelector('#fx-prev').innerHTML = parsed.rows.slice(0, 5).map(r => `<div class="fin-mv"><span>${(d => d ? new Date(d).toLocaleDateString('fr-FR') : '<i class="jb-warn">date ?</i>')(parseDate(r[mp.date]))}</span><span>${esc(mp.label >= 0 ? r[mp.label] : '')}</span><b>${eur(num(r[mp.amount]))}</b>${mp.fee >= 0 ? `<em>frais ${eur(Math.abs(num(r[mp.fee])))}</em>` : ''}</div>`).join(''); };
          box.querySelectorAll('select').forEach(s => s.onchange = prev); prev();
          m.querySelector('#fx-go').onclick = () => {
            const c = m.querySelector('#fx-c').value;
            const res = importRows(parsed, map(), { project: m.querySelector('#fx-p').value, category: c, flow: MODEL[c] ? MODEL[c][2] : 'products', status: m.querySelector('#fx-s').value, source: isAdmob ? 'admob' : (f.name || 'fichier').replace(/[^\w.-]+/g, '_').slice(0, 40) });
            m.remove(); this.render();
            toast(`${res.added} revenu${res.added > 1 ? 's' : ''} importé${res.added > 1 ? 's' : ''}${res.skipped ? ' · ' + res.skipped + ' déjà présent' + (res.skipped > 1 ? 's' : '') : ''}${res.invalid ? ' · ' + res.invalid + ' ligne' + (res.invalid > 1 ? 's' : '') + ' ignorée' + (res.invalid > 1 ? 's' : '') : ''}`, 'var(--green)', 3500);
          };
        };
      });
    },

    /* ── Section « Finances du projet » d'un dossier client ── */
    section(w) {
      const key = 'ws:' + w.token, s = state(), t = s.terms[key] || {}, m = summary(key);
      const ms = (t.milestones || []);
      return `<div class="fin-ws" data-key="${esc(key)}">
        <div class="el-chips">${MODELS.filter(x => x[2] === 'client').map(x => `<button type="button" class="el-chip${(t.models || []).includes(x[0]) ? ' on' : ''}" onclick="HubFinance._wsModel('${esc(key)}','${x[0]}',this)">${esc(x[1])}</button>`).join('')}</div>
        <div class="fin-ws-f"><label><span>Budget prévu</span><input class="prop-input" inputmode="decimal" value="${esc(t.budget || '')}" placeholder="€" onchange="HubFinance.setTerms('${esc(key)}',{budget:this.value})"></label>
          <label><span>Montant convenu</span><input class="prop-input" inputmode="decimal" value="${esc(t.agreed || '')}" placeholder="${m.agreed ? esc(String(m.agreed)) : '€'}" onchange="HubFinance.setTerms('${esc(key)}',{agreed:this.value});HubFinance._wsRedraw('${esc(key)}')"></label>
          <label><span>Acompte</span><input class="prop-input" inputmode="decimal" value="${esc(t.deposit || '')}" placeholder="€" onchange="HubFinance.setTerms('${esc(key)}',{deposit:this.value});HubFinance._wsRedraw('${esc(key)}')"></label></div>
        ${(t.models || []).includes('milestones') ? `<div class="fin-ms">${ms.map((x, i) => `<label class="fin-li${x.done ? ' done' : ''}"><input type="checkbox"${x.done ? ' checked' : ''} onchange="HubFinance._wsMilestone('${esc(key)}',${i},this.checked)"><span>${esc(x.label)} — ${eur(x.amount)}</span></label>`).join('')}<button type="button" class="cw-mini-btn" onclick="HubFinance._wsAddMilestone('${esc(key)}')">＋ Étape</button></div>` : ''}
        <div class="mp-kpis fin-ws-k"><div><small>Convenu</small><b>${eur(m.agreed)}</b></div><div><small>Facturé</small><b>${eur(m.invoiced)}</b></div><div><small>Encaissé</small><b>${eur(m.received)}</b></div><div><small>Reste à percevoir</small><b>${eur(m.remaining)}</b></div>
          <div><small>Dépenses + frais</small><b>${eur(m.expenses + m.fees)}</b></div><div class="${m.netReal < 0 ? 'mp-bad' : 'mp-good'}"><small>Net réel</small><b>${eur(m.netReal)}</b></div><div><small>Net estimé</small><b>${eur(m.netEstimated)}</b></div><div><small>Acompte</small><b>${m.deposit ? eur(m.deposit) + (m.received >= m.deposit ? ' ✓' : '') : '—'}</b></div></div>
        ${m.history.length ? `<div class="fin-hist">${m.history.slice(0, 8).map(h => `<div class="fin-mv"><span>${new Date(h.date).toLocaleDateString('fr-FR')}</span><span>${esc(h.label)}</span><b class="${h.type === 'expense' ? 'neg' : ''}">${h.type === 'expense' ? '−' : ''}${eur(h.amount)}</b></div>`).join('')}</div>` : ''}
        <div class="sys-row"><button type="button" class="cw-mini-btn" onclick="Biz.openExpense({project:'${esc(key)}',onSaved:()=>HubFinance._wsRedraw('${esc(key)}')})">＋ Dépense du projet</button><button type="button" class="cw-mini-btn" onclick="showPage('finances')">Vue Finances</button></div></div>`;
    },
    _wsRedraw(key) { const box = document.querySelector('.fin-ws[data-key="' + (window.CSS && CSS.escape ? CSS.escape(key) : key) + '"]'); const w = workspaces().find(x => 'ws:' + x.token === key); if (box && w) box.outerHTML = this.section(w); },
    _wsModel(key, model, btn) { const t = state().terms[key] || {}, ms = new Set(t.models || []); ms.has(model) ? ms.delete(model) : ms.add(model); setTerms(key, { models: [...ms] }); this._wsRedraw(key); },
    _wsMilestone(key, i, done) { const t = state().terms[key] || {}, l = (t.milestones || []).slice(); if (l[i]) l[i] = { ...l[i], done }; setTerms(key, { milestones: l }); this._wsRedraw(key); },
    _wsAddMilestone(key) {
      const label = prompt('Nom de l’étape (ex. Maquettes validées)'); if (!label) return;
      const amount = num(prompt('Montant de l’étape (€)', '0'));
      const t = state().terms[key] || {}; setTerms(key, { milestones: [...(t.milestones || []), { label: label.trim().slice(0, 80), amount, done: false }] }); this._wsRedraw(key);
    },
  };
  window.HubFinance = FIN;
})();
