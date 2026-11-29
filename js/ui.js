'use strict';
/* ui.js — dépend de core.js */

const PublishUI = {
  busy: false,
  show() { document.getElementById('publish-panel')?.removeAttribute('hidden'); document.getElementById('publish-reopen')?.setAttribute('hidden', ''); },
  hide() { document.getElementById('publish-panel')?.setAttribute('hidden', ''); document.getElementById('publish-reopen')?.removeAttribute('hidden'); },
  message(value) { const el = document.getElementById('publish-message'); if (el) el.textContent = value; },
  tick() { const el = document.getElementById('publish-elapsed'); if (el) el.textContent = Math.floor((Date.now() - this.startedAt) / 1000) + ' s écoulées'; },
  retry() { if (!this.busy && this.retryAction) this.retryAction(); },
  start(retryAction) {
    if (this.busy) { this.show(); return false; }
    if (SiteAutoPublish.busy) { showToast('Synchronisation automatique en cours — attends sa fin.','#e4b24a',3000); return false; }
    this.busy = true;
    this.retryAction = retryAction;
    this.startedAt = Date.now(); clearInterval(this.clock); this.tick(); this.clock = setInterval(() => this.tick(), 1000);
    const reopen = document.getElementById('publish-reopen'); if (reopen) reopen.textContent = '⟳ Publication en cours';
    this.show(); this.message('Lecture des contenus publics…');
    document.getElementById('publish-hide').textContent = 'Continuer en arrière-plan';
    document.getElementById('publish-retry').hidden = true;
    const link = document.getElementById('publish-link'); if (link) link.hidden = true;
    document.querySelectorAll('#publish-steps li').forEach(el => { el.className = ''; el.textContent = '○ ' + el.textContent.replace(/^[○✓⟳✗]\s*/, ''); });
    this.progress();
    return true;
  },
  progress() {
    const count = document.querySelectorAll('#publish-steps li.done').length;
    const bar = document.getElementById('publish-progress');
    if (bar) bar.setAttribute('aria-valuenow', String(count));
    const fill = document.getElementById('publish-progress-fill'); if (fill) fill.style.width = count * 25 + '%';
  },
  step(phase, state) {
    const el = document.querySelector('#publish-steps li[data-phase="' + phase + '"]'); if (!el) return;
    el.className = state === 'pending' ? 'active' : state;
    el.textContent = (state === 'done' ? '✓' : state === 'active' || state === 'pending' ? '⟳' : '○') + ' ' + el.textContent.replace(/^[○✓⟳✗]\s*/, '');
    if (state === 'active') this.message(el.textContent.replace(/^⟳\s*/, '') + '…');
    this.progress();
  },
  finish(result) {
    this.busy = false; clearInterval(this.clock); this.tick();
    this.message(result.verified ? 'Site publié et vérifié sur GitHub Pages.' : 'Commit envoyé. GitHub Pages n’a pas encore confirmé cette version.');
    const link = document.getElementById('publish-link'); if (link) { link.href = result.url; link.textContent = result.url; link.hidden = false; }
    document.getElementById('publish-hide').textContent = 'Fermer';
    const reopen = document.getElementById('publish-reopen'); if (reopen) reopen.textContent = result.verified ? '✓ Site à jour' : '◌ Publication en attente';
  },
  fail(error) {
    this.busy = false; clearInterval(this.clock); this.tick(); this.message('Échec : ' + (error?.message || 'erreur inconnue'));
    const current = document.querySelector('#publish-steps li.active');
    if (current) { current.className = 'error'; current.textContent = current.textContent.replace(/^⟳/, '✗'); }
    document.getElementById('publish-hide').textContent = 'Fermer';
    document.getElementById('publish-retry').hidden = false;
    const reopen = document.getElementById('publish-reopen'); if (reopen) reopen.textContent = '✗ Publication en erreur';
  },
};

