/* ══════════════════════════════════════════════════════════════
   EMPLOI (v3.30) — trouver des offres et envoyer des candidatures ADAPTÉES.
   Recherche : quatre API publiques et gratuites, chacune citée et liée
   (leurs conditions l'exigent) — Remote OK et Arbeitnow (CORS ouvert, appel
   direct), Remotive et Himalayas (relais /api/jobs, cache 6 h / 1 h).
   Les offres sont classées selon TON profil (métier, profil créatif de la
   page Outils, tags de tes projets).
   Candidature : pour une offre, le hub choisit tes projets les plus proches,
   prépare un lien de ton portfolio déjà filtré sur le bon tag (#tag=…),
   rédige l'objet et le message (français ou anglais selon l'offre) depuis ton
   modèle ; tu relis, tu envoies (e-mail ou page de l'offre), c'est suivi.
   Suivi : À envoyer → Envoyée → Entretien → Offre / Refusée, relance
   proposée 7 jours après l'envoi (notification locale).
   Rien n'est envoyé sans toi. Données : hub_jobs (sauvegarde GitHub privée).
══════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  const KEY = 'hub_jobs';
  const DAY = 86400000;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const low = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const txt = (v, n) => String(v == null ? '' : v).replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/&#0?39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim().slice(0, n || 9999);
  const https = u => { try { const x = new URL(String(u || '')); return x.protocol === 'https:' ? x.href : ''; } catch { return ''; } };
  const toast = (m, c, d) => { try { showToast(m, c, d); } catch {} };

  const STATUS = [['todo', 'À envoyer', '📝'], ['sent', 'Envoyée', '📤'], ['interview', 'Entretien', '💬'], ['offer', 'Offre', '🎉'], ['no', 'Refusée', '✕']];
  const SOURCES = {
    himalayas: { label: 'Himalayas', home: 'https://himalayas.app' },
    remoteok: { label: 'Remote OK', home: 'https://remoteok.com' },
    arbeitnow: { label: 'Arbeitnow', home: 'https://www.arbeitnow.com' },
    remotive: { label: 'Remotive', home: 'https://remotive.com' },
  };
  /* Profil créatif (page Outils) → recherche en anglais (les tableaux d'offres le sont) + mots repérés. */
  const PROFILE_Q = {
    graphiste: ['graphic designer', ['graphic', 'designer', 'design', 'brand', 'branding', 'visual', 'graphiste', 'thumbnail', 'logo', 'print']],
    photo: ['photographer', ['photo', 'photographer', 'retouch', 'lightroom', 'photographe']],
    video: ['video editor', ['video', 'editor', 'premiere', 'davinci', 'youtube', 'montage', 'filmmaker']],
    '3d': ['3d artist', ['3d', 'blender', 'cinema 4d', 'render', 'cgi', 'modeling', 'modeler']],
    motion: ['motion designer', ['motion', 'animation', 'animator', 'after effects', 'lottie']],
    uiux: ['product designer', ['ui', 'ux', 'product designer', 'figma', 'web design', 'interface']],
    illustration: ['illustrator', ['illustrat', 'artist', 'drawing', 'concept art']],
    audio: ['sound designer', ['audio', 'sound', 'music', 'mixing']],
  };
  const OSS = [
    { id: 'rxresume', name: 'Reactive Resume', url: 'https://rxresu.me/', icon: '📄', desc: 'CV gratuit et open source, modèles soignés, export PDF' },
    { id: 'openresume', name: 'OpenResume', url: 'https://www.open-resume.com/', icon: '🧾', desc: 'CV open source + test de lecture par les logiciels de recrutement' },
    { id: 'resumematcher', name: 'Resume Matcher', url: 'https://resumematcher.fyi/', icon: '🎯', desc: 'Compare ton CV à une offre (open source)' },
  ];
  const TPL = {
    fr: { subject: 'Candidature — {poste} · {nom}', body: 'Bonjour{contact},\n\nJe découvre votre offre « {poste} »{chez} et je vous propose ma candidature.\n\nJe suis {metier}. Quelques projets proches de ce que vous recherchez :\n{projets}\n\nMon portfolio, filtré pour ce poste : {portfolio}\n\nJe suis disponible pour en parler quand vous le souhaitez.\n\nBien à vous,\n{nom}{email}' },
    en: { subject: 'Application — {poste} · {nom}', body: 'Hello{contact},\n\nI came across your “{poste}” opening{chez} and would love to apply.\n\nI’m a {metier}. A few projects close to what you’re looking for:\n{projets}\n\nMy portfolio, filtered for this role: {portfolio}\n\nHappy to talk whenever suits you.\n\nBest regards,\n{nom}{email}' },
  };

  /* ── Données ── */
  function load() {
    let v = {}; try { v = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch {}
    return { apps: Array.isArray(v.apps) ? v.apps : [], q: String(v.q || ''), sources: Array.isArray(v.sources) ? v.sources.filter(s => SOURCES[s]) : Object.keys(SOURCES),
      remoteOnly: v.remoteOnly !== false, template: v.template && typeof v.template === 'object' ? v.template : {}, notified: v.notified || {} };
  }
  function save(s) { try { localStorage.setItem(KEY, JSON.stringify({ ...s, apps: s.apps.slice(0, 400) })); return true; } catch { toast('Stockage plein — non enregistré', '#c0392b', 3000); return false; } }

  /* ── Fonctions pures (testées) ── */
  /** Offre d'une source → forme commune ; null si inutilisable (adresse non https…). */
  function normalize(src, j) {
    if (!j || typeof j !== 'object') return null;
    let o;
    if (src === 'himalayas') o = { title: j.title, company: j.companyName, url: j.applicationLink || j.guid, location: (j.locationRestrictions || []).join(', ') || 'Monde', type: j.employmentType, date: (Number(j.pubDate) || 0) * 1000, tags: [...(j.categories || []), ...(j.parentCategories || [])].map(t => String(t).replace(/-/g, ' ')), excerpt: j.excerpt || j.description, salary: j.minSalary ? `${j.minSalary}–${j.maxSalary || ''} ${j.currency || ''}/${j.salaryPeriod === 'hourly' ? 'h' : 'an'}` : '', remote: true };
    else if (src === 'remoteok') o = { title: j.position, company: j.company, url: j.url || j.apply_url, location: j.location || 'Monde', type: '', date: (Number(j.epoch) || 0) * 1000 || Date.parse(j.date || '') || 0, tags: j.tags || [], excerpt: j.description, salary: j.salary_min ? `${Math.round(j.salary_min / 1000)}–${Math.round((j.salary_max || j.salary_min) / 1000)} k$/an` : '', remote: true };
    else if (src === 'arbeitnow') o = { title: j.title, company: j.company_name, url: j.url, location: j.location || '', type: (j.job_types || []).join(', '), date: (Number(j.created_at) || 0) * 1000, tags: j.tags || [], excerpt: j.description, salary: '', remote: !!j.remote };
    else if (src === 'remotive') o = { ...j };   // déjà au bon format (relais)
    else return null;
    const url = https(o.url);
    if (!url || !txt(o.title)) return null;
    const out = { id: src + ':' + url, source: src, title: txt(o.title, 140), company: txt(o.company, 80), url, location: txt(o.location, 80), type: txt(o.type, 40), date: Number(o.date) || 0,
      tags: [...new Set((o.tags || []).map(t => txt(t, 30)).filter(Boolean))].slice(0, 8), excerpt: txt(o.excerpt, 420), salary: txt(o.salary, 60), remote: !!o.remote };
    out.kind = kindOf(out);
    return out;
  }
  /** Emploi salarié (CDI, CDD, stage, alternance…) ou mission freelance (prestation, contrat, à la mission). */
  function kindOf(job) {
    const t = low([job.type, job.title, (job.tags || []).join(' ')].join(' '));
    if (/freelanc|free-lance|contractor|contract\b|contrat de prestation|prestation|consultant|a la mission|mission ponctuelle|ponctuel|part[- ]?time|temps partiel|temporary|gig\b|commission|auto-?entrepreneur|independant|1099/.test(t)) return 'mission';
    return 'job';
  }
  /** Même offre publiée sur plusieurs tableaux : on n'en garde qu'une. */
  function dedupe(list) {
    const seen = new Set();
    return list.filter(j => { const k = low(j.title).replace(/[^a-z0-9]+/g, ' ').trim() + '|' + low(j.company).replace(/[^a-z0-9]+/g, ''); if (seen.has(k)) return false; seen.add(k); return true; });
  }
  /** Mots qui décrivent le créateur (métier, profil, tags des projets). */
  function profileWords(ctx) {
    const words = new Set();
    (ctx.profile || []).forEach(p => (PROFILE_Q[p] ? PROFILE_Q[p][1] : []).forEach(w => words.add(w)));
    low(ctx.job).split(/[^a-z0-9]+/).filter(w => w.length > 2).forEach(w => words.add(w));
    (ctx.tags || []).forEach(t => { const w = low(t).trim(); if (w.length > 1) words.add(w); });
    return [...words];
  }
  /** Pertinence 0–100 d'une offre pour ce profil (titre compte triple, tags double). */
  function score(job, words) {
    if (!words.length) return 0;
    const title = low(job.title), tags = low((job.tags || []).join(' ')), body = low(job.excerpt);
    let pts = 0, max = 0;
    words.forEach(w => { max += 3; if (title.includes(w)) pts += 3; else if (tags.includes(w)) pts += 2; else if (body.includes(w)) pts += 1; });
    return Math.min(100, Math.round(pts / Math.max(6, max * 0.35) * 100));
  }
  /** Langue de l'offre : anglais par défaut, français si les mots français dominent. */
  function langOf(text) {
    const t = ' ' + low(text) + ' ';
    const fr = (t.match(/ (le|la|les|des|une|vous|nous|pour|avec|est|sur|dans|poste|profil|experience) /g) || []).length;
    const en = (t.match(/ (the|and|you|with|for|our|are|will|role|team|your|this) /g) || []).length;
    return fr > en ? 'fr' : 'en';
  }
  /** Projets du portfolio les plus proches de l'offre (tags et titre). */
  function pickProjects(job, projects, n) {
    const text = low(job.title + ' ' + (job.tags || []).join(' ') + ' ' + job.excerpt);
    return (projects || []).map((p, i) => {
      const tags = (p.tags || []).map(low);
      const hit = tags.filter(t => t && text.includes(t)).length * 3 + low(p.title).split(/[^a-z0-9]+/).filter(w => w.length > 3 && text.includes(w)).length;
      return { p, s: hit, i };
    }).sort((a, b) => b.s - a.s || a.i - b.i).slice(0, n || 3).map(x => x.p);
  }
  /** Tag du portfolio le plus proche : sert au lien filtré #tag=… */
  function bestTag(job, tags) {
    const text = low(job.title + ' ' + (job.tags || []).join(' ') + ' ' + job.excerpt);
    return (tags || []).map(t => ({ t, s: (text.match(new RegExp('\\b' + low(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'g')) || []).length })).filter(x => x.s).sort((a, b) => b.s - a.s)[0]?.t || '';
  }
  /** Objet et message prêts à relire. */
  function compose(job, ctx) {
    const lang = ctx.lang || langOf(job.title + ' ' + job.excerpt);
    const tpl = { ...TPL[lang], ...((ctx.template || {})[lang] || {}) };
    const fill = s => s.replace(/\{(\w+)\}/g, (m, k) => ({
      poste: job.title, entreprise: job.company || '', nom: ctx.name || '', metier: ctx.job || (lang === 'fr' ? 'créatif indépendant' : 'freelance creative'),
      contact: ctx.contact ? ' ' + ctx.contact : '', chez: job.company ? (lang === 'fr' ? ' chez ' : ' at ') + job.company : '',
      projets: (ctx.projects || []).map(p => '• ' + p.title + (p.link ? ' — ' + p.link : '')).join('\n') || (lang === 'fr' ? '• (ajoute tes projets dans le portfolio)' : '• (add projects to your portfolio)'),
      portfolio: ctx.portfolio || '', email: ctx.email ? '\n' + ctx.email : '',
    }[k] ?? m));
    return { lang, subject: fill(tpl.subject), body: fill(tpl.body) };
  }
  /** Relances dues : envoyée il y a 7 jours ou plus, sans réponse. */
  function followUps(apps, now) {
    return (apps || []).filter(a => a.status === 'sent' && a.sentAt && now - a.sentAt >= 7 * DAY && !(a.followedAt && now - a.followedAt < 7 * DAY));
  }

  /* ── Contexte du créateur ── */
  function ctx() {
    let c = {}; try { c = SiteConfig.get(); } catch {}
    let profile = []; try { profile = window.Toolbox ? Toolbox.links.profile().ids : []; } catch {}
    const projects = typeof getProjects === 'function' ? getProjects() : [];
    const tags = typeof edTagCatalog === 'function' ? edTagCatalog() : [...new Set(projects.flatMap(p => p.tags || []))];
    let biz = {}; try { biz = window.Biz ? Biz.get() : {}; } catch {}
    const site = https(c.customDomain) || https(c.lastDeploy && c.lastDeploy.url) || https(c.siteUrl);
    return { cfg: c, profile, projects, tags, job: (c.seo && c.seo.jobTitle) || '', name: c.siteName || biz.name || '', email: c.email || biz.email || '', site };
  }
  function projectLink(p, site) {
    try { if (site && window.SiteSEO && SiteSEO.projectPath) { const path = SiteSEO.projectPath(p); if (path) return site.replace(/\/?$/, '/') + path; } } catch {}
    return https(p.url) || '';
  }
  function defaultQuery(c) { const p = (c.profile || []).find(x => PROFILE_Q[x]); return p ? PROFILE_Q[p][0] : (c.job || 'designer'); }
  function relayOrigin() {
    if (/\.pages\.dev$/.test(location.hostname)) return location.origin;
    try { const b = localStorage.getItem('souanpt_relay_base'); if (b && /^https:\/\//.test(b)) return b; } catch {}
    return 'https://souanptjub.pages.dev';
  }
  async function getJSON(url, ms) {
    const r = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout ? AbortSignal.timeout(ms || 12000) : undefined });
    if (!r.ok) throw new Error(String(r.status));
    return r.json();
  }
  async function fetchSource(src, q) {
    const enc = encodeURIComponent;
    if (src === 'himalayas') return ((await getJSON(relayOrigin() + '/api/jobs?src=himalayas&search=' + enc(q.slice(0, 80)))).jobs || []).map(j => normalize(src, j));
    if (src === 'remoteok') { const tag = low(q).split(/\s+/).pop() || 'design'; return (await getJSON('https://remoteok.com/api?tag=' + enc(tag))).filter(j => j && j.position).map(j => normalize(src, j)); }
    if (src === 'arbeitnow') {
      const terms = low(q).split(/\s+/).filter(w => w.length > 2);
      return ((await getJSON('https://www.arbeitnow.com/api/job-board-api')).data || []).map(j => normalize(src, j))
        .filter(j => j && (!terms.length || terms.some(w => low(j.title + ' ' + j.tags.join(' ')).includes(w))));
    }
    if (src === 'remotive') return ((await getJSON(relayOrigin() + '/api/jobs?src=remotive&search=' + enc(q.slice(0, 80)))).jobs || []).map(j => normalize(src, j));
    return [];
  }

  /* ── Interface ── */
  const Jobs = {
    STATUS, SOURCES, OSS, kindOf, normalize, dedupe, profileWords, score, langOf, pickProjects, bestTag, compose, followUps,
    _tab: 'search', _results: null, _errors: [], _filter: '', _kind: '',
    render() {
      const root = document.getElementById('jobs-root'); if (!root) return;
      const s = load(), due = followUps(s.apps, Date.now()).length;
      const tabs = [['search', '🔎', 'Rechercher'], ['apps', '📋', 'Candidatures' + (s.apps.length ? ' · ' + s.apps.length : '')]];
      root.innerHTML = `<div class="tb-tabs" role="tablist">${tabs.map(([k, i, l]) => `<button type="button" role="tab" aria-selected="${this._tab === k}" class="${this._tab === k ? 'on' : ''}" data-tab="${k}">${i} ${l}${k === 'apps' && due ? ` <span class="jb-due">${due}</span>` : ''}</button>`).join('')}
        <span class="tb-safe">Rien n’est envoyé sans toi</span></div><div class="gc tb-panel" id="jb-panel"></div>`;
      root.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { this._tab = b.dataset.tab; this.render(); });
      this._tab === 'apps' ? this._apps() : this._search();
    },
    _search() {
      const p = document.getElementById('jb-panel'), s = load(), c = ctx();
      const q = s.q || defaultQuery(c);
      p.innerHTML = `<form class="jb-form" id="jb-form" autocomplete="off">
          <input class="prop-input" id="jb-q" maxlength="80" value="${esc(q)}" placeholder="Poste recherché (en anglais : graphic designer, motion designer…)" aria-label="Poste recherché">
          <button type="submit" class="btn btn-accent">Rechercher</button></form>
        <div class="jb-opts">${Object.entries(SOURCES).map(([k, v]) => `<label class="jb-src"><input type="checkbox" data-src="${k}"${s.sources.includes(k) ? ' checked' : ''}> ${v.label}</label>`).join('')}
          <label class="jb-src"><input type="checkbox" id="jb-remote"${s.remoteOnly ? ' checked' : ''}> Télétravail seulement</label></div>
        <div id="jb-res">${this._results ? this._list(this._results, s) : `<p class="jb-hint">Classement selon ton profil : ${esc(profileWords(c).slice(0, 8).join(', ') || 'renseigne ton métier dans Référencement ou ton profil dans Outils')}.</p>`}</div>
        <div class="jb-oss"><div class="lk-h">Outils open source pour candidater</div><div class="jb-oss-g">${OSS.map(o => `<div class="lk-rc"><span class="lk-ic">${o.icon}</span><span class="lk-tx"><b>${esc(o.name)}</b><small>${esc(o.desc)}</small></span><button type="button" class="lk-rc-b" data-oss-open="${o.id}" title="Ouvrir" aria-label="Ouvrir ${esc(o.name)}">↗</button><button type="button" class="lk-rc-b lk-rc-add" data-oss-add="${o.id}" title="Ajouter à mes raccourcis (dossier Emploi)">＋</button></div>`).join('')}</div></div>
        <p class="jb-credit">Offres fournies par ${Object.values(SOURCES).map(v => `<a href="${v.home}" target="_blank" rel="noopener">${v.label}</a>`).join(', ')} — chaque offre renvoie vers sa page d’origine.</p>`;
      p.querySelector('#jb-form').onsubmit = ev => { ev.preventDefault(); this.search(); };
      p.querySelectorAll('[data-src],#jb-remote').forEach(i => i.onchange = () => { const st = load(); st.sources = [...p.querySelectorAll('[data-src]:checked')].map(x => x.dataset.src); st.remoteOnly = p.querySelector('#jb-remote').checked; save(st); if (this._results) document.getElementById('jb-res').innerHTML = this._list(this._results, st), this._bindList(); });
      p.querySelectorAll('[data-oss-open]').forEach(b => b.onclick = () => { const o = OSS.find(x => x.id === b.dataset.ossOpen); if (o) window.open(o.url, '_blank', 'noopener,noreferrer'); });
      p.querySelectorAll('[data-oss-add]').forEach(b => b.onclick = () => {
        const o = OSS.find(x => x.id === b.dataset.ossAdd); if (!o) return;
        if (!window.Toolbox) { if (window.HubLazy) HubLazy.need('toolbox').then(() => b.click()).catch(() => toast('Outils indisponibles (réseau)', '#c0392b', 2500)); return; }
        const L = Toolbox.links, folder = L.addFolder('Emploi'), it = L.add({ name: o.name, url: o.url, icon: o.icon, desc: o.desc, cat: 'Emploi', folder });
        toast(it ? '« ' + o.name + ' » ajouté dans Outils › Emploi ✓' : 'Ajout impossible', it ? 'var(--green)' : '#c0392b', 2200);
      });
      this._bindList();
    },
    async search() {
      const st = load(), q = (document.getElementById('jb-q')?.value || '').trim();
      if (!q) return toast('Indique un poste à rechercher', '#e4b24a');
      st.q = q; save(st);
      const res = document.getElementById('jb-res');
      res.innerHTML = '<div class="bq-load"><span class="bq-spin" aria-hidden="true"></span>Recherche sur ' + st.sources.map(k => SOURCES[k].label).join(', ') + '…</div>';
      this._errors = [];
      const all = await Promise.all(st.sources.map(src => fetchSource(src, q).catch(() => { this._errors.push(SOURCES[src].label); return []; })));
      const c = ctx(), words = profileWords({ ...c, job: c.job + ' ' + q });
      this._results = dedupe(all.flat().filter(Boolean)).map(j => ({ ...j, score: score(j, words) }))
        .sort((a, b) => b.score - a.score || b.date - a.date).slice(0, 80);
      if (document.getElementById('jb-res')) { document.getElementById('jb-res').innerHTML = this._list(this._results, load()); this._bindList(); }
    },
    _list(list, st) {
      const tracked = new Set(st.apps.map(a => a.url));
      const shown = list.filter(j => !st.remoteOnly || j.remote).filter(j => st.sources.includes(j.source)).filter(j => !this._kind || j.kind === this._kind);
      const kinds = [['', 'Tout'], ['job', '👔 Emploi salarié'], ['mission', '🤝 Mission freelance']];
      const ago = t => { if (!t) return ''; const d = Math.round((Date.now() - t) / DAY); return d <= 0 ? "aujourd’hui" : d === 1 ? 'hier' : 'il y a ' + d + ' j'; };
      return (this._errors.length ? `<p class="jb-hint jb-warn">Indisponible pour le moment : ${esc(this._errors.join(', '))}.</p>` : '')
        + `<div class="jb-chips">${kinds.map(([k, l]) => `<button type="button" class="lk-chip${this._kind === k ? ' on' : ''}" data-kind="${k}">${l} · ${list.filter(j => !k || j.kind === k).length}</button>`).join('')}</div>`
        + `<p class="jb-hint">${shown.length} offre${shown.length > 1 ? 's' : ''}, les plus proches de ton profil en premier.</p>`
        + (shown.map(j => `<article class="jb-job" data-job="${esc(j.id)}">
            <div class="jb-jh"><b>${esc(j.title)} <span class="jb-kind ${j.kind}">${j.kind === 'mission' ? 'Freelance' : 'Salarié'}</span></b>${j.score >= 40 ? `<span class="jb-match" title="Correspondance avec ton profil">★ ${j.score} %</span>` : ''}</div>
            <div class="jb-meta">${esc(j.company || '—')} · ${esc(j.location || 'Monde')}${j.type ? ' · ' + esc(j.type) : ''}${j.salary ? ' · ' + esc(j.salary) : ''} · ${ago(j.date)}</div>
            ${j.tags.length ? `<div class="jb-tags">${j.tags.slice(0, 5).map(t => `<i>${esc(t)}</i>`).join('')}</div>` : ''}
            <div class="jb-act"><a class="jb-via" href="${esc(j.url)}" target="_blank" rel="noopener">via ${esc(SOURCES[j.source].label)} ↗</a>
              <button type="button" class="btn btn-ghost" data-track="${esc(j.id)}"${tracked.has(j.url) ? ' disabled' : ''}>${tracked.has(j.url) ? '✓ Suivie' : '＋ Suivre'}</button>
              <button type="button" class="btn btn-accent" data-prep="${esc(j.id)}">✉ Préparer</button></div></article>`).join('') || '<p class="jb-hint">Aucune offre : essaie un autre intitulé (en anglais) ou d’autres sources.</p>');
    },
    _bindList() {
      const res = document.getElementById('jb-res'); if (!res || !this._results) return;
      const byId = id => this._results.find(j => j.id === id);
      res.querySelectorAll('[data-kind]').forEach(b => b.onclick = () => { this._kind = b.dataset.kind; res.innerHTML = this._list(this._results, load()); this._bindList(); });
      res.querySelectorAll('[data-track]').forEach(b => b.onclick = () => { const j = byId(b.dataset.track); if (j && this.track(j)) { b.disabled = true; b.textContent = '✓ Suivie'; } });
      res.querySelectorAll('[data-prep]').forEach(b => b.onclick = () => { const j = byId(b.dataset.prep); if (j) this.prepare(this.track(j, true)); });
    },
    /** Ajoute une offre au suivi (une seule fois) et renvoie la candidature. */
    track(j, quiet) {
      const st = load();
      let a = st.apps.find(x => x.url === j.url);
      if (!a) { a = { id: 'j' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), title: j.title, company: j.company, url: j.url, source: j.source || 'manual', location: j.location || '', tags: j.tags || [], excerpt: j.excerpt || '', email: j.email || '', status: 'todo', kind: j.kind || kindOf(j), createdAt: Date.now() }; st.apps.unshift(a); save(st); if (!quiet) toast('Ajoutée à tes candidatures ✓', 'var(--green)', 1600); }
      this.badge();
      return a;
    },
    _apps() {
      const p = document.getElementById('jb-panel'), st = load(), now = Date.now(), due = new Set(followUps(st.apps, now).map(a => a.id));
      const counts = Object.fromEntries(STATUS.map(([k]) => [k, st.apps.filter(a => a.status === k).length]));
      const list = st.apps.filter(a => !this._filter || (this._filter === 'due' ? due.has(a.id) : a.status === this._filter)).filter(a => !this._akind || (a.kind || 'job') === this._akind);
      const sentWeek = st.apps.filter(a => a.sentAt && now - a.sentAt < 7 * DAY).length;
      const answered = st.apps.filter(a => ['interview', 'offer', 'no'].includes(a.status)).length, sent = st.apps.filter(a => a.sentAt).length;
      p.innerHTML = `<div class="jb-kpis"><div><b>${sentWeek}</b><small>envoyées cette semaine</small></div><div><b>${sent ? Math.round(answered / sent * 100) : 0} %</b><small>taux de réponse</small></div><div><b>${counts.interview}</b><small>entretien${counts.interview > 1 ? 's' : ''}</small></div><div><b>${due.size}</b><small>à relancer</small></div></div>
        <div class="jb-chips">${[['', 'Tout'], ['job', '👔 Salarié'], ['mission', '🤝 Freelance']].map(([k, l]) => `<button type="button" class="lk-chip${(this._akind || '') === k ? ' on' : ''}" data-akind="${k}">${l} · ${st.apps.filter(a => !k || (a.kind || 'job') === k).length}</button>`).join('')}</div>
        <div class="jb-chips"><button type="button" class="lk-chip${!this._filter ? ' on' : ''}" data-f="">Toutes · ${st.apps.length}</button>${due.size ? `<button type="button" class="lk-chip${this._filter === 'due' ? ' on' : ''}" data-f="due">🔔 À relancer · ${due.size}</button>` : ''}${STATUS.map(([k, l, i]) => `<button type="button" class="lk-chip${this._filter === k ? ' on' : ''}" data-f="${k}">${i} ${l} · ${counts[k]}</button>`).join('')}</div>
        <div class="jb-apps">${list.map(a => `<div class="jb-app${due.has(a.id) ? ' due' : ''}" data-app="${esc(a.id)}">
            <div class="jb-at"><b>${esc(a.title)} <span class="jb-kind ${a.kind || 'job'}">${a.kind === 'mission' ? 'Freelance' : 'Salarié'}</span>${a.workspace ? ' <span class="jb-kind ws">→ projet</span>' : ''}</b><small>${esc(a.company || '—')}${a.sentAt ? ' · envoyée le ' + new Date(a.sentAt).toLocaleDateString('fr-FR') : ' · ajoutée le ' + new Date(a.createdAt).toLocaleDateString('fr-FR')}${due.has(a.id) ? ' · <span class="jb-warn">à relancer</span>' : ''}</small></div>
            <select class="prop-input jb-st" data-st="${esc(a.id)}" aria-label="Statut">${STATUS.map(([k, l, i]) => `<option value="${k}"${a.status === k ? ' selected' : ''}>${i} ${l}</option>`).join('')}</select>
            <span class="el-act">${a.kind === 'mission' ? `<button type="button" data-proj="${esc(a.id)}" title="${a.workspace ? 'Ouvrir le dossier client' : 'Mission acceptée : créer le client et le projet'}" aria-label="Projet client">${a.workspace ? '📂' : '🤝'}</button>` : ''}<button type="button" data-prep2="${esc(a.id)}" title="${a.status === 'todo' ? 'Préparer la candidature' : due.has(a.id) ? 'Préparer la relance' : 'Revoir le message'}" aria-label="Préparer">✉</button>${a.url ? `<a class="jb-ic" href="${esc(a.url)}" target="_blank" rel="noopener" title="Ouvrir l’offre" aria-label="Ouvrir l’offre">↗</a>` : ''}<button type="button" data-rm="${esc(a.id)}" title="Retirer" aria-label="Retirer">✕</button></span></div>`).join('') || '<p class="jb-hint">Aucune candidature ici. Suis une offre depuis Rechercher, ou ajoute-en une.</p>'}</div>
        <form class="el-form jb-add" id="jb-add" autocomplete="off"><div class="lk-h">＋ Ajouter une offre trouvée ailleurs</div>
          <div class="lk-fields"><input class="prop-input" id="ja-title" maxlength="140" placeholder="Poste *" required><input class="prop-input" id="ja-company" maxlength="80" placeholder="Entreprise"><input class="prop-input" id="ja-url" maxlength="300" placeholder="Lien de l’offre (https://…)"><input class="prop-input" id="ja-email" type="email" maxlength="120" placeholder="E-mail du recruteur (facultatif)"><select class="prop-input" id="ja-kind" aria-label="Type"><option value="job">👔 Emploi salarié</option><option value="mission">🤝 Mission freelance</option></select></div>
          <div class="sys-row"><button type="submit" class="btn btn-accent" style="font-size:10px">Ajouter</button></div></form>`;
      p.querySelectorAll('[data-f]').forEach(b => b.onclick = () => { this._filter = b.dataset.f; this._apps(); });
      p.querySelectorAll('[data-proj]').forEach(b => b.onclick = () => this.toProject(b.dataset.proj));
      p.querySelectorAll('[data-akind]').forEach(b => b.onclick = () => { this._akind = b.dataset.akind; this._apps(); });
      p.querySelectorAll('[data-st]').forEach(sel => sel.onchange = () => this.setStatus(sel.dataset.st, sel.value));
      p.querySelectorAll('[data-prep2]').forEach(b => b.onclick = () => { const a = load().apps.find(x => x.id === b.dataset.prep2); if (a) this.prepare(a, due.has(a.id)); });
      p.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { const s2 = load(), a = s2.apps.find(x => x.id === b.dataset.rm); if (!a || !confirm('Retirer « ' + a.title + ' » du suivi ?')) return; s2.apps = s2.apps.filter(x => x.id !== a.id); save(s2); this.render(); });
      p.querySelector('#jb-add').onsubmit = ev => {
        ev.preventDefault(); const v = id => p.querySelector('#' + id).value.trim();
        const url = v('ja-url') ? https(/^https?:/i.test(v('ja-url')) ? v('ja-url') : 'https://' + v('ja-url')) : '';
        if (v('ja-url') && !url) return toast('Lien invalide (https://…)', '#c0392b', 2200);
        const st2 = load(); st2.apps.unshift({ id: 'j' + Date.now().toString(36), title: v('ja-title').slice(0, 140), company: v('ja-company').slice(0, 80), url, email: v('ja-email').slice(0, 120), source: 'manual', tags: [], excerpt: '', status: 'todo', kind: v('ja-kind') === 'mission' ? 'mission' : 'job', createdAt: Date.now() });
        save(st2); this.render(); toast('Offre ajoutée ✓', 'var(--green)', 1500);
      };
    },
    /** Mission freelance acceptée → fiche client (si absente) + dossier projet privé dans Clients & Projets.
        Un emploi salarié reste une candidature : jamais converti. */
    toProject(id) {
      const st = load(), a = st.apps.find(x => x.id === id);
      if (!a || a.kind !== 'mission' || !window.ClientWorkspace) return;
      if (a.workspace && ClientWorkspace.get(a.workspace)) { showPage('cp'); ClientWorkspace.open(a.workspace); return; }
      const clientName = (a.company || '').trim() || (prompt('Nom du client pour cette mission', '') || '').trim();
      if (!clientName) return;
      if (!confirm('Créer le projet « ' + a.title + ' » pour « ' + clientName + ' » ?\n\n• fiche client (si elle n’existe pas encore)\n• dossier projet privé dans Clients & Projets\n\nLa candidature reste dans ton suivi, reliée au dossier. Rien n’est envoyé au client.')) return;
      let clients = []; try { clients = JSON.parse(localStorage.getItem('hub_clients') || '[]'); } catch {}
      if (!Array.isArray(clients)) clients = [];
      let client = clients.find(c => String(c.name || '').trim().toLocaleLowerCase('fr') === clientName.toLocaleLowerCase('fr'));
      if (!client) { client = { id: (crypto.randomUUID ? crypto.randomUUID() : 'c' + Date.now().toString(36)), name: clientName.slice(0, 120), type: '', status: 'active', progress: 0, revenue: 0, source: 'emploi', createdAt: Date.now() }; clients.push(client); localStorage.setItem('hub_clients', JSON.stringify(clients)); }
      const token = (crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '') : Date.now().toString(36) + Math.random().toString(36).slice(2)).slice(0, 20);
      ClientWorkspace.ensure(token, { clientId: client.id, clientName: client.name, projectName: a.title.slice(0, 120), projectType: 'Mission', stage: 'request', localOnly: true });
      a.workspace = token; a.convertedAt = Date.now(); if (a.status === 'todo' || a.status === 'sent' || a.status === 'interview') a.status = 'offer';
      save(st);
      try { if (window.CP) { CP._links = CP._mergeLinks(CP._links.filter(l => !l.localOnly)); CP.invalidateSearch && CP.invalidateSearch(); } } catch {}
      toast('Projet « ' + a.title + ' » créé dans Clients & Projets ✓', 'var(--green)', 2600);
      showPage('cp'); ClientWorkspace.open(token);
    },
    setStatus(id, status) {
      const st = load(), a = st.apps.find(x => x.id === id); if (!a || !STATUS.some(s => s[0] === status)) return;
      a.status = status; if (status === 'sent' && !a.sentAt) a.sentAt = Date.now();
      save(st); this.render(); this.badge();
    },
    /** Fenêtre de candidature : projets choisis, lien filtré, message à relire. */
    prepare(a, followUp) {
      if (!a) return;
      document.getElementById('jb-modal')?.remove();
      const c = ctx(), st = load();
      const job = { title: a.title, company: a.company, tags: a.tags || [], excerpt: a.excerpt || '' };
      const picks = pickProjects(job, c.projects, 6), tag = bestTag(job, c.tags);
      const portfolio = c.site ? c.site.replace(/\/?$/, '/') + (tag ? '#tag=' + encodeURIComponent(tag.toLocaleLowerCase('fr')) : '') : '';
      let lang = langOf(job.title + ' ' + job.excerpt), chosen = new Set(picks.slice(0, 3).map(p => p.id));
      const m = document.createElement('div'); m.id = 'jb-modal'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true'); m.setAttribute('aria-label', 'Préparer la candidature');
      m.innerHTML = `<div class="bq-card"><div class="bq-head"><span class="bq-logo jb-logo">✉</span><div class="bq-ht"><b>${followUp ? 'Relance' : 'Candidature'} — ${esc(a.title)}</b><small>${esc(a.company || '')}${a.source && SOURCES[a.source] ? ' · via ' + SOURCES[a.source].label : ''}</small></div><button type="button" class="bq-x" data-x aria-label="Fermer">✕</button></div>
        <div class="bq-body jb-prep">
          <div class="biz-row"><label class="biz-f"><span>E-mail du recruteur</span><input class="prop-input" id="jp-email" type="email" value="${esc(a.email || '')}" placeholder="facultatif"></label>
            <label class="biz-f"><span>Prénom du contact</span><input class="prop-input" id="jp-contact" maxlength="40" value="${esc(a.contact || '')}" placeholder="facultatif"></label>
            <label class="biz-f"><span>Langue</span><select class="prop-input" id="jp-lang"><option value="fr">Français</option><option value="en">English</option></select></label></div>
          <div class="lk-h">Projets à montrer <small class="jb-hint">choisis selon l’offre</small></div>
          <div class="el-chips" id="jp-projects">${picks.map(p => `<button type="button" class="el-chip${chosen.has(p.id) ? ' on' : ''}" data-pid="${esc(p.id)}">${esc(p.title || 'Projet')}</button>`).join('') || '<p class="jb-hint">Aucun projet dans ton portfolio pour l’instant.</p>'}</div>
          <label class="biz-f"><span>Lien du portfolio${tag ? ' — filtré sur « ' + esc(tag) + ' »' : ''}</span><input class="prop-input" id="jp-portfolio" value="${esc(portfolio)}" placeholder="Publie ton site pour avoir un lien"></label>
          <label class="biz-f"><span>Objet</span><input class="prop-input" id="jp-subject" maxlength="160"></label>
          <label class="biz-f"><span>Message</span><textarea class="prop-input" id="jp-body" rows="11"></textarea></label>
          <button type="button" class="bq-link" id="jp-tpl">Enregistrer ce message comme modèle (${'{poste}'}, ${'{entreprise}'}, ${'{projets}'}, ${'{portfolio}'}…)</button>
        </div>
        <div class="bq-foot"><button type="button" class="btn btn-ghost" id="jp-copy">Copier</button>${a.url ? `<a class="btn btn-ghost" href="${esc(a.url)}" target="_blank" rel="noopener">↗ Ouvrir l’offre</a>` : ''}<button type="button" class="btn btn-ghost" id="jp-mail">✉ Ouvrir l’e-mail</button><button type="button" class="btn btn-accent" id="jp-sent">✓ Marquer ${followUp ? 'relancée' : 'envoyée'}</button></div></div>`;
      document.body.appendChild(m);
      const $ = s => m.querySelector(s);
      $('#jp-lang').value = lang;
      const regen = () => {
        const projects = c.projects.filter(p => chosen.has(p.id)).map(p => ({ title: p.title, link: projectLink(p, c.site) }));
        let r = compose(job, { ...c, lang, contact: $('#jp-contact').value.trim(), projects, portfolio: $('#jp-portfolio').value.trim(), template: st.template });
        if (followUp) r = { ...r, subject: (lang === 'fr' ? 'Relance — ' : 'Follow-up — ') + r.subject, body: (lang === 'fr' ? 'Bonjour' + ($('#jp-contact').value.trim() ? ' ' + $('#jp-contact').value.trim() : '') + ',\n\nJe me permets de revenir vers vous au sujet de ma candidature pour « ' + job.title + ' ». Je reste très intéressé et disponible pour échanger.\n\nPortfolio : ' + $('#jp-portfolio').value.trim() + '\n\nBien à vous,\n' + c.name : 'Hello' + ($('#jp-contact').value.trim() ? ' ' + $('#jp-contact').value.trim() : '') + ',\n\nI’m following up on my application for “' + job.title + '”. I’m still very interested and happy to chat.\n\nPortfolio: ' + $('#jp-portfolio').value.trim() + '\n\nBest regards,\n' + c.name) };
        $('#jp-subject').value = r.subject; $('#jp-body').value = r.body;
      };
      regen();
      m.addEventListener('click', ev => { if (ev.target === m || ev.target.closest('[data-x]')) m.remove(); });
      m.addEventListener('keydown', ev => { if (ev.key === 'Escape') m.remove(); });
      $('#jp-lang').onchange = () => { lang = $('#jp-lang').value; regen(); };
      $('#jp-contact').oninput = regen; $('#jp-portfolio').onchange = regen;
      m.querySelectorAll('[data-pid]').forEach(b => b.onclick = () => { chosen.has(b.dataset.pid) ? chosen.delete(b.dataset.pid) : chosen.add(b.dataset.pid); b.classList.toggle('on'); regen(); });
      $('#jp-copy').onclick = async () => { try { await navigator.clipboard.writeText($('#jp-subject').value + '\n\n' + $('#jp-body').value); toast('Message copié ✓', 'var(--green)', 1500); } catch { toast('Copie impossible', '#c0392b'); } };
      $('#jp-mail').onclick = () => {
        const email = $('#jp-email').value.trim();
        if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return toast('E-mail invalide', '#c0392b', 2000);
        location.href = 'mailto:' + encodeURIComponent(email) + '?subject=' + encodeURIComponent($('#jp-subject').value) + '&body=' + encodeURIComponent($('#jp-body').value);
      };
      $('#jp-tpl').onclick = () => {
        const s2 = load(); s2.template = { ...(s2.template || {}), [lang]: { subject: $('#jp-subject').value.split(a.title).join('{poste}').split(a.company || '\u0000').join('{entreprise}'), body: $('#jp-body').value.split(a.title).join('{poste}') } };
        save(s2); toast('Modèle ' + (lang === 'fr' ? 'français' : 'anglais') + ' enregistré ✓', 'var(--green)', 1800);
      };
      $('#jp-sent').onclick = () => {
        const s2 = load(), x = s2.apps.find(y => y.id === a.id); if (!x) return m.remove();
        x.email = $('#jp-email').value.trim(); x.contact = $('#jp-contact').value.trim();
        if (followUp) x.followedAt = Date.now(); else { x.status = 'sent'; x.sentAt = x.sentAt || Date.now(); }
        save(s2); m.remove(); this._tab = 'apps'; this.render(); this.badge();
        toast(followUp ? 'Relance notée ✓' : 'Candidature envoyée ✓ — relance proposée dans 7 jours', 'var(--green)', 2400);
      };
    },
    /** Pastille et notification locale des relances (une par candidature et par semaine). */
    badge() {
      const st = load(), due = followUps(st.apps, Date.now());
      const b = document.getElementById('jobs-badge'); if (b) { b.textContent = due.length || ''; b.style.display = due.length ? '' : 'none'; }
      if (!due.length || typeof Notify === 'undefined' || !Notify._sysAll || !Notify._sysSave) return;
      const week = Math.floor(Date.now() / (7 * DAY)), fresh = due.filter(a => st.notified[a.id] !== week);
      if (!fresh.length) return;
      const all = Notify._sysAll();
      Notify._sysSave([{ id: 'jobs-follow-' + week + '-' + fresh.map(a => a.id).join('').slice(0, 40), local: true, event: 'jobs.follow', category: 'general', page: 'jobs',
        title: '🔔 ' + fresh.length + ' candidature' + (fresh.length > 1 ? 's' : '') + ' à relancer', message: fresh.slice(0, 3).map(a => a.title + (a.company ? ' · ' + a.company : '')).join(', '), createdAt: Date.now() }, ...all]);
      fresh.forEach(a => { st.notified[a.id] = week; }); save(st);
      try { Notify.loadInbox().then(() => Notify.renderInbox()); } catch {}
    },
  };
  window.HubJobs = Jobs;
  setTimeout(() => { try { Jobs.badge(); } catch {} }, 7000);
})();