/* ══════════════════════════════════════════════════════
   GITHUB PAGE
══════════════════════════════════════════════════════ */
const GHPage = {
  async init() {
    if (Auth.ok()) {
      this.showConnected(Auth.user());
      this.loadRepo();
      this.loadRuns();
    } else {
      this.showDisconnected();
    }
    const ri = document.getElementById('gh-repo-inp');
    if (ri) {
      const cfg = SiteConfig.get();
      const u   = Auth.owner();
      ri.value  = cfg.repo || (u ? u + '/' + SITE_REPO_NAME : '');
      ri.placeholder = 'username/' + SITE_REPO_NAME;
    }
  },

  showConnected(user) {
    if (!user) return;
    const av = document.getElementById('gh-avatar');
    if (av && user.avatar_url) av.innerHTML = `<img src="${user.avatar_url}" style="width:42px;height:42px;border-radius:50%;object-fit:cover">`;
    const set = (id,v) => { const el=document.getElementById(id); if(el) el.textContent=v; };
    set('gh-connect-name', '@' + user.login);
    set('gh-connect-sub',  user.name || 'Connecté avec GitHub');
    const badge = document.getElementById('gh-connect-badge');
    if (badge) { badge.textContent='CONNECTÉ'; badge.style.cssText='background:color-mix(in srgb,var(--green) 15%,transparent);color:var(--green);font-size:9px;padding:3px 10px;border-radius:10px;font-weight:700'; }
    const btn = document.getElementById('gh-connect-btn');
    if (btn) { btn.textContent='✓ Connecté'; btn.disabled=true; btn.style.opacity='.5'; }
    const dBtn = document.getElementById('gh-disconnect-btn');
    if (dBtn) dBtn.style.display='';
    const main = document.getElementById('gh-main-section');
    if (main) main.style.display='flex';
    // Sync editor badge
    const dot = document.getElementById('ed-gh-dot');
    const lbl = document.getElementById('ed-gh-label');
    if (dot) dot.style.background='var(--green)';
    if (lbl) lbl.textContent='@'+user.login+' · connecté';
    const sb = document.getElementById('set-gh-badge');
    if (sb) sb.style.display='inline-block';
    // Auto-backup + relève des avis. Un SEUL jeu de timers par session :
    // showConnected() est rappelé à chaque ouverture de l'onglet
    // Intégrations, et chaque appel ajoutait 2 intervalles de plus
    // (fuite : N sauvegardes + N relevés d'avis toutes les 5 min).
    if (!GHPage._autoStarted) {
      GHPage._autoStarted = true;
      setTimeout(() => autoBackup({ force: true }), 3000);
      setInterval(autoBackup, 5*60*1000);
      setTimeout(() => fetchVisitorReviews(true), 4000);
      // 3.21 : pas de relevé quand l'onglet est caché (quota, batterie) ; relevé au retour.
      setInterval(() => { if (!document.hidden) fetchVisitorReviews(true); }, 5*60*1000);
      let lastShow = Date.now();
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden && Date.now() - lastShow > 5*60*1000) { lastShow = Date.now(); fetchVisitorReviews(true); }
      });
    }
    // Bubble
    BubbleWidget?.init?.();
  },

  showDisconnected() {
    const set = (id,v) => { const el=document.getElementById(id); if(el) el.textContent=v; };
    set('gh-connect-name', 'Non connecté');
    set('gh-connect-sub', 'Clique "Se connecter" pour autoriser GitHub en 1 clic');
    const badge = document.getElementById('gh-connect-badge');
    if (badge) { badge.textContent='DÉCONNECTÉ'; badge.style.cssText=''; }
    const btn = document.getElementById('gh-connect-btn');
    if (btn) { btn.textContent='Se connecter avec GitHub'; btn.disabled=false; btn.style.opacity='1'; }
    const dBtn = document.getElementById('gh-disconnect-btn');
    if (dBtn) dBtn.style.display='none';
    const main = document.getElementById('gh-main-section');
    if (main) main.style.display='none';
    const dot = document.getElementById('ed-gh-dot');
    const label = document.getElementById('ed-gh-label');
    if (dot) dot.style.background='var(--muted)';
    if (label) label.textContent='GitHub non connecté — cliquer';
  },

  async loadRepo() {
    const token = Auth.token(); const cfg = SiteConfig.get(); const user = Auth.user();
    const repo = cfg.repo || (user?.login ? user.login+'/'+SITE_REPO_NAME : '');
    if (!Auth.ok() || !repo) return;
    const [owner, r] = repo.split('/');
    const dot = document.getElementById('gh-repo-dot');
    const lbl = document.getElementById('gh-repo-label');
    const lnk = document.getElementById('gh-repo-link');
    try {
      const data = await GH.getRepo(token, owner, r);
      if (dot) dot.style.background='var(--green)';
      if (lbl) lbl.textContent=data.full_name+' · '+data.visibility;
      if (lnk) { lnk.href=data.html_url; lnk.style.display=''; }
      const pd = document.getElementById('gh-pages-display');
      const pl = document.getElementById('gh-pages-link');
      const url = SiteConfig.get().lastDeploy?.url || `https://${owner.toLowerCase()}.github.io/${r}`;
      if (pd) pd.style.display='';
      if (pl) { pl.href=url; pl.textContent=url; }
    } catch {
      if (dot) dot.style.background='#e4b24a';
      if (lbl) lbl.textContent='Repo introuvable — utilise "+ Créer"';
    }
  },

  async loadRuns() {
    const token = Auth.token(); const cfg = SiteConfig.get(); const user = Auth.user();
    const repo = cfg.repo || (user?.login ? user.login+'/'+SITE_REPO_NAME : '');
    if (!Auth.ok() || !repo) return;
    const [owner, r] = repo.split('/');
    const list = document.getElementById('gh-runs-list');
    if (list) list.innerHTML='<div style="color:var(--muted2);font-size:10px">Chargement…</div>';
    const runs = await GH.runs(token, owner, r, 5);
    if (!runs.length) { if(list) list.innerHTML='<div style="color:var(--muted2);font-size:10px">Aucun run — déploie pour commencer</div>'; return; }
    const ic = s => s==='success'?'✓':s==='failure'?'✗':s==='in_progress'?'⟳':'·';
    const co = s => s==='success'?'var(--green)':s==='failure'?'#c0392b':s==='in_progress'?'var(--accent)':'var(--muted2)';
    const ago = ts => { const d=Math.floor((Date.now()-new Date(ts))/1000); if(d<60)return d+'s'; if(d<3600)return Math.floor(d/60)+'min'; if(d<86400)return Math.floor(d/3600)+'h'; return Math.floor(d/86400)+'j'; };
    if (list) list.innerHTML=runs.map(run=>`
      <div style="display:flex;align-items:center;gap:8px;padding:8px 10px;background:var(--s2);border-radius:6px">
        <span style="color:${co(run.conclusion||run.status)};font-size:14px;width:16px">${ic(run.conclusion||run.status)}</span>
        <span style="flex:1;color:var(--text);font-size:11px">${run.display_title||run.name||'Run'}</span>
        <span style="color:var(--muted2);font-size:10px">il y a ${ago(run.created_at)}</span>
        <a href="${run.html_url}" target="_blank" style="color:var(--accent3);font-size:10px;text-decoration:none">↗</a>
      </div>`).join('');
  },

  pipelineStep(id, state) {
    const el = document.getElementById('ps-'+id);
    if (el) el.className='pipeline-step '+(state||'');
  },
  resetPipeline() { ['behance','generate','commit','pages'].forEach(id=>this.pipelineStep(id,'')); },

  appendLog(msg, color) {
    const el = document.getElementById('gh-deploy-log'); if (!el) return;
    el.style.display='';
    const div = document.createElement('div');
    div.style.color=color||'inherit'; div.textContent='› '+msg;
    el.appendChild(div); el.scrollTop=el.scrollHeight;
  },
};

/* ══════════════════════════════════════════════════════
   GITHUB CONNECT — Device Flow + fallback PAT
══════════════════════════════════════════════════════ */
/* ══════════════════════════════════════════════════════
   CONNEXION GITHUB — PAT direct (simple, gratuit, fiable)
══════════════════════════════════════════════════════ */
async function ghStartConnect() {
  const inp = document.getElementById('gh-pat-inp');
  const btn = document.getElementById('gh-connect-btn');
  const msg = document.getElementById('gh-connect-msg');
  const val = inp?.value.trim();

  if (!val) {
    if (msg) { msg.style.color = '#c0392b'; msg.textContent = 'Colle ton token GitHub ci-dessus'; }
    inp?.focus();
    return;
  }

  if (btn) { btn.disabled = true; btn.textContent = '⟳ Connexion…'; }
  if (msg) { msg.style.color = 'var(--muted2)'; msg.textContent = 'Vérification du token…'; }

  try {
    const { user } = await connectGitHubSafe(val);

    if (inp) inp.value = '•'.repeat(24);
    if (msg) { msg.style.color = 'var(--green)'; msg.textContent = '✓ Connecté — dépôt ' + user.login.toLowerCase() + '-hub-data créé · token gardé par le relais, pas dans ce navigateur'; }

    GHPage.showConnected(user);
    GHPage.loadRepo();
    GHPage.loadRuns();

    const ri = document.getElementById('gh-repo-inp');
    if (ri) ri.value = SiteConfig.get().repo || '';

    showToast('✓ GitHub connecté — @' + user.login, 'var(--green)');
    // T5 : propose de faire migrer cette PAT vers le relais (si présent)
    if (typeof renderGhConnectState === 'function') renderGhConnectState();

  } catch (e) {
    const errMsg = e.message.includes('401') ? 'Token invalide'
                 : e.message.includes('403') ? 'Scopes insuffisants — ajoute "repo"'
                 : e.message;
    if (msg) { msg.style.color = '#c0392b'; msg.textContent = '✗ ' + errMsg; }
    if (btn) { btn.disabled = false; btn.textContent = 'Se connecter'; }
    if (inp) inp.value = '';
  }
}

async function ghCheckRepo()  {
  const val = document.getElementById('gh-repo-inp')?.value.trim();
  if (!val) return;
  SiteConfig.set('repo', val);
  await GHPage.loadRepo();
}

async function ghCreateRepo() {
  const token = Auth.token(); if (!Auth.ok()) { showToast('Connecte GitHub d\'abord','#c0392b'); return; }
  const val   = document.getElementById('gh-repo-inp')?.value.trim() || (Auth.owner()+'/souanpt-hub');
  const [owner, repo] = val.split('/');
  const dot = document.getElementById('gh-repo-dot');
  const lbl = document.getElementById('gh-repo-label');
  if (lbl) lbl.textContent='Création de '+val+'…';
  try {
    await GH.ensureRepo(token, owner, repo, false);
    await GH.enablePages(token, owner, repo);
    SiteConfig.set('repo', val);
    if (dot) dot.style.background='var(--green)';
    if (lbl) lbl.textContent=val+' créé + GitHub Pages activé';
    showToast('✓ '+val+' créé','var(--green)');
    GHPage.loadRuns();
  } catch(e) {
    if (dot) dot.style.background='#c0392b';
    if (lbl) lbl.textContent='✗ '+e.message;
  }
}

async function ghDeploy() {
  if (!Auth.ok()) { showToast('Connecte GitHub d\'abord','#c0392b'); return; }
  if (!PublishUI.start(ghDeploy)) return;
  const repoInp = document.getElementById('gh-repo-inp');
  if (repoInp?.value.trim()) SiteConfig.set('repo', repoInp.value.trim());
  const btn    = document.getElementById('gh-deploy-btn');
  const result = document.getElementById('gh-deploy-result');
  if (btn)    { btn.disabled=true; btn.textContent='⟳ Déploiement…'; }
  if (result) result.innerHTML='';
  const logEl = document.getElementById('gh-deploy-log');
  if (logEl)  { logEl.innerHTML=''; logEl.style.display=''; }
  GHPage.resetPipeline();
  try {
    const resultData = await deployPortfolio(
      (m,c) => { GHPage.appendLog(m,c); PublishUI.message(m); },
      (s,st) => { GHPage.pipelineStep(s,st); PublishUI.step(s,st); }
    );
    const url = resultData.url;
    PublishUI.finish(resultData);
    if (result) result.innerHTML=(resultData.verified ? '✓ Déployé — ' : '⟳ En attente de Pages — ') + '<a href="'+url+'" target="_blank" style="color:var(--accent3)">'+url+'</a>';
    showToast(resultData.verified ? '✓ Portfolio déployé !' : 'Publication envoyée, Pages en cours', resultData.verified ? 'var(--green)' : '#e4b24a');
    setTimeout(()=>GHPage.loadRuns(),3000);
    const pd=document.getElementById('gh-pages-display'); const pl=document.getElementById('gh-pages-link');
    if(pd)pd.style.display=''; if(pl){pl.href=url;pl.textContent=url;}
  } catch(e) {
    PublishUI.fail(e);
    GHPage.appendLog('✗ '+e.message,'#c0392b');
    if (result) result.innerHTML='<span style="color:#c0392b">✗ '+e.message+'</span>';
    showToast('✗ '+e.message,'#c0392b');
  } finally {
    if (btn) { btn.disabled=false; btn.textContent='🚀 Déployer le portfolio'; }
  }
}

async function ghRefreshRuns() { await GHPage.loadRuns(); showToast('Actualisé','var(--green)',1500); }

function ghDisconnect() {
  if (!confirm('Déconnecter GitHub ?')) return;
  Auth.clear();
  GHPage.showDisconnected();
  showToast('Déconnecté','#666');
  setTimeout(() => location.reload(), 600); // la porte de connexion se réaffiche
}

function ghOpenSite() {
  const url = SiteConfig.get().lastDeploy?.url;
  if (url) window.open(url,'_blank');
  else showToast('Déploie d\'abord','#e4b24a');
}

/* ══════════════════════════════════════════════════════
   ÉDITEUR
══════════════════════════════════════════════════════ */
let _edTimer=null, _edBlobUrl=null;
// true dès que les champs de l'éditeur ont été remplis depuis SiteConfig.
// Tant que c'est false, edGetConfig() NE DOIT PAS lire le formulaire (vide).
let _edLoaded = false;

function edLoad() {
  const cfg = SiteConfig.get();
  _edLoaded = true;
  const set = (id,v)=>{ const el=document.getElementById(id); if(el) el.value=v||''; };
  set('ep-site-name', cfg.siteName);
  set('ep-bio',       cfg.bio);
  set('ep-hero-text', cfg.heroText);
  set('ep-behance',   cfg.behance);
  set('ep-email',     cfg.email);
  set('ep-layout',    cfg.layout);
  set('ep-theme',     cfg.theme);
  const ac=document.getElementById('ep-accent-color'); if(ac)ac.value=cfg.accentColor||'#C8FF00';
  const s=cfg.sections||{};
  // Chiffres clés & Réseaux : MASQUÉS par défaut (v3.9) — un site publié avant
  // cette version ne change pas d'apparence tant que l'utilisateur ne les active.
  _edVis = { projects: s.projects!==false, avis: s.avis!==false, contact: s.contact!==false, about: s.about!==false,
             stats: s.stats===true, socials: s.socials===true };
  const SK=['about','projects','avis','contact','stats','socials'];
  _edOrder = (Array.isArray(cfg.sectionOrder)&&cfg.sectionOrder.length?cfg.sectionOrder.slice():SK.slice()).filter(k=>SK.includes(k));
  SK.forEach(k=>{ if(!_edOrder.includes(k)) _edOrder.push(k); });
  edRenderBlocks();
  SiteAutoPublish.refresh();
  set('ep-about', cfg.about||'');
  set('ep-avis-mode', cfg.avisMode||'defile');
  set('ep-layout-style', cfg.layoutStyle||'float');
  set('ep-hero-image', cfg.heroImage||'');
  set('ep-proj-limit', cfg.projectsLimit||0);
  set('ep-anim', cfg.animLevel||'smooth');
  const fx = cfg.fx || {};
  const chk=(id,v)=>{ const el=document.getElementById(id); if(el) el.checked=!!v; };
  chk('ep-fx-tilt', fx.tilt); chk('ep-fx-shine', fx.shine); chk('ep-fx-lift', fx.lift);
  chk('ep-fx-glow', fx.glow); chk('ep-fx-mouseglow', fx.mouseglow);
  const intv=document.getElementById('ep-fx-intensity'); if(intv){intv.value=fx.intensity||7; const tv=document.getElementById('ep-tilt-val'); if(tv)tv.textContent=fx.intensity||7;}
  edSyncThemeCards();
  edPerf();
  const dot=document.getElementById('ed-gh-dot'); const lbl=document.getElementById('ed-gh-label');
  if (Auth.ok()) { if(dot)dot.style.background='var(--green)'; if(lbl)lbl.textContent='@'+(Auth.user()?.login||'?')+' · connecté'; }
  else           { if(dot)dot.style.background='var(--muted)'; if(lbl)lbl.textContent='GitHub non connecté — cliquer'; }
}

/**
 * SiteConfig est la SOURCE DE VÉRITÉ UNIQUE.
 * Avant, cette fonction reconstruisait la config en lisant les champs du panneau
 * Propriétés — d'où une famille entière de bugs : toute clé absente du formulaire
 * (ownerUid, blocks…) était SILENCIEUSEMENT effacée à la publication, et publier
 * sans avoir ouvert l'éditeur écrasait le site par des valeurs par défaut.
 * Les menus flottants écrivent désormais directement dans SiteConfig → plus aucun
 * formulaire permanent à lire, et le panneau peut disparaître sans risque.
 */
function edGetConfig() {
  const cfg = SiteConfig.get();   // objet frais à chaque appel
  // Le panneau « Blocs » (à gauche) pilote encore l'ordre/visibilité des sections.
  if (_edLoaded) {
    if (_edVis)   cfg.sections     = { ...cfg.sections, ..._edVis };
    if (_edOrder) cfg.sectionOrder = _edOrder.slice();
  }
  if (!cfg.ownerUid && window.Cloud && Cloud.user()) cfg.ownerUid = Cloud.user().uid;
  return cfg;
}
function edHeroImport(ev) {
  const f = ev.target.files[0]; if (!f) return;
  fileToDataURL(f, d => {
    const inp = document.getElementById('ep-hero-image'); if (inp) inp.value = d;
    edUpdatePreview();
    showToast('Image hero importée & optimisée ✓', 'var(--green)', 2000);
  });
  ev.target.value = '';
}

/* ── Panneau éditeur : accordéon, cartes de thème, jauge de perf ── */
function edGroup(h) { h.parentElement.classList.toggle('open'); }
/* Réinitialise les panneaux de l'éditeur (Thème/Contenu/…) à l'état replié.
   Appelé à chaque OUVERTURE de l'éditeur → aucun état d'ouverture mémorisé. */
function edResetPanels() { document.querySelectorAll('#page-editor .eg').forEach(g => g.classList.remove('open')); }
function edPickTheme(v) {
  const sel = document.getElementById('ep-layout-style'); if (sel) sel.value = v;
  edSyncThemeCards();
  edUpdatePreview();
}
function edSyncThemeCards() {
  const v = document.getElementById('ep-layout-style')?.value || 'float';
  document.querySelectorAll('#ed-theme-cards .th-card').forEach(c => c.classList.toggle('active', c.dataset.v === v));
}
/* Estime la performance localement selon animations/effets/médias — pas d'IA, gratuit */
function edPerf() {
  const g = (typeof edGetConfig === 'function') ? edGetConfig() : {};
  const fx = g.fx || {};
  // slider d'intensité visible seulement si l'effet 3D est actif
  const row = document.getElementById('ep-fx-tilt-row'); if (row) row.style.display = fx.tilt ? '' : 'none';
  const tv = document.getElementById('ep-tilt-val'); if (tv) tv.textContent = fx.intensity || 7;
  const anim = { none: 0, light: 3, smooth: 8, premium: 16 }[g.animLevel] ?? 8;
  let load = anim + (fx.tilt ? 8 : 0) + (fx.shine ? 4 : 0) + (fx.lift ? 2 : 0)
           + (fx.glow ? 4 : 0) + (fx.mouseglow ? 6 : 0);
  let projs = 0, heavyCovers = 0;
  try { projs = JSON.parse(localStorage.getItem('hub_projects') || '[]').length; } catch {}
  /* Seules les couvertures ENCORE en base64 comptent : celles déjà sorties sur
     GitHub (coverFile) ne pèsent plus qu'une miniature locale. */
  if (window.HubImages) heavyCovers = HubImages.stats().heavy;
  else { try { heavyCovers = JSON.parse(localStorage.getItem('hub_projects') || '[]')
            .filter(p => (p.cover || '').startsWith('data:')).length; } catch {} }
  load += Math.max(0, projs - 12) * 1.5 + heavyCovers * 3 + (g.heroImage ? 4 : 0);
  const score = Math.max(35, Math.round(100 - load));
  const col = score >= 85 ? 'var(--green)' : score >= 65 ? 'var(--gold-l)' : 'var(--red)';
  const bar = document.getElementById('ed-perf-bar'), num = document.getElementById('ed-perf-num'),
        lbl = document.getElementById('ed-perf-label'), ld = document.getElementById('ed-perf-load'), mob = document.getElementById('ed-perf-mob');
  if (bar) { bar.style.width = score + '%'; bar.style.background = col; }
  if (num) { num.textContent = score + '/100'; num.style.color = col; }
  if (lbl) lbl.textContent = score >= 85 ? 'Ultra rapide' : score >= 65 ? 'Rapide' : 'Animations lourdes';
  if (ld)  ld.textContent  = '≈' + (0.4 + load / 90).toFixed(1) + 's ordinateur';
  if (mob) mob.textContent = '≈' + (0.6 + load / 55).toFixed(1) + 's mobile';
  // Suggestions dans la barre (avec bouton Optimiser)
  const tips = [];
  if (heavyCovers) tips.push(`🖼 ${heavyCovers} couverture(s) encore dans le navigateur <button onclick="offloadImages();return false">Sortir</button>`);
  if (g.animLevel === 'premium') tips.push('⚡ Animations intenses activées');
  if (g.layoutStyle !== 'bento' && !g.heroImage) tips.push('🌄 Bannière sans image — 🎨 Design → Bannière');
  const box = document.getElementById('ed-tips');
  if (box) box.innerHTML = tips.length ? tips.slice(0, 3).map(t => `<span class="ptip">${t}</span>`).join('') : '<span class="ptip" style="color:var(--muted2)">Rien à optimiser ✓</span>';
  document.getElementById('ed-perf-chip')?.classList.toggle('has-tips', tips.length > 0);
}

/* ══════════════════════════════════════════════════════
   BLOCS — ordre + visibilité des sections du site
══════════════════════════════════════════════════════ */
const ED_SECTIONS = { about:'À propos', projects:'Projets', avis:'Avis clients', contact:'Contact',
                      stats:'Chiffres clés', socials:'Réseaux' };
let _edOrder=null, _edVis=null, _edBlockDrag=null;

function edRenderBlocks() {
  const list=document.getElementById('ed-blocks-list'); if(!list||!_edOrder) return;
  const lockItem=(lbl,ic)=>`<div class="ed-block-item" style="opacity:.4;cursor:default"><span>${ic}</span> ${lbl}<span style="margin-left:auto;font-size:8px">fixe</span></div>`;
  list.innerHTML =
    lockItem('Hero','★') +
    _edOrder.map((k,i)=>`<div class="ed-block-item" draggable="true" style="${_edVis[k]===false?'opacity:.4;':''}border-style:solid"
      ondragstart="edBlockDragStart(event,${i})" ondragover="event.preventDefault();this.style.borderColor='color-mix(in srgb,var(--accent) 50%,transparent)'"
      ondragleave="this.style.borderColor=''" ondrop="edBlockDrop(event,${i})" ondragend="edRenderBlocks()">
      <span style="cursor:grab;letter-spacing:-1px" title="Glisser pour réordonner">⋮⋮</span> <button class="ed-sec-go" onclick="edOpenSections('${k}')" title="Configurer « ${ED_SECTIONS[k]} » — raccourci S">${ED_SECTIONS[k]}</button>
      <button onclick="edToggleBlock('${k}')" title="${_edVis[k]===false?'Afficher la section':'Masquer la section'}"
        style="margin-left:auto;background:none;border:none;cursor:pointer;font-size:11px;color:${_edVis[k]===false?'var(--muted)':'var(--accent)'}">${_edVis[k]===false?'◌':'👁'}</button>
    </div>`).join('') +
    lockItem('Footer','—');
}
/** Raccourci : cliquer le NOM d'une section ouvre ☰ Sections sur elle (v3.9). */
function edOpenSections(k) {
  if (typeof edWinSections !== 'function') return;
  edWinSections(null);
  const w = window.EdWin && EdWin.el;
  if (!w) return;
  setTimeout(() => {
    const card = [...w.querySelectorAll('.edw-sec')].find(el => el.querySelector('[data-k="' + k + '"]'));
    if (!card) return;
    card.scrollIntoView({ block: 'nearest' });
    card.classList.add('ed-flash');
    setTimeout(() => card.classList.remove('ed-flash'), 900);
  }, 30);
}
window.edOpenSections = edOpenSections;
function edBlockDragStart(e,i){ _edBlockDrag=i; e.dataTransfer.effectAllowed='move'; }
function edBlockDrop(e,i){
  e.preventDefault();
  if(_edBlockDrag===null||_edBlockDrag===i){ edRenderBlocks(); return; }
  const [m]=_edOrder.splice(_edBlockDrag,1); _edOrder.splice(i,0,m); _edBlockDrag=null;
  edRenderBlocks(); edUpdatePreview();
  showToast('Ordre des sections mis à jour ✓','var(--green)',1500);
}
function edToggleBlock(k){ edSetSectionVisible(k, _edVis[k] === false); }
/**
 * Affiche / masque une section — UNE SEULE voie partagée par la colonne
 * « Blocs », la palette « ＋ Ajouter » et la fenêtre ☰ Sections (v3.9).
 * Avant, chacun tenait son propre état et `edGetConfig` laissait la colonne
 * gagner : l'œil de ☰ Sections pouvait ne rien changer à l'aperçu.
 */
function edSetSectionVisible(k, on) {
  // Une section Stats sans chiffre ne s'affiche pas : on la remplit d'abord.
  if (on && k === 'stats' && typeof edEnsureStats === 'function') edEnsureStats();
  if (_edVis) { _edVis[k] = !!on; edRenderBlocks(); }
  const s = { ...(SiteConfig.get().sections || {}) };
  s[k] = !!on;
  SiteConfig.set('sections', s);
  SiteAutoPublish.queue();
  edUpdatePreview();
}
window.edSetSectionVisible = edSetSectionVisible;

function edUpdatePreview() { try{ edPerf(); }catch{} clearTimeout(_edTimer); _edTimer=setTimeout(edRefreshPreview,600); }

async function edRefreshPreview() {
  // 3.29 : sur téléphone, pas d'aperçu en direct (mémoire) — édition rapide (js/editor-lite.js).
  if (window.EdLite && EdLite.active()) return;
  const frame=document.getElementById('ed-preview-frame');
  const loading=document.getElementById('ed-preview-loading');
  if (!frame) return;
  if (loading) loading.style.display='flex';
  let cfg = edGetConfig(), projects = null;
  /* Les images pleine taille sont sur GitHub : on les remet en mémoire avant
     de générer (miniatures sinon). Hors ligne → la miniature sert, sans erreur. */
  if (window.HubImages) {
    try { cfg = await HubImages.resolveCfg(cfg); projects = await HubImages.resolveProjects(getProjects()); } catch {}
  }
  if (!document.body.contains(frame)) return;
  const siteHtml = generateSite(cfg, projects, null, { editor: true });  // rend les blocs masqués (grisés)
  if (_edBlobUrl) URL.revokeObjectURL(_edBlobUrl);
  const blob = new Blob([siteHtml],{type:'text/html'});
  _edBlobUrl = URL.createObjectURL(blob);
  frame.onload = ()=>{
    if(loading)loading.style.display='none';
    // l'aperçu devient l'éditeur : on injecte la couche d'édition dans l'iframe
    try { window.EdCanvas && EdCanvas.attach(frame.contentDocument); } catch(e){ console.warn('[canvas]', e); }
    // Fenêtre Behance demandée avant le rechargement de l'aperçu : on la rouvre.
    try { window.EdBehance && EdBehance.afterPreview(frame); } catch(e){ console.warn('[behance]', e); }
  };
  frame.src = _edBlobUrl;
  setTimeout(()=>{ if(loading)loading.style.display='none'; },2000);
  const u=Auth.owner()||'souanpt'; const repo=cfg.repo||(u+'/'+SITE_REPO_NAME);
  const [owner,r]=repo.split('/');
  const urlEl=document.getElementById('ed-preview-url');
  if (urlEl) urlEl.textContent=owner.toLowerCase()+'.github.io/'+(r||SITE_REPO_NAME);
}

function edSaveConfig(silent) {
  const cfg=edGetConfig(); const existing=SiteConfig.get(); SiteConfig.save({...existing,...cfg});
  const el=document.getElementById('ed-last-save');
  if (el) el.textContent=(silent?'Auto-sauvegardé à ':'Sauvegardé à ')+new Date().toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'});
  if (!silent) showToast('Config sauvegardée ✓','var(--green)');
  if (!silent) SiteAutoPublish.queue();
}

/* Aperçu par appareil (PC / tablette / mobile) */
function edDevice(w, btn) {
  const f = document.getElementById('ed-preview-frame'); if (!f) return;
  f.style.transition = 'width .3s ease';
  f.style.width  = w ? w + 'px' : '100%';
  f.style.margin = w ? '0 auto' : '';
  f.style.borderLeft  = w ? '1px solid rgba(255,255,255,.1)' : 'none';
  f.style.borderRight = w ? '1px solid rgba(255,255,255,.1)' : 'none';
  document.querySelectorAll('.ed-dev-btn').forEach(b => b.classList.remove('active'));
  btn?.classList.add('active');
}

/* Sauvegarde automatique de l'éditeur (30 s + avant fermeture) */
setInterval(() => {
  if (document.getElementById('page-editor')?.classList.contains('active')) edSaveConfig(true);
}, 30000);
window.addEventListener('beforeunload', () => {
  if (document.getElementById('page-editor')?.classList.contains('active')) edSaveConfig(true);
});

async function edPreviewExternal() {
  const win = window.open('','_blank');                 // OUVERT AVANT les awaits (anti-popup)
  if (!win) return;
  let cfg = edGetConfig(), projects = null;
  if (window.HubImages) {
    try { cfg = await HubImages.resolveCfg(cfg); projects = await HubImages.resolveProjects(getProjects()); } catch {}
  }
  win.document.write(generateSite(cfg, projects)); win.document.close();
}

/**
 * Exporte le site en UN SEUL fichier index.html autonome — philosophie OpenBento :
 * ton site t'appartient, héberge-le où tu veux (Netlify, Vercel, GitHub Pages, ton
 * serveur), sans dépendre de souanpt.hub. Aucun compte, aucun backend requis.
 * Le rendu est celui du site PUBLIC (pas d'outils d'édition, blocs masqués absents).
 */
async function edExportSite() {
  let cfg = edGetConfig(), projects = null;
  /* Fichier autonome : les images pleine taille doivent être INLINÉES dedans
     (sinon l'exporté afficherait les miniatures). */
  if (window.HubImages) {
    try { cfg = await HubImages.resolveCfg(cfg); projects = await HubImages.resolveProjects(getProjects()); } catch {}
  }
  const html = generateSite(cfg, projects, null);       // sans {editor:true} = site public exact
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = 'index.html';
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  const ko = Math.round(html.length / 1024);
  showToast('✓ Site exporté (index.html · ' + ko + ' Ko) — hébergeable partout, il est à toi', 'var(--green)', 5000);
}

async function edDeploy() {
  // Keep the draft before checking GitHub: reconnecting must never discard edits.
  edSaveConfig(true);
  if (!Auth.ok()) { showToast('Reconnecte GitHub dans Paramètres → Intégrations, puis republie. Tes modifications sont sauvegardées.','#e4b24a',6000); showPage('github'); return; }
  if (!PublishUI.start(edDeploy)) return;
  const btn1=document.getElementById('ed-deploy-btn'); const btn2=document.getElementById('ed-deploy-btn2');
  const status=document.getElementById('ed-status');
  [btn1,btn2].forEach(b=>{if(b)b.disabled=true;});
  if (status) status.textContent='Déploiement…';
  try {
    const resultData=await deployPortfolio((m)=>{if(status)status.textContent=m;PublishUI.message(m);},(s,st)=>PublishUI.step(s,st));
    PublishUI.finish(resultData);
    if(status)status.innerHTML=(resultData.verified?'✓ ':'⟳ En attente de Pages · ')+'<a href="'+resultData.url+'" target="_blank" style="color:var(--accent3)">'+resultData.url+'</a>';
    showToast(resultData.verified?'✓ Déployé !':'Publication envoyée, Pages en cours',resultData.verified?'var(--green)':'#e4b24a');
  } catch(e) {
    PublishUI.fail(e);
    if(status)status.textContent='✗ '+e.message;
    showToast('✗ '+e.message,'#c0392b',6000);
    if (e.code === 'GITHUB_AUTH_EXPIRED') showPage('github');
  } finally {
    [btn1,btn2].forEach(b=>{if(b)b.disabled=false;});
  }
}

function edToggleGhPanel() {
  const p=document.getElementById('ed-gh-panel');
  if (p) p.style.display=p.style.display==='none'?'':'none';
}

function edSelectBlock(name,el) {
  document.querySelectorAll('.ed-block-item').forEach(b=>b.classList.remove('active'));
  el.classList.add('active');
}

function edAddBlock() {
  const types=['Galerie','Témoignages','Timeline','Vidéo','Texte'];
  const list=document.getElementById('ed-blocks-list'); if(!list) return;
  const name=prompt('Type de bloc :\n'+types.map((t,i)=>(i+1)+'. '+t).join('\n')); if(!name) return;
  const i=parseInt(name)-1; const lbl=types[i]||name;
  const div=document.createElement('div'); div.className='ed-block-item';
  div.innerHTML='<span>☐</span> '+lbl; div.onclick=()=>edSelectBlock(lbl,div);
  list.appendChild(div);
}

/* ══════════════════════════════════════════════════════
   BULLE PROFIL
══════════════════════════════════════════════════════ */
const BubbleWidget = {
  _qrOn: false,
  init() {
    this.refresh();
    const b=document.getElementById('sp-bubble-trigger'); if(b)b.style.display='flex';
  },
  refresh() {
    const user=Auth.user(); const cfg=SiteConfig.get();
    const username=user?.login||'souanpt'; const initials=username.slice(0,2).toUpperCase();
    const url=cfg.lastDeploy?.url||(user?`https://${user.login.toLowerCase()}.github.io/${SITE_REPO_NAME}`:'—');
    const short=url.replace('https://','');
    ['sp-bub-av','sp-hd-av2'].forEach(id=>{
      const el=document.getElementById(id); if(!el)return;
      if(user?.avatar_url) el.innerHTML=`<img src="${user.avatar_url}" style="width:100%;height:100%;border-radius:50%;object-fit:cover">`;
      else el.textContent=initials;
    });
    const s=(id,v)=>{const el=document.getElementById(id);if(el)el.textContent=v;};
    s('sp-bub-name',user?.name||username);
    s('sp-bub-url', short);
    s('sp-hd-name2',user?.name||username);
    s('sp-hd-handle2','@'+username);
    s('sp-site-url2',short);
    const lk=document.getElementById('sp-footer-lnk'); if(lk)lk.href=url.startsWith('http')?url:'https://'+url;
    const lastBk=localStorage.getItem('souanpt_last_backup');
    const bkt=document.getElementById('sp-bk-time2');
    if(bkt&&lastBk)bkt.textContent='Il y a '+timeAgo(parseInt(lastBk));
  },
  open()  { this.refresh(); document.getElementById('sp-overlay2')?.classList.add('open'); },
  close() { document.getElementById('sp-overlay2')?.classList.remove('open'); },
  closeOnBg(e){ if(e.target.id==='sp-overlay2')this.close(); },
  tab(name,btn){
    ['share','profile','backup'].forEach(t=>{const el=document.getElementById('sp2-tab-'+t);if(el)el.style.display=t===name?'':'none';});
    document.querySelectorAll('#sp-overlay2 .sm2-tab').forEach(b=>b.classList.remove('active'));
    if(btn)btn.classList.add('active');
    if(name==='profile')this.loadProfileTab();
  },
  siteUrl(){ const cfg=SiteConfig.get(); return cfg.lastDeploy?.url||(Auth.owner()?`https://${Auth.owner().toLowerCase()}.github.io/${SITE_REPO_NAME}`:''); },
  copyUrl()    { navigator.clipboard.writeText(this.siteUrl()).then(()=>showToast('URL copiée ✓','var(--green)',1500)); },
  openSite()   { window.open(this.siteUrl(),'_blank'); },
  copyHandle() { const u='@'+(Auth.user()?.login||'souanpt'); navigator.clipboard.writeText(u).then(()=>showToast(u+' copié','var(--green)',1500)); },
  shareNative(){ const url=this.siteUrl(); if(navigator.share)navigator.share({title:'Mon Portfolio',url}); else this.copyUrl(); },
  toggleQR(){
    this._qrOn=!this._qrOn;
    const area=document.getElementById('sp-qr-area2');
    const lbl=document.getElementById('sp-qr-lbl2');
    if(area)area.classList.toggle('on',this._qrOn);
    if(lbl)lbl.textContent=this._qrOn?'Masquer QR':'⬡ QR Code';
    if(this._qrOn){ const cv=document.getElementById('sp-qr-canvas2'); if(cv)this.drawQR(cv,this.siteUrl()); }
  },
  drawQR(canvas,text){
    const ctx=canvas.getContext('2d'); const S=canvas.width,C=21,cs=Math.floor(S/C);
    function h(s){let v=0;for(let i=0;i<s.length;i++)v=(Math.imul(31,v)+s.charCodeAt(i))|0;return Math.abs(v);}
    // Motif décoratif : couleur d'accent du tableau de bord (une seule source).
    const acc=getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()||'#C8FF00';
    ctx.fillStyle='#111';ctx.fillRect(0,0,S,S);ctx.fillStyle=acc;
    for(let r=0;r<C;r++)for(let c=0;c<C;c++){
      const f=(r<7&&c<7)||(r<7&&c>=C-7)||(r>=C-7&&c<7);
      const inn=(r>=2&&r<=4&&c>=2&&c<=4)||(r>=2&&r<=4&&c>=C-5&&c<C)||(r>=C-5&&r<C&&c>=2&&c<=4);
      if(f&&!inn)ctx.fillRect(c*cs,r*cs,cs,cs);
      else if(!f&&h(text+r+','+c+h(text))%3===0){ctx.beginPath();ctx.roundRect(c*cs+1,r*cs+1,cs-2,cs-2,2);ctx.fill();}
    }
  },
  dlQR(){ const cv=document.getElementById('sp-qr-canvas2');if(!cv)return;const a=document.createElement('a');a.href=cv.toDataURL('image/png');a.download='qr-portfolio.png';a.click();showToast('QR téléchargé','var(--green)',1500); },
  loadProfileTab(){ const cfg=SiteConfig.get(); const set=(id,v)=>{const el=document.getElementById(id);if(el&&v!==undefined)el.value=v;}; set('sp-f-bio',cfg.bio||''); set('sp-f-domain',cfg.customDomain?cfg.customDomain.replace('https://',''):''); },
  saveProfile(){
    const cfg=SiteConfig.get();
    const bio=document.getElementById('sp-f-bio')?.value.trim();
    const domain=document.getElementById('sp-f-domain')?.value.trim();
    if(bio!==undefined)cfg.bio=bio;
    if(domain!==undefined)cfg.customDomain=domain?'https://'+domain.replace('https://',''):'';
    SiteConfig.save(cfg); this.refresh(); showToast('Profil sauvegardé ✓','var(--green)');
  },
  async backupNow(){
    const btn=document.getElementById('sp-bk-btn2');
    if(btn){btn.textContent='⟳';btn.disabled=true;}
    const result = await autoBackup({ force: true });
    if(result?.blocked){
      if(btn){btn.textContent='↑ Sauver';btn.disabled=false;}
      if ((result.reason === 'conflict' || result.reason === 'resolving') && window.HubSync) { HubSync.openResolver(); return; }   // 3.31.5 : choisir la version à garder
      showToast('⚠ Sauvegarde arrêtée : conflit entre appareils. Tes deux versions sont protégées.','#e4b24a',8000);
      return;
    }
    const ts=localStorage.getItem('souanpt_last_backup');
    const bkt=document.getElementById('sp-bk-time2'); if(bkt&&ts)bkt.textContent='À l\'instant';
    if(btn){btn.textContent='↑ Sauver';btn.disabled=false;}
    showToast(result ? 'Backup effectué ✓' : 'Sauvegarde impossible — réessaie plus tard',result ? 'var(--green)' : '#c0392b');
  },
  exportJSON(){
    const data=JSON.stringify({auth:{user:Auth.user()},config:SiteConfig.get()},null,2);
    const blob=new Blob([data],{type:'application/json'});
    const url=URL.createObjectURL(blob); const a=document.createElement('a');
    a.href=url;a.download='souanpt-hub-export.json';a.click();URL.revokeObjectURL(url);showToast('Export téléchargé','var(--green)');
  },
  goEditor(){ this.close(); showPage('editor'); },
};

/* ══════════════════════════════════════════════════════
   NAVIGATION
══════════════════════════════════════════════════════ */
/* ══════════════════════════════════════════════════════
   ÉTATS « NON DISPONIBLE » (v3.9)

   Une action qui ne peut PAS fonctionner est grisée AVANT le clic, avec la
   raison dans l'infobulle — au lieu d'un toast d'erreur après coup. Une seule
   utilitaire (`setNa`) et un seul rafraîchissement (`refreshAvail`), appelé au
   chargement, à chaque changement de page et à chaque changement de session.
═════════════════════════════════════════════════════ */
function setNa(el, ok, why) {
  if (!el) return;
  // L'infobulle d'origine est mémorisée au premier passage : en réactivant le
  // bouton, on la restaure au lieu de laisser afficher la raison de l'attente.
  if (el.dataset.naTitle === undefined) el.dataset.naTitle = el.getAttribute('title') || '';
  const off = !ok;
  el.classList.toggle('na', off);
  if ('disabled' in el) el.disabled = off;
  el.setAttribute('title', off ? (why || el.dataset.naTitle) : el.dataset.naTitle);
  if (off) el.setAttribute('aria-disabled', 'true'); else el.removeAttribute('aria-disabled');
}
function refreshAvail() {
  if (typeof document === 'undefined') return;
  const gh  = typeof Auth !== 'undefined' && Auth.ok();
  const cfg = typeof SiteConfig !== 'undefined' ? SiteConfig.get() : {};
  const beh = !!(cfg.behance && String(cfg.behance).trim());
  setNa(document.querySelector('[data-na="publish"]'), gh,   'Connecte GitHub pour publier ton site');
  setNa(document.querySelector('[data-na="behance"]'), beh,  'Ajoute ton pseudo Behance dans Paramètres → Intégrations');
  setNa(document.getElementById('st-pick'),            gh,   'Connecte GitHub pour déposer des fichiers');
  setNa(document.getElementById('st-backfill'),        gh,   'Connecte GitHub pour fabriquer les aperçus manquants');
  setNa(document.getElementById('offload-btn'),        gh,   'Connecte GitHub pour sortir les images du navigateur');
  // « Optimiser » n'a de sens que s'il reste des images lourdes à recompresser.
  let heavy = 0;
  try { heavy = (window.HubImages ? HubImages.stats() : { heavy: 0 }).heavy; } catch {}
  setNa(document.getElementById('opt-btn'), heavy > 0, heavy ? '' : 'Aucune image locale à optimiser');
  // Portails : publiables dès qu'UNE source de publication est disponible.
  const cloudOk = typeof portalCloud === 'function' ? !!portalCloud() : false;
  document.querySelectorAll('[id^="pub-"]').forEach(b => {
    setNa(b, cloudOk || gh, 'Connecte Google (Paramètres) ou GitHub pour publier ce portail');
  });
}
window.refreshAvail = refreshAvail;
// Session GitHub ouverte / fermée (core.js : Auth.set, Auth.setSession, Auth.clear)
window.addEventListener('hub-auth', () => {
  refreshAvail();
  if (!Auth.ok()) GHPage.showDisconnected();
  if (typeof renderGhConnectState === 'function') renderGhConnectState();
});

function showPage(id) {
  // Portfolio ET Profil Links ont fusionné dans l'Éditeur : projets et liens y
  // sont des blocs (les liens s'ajoutent via la palette « + » → Réseaux & liens).
  if (id === 'portfolio' || id === 'links') { showPage('editor'); return; }
  // Médias a fusionné dans Stockage (mêmes fichiers, filtres Images/GIF/Vidéos).
  if (id === 'media') { showPage('storage'); return; }
  // Clients a fusionné dans « Clients & Projets » (vue Clients) : même annuaire,
  // plus les projets regroupés par client. L'adresse d'arrivée est la même
  // qu'avant pour l'utilisateur, il ne perd aucun raccourci enregistré.
  if (id === 'clients') { window.CP?.setView('clients'); showPage('cp'); return; }
  // Behance & GitHub ont déménagé dans Paramètres → Intégrations
  if (id === 'github' || id === 'behance') {
    showPage('settings');
    setTimeout(() => {
      const nav = [...document.querySelectorAll('.settings-nav-item')].find(n => n.textContent.includes('Intégrations'));
      window.settingsTab?.('integrations', nav);
      window.intOpen?.(id);
    }, 80);
    return;
  }
  // Changer de page ferme toute couche flottante (micro-fenêtre, menu
  // contextuel) : elle appartenait à la page qu'on quitte.
  window.DismissLayer?.close('page');
  document.querySelectorAll('.page').forEach(p=>p.classList.remove('active'));
  document.querySelectorAll('.ni').forEach(n=>n.classList.remove('active'));
  const page=document.getElementById('page-'+id); if(page)page.classList.add('active');
  const navBtn=document.querySelector(`.ni[data-page="${id}"]`); if(navBtn)navBtn.classList.add('active');
  const titles={overview:"Vue d'ensemble",analytics:'Analytics',portfolio:'Portfolio',links:'Profil Links',editor:'Éditeur de site',cp:'Clients & Projets',devis:'Demandes & Devis',clients:'Clients',facturation:'Facturation',avis:'Avis',portals:'Portails Clients',media:'Médias',storage:'Stockage',tools:'Outils',jobs:'Emploi',finances:'Finances',behance:'Behance Sync',github:'GitHub & Déploiement',settings:'Paramètres'};
  const t=document.getElementById('topbar-title'); if(t)t.textContent=titles[id]||id;
  if (id === 'tools') (window.HubLazy ? HubLazy.need('toolbox') : Promise.resolve()).then(() => window.Toolbox && Toolbox.render()).catch(() => showToast('Outils indisponibles (réseau)', '#c0392b', 3000));
  if (id === 'jobs') (window.HubLazy ? HubLazy.need('jobs') : Promise.resolve()).then(() => window.HubJobs && HubJobs.render()).catch(() => showToast('Emploi indisponible (réseau)', '#c0392b', 3000));
  if (id === 'finances') (window.HubLazy ? HubLazy.need('finance') : Promise.resolve()).then(() => window.HubFinance && HubFinance.render()).catch(() => showToast('Finances indisponibles (réseau)', '#c0392b', 3000));
  document.querySelector('.scroll-area')?.scrollTo({top:0});
  if(id==='github') setTimeout(()=>GHPage.init(),50);
  if(id==='editor') { edResetPanels(); edLoad(); if (window.EdLite) EdLite.sync(); setTimeout(edRefreshPreview,100); }
  if(id==='overview') { window.Analytics?.refresh(); if(typeof syncKPIs==='function')syncKPIs(); if(typeof renderActivity==='function')renderActivity(); window.QuoteUI?.loadAcceptances?.(); window.Notify?.loadInbox?.(); }
  if(id==='storage')  (window.HubLazy ? HubLazy.need('storageUi') : Promise.resolve()).then(() => { window.StorageUI?.init(); window.StorageUI?.render(); }).catch(() => showToast('Stockage indisponible (réseau)', '#c0392b', 3000));
  if(id==='cp')       { window.CP?.render(); }
  if(id==='devis')    { window.QuoteUI?.init(); }
  // Pages secondières : rendu à la première visite (elles sont peintes en
  // arrière-plan au chargement, cf. renderBackgroundPages — si l'utilisateur
  // arrive avant, c'est ce garde-fou qui s'en charge).
  if(id==='facturation') window.renderOnce?.('facturation', ()=>{ renderCatalog(); refreshInvDatalists(); renderInvoices(); });
  if(id==='avis')        window.renderOnce?.('avis',        ()=>{ renderReviews(); updateAvisCheckTime(); });
  if(id==='portals')     window.renderOnce?.('portals',     ()=>{ refreshInvDatalists(); renderPortals(); });
  if(id==='settings')    window.renderOnce?.('settings',    ()=>{ renderBehancePage(); renderGoat(); });
  // Les boutons « non disponibles » dépendent de la page affichée (Stockage,
  // Portails, barre du haut) : on les revalide à chaque navigation.
  if (typeof refreshAvail === 'function') refreshAvail();
}

/* 3.28 : « ＋ Behance » ouvre l'ajout rapide (tu coches les projets à ajouter). */
function syncBehance(){
  if (window.BehanceQuick) return BehanceQuick.open();
  showToast('Ajout rapide indisponible', '#c0392b', 2500);
}

document.addEventListener('DOMContentLoaded',()=>{
  if(document.getElementById('page-github')?.classList.contains('active')) GHPage.init();
  if(document.getElementById('page-editor')?.classList.contains('active'))  { edResetPanels(); edLoad(); setTimeout(edRefreshPreview,200); }
  if(Auth.ok()) BubbleWidget.init();
  document.querySelectorAll('.filter-chip').forEach(chip=>{
    chip.addEventListener('click',function(){
      if(this.textContent.includes('+'))return;
      document.querySelectorAll('.filter-chip').forEach(c=>c.classList.remove('active'));
      this.classList.add('active');
    });
  });
});
