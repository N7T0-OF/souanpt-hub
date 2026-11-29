'use strict';
/**
 * canvas.js — Canvas vivant : l'aperçu du site DEVIENT l'interface d'édition.
 *
 * L'aperçu est un iframe Blob → même origine → on peut injecter une couche
 * d'édition dans son document et y attacher les interactions depuis le dashboard.
 * ⚠ Rien de tout ceci n'est publié : la couche est injectée à l'exécution dans
 * l'iframe, jamais dans le HTML produit par generateSite().
 *
 * Remplace le panneau « Propriétés » : tout se fait autour du bloc sélectionné.
 * (Seul le panneau de l'ÉDITEUR disparaît — la barre latérale du dashboard reste.)
 */
const EdCanvas = {
  mode: 'edit', sel: null, doc: null,
  _hist: [], _redo: [], _saveT: null,

  fine() { try { return matchMedia('(hover:hover) and (pointer:fine)').matches; } catch (e) { return true; } },

  /* ══ données & historique ══ */
  blocks() { return JSON.parse(JSON.stringify(getBlocks(SiteConfig.get()))); },
  commit(blocks) {
    this._hist.push(JSON.stringify(getBlocks(SiteConfig.get())));
    if (this._hist.length > 60) this._hist.shift();
    this._redo.length = 0;
    this._save(blocks);
    this._btns();
  },
  _save(blocks) {
    SiteConfig.set('blocks', blocks);      // → localStorage → miroir Firestore (debounce)
    SiteAutoPublish.queue();
    this._status('Sauvegarde…');
    clearTimeout(this._saveT);
    this._saveT = setTimeout(() => this._status('Sauvegardé'), 800);
  },
  undo() {
    if (!this._hist.length) return;
    this._redo.push(JSON.stringify(getBlocks(SiteConfig.get())));
    this._save(JSON.parse(this._hist.pop()));
    this.sel = null; this._btns(); this.rerender();
  },
  redo() {
    if (!this._redo.length) return;
    this._hist.push(JSON.stringify(getBlocks(SiteConfig.get())));
    this._save(JSON.parse(this._redo.pop()));
    this.sel = null; this._btns(); this.rerender();
  },
  _btns() {
    const u = document.getElementById('ed-undo'), r = document.getElementById('ed-redo');
    if (u) u.disabled = !this._hist.length;
    if (r) r.disabled = !this._redo.length;
  },
  _status(t) { const e = document.getElementById('ed-canvas-status'); if (e) e.textContent = t; },
  rerender() { if (typeof edRefreshPreview === 'function') edRefreshPreview(); },

  /* ══ attache la couche d'édition à l'aperçu ══ */
  attach(doc) {
    if (!doc || !doc.body) return;
    window.DismissLayer?.onFrameReload();
    this.doc = doc; this.sel = null;
    this._css(doc);
    this._decorate(doc);
    doc.body.classList.toggle('ed-on', this.mode === 'edit');
    // capture : en mode Édition, un clic sélectionne au lieu d'ouvrir le lien
    doc.addEventListener('click', e => {
      if (this.mode !== 'edit') return;
      if (this._ui(e.target)) return;
      // 3.28 — Édition et Aperçu fusionnés : le site reste vivant pendant l'édition.
      if (this._pass || this._visitor(e)) return;
      e.preventDefault(); e.stopPropagation();
      if (e.target.closest && e.target.closest('[data-add]')) { this.deselect(); return edAddBlock(); }
      const t = e.target.closest && e.target.closest('[data-b]');
      if (t && t.getAttribute('data-b')) this.select(t.getAttribute('data-b')); else this.deselect();
    }, true);
    doc.addEventListener('keydown', e => this._key(e));
    doc.addEventListener('scroll', () => { if (this.sel) this._place(); }, true);
    // Clic droit : menu Souanpt DANS LE CANVAS UNIQUEMENT (le reste du navigateur
    // garde son menu natif — on ne bloque rien ailleurs). En Aperçu : menu natif.
    doc.addEventListener('contextmenu', e => this._ctx(e));
    // Appui long = clic droit sur mobile/tablette
    let lp = null;
    doc.addEventListener('touchstart', e => {
      if (this.mode !== 'edit') return;
      const t = e.target.closest && e.target.closest('[data-b]');
      lp = setTimeout(() => { const to = e.touches[0];
        this._ctx({ preventDefault(){}, clientX: to.clientX, clientY: to.clientY, target: e.target }); }, 480);
    }, { passive: true });
    ['touchend', 'touchmove', 'touchcancel'].forEach(ev => doc.addEventListener(ev, () => clearTimeout(lp), { passive: true }));
    this._btns();
  },

  /* ══ Geste visiteur dans l'éditeur (fusion Édition / Aperçu, 3.28) ══
     • commandes publiques hors blocs (filtres, liens d'ancre) : clic normal ;
     • dans un bloc : double-clic ou Ctrl/⌘+clic ouvre comme un visiteur
       (fenêtre projet, lien, bouton) ; le simple clic sélectionne.
     Un lien externe sans cible s'ouvre dans un nouvel onglet : l'aperçu ne
     doit jamais quitter le site en cours d'édition. */
  _pass: false,
  _visitor(e) {
    const t = e.target, act = t && t.closest && t.closest('a[href],button,[onclick],[role=button]');
    if (!act || act.closest('[data-add]')) return false;
    const inBlock = act.closest('[data-b]');
    const publicCtl = !inBlock && (act.closest('.tag-filters,.sb-tags,.nl,.sb-nav,nav') || (act.matches('a[href^="#"]')));
    if (!publicCtl && !(inBlock && (e.detail >= 2 || e.ctrlKey || e.metaKey))) return false;
    if (inBlock) setTimeout(() => this.deselect(), 0);   // la barre du bloc ne reste pas sur la fenêtre projet
    return this._open(act, e);
  },
  /** Exécute l'action d'un élément comme un visiteur. true = laisser l'événement suivre son cours. */
  _open(act, e) {
    const a = act.closest('a[href]');
    if (a) {
      const href = a.getAttribute('href') || '';
      if (/^(javascript|data|vbscript):/i.test(href)) { e && e.preventDefault(); return true; }
      if (/^https?:/i.test(href) && a.target !== '_blank') { e && e.preventDefault(); window.open(a.href, '_blank', 'noopener,noreferrer'); return true; }
    }
    return true;
  },
  /** Menu « Ouvrir comme un visiteur » : déclenche le premier élément actif du bloc. */
  visit(id) {
    const doc = this.doc; if (!doc || !id) return;
    const el = doc.querySelector('[data-b="' + (window.CSS && CSS.escape ? CSS.escape(id) : id) + '"]'); if (!el) return;
    const act = (el.matches('a[href],[onclick]') ? el : null) || el.querySelector('a[href]:not([href="#"]),[onclick]:not([data-add])');
    if (!act) return showToast?.('Ce bloc n’a pas de lien à ouvrir', '#666', 1600);
    this._pass = true;
    try {
      const a = act.closest('a[href]');
      if (a && /^https?:/i.test(a.getAttribute('href') || '') && a.target !== '_blank') window.open(a.href, '_blank', 'noopener,noreferrer');
      else act.click();
    } finally { this._pass = false; }
  },

  /* ══ Menu contextuel personnalisé ══ */
  _clip: null,
  _ctx(e) {
    if (this.mode !== 'edit') return;          // Aperçu → menu natif du navigateur
    if (this._dragging) return;                // jamais pendant un déplacement
    e.preventDefault();
    const doc = this.doc;
    const el = e.target.closest && e.target.closest('[data-b]');
    const id = el && el.getAttribute('data-b');
    if (id) this.select(id); else this.deselect();
    const b = id ? this.blocks().find(x => x.id === id) : null;
    const hasLink = !!(el && (el.matches('a[href],[onclick]') || el.querySelector('a[href]:not([href="#"]),[onclick]:not([data-add])')));
    const items = b ? [
      ['edit', '✎ Modifier', ''], ...(hasLink ? [['visit', '↗ Ouvrir comme un visiteur', 'Double-clic']] : []),
      ['dup', '⧉ Dupliquer', 'Ctrl+D'], ['copy', '⧉ Copier', 'Ctrl+C'],
      ['paste', '📋 Coller', 'Ctrl+V'], null,
      ['front', '↑ Déplacer vers l\'avant', ''], ['back', '↓ Déplacer vers l\'arrière', ''], null,
      ['lock', bLocked(b) ? '🔓 Déverrouiller' : '🔒 Verrouiller', ''],
      ['hide', bHidden(b) ? '👁 Réafficher' : '👁 Masquer', ''],
      // Le profil se masque, il ne se supprime pas (voir _ctxAct : irrécupérable).
      [b.type === 'profile' ? 'hide' : 'del',
       b.type === 'profile' ? (bHidden(b) ? '👁 Réafficher la bannière' : '🗑 Retirer la bannière') : '🗑 Supprimer', 'Suppr'],
    ] : [
      ['add', '＋ Ajouter un bloc', ''], ['paste', '📋 Coller', 'Ctrl+V'], null,
      ['undo', '↶ Annuler', 'Ctrl+Z'], ['redo', '↷ Rétablir', 'Ctrl+Maj+Z'], null,
      ['struct', '☰ Afficher la structure', ''],
    ];
    DismissLayer.close('replaced');   // referme une micro-fenêtre encore ouverte
    doc.getElementById('ed-ctx')?.remove();
    const m = doc.createElement('div'); m.id = 'ed-ctx'; m.className = 'ed-ctx';
    m.innerHTML = items.map(it => it
      ? `<button data-a="${it[0]}"><span>${it[1]}</span><i>${it[2]}</i></button>`
      : '<div class="ed-ctx-sep"></div>').join('');
    doc.body.appendChild(m);
    const sx = doc.documentElement.scrollLeft || 0, sy = doc.documentElement.scrollTop || 0;
    const vw = doc.documentElement.clientWidth, vh = doc.documentElement.clientHeight;
    m.style.left = Math.min(e.clientX, vw - m.offsetWidth - 6) + sx + 'px';
    m.style.top = Math.min(e.clientY, vh - m.offsetHeight - 6) + sy + 'px';
    m.onclick = ev => { const btn = ev.target.closest('button'); if (!btn) return;
      ev.stopPropagation(); const a = btn.dataset.a; DismissLayer.close('action'); this._ctxAct(a); };
    // Même couche que les micro-fenêtres : clic extérieur (y compris HORS de
    // l'iframe, dans le dashboard) et Échap le ferment aussi.
    DismissLayer.open({ el: m });
  },
  _ctxAct(a) {
    const blocks = this.blocks();
    const i = blocks.findIndex(b => b.id === this.sel);
    if (a === 'copy') { if (i >= 0) { this._clip = JSON.parse(JSON.stringify(blocks[i])); showToast?.('Bloc copié', '#666', 1400); } return; }
    if (a === 'paste') { return this.paste(); }
    if (a === 'visit') return this.visit(this.sel);
    if (a === 'undo') return this.undo();
    if (a === 'redo') return this.redo();
    if (a === 'add') return edAddBlock();
    if (a === 'struct') return showToast?.('Fenêtre Structure : étape 3c 🚧', '#e4b24a', 2400);
    if (i < 0) return;
    if (a === 'lock') {
      blocks[i].layout.locked = !bLocked(blocks[i]); this.commit(blocks);
      showToast?.(bLocked(blocks[i]) ? '🔒 Bloc verrouillé' : '🔓 Bloc déverrouillé', '#666', 1600);
      this.select(this.sel); return;
    }
    if (a === 'front' || a === 'back') {
      const j = a === 'front' ? i - 1 : i + 1;
      if (j < 0 || j >= blocks.length) return;
      [blocks[i], blocks[j]] = [blocks[j], blocks[i]];
      this.commit(blocks); this.rerender(); return;
    }
    this._act(a);   // edit / dup / hide / del
  },
  paste() {
    if (!this._clip) return showToast?.('Rien à coller', '#666', 1400);
    const blocks = this.blocks();
    const c = JSON.parse(JSON.stringify(this._clip)); c.id = blockUid(c.type || 'b');
    const i = blocks.findIndex(b => b.id === this.sel);
    blocks.splice(i >= 0 ? i + 1 : blocks.length, 0, c);
    this.commit(blocks); this.rerender();
    showToast?.('Bloc collé ✓', 'var(--green)', 1600);
  },
  // #bv = fenêtre Behance ouverte dans l'aperçu : ses commandes doivent répondre.
  _ui(t) { return !!(t && t.closest && t.closest('#ed-tb,.ed-rz,.ed-h,.ed-ctx,.ed-navtools,#bv')); },

  _css(doc) {
    if (doc.getElementById('ed-canvas-css')) return;
    const s = doc.createElement('style'); s.id = 'ed-canvas-css';
    // La couche d'édition suit l'accent du TABLEAU DE BORD (pas celui du site
    // prévisualisé) : l'aperçu est un document séparé, on lui transmet la valeur.
    const hub = getComputedStyle(document.documentElement);
    const edA = hub.getPropertyValue('--accent').trim() || '#C8FF00';
    const edOn = hub.getPropertyValue('--on-accent').trim() || '#060606';
    s.textContent = `
:root{--ed-a:${edA};--ed-on-a:${edOn}}
/* Même scrollbar que le Hub (l'aperçu est un document séparé : la scrollbar du
   dashboard ne s'y applique pas, on voyait celle native du navigateur). */
::-webkit-scrollbar{width:4px;height:4px}
::-webkit-scrollbar-track{background:transparent}
::-webkit-scrollbar-thumb{background:rgba(255,255,255,.16);border-radius:2px}
html{scrollbar-width:thin;scrollbar-color:rgba(255,255,255,.16) transparent}
.ed-on [data-b]{cursor:default}
.ed-on [data-b]:hover{outline:1px dashed color-mix(in srgb,var(--ed-a) 55%,transparent);outline-offset:2px}
.ed-on [data-b].ed-sel{outline:2px solid var(--ed-a);outline-offset:2px}
/* Bloc masqué : visible mais grisé EN ÉDITION (déplaçable/modifiable), absent en Aperçu.
   La transition joue dans les deux sens → retour immédiat des couleurs au réaffichage. */
/* ATTENTION : le site publié masque .bl-hidden avec display:none !important.
   Chaque type de bloc doit donc être RÉ-AFFICHÉ explicitement en édition,
   sinon un bloc masqué devient invisible ICI AUSSI — et plus rien ne permet
   de le remettre. C'est ce qui arrivait à la bannière (.sb-hero / .hero) et
   aux sections des thèmes Flottante et Latérale (À propos, Document). */
.ed-on .bn.bl-hidden{display:flex!important}
.ed-on .pc.bl-hidden{display:block!important}
.ed-on .sb-hero.bl-hidden{display:flex!important}
.ed-on .hero.bl-hidden,
.ed-on section.bl-hidden,
.ed-on .fdoc.bl-hidden{display:block!important}
.ed-on .bl-hidden{opacity:.42;filter:grayscale(1);border-style:dashed!important}
[data-b]{transition:opacity .2s ease,filter .2s ease}
.ed-on .bl-hidden::after{content:'Masqué sur le site public';position:absolute;top:6px;right:6px;z-index:59;
  background:rgba(15,15,15,.9);color:#f0ece4;border:1px solid rgba(255,255,255,.18);border-radius:5px;
  padding:2px 6px;font:700 8px system-ui;letter-spacing:.4px;filter:grayscale(0);pointer-events:none}
/* Un bloc masqué doit dire COMMENT revenir en arrière, pas seulement qu'il
   est masqué : sans ça, « supprimer » ressemble à une perte définitive. */
.ed-on .sb-hero.bl-hidden::after,
.ed-on .hero.bl-hidden::after{content:'Bannière masquée — clique dessus puis 👁 pour la remettre';
  top:10px;right:10px;font-size:9px;padding:4px 9px;border-radius:999px;color:var(--ed-a);
  border-color:color-mix(in srgb,var(--ed-a) 32%,transparent)}
.ed-on .bl-hidden *{pointer-events:none}
.ed-on .bl-hidden>.ed-h{pointer-events:auto}
.ed-h{display:none;position:absolute;top:6px;left:6px;z-index:60;background:rgba(15,15,15,.88);color:#f0ece4;
      border:1px solid rgba(255,255,255,.16);border-radius:6px;padding:3px 5px;cursor:grab;font:600 11px/1 system-ui;align-items:center;letter-spacing:-1px}
.ed-h:active{cursor:grabbing}
.ed-on [data-b]:hover>.ed-h,.ed-on [data-b].ed-sel>.ed-h{display:flex}
.ed-drag{opacity:.5;box-shadow:0 22px 55px rgba(0,0,0,.55)!important;z-index:50}
/* Repère « bannière cliquable » — visible dans l'éditeur seulement. */
.ed-linkflag{display:none;position:absolute;top:10px;right:10px;z-index:60;background:rgba(15,15,15,.86);
      color:var(--ed-a);border:1px solid color-mix(in srgb,var(--ed-a) 32%,transparent);border-radius:999px;padding:4px 10px;
      font:600 10px/1 system-ui;pointer-events:none}
.ed-on .ed-linkflag{display:block}
.ed-tb{position:absolute;z-index:9999;display:flex;gap:2px;align-items:center;background:rgba(15,15,15,.94);
      -webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px);border:1px solid rgba(255,255,255,.14);
      border-radius:10px;padding:4px;box-shadow:0 12px 34px rgba(0,0,0,.5);font-family:system-ui,sans-serif}
.ed-tb button{background:none;border:none;color:#f0ece4;font:600 11px system-ui;padding:5px 8px;border-radius:6px;cursor:pointer;white-space:nowrap}
.ed-tb button:hover{background:rgba(255,255,255,.1);color:var(--ed-a)}
.ed-tb .ed-ty{font:700 9px system-ui;color:rgba(240,236,228,.5);padding:0 6px;text-transform:uppercase;letter-spacing:1px}
.ed-tb .sep{width:1px;align-self:stretch;background:rgba(255,255,255,.14);margin:2px}
.ed-rz{position:absolute;z-index:9998;width:11px;height:11px;background:var(--ed-a);border-radius:3px;
      box-shadow:0 0 0 2px rgba(0,0,0,.4);cursor:nwse-resize}
.ed-size{position:absolute;z-index:10000;background:var(--ed-a);color:var(--ed-on-a);font:800 10px system-ui;padding:3px 7px;border-radius:6px;pointer-events:none}
/* Menu contextuel (clic droit) — canvas uniquement */
.ed-ctx{position:absolute;z-index:10001;min-width:196px;padding:5px;background:rgba(18,18,18,.96);
  -webkit-backdrop-filter:blur(18px);backdrop-filter:blur(18px);border:1px solid rgba(255,255,255,.14);
  border-radius:11px;box-shadow:0 18px 50px rgba(0,0,0,.6);animation:edCtx .18s cubic-bezier(.2,.9,.3,1)}
@keyframes edCtx{from{opacity:0;transform:scale(.96) translateY(-4px)}to{opacity:1;transform:none}}
.ed-ctx button{display:flex;align-items:center;justify-content:space-between;gap:14px;width:100%;background:none;border:none;
  color:#f0ece4;font:600 11px system-ui;padding:7px 9px;border-radius:7px;cursor:pointer;text-align:left}
.ed-ctx button:hover{background:rgba(255,255,255,.09);color:var(--ed-a)}
.ed-ctx button i{font-style:normal;font-size:9px;color:rgba(240,236,228,.4)}
.ed-ctx-sep{height:1px;background:rgba(255,255,255,.1);margin:4px 6px}
/* Déplacement façon écran d'accueil : la carte décolle et suit le curseur.
   transform est piloté en inline par _follow → pas de transition dessus ici. */
.ed-drag{box-shadow:0 30px 70px rgba(0,0,0,.65)!important;cursor:grabbing;pointer-events:none;transition:none!important;will-change:transform}
.ed-drag::after{display:none!important}
/* La bulle « + » n'existe que pendant l'ÉDITION : en Aperçu elle disparaît
   totalement (comme sur le site publié, où elle n'est même pas générée). */
body:not(.ed-on) [data-add]{display:none!important}
.ed-navtools{display:flex;gap:5px;align-items:center;flex-wrap:wrap}
.ed-navtools button{background:color-mix(in srgb,var(--ed-a) 10%,transparent);color:var(--ed-a);border:1px solid color-mix(in srgb,var(--ed-a) 38%,transparent);border-radius:8px;padding:8px 11px;font:700 11px system-ui;cursor:pointer}
.ed-navtools button:hover{background:var(--ed-a);color:var(--ed-on-a)}
.sb-nav .ed-navtools{display:grid;margin:12px 6px 0}.sb-nav .ed-navtools button{width:100%;text-align:left}
body:not(.ed-on) .ed-navtools{display:none!important}
/* Fantôme laissé à l'ancienne place */
.ed-ph{border:1px dashed color-mix(in srgb,var(--ed-a) 50%,transparent)!important;border-radius:14px;background:color-mix(in srgb,var(--ed-a) 5%,transparent)!important;pointer-events:none}
/* Retour visuel dès le pointerdown (avant décollage) : léger enfoncement + grab,
   et déjà plus de sélection de texte pendant l'attente (fin du bug signalé). */
.ed-hold{transform:scale(.995);cursor:grab;transition:transform .1s ease}
.ed-hold,.ed-hold *{user-select:none!important;-webkit-user-select:none!important}
/* Pendant le déplacement : plus aucune sélection de texte ni interaction publique */
.ed-dragging,.ed-dragging *{user-select:none!important;-webkit-user-select:none!important;cursor:grabbing!important}
[data-b]{touch-action:none}
[data-b]{transition:box-shadow .22s ease}
.ed-lock{position:absolute;top:6px;right:6px;z-index:59;font-size:10px;opacity:.75;pointer-events:none}
@media (hover:hover) and (pointer:fine){}`;
    doc.head.appendChild(s);
  },

  /* poignée ⋮⋮ sur chaque bloc (le drag ne part QUE de là → pas de conflit avec les textes/liens) */
  _decorate(doc) {
    // Commands live in the site's own navigation for every layout. They are
    // inserted only into the editor iframe and never into published HTML.
    const nav = doc.querySelector('.sb-nav') || doc.querySelector('.navwrap nav');
    if (nav && !nav.querySelector('.ed-navtools')) {
      const tools = doc.createElement('div'); tools.className = 'ed-navtools';
      const sections = doc.createElement('button'); sections.type = 'button'; sections.textContent = '☰ Sections';
      sections.onclick = e => { e.preventDefault(); e.stopPropagation(); edWinSections(null); };
      const add = doc.createElement('button'); add.type = 'button'; add.textContent = '＋ Ajouter un bloc';
      add.onclick = e => { e.preventDefault(); e.stopPropagation(); edAddBlock(); };
      const tags = doc.createElement('button'); tags.type = 'button'; tags.textContent = '🏷 Tags';
      tags.onclick = e => { e.preventDefault(); e.stopPropagation(); edWinTags(); };
      tools.append(sections, add, tags);
      if (doc.querySelector('.sb-nav')) {
        const sidebar = doc.createElement('button'); sidebar.type = 'button'; sidebar.textContent = '🎨 Barre latérale';
        sidebar.onclick = e => { e.preventDefault(); e.stopPropagation(); edWinSidebar(); };
        tools.appendChild(sidebar);
      }
      nav.appendChild(tools);
    }
    // Repère discret : dans l'éditeur, le clic sélectionne le bloc, donc rien
    // ne laisse deviner que la bannière est cliquable sur le site publié.
    const hero = doc.querySelector('.sb-hero-link');
    if (hero && !hero.querySelector(':scope>.ed-linkflag')) {
      const f = doc.createElement('div');
      f.className = 'ed-linkflag'; f.textContent = '🔗 Bannière cliquable';
      f.title = 'Double-clic pour ouvrir le lien, comme un visiteur';
      hero.appendChild(f);
    }
    doc.querySelectorAll('[data-b]').forEach(el => {
      if (!el.getAttribute('data-b') || el.querySelector(':scope>.ed-h')) return;
      if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
      // maintien n'importe où sur la carte → déplacement (sauf zones éditables)
      el.addEventListener('pointerdown', e => this._press(e, el));
      // la poignée reste comme repère visuel, mais décolle immédiatement
      const h = doc.createElement('div'); h.className = 'ed-h'; h.textContent = '⋮⋮'; h.title = 'Glisser pour déplacer';
      h.addEventListener('pointerdown', e => {
        if (this.mode !== 'edit') return;
        const bl = this.blocks().find(x => x.id === el.getAttribute('data-b'));
        if (bl && bLocked(bl)) return showToast?.('🔒 Bloc verrouillé', '#e4b24a', 2000);
        e.preventDefault(); e.stopPropagation();
        const doc2 = this.doc;
        this._lift(el, e.clientX, e.clientY);
        const mv = ev => { ev.preventDefault(); this._follow(ev); };
        const up = () => { this._drop(); doc2.removeEventListener('pointermove', mv); doc2.removeEventListener('pointerup', up); };
        doc2.addEventListener('pointermove', mv, { passive: false });
        doc2.addEventListener('pointerup', up);
      });
      el.insertBefore(h, el.firstChild);
    });
  },

  /* ══ sélection + barre flottante ══ */
  select(id) {
    const doc = this.doc; if (!doc || !id) return this.deselect();
    const el = doc.querySelector('[data-b="' + (window.CSS && CSS.escape ? CSS.escape(id) : id) + '"]');
    if (!el) return this.deselect();
    this.sel = id;
    doc.querySelectorAll('[data-b].ed-sel').forEach(e => e.classList.remove('ed-sel'));
    el.classList.add('ed-sel');
    this._toolbar(el);
    this._handles(el);
  },
  deselect() {
    const doc = this.doc; this.sel = null; if (!doc) return;
    doc.querySelectorAll('[data-b].ed-sel').forEach(e => e.classList.remove('ed-sel'));
    doc.getElementById('ed-tb')?.remove();
    doc.querySelectorAll('.ed-rz').forEach(e => e.remove());
  },

  _TYPES: { profile: 'Profil', project: 'Projet', link: 'Lien', text: 'Texte', reviews: 'Avis', contact: 'Contact', file: 'Document' },
  /** URL configurée sur un bloc (neutralisée en Édition, mais testable) */
  _linkOf(b) {
    if (!b) return '';
    if (b.type === 'link')    return (getLinks().find(x => String(x.id) === String(bRef(b))) || {}).url || '';
    if (b.type === 'project') return (getProjects().find(x => String(x.id) === String(bRef(b))) || {}).url || '';
    if (b.type === 'contact') { const e = SiteConfig.get().email; return e ? 'mailto:' + e : ''; }
    return '';
  },
  _toolbar(el) {
    const doc = this.doc;
    let tb = doc.getElementById('ed-tb');
    if (!tb) { tb = doc.createElement('div'); tb.id = 'ed-tb'; tb.className = 'ed-tb'; doc.body.appendChild(tb); }
    const b = this.blocks().find(x => x.id === this.sel) || {};
    const url = this._linkOf(b);
    const inGrid = el.parentElement && el.parentElement.classList.contains('bn-grid');
    tb.innerHTML = `<span class="ed-ty">${this._TYPES[b.type] || 'Bloc'}${bLocked(b) ? ' 🔒' : ''}</span><span class="sep"></span>` +
      `<button data-a="move">⋮⋮ Déplacer</button><button data-a="edit">✎ Modifier</button>` +
      (inGrid ? `<button data-a="size">⤢ Taille</button>` : '') +
      `<button data-a="style">🎨 Style</button><button data-a="fx">⚡ Effets</button>` +
      `<button data-a="dup">⧉ Dupliquer</button><button data-a="hide">${bHidden(b) ? '👁 Afficher' : '👁 Masquer'}</button>` +
      `<button data-a="lock">${bLocked(b) ? '🔓' : '🔒'}</button><button data-a="del" title="Supprimer">🗑</button>` +
      // Le lien est neutralisé en Édition : on le signale et on offre de le tester.
      (url ? `<span class="sep"></span><button data-a="testlink" title="${_eesc(url)}">🔗 Tester le lien</button>` : '');
    tb.onclick = e => { const btn = e.target.closest('button'); if (btn) { e.stopPropagation(); this._act(btn.dataset.a); } };
    this._place();
  },
  /* repositionne la barre : au-dessus du bloc, sinon dessous ; jamais hors écran */
  _place() {
    const doc = this.doc, tb = doc && doc.getElementById('ed-tb');
    if (!tb || !this.sel) return;
    const el = doc.querySelector('[data-b="' + (window.CSS && CSS.escape ? CSS.escape(this.sel) : this.sel) + '"]');
    if (!el) return;
    const r = el.getBoundingClientRect();
    const sx = doc.documentElement.scrollLeft || doc.body.scrollLeft || 0;
    const sy = doc.documentElement.scrollTop || doc.body.scrollTop || 0;
    const vw = doc.documentElement.clientWidth || 0;
    tb.style.visibility = 'hidden'; tb.style.left = '0px'; tb.style.top = '0px';
    const tw = tb.offsetWidth, th = tb.offsetHeight;
    let top = r.top + sy - th - 8;
    if (r.top - th - 8 < 0) top = r.bottom + sy + 8;             // trop haut → sous le bloc
    let left = Math.max(sx + 6, Math.min(r.left + sx, sx + vw - tw - 6));  // jamais hors écran
    tb.style.left = left + 'px'; tb.style.top = top + 'px'; tb.style.visibility = 'visible';
    this._handles(el);
  },
  /* poignée de redimensionnement (grille Bento uniquement) */
  _handles(el) {
    const doc = this.doc;
    doc.querySelectorAll('.ed-rz').forEach(e => e.remove());
    if (!this.fine()) return;
    if (!el.parentElement || !el.parentElement.classList.contains('bn-grid')) return;
    const r = el.getBoundingClientRect();
    const sx = doc.documentElement.scrollLeft || 0, sy = doc.documentElement.scrollTop || 0;
    const h = doc.createElement('div'); h.className = 'ed-rz'; h.title = 'Redimensionner';
    h.style.left = (r.right + sx - 6) + 'px'; h.style.top = (r.bottom + sy - 6) + 'px';
    h.addEventListener('pointerdown', e => this._resize(e, el));
    doc.body.appendChild(h);
  },

  /* ══ actions de la barre ══ */
  _act(a) {
    const blocks = this.blocks();
    const i = blocks.findIndex(b => b.id === this.sel);
    if (i < 0) return;
    if (a === 'dup') {
      const c = JSON.parse(JSON.stringify(blocks[i])); c.id = blockUid(c.type || 'b');
      blocks.splice(i + 1, 0, c); this.commit(blocks); this.rerender();
      showToast?.('Bloc dupliqué ✓', 'var(--green)', 1800);
    } else if (a === 'hide') {
      blocks[i].visibility.public = bHidden(blocks[i]);   // masqué ⇄ public
      this.commit(blocks);
      // bascule la classe en local : pas de reconstruction du canvas (la transition
      // CSS fait le gris ↔ couleurs en ~200 ms), la sélection est conservée.
      const el = this.doc.querySelector('[data-b="' + (window.CSS && CSS.escape ? CSS.escape(this.sel) : this.sel) + '"]');
      if (el) el.classList.toggle('bl-hidden', bHidden(blocks[i]));
      this._toolbar(el);
      showToast?.(bHidden(blocks[i]) ? 'Bloc masqué — grisé ici, absent du site public' : 'Bloc réaffiché ✓', '#666', 2200);
    } else if (a === 'del') {
      const b = blocks[i];
      /* Le bloc profil (bannière / hero) ne se supprime PAS : rien ne permettrait
         de le recréer ensuite — il ne dérive d'aucune donnée, contrairement à un
         projet ou un lien. On le MASQUE, ce qui donne le même résultat visible
         (absent du site publié) tout en restant réversible d'un clic. */
      if (b.type === 'profile') {
        if (!bHidden(b)) this._ctxAct('hide');
        showToast?.('Bannière masquée — elle disparaît du site publié. Clic dessus ici puis 👁 pour la remettre.', '#666', 4200);
        return;
      }
      // Un bloc projet/lien référence une donnée réelle : la supprimer aussi,
      // sinon la réconciliation de getBlocks recréerait le bloc aussitôt.
      if (b.type === 'project' || b.type === 'link') {
        const key = b.type === 'project' ? 'hub_projects' : 'hub_links';
        const list = b.type === 'project' ? getProjects() : getLinks();
        const item = list.find(x => String(x.id) === String(bRef(b)));
        const nom = item ? (item.title || 'sans titre') : '';
        if (!confirm('Supprimer définitivement ' + (b.type === 'project' ? 'le projet' : 'le lien') + ' « ' + nom + ' » ?\n\nCette donnée sera retirée du Hub, pas seulement du site.')) return;
        localStorage.setItem(key, JSON.stringify(list.filter(x => String(x.id) !== String(bRef(b)))));
        if (typeof renderProjects === 'function') renderProjects();
        if (typeof syncKPIs === 'function') syncKPIs();
      }
      blocks.splice(i, 1); this.commit(blocks); this.sel = null; this.rerender();
      showToast?.('Supprimé — Ctrl+Z pour annuler', '#666', 2600);
    } else if (a === 'move') {
      showToast?.('Glisse la poignée ⋮⋮ en haut à gauche du bloc', '#666', 2600);
    } else if (a === 'edit') {
      edWinEdit(this.sel);
    } else if (a === 'size') {
      this._winSize();
    } else if (a === 'lock') {
      this._ctxAct('lock');
    } else if (a === 'style') {
      edWinTheme(null);
    } else if (a === 'fx') {
      edWinFx(null);
    } else if (a === 'testlink') {
      const u = this._linkOf(blocks[i]);
      if (u) window.open(u, '_blank', 'noopener');
    }
  },

  /* ══════════════════════════════════════════════════════════
     DÉPLACEMENT — maintien puis décollage, façon écran d'accueil mobile.
     Clic court = sélection. Maintien ~200 ms sans bouger = la carte décolle,
     se détache du flux, suit le curseur ; un fantôme garde sa place et les
     voisines se réorganisent avec une animation FLIP.
  ══════════════════════════════════════════════════════════ */
  // Délais de maintien avant décollage, par type de pointeur (§20).
  // Souris quasi immédiate ; tactile plus long pour ne pas voler un scroll.
  HOLD: { mouse: 120, pen: 160, touch: 260 },
  EARLY_AT: 70, EARLY_MOVE: 3, MOVE_TOL: 5, SCROLL_CANCEL: 12,
  /** éléments où le maintien ne doit PAS lancer un déplacement */
  _editable(t) {
    return !!(t && t.closest && t.closest('input,textarea,select,[contenteditable="true"],[data-no-drag],#ed-tb,.ed-rz,.ed-ctx'));
  },
  _press(e, el) {
    if (this.mode !== 'edit' || e.button === 2) return;
    if (this._ui(e.target) || this._editable(e.target)) return;
    // Décollage réservé à la grille Bento. En Flottante/Latérale le clic sélectionne
    // (barre flottante, édition) mais la réorganisation en flux viendra ensuite.
    if (!el.parentElement || !el.parentElement.classList.contains('bn-grid')) return;
    const bl = this.blocks().find(x => x.id === el.getAttribute('data-b'));
    if (bl && bLocked(bl)) return;
    const type = e.pointerType || 'mouse';
    const delay = this.HOLD[type] || this.HOLD.mouse;
    // Souris/stylet : on coupe tout de suite la sélection de texte (bug signalé).
    // Tactile : on NE bloque PAS encore (laisse le scroll possible tant que non décollé).
    if (type !== 'touch') e.preventDefault();
    const doc = this.doc, sx = e.clientX, sy = e.clientY, t0 = performance.now();
    el.classList.add('ed-hold');                 // retour visuel immédiat (scale .995)
    let live = false;
    const start = () => { if (live) return; live = true; clearTimeout(tmr); el.classList.remove('ed-hold'); this._lift(el, sx, sy); };
    const tmr = setTimeout(start, delay);
    const move = ev => {
      if (live) { ev.preventDefault(); this._follow(ev); return; }
      const dist = Math.hypot(ev.clientX - sx, ev.clientY - sy);
      const elapsed = performance.now() - t0;
      // Activation anticipée : maintenu ≥70 ms puis mouvement volontaire ≥3 px.
      if (elapsed >= this.EARLY_AT && dist >= this.EARLY_MOVE) { start(); ev.preventDefault(); this._follow(ev); return; }
      // Mouvement franc AVANT le seuil = scroll (tactile) ou clic-glissé : on abandonne.
      if (dist > (type === 'touch' ? this.SCROLL_CANCEL : this.MOVE_TOL)) { clearTimeout(tmr); el.classList.remove('ed-hold'); done(); }
    };
    const up = () => { clearTimeout(tmr); el.classList.remove('ed-hold'); if (live) this._drop(); done(); };
    const done = () => { doc.removeEventListener('pointermove', move); doc.removeEventListener('pointerup', up); doc.removeEventListener('pointercancel', up); };
    doc.addEventListener('pointermove', move, { passive: false });
    doc.addEventListener('pointerup', up); doc.addEventListener('pointercancel', up);
  },

  /** la carte décolle : sortie du flux + fantôme à sa place */
  _lift(el, sx, sy) {
    const doc = this.doc, grid = el.parentElement;
    const r = el.getBoundingClientRect();
    this._dragging = true;
    this.deselect();
    doc.body.classList.add('ed-dragging');           // coupe user-select partout
    try { navigator.vibrate && navigator.vibrate(20); } catch (err) {}
    const ph = doc.createElement('article');          // fantôme = même empreinte
    ph.className = 'ed-ph'; ph.style.cssText = el.getAttribute('style') || '';
    grid.insertBefore(ph, el);
    Object.assign(el.style, {
      position: 'fixed', left: r.left + 'px', top: r.top + 'px',
      width: r.width + 'px', height: r.height + 'px', margin: '0', zIndex: '9997',
    });
    el.classList.add('ed-drag');
    const b = this.blocks().find(x => x.id === el.getAttribute('data-b')) || {};
    const cs = getComputedStyle(grid);
    const cols = cs.gridTemplateColumns.split(' ').filter(Boolean).length || BLOCK_COLS;
    this._d = { el, ph, grid, sx, sy, dx: 0, dy: 0,
                w: Math.min(bW(b), BLOCK_COLS), h: bH(b),
                x: bX(b), y: bY(b), mobile: cols < BLOCK_COLS };
  },
  /** Cellule de grille sous le curseur (pixels → col/row). Adapté d'OpenBento. */
  _cellFromPointer(grid, clientX, clientY) {
    const r = grid.getBoundingClientRect(), cs = getComputedStyle(grid);
    const cols = cs.gridTemplateColumns.split(' ').filter(Boolean).length || BLOCK_COLS;
    const gapC = parseFloat(cs.columnGap || cs.gap) || 14;
    const gapR = parseFloat(cs.rowGap || cs.gap) || 14;
    const rowH = parseFloat(cs.gridAutoRows) || 150;
    const colW = (grid.clientWidth - gapC * (cols - 1)) / cols || 1;
    const col = Math.min(cols, Math.max(1, Math.floor((clientX - r.left) / (colW + gapC)) + 1));
    const row = Math.max(1, Math.floor((clientY - r.top) / (rowH + gapR)) + 1);
    return { col, row, cols };
  },
  _follow(ev) {
    const d = this._d; if (!d) return;
    d.dx = ev.clientX - d.sx; d.dy = ev.clientY - d.sy;
    const tilt = Math.max(-2, Math.min(2, d.dx / 40));   // rotation très légère
    d.el.style.transform = `translate(${d.dx}px,${d.dy}px) scale(1.02) rotate(${tilt}deg)`;
    if (d.mobile) {   // sous 820px la grille est en flux : on retombe sur l'échange de place
      const under = this.doc.elementFromPoint(ev.clientX, ev.clientY);
      const t = under && under.closest ? under.closest('[data-b]') : null;
      if (!t || t === d.el || t.parentElement !== d.grid) return;
      const r = t.getBoundingClientRect();
      const next = (ev.clientX - r.left) > r.width / 2 ? t.nextSibling : t;
      if (next !== d.ph) this._flip(d.grid, () => d.grid.insertBefore(d.ph, next));
      return;
    }
    // Placement absolu : le fantôme se pose sur la cellule visée, bornée à la grille
    const { col, row, cols } = this._cellFromPointer(d.grid, ev.clientX, ev.clientY);
    const w = Math.min(d.w, cols);
    const x = Math.max(1, Math.min(col, cols - w + 1)), y = Math.max(1, row);
    if (x === d.x && y === d.y) return;
    d.x = x; d.y = y;
    d.ph.style.gridColumn = x + '/span ' + w;
    d.ph.style.gridRow = y + '/span ' + d.h;
  },
  /** FLIP : réorganisation animée des voisines (sinon la grille saute) */
  _flip(grid, mutate) {
    const cells = [...grid.children].filter(c => c !== this._d.el);
    const before = new Map(cells.map(c => [c, c.getBoundingClientRect()]));
    mutate();
    cells.forEach(c => {
      const a = before.get(c), b = c.getBoundingClientRect();
      const dx = a.left - b.left, dy = a.top - b.top;
      if (!dx && !dy) return;
      c.style.transition = 'none';
      c.style.transform = `translate(${dx}px,${dy}px)`;
      requestAnimationFrame(() => {
        c.style.transition = 'transform .26s cubic-bezier(.2,.9,.3,1)';
        c.style.transform = '';
      });
    });
  },
  /** dépose la carte à la place du fantôme */
  _drop() {
    const d = this._d; if (!d) return;
    const { el, ph, grid } = d;
    grid.insertBefore(el, ph); ph.remove();
    ['position', 'left', 'top', 'width', 'height', 'margin', 'zIndex', 'transform'].forEach(p => el.style.removeProperty(p.replace(/[A-Z]/g, m => '-' + m.toLowerCase())));
    el.classList.remove('ed-drag');
    this.doc.body.classList.remove('ed-dragging');
    this._dragging = false;
    const id = el.getAttribute('data-b');
    if (d.mobile) { this._order(grid); }
    else {
      // Pose le bloc à ses nouvelles coordonnées. Il PASSE EN TÊTE du tableau :
      // placeBlocks respecte l'ordre, donc c'est lui qui garde la place voulue et
      // ce sont les blocs gênants qui sont délogés (jamais de chevauchement).
      const blocks = this.blocks();
      const i = blocks.findIndex(b => b.id === id);
      if (i >= 0 && d.x && d.y) {
        const [b] = blocks.splice(i, 1);
        b.layout.x = d.x; b.layout.y = d.y;
        blocks.unshift(b);
        this.commit(placeBlocks(blocks));
        this.rerender();
        this._say('Bloc déplacé en colonne ' + d.x + ', ligne ' + d.y);
        this._d = null;
        return;
      }
    }
    this._d = null;
    this.select(id);
    this._say('Bloc déplacé');
  },
  /** annonce pour lecteurs d'écran */
  _say(msg) {
    const doc = this.doc; if (!doc) return;
    let l = doc.getElementById('ed-live');
    if (!l) { l = doc.createElement('div'); l.id = 'ed-live'; l.setAttribute('aria-live', 'polite');
      l.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)'; doc.body.appendChild(l); }
    l.textContent = msg;
  },
  /** déplacement au clavier : Alt + flèches */
  _moveKey(dir) {
    const blocks = this.blocks();
    const i = blocks.findIndex(b => b.id === this.sel);
    if (i < 0) return;
    if (bLocked(blocks[i])) return showToast?.('🔒 Bloc verrouillé', '#e4b24a', 1800);
    const j = i + dir;
    if (j < 0 || j >= blocks.length) return;
    [blocks[i], blocks[j]] = [blocks[j], blocks[i]];
    this.commit(blocks); this.rerender();
    this._say('Bloc déplacé en position ' + (j + 1) + ' sur ' + blocks.length);
  },

  /* ══ Tailles Bento : 3 formats seulement (pas de redimensionnement libre) ══ */
  SIZES: [{ k: 'S', n: 'Petit', w: 1, h: 1 }, { k: 'M', n: 'Moyen', w: 2, h: 1 }, { k: 'L', n: 'Grand', w: 2, h: 2 }],
  _nearestSize(w, h) {
    let best = this.SIZES[0], d = 1e9;
    this.SIZES.forEach(s => { const x = Math.abs(s.w - w) + Math.abs(s.h - h); if (x < d) { d = x; best = s; } });
    return best;
  },
  setSize(k) {
    const s = this.SIZES.find(x => x.k === k); if (!s) return;
    const blocks = this.blocks();
    const b = blocks.find(x => x.id === this.sel); if (!b) return;
    if (bLocked(b)) return showToast?.('🔒 Bloc verrouillé', '#e4b24a', 2000);
    const i = blocks.indexOf(b);
    blocks.splice(i, 1); b.layout.w = s.w; b.layout.h = s.h; blocks.unshift(b);
    this.commit(placeBlocks(blocks));   // aucun chevauchement
    this.rerender();
  },
  _winSize(anchorRect) {
    const b = this.blocks().find(x => x.id === this.sel) || {};
    const cur = this._nearestSize(bW(b), bH(b)).k;
    EdWin.open(null, '⤢ Taille du bloc',
      '<div class="edw-row">' + this.SIZES.map(s =>
        `<button class="edw-st${s.k === cur ? ' on' : ''}" data-s="${s.k}">${s.n}<br><span style="opacity:.5">${s.w}×${s.h}</span></button>`).join('') + '</div>',
      w => w.querySelectorAll('[data-s]').forEach(x => x.onclick = () => {
        w.querySelectorAll('[data-s]').forEach(y => y.classList.toggle('on', y === x));
        this.setSize(x.dataset.s);
      }));
  },
  _order(grid) {
    const ids = [...grid.querySelectorAll(':scope>[data-b]')].map(e => e.getAttribute('data-b'));
    const blocks = this.blocks();
    const shown = new Set(ids);
    const by = new Map(blocks.map(b => [b.id, b]));
    const next = ids.map(id => by.get(id)).filter(Boolean);
    // Certains blocs existent sans être rendus (masqués, ou « Avis » quand aucun avis
    // n'est approuvé). Les réinsérer à leur index d'origine plutôt qu'à la fin, sinon
    // leur position dériverait à chaque déplacement.
    blocks.forEach((b, i) => { if (!shown.has(b.id)) next.splice(Math.min(i, next.length), 0, b); });
    this.commit(next);
  },

  /* ══ redimensionnement (aimanté à la grille, sauvegarde au relâchement) ══ */
  _resize(e, el) {
    if (this.mode !== 'edit') return;
    e.preventDefault(); e.stopPropagation();
    const doc = this.doc, grid = el.parentElement;
    const cs = getComputedStyle(grid);
    const cols = cs.gridTemplateColumns.split(' ').filter(Boolean).length || 4;
    const gap = parseFloat(cs.columnGap || cs.gap) || 14;
    const cellW = (grid.clientWidth - gap * (cols - 1)) / cols;
    const cellH = 150, r0 = el.getBoundingClientRect();
    const tip = doc.createElement('div'); tip.className = 'ed-size'; doc.body.appendChild(tip);
    const move = ev => {
      const w = Math.max(1, Math.min(cols, Math.round((ev.clientX - r0.left + gap) / (cellW + gap))));
      const h = Math.max(1, Math.min(3, Math.round((ev.clientY - r0.top + gap) / (cellH + gap))));
      el.style.setProperty('--w', w); el.style.setProperty('--h', h);
      tip.textContent = w + ' × ' + h;
      const rr = el.getBoundingClientRect();
      tip.style.left = (rr.left + (doc.documentElement.scrollLeft || 0) + 6) + 'px';
      tip.style.top = (rr.top + (doc.documentElement.scrollTop || 0) + 6) + 'px';
    };
    const up = () => {
      doc.removeEventListener('pointermove', move); doc.removeEventListener('pointerup', up);
      tip.remove();
      // aimante au format le plus proche parmi Petit / Moyen / Grand
      const s = this._nearestSize(+el.style.getPropertyValue('--w') || 1, +el.style.getPropertyValue('--h') || 1);
      el.style.setProperty('--w', s.w); el.style.setProperty('--h', s.h);
      const blocks = this.blocks();
      const i = blocks.findIndex(x => x.id === el.getAttribute('data-b'));
      if (i >= 0) {
        const [b] = blocks.splice(i, 1);      // prioritaire : il garde sa place
        b.layout.w = s.w; b.layout.h = s.h;
        blocks.unshift(b);
        this.commit(placeBlocks(blocks));     // les voisins gênés sont délogés
        this.rerender();
      }
      showToast?.('Taille : ' + s.n, '#666', 1200);
    };
    doc.addEventListener('pointermove', move); doc.addEventListener('pointerup', up);
  },

  /* ══ modes Édition / Aperçu ══ */
  setMode(m) {
    this.mode = m;
    // Passer en Aperçu ferme toute couche flottante : sinon une micro-fenêtre
    // d'édition resterait par-dessus l'aperçu, qu'elle ne concerne plus.
    window.DismissLayer?.close('mode');
    if (this.doc && this.doc.body) this.doc.body.classList.toggle('ed-on', m === 'edit');
    if (m !== 'edit') this.deselect();
    document.getElementById('ed-mode-edit')?.classList.toggle('active', m === 'edit');
    document.getElementById('ed-mode-prev')?.classList.toggle('active', m !== 'edit');
  },

  _key(e) {
    // jamais pendant une saisie dans un champ
    const t = e.target, tag = t && t.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || (t && t.isContentEditable)) return;
    const k = String(e.key).toLowerCase(), mod = e.ctrlKey || e.metaKey;
    if (mod && k === 'z') { e.preventDefault(); return e.shiftKey ? this.redo() : this.undo(); }
    if (this.mode !== 'edit') return;
    // Échap ferme d'abord la couche flottante ; il faut un SECOND Échap pour
    // désélectionner le bloc (sinon fermer une fenêtre perd la sélection).
    if (k === 'escape') {
      e.preventDefault();
      if (window.DismissLayer?.close('escape')) return;
      return this.deselect();
    }
    if (!this.sel) return;
    // Alt + flèches : déplacer le bloc au clavier (accessibilité)
    if (e.altKey && (k === 'arrowleft' || k === 'arrowup')) { e.preventDefault(); return this._moveKey(-1); }
    if (e.altKey && (k === 'arrowright' || k === 'arrowdown')) { e.preventDefault(); return this._moveKey(1); }
    if (mod && k === 'c') { e.preventDefault(); return this._ctxAct('copy'); }
    if (mod && k === 'v') { e.preventDefault(); return this.paste(); }
    if (mod && k === 'd') { e.preventDefault(); return this._act('dup'); }
    if (k === 'delete' || k === 'backspace') { e.preventDefault(); return this._act('del'); }
  },
};
window.EdCanvas = EdCanvas;
document.addEventListener('keydown', e => EdCanvas._key(e));

/* Résumé de migration : affiché UNE fois, quand les projets de l'ancienne page
   Portfolio deviennent des blocs de l'éditeur. Aucune donnée n'est touchée. */
function edMigrationNotice() {
  try {
    if (localStorage.getItem('hub_migr_portfolio')) return;
    const projs = getProjects(), links = getLinks();
    if (!projs.length && !links.length) return;
    const gifs = projs.filter(p => /^data:image\/gif|\.gif($|\?)/i.test(p.cover || '')).length;
    localStorage.setItem('hub_migr_portfolio', '1');
    const parts = [];
    if (projs.length) parts.push(projs.length + ' projet' + (projs.length > 1 ? 's' : ''));
    if (links.length) parts.push(links.length + ' lien' + (links.length > 1 ? 's' : ''));
    if (gifs) parts.push(gifs + ' GIF');
    setTimeout(() => showToast?.(
      '✓ Portfolio & Profil Links migrés dans l\'Éditeur — ' + parts.join(' · ') + ' · 0 donnée perdue',
      'var(--green)', 6000), 1200);
  } catch (e) {}
}
document.addEventListener('DOMContentLoaded', edMigrationNotice);

/* ══════════════════════════════════════════════════════════════
   DismissLayer — UNE SEULE couche flottante ouverte à la fois.

   Toutes les micro-fenêtres (Thème, Effets, Taille, Visibilité, palette
   « + », menu contextuel…) passent par ici. Règles : clic extérieur ferme,
   Échap ferme, ouvrir une autre ferme la précédente, changer de page ou
   passer en Aperçu ferme, et le focus revient au bouton d'origine.

   ⚠ POURQUOI UN MODULE DÉDIÉ : l'éditeur vit dans une IFRAME. Un clic dans
   le canvas ne remonte donc PAS jusqu'au document parent — les fenêtres
   restaient ouvertes quand on cliquait sur le site, c'est-à-dire dans le
   cas le plus fréquent. On écoute le parent ET les iframes de même origine.

   `pointerdown` (et non `mousedown`) pour couvrir souris, tactile et stylet.
══════════════════════════════════════════════════════════════ */
const DismissLayer = {
  _cur: null,

  /** Le document parent + toute iframe accessible (même origine). */
  _docs() {
    const out = [document];
    document.querySelectorAll('iframe').forEach(f => {
      let d = null;
      try { d = f.contentDocument; } catch (e) {}   // cross-origin → inaccessible, on ignore
      if (d) out.push(d);
    });
    return out;
  },

  /** el : l'élément flottant · anchor : le bouton qui l'a ouvert · onClose(raison) */
  open({ el, anchor, onClose }) {
    this.close('replaced');
    const layer = { el, anchor: anchor || null, onClose: onClose || null, docs: this._docs() };

    layer.down = e => {
      if (el.contains(e.target)) return;                                   // dans la fenêtre
      if (layer.anchor && layer.anchor.contains && layer.anchor.contains(e.target)) return;  // sur son bouton
      this.close('outside');
    };
    layer.key = e => { if (e.key === 'Escape') { e.preventDefault(); this.close('escape'); } };

    // Différé : sinon le clic qui vient d'ouvrir la fenêtre la referme aussitôt.
    setTimeout(() => {
      if (this._cur !== layer) return;
      layer.docs.forEach(d => {
        d.addEventListener('pointerdown', layer.down, true);
        d.addEventListener('keydown', layer.key);
      });
    }, 0);

    this._cur = layer;
    return layer;
  },

  close(reason) {
    const l = this._cur; if (!l) return false;
    this._cur = null;
    l.docs.forEach(d => {
      try {
        d.removeEventListener('pointerdown', l.down, true);
        d.removeEventListener('keydown', l.key);
      } catch (e) {}
    });
    if (l.el && l.el.remove) l.el.remove();
    if (l.onClose) { try { l.onClose(reason); } catch (e) { console.warn('[dismiss]', e); } }
    // Le focus revient au bouton d'origine : sans ça, Échap laisse le focus dans
    // le vide et la navigation au clavier repart du haut de la page.
    // Sauf si une AUTRE fenêtre vient de prendre la place ('replaced').
    if (l.anchor && l.anchor.focus && reason !== 'replaced') {
      try { l.anchor.focus({ preventScroll: true }); } catch (e) {}
    }
    return true;
  },

  isOpen() { return !!this._cur; },

  /* L'iframe d'aperçu vient d'être rechargée. Deux cas très différents :
     – la couche vivait DEDANS (menu contextuel) : elle a été détruite avec
       l'ancien document sans passer par close() → on purge le registre ;
     – la couche vit dans le PARENT (micro-fenêtre) : elle doit SURVIVRE —
       on tape justement dedans, et chaque frappe recharge l'aperçu. On se
       contente de rebrancher ses écouteurs sur le nouveau document, sinon
       cliquer dans le canvas ne la fermerait plus. */
  onFrameReload() {
    const l = this._cur; if (!l) return;
    if (l.el && !document.contains(l.el)) { this.close('reload'); return; }
    l.docs.forEach(d => {
      try { d.removeEventListener('pointerdown', l.down, true); d.removeEventListener('keydown', l.key); } catch (e) {}
    });
    l.docs = this._docs();
    l.docs.forEach(d => {
      d.addEventListener('pointerdown', l.down, true);
      d.addEventListener('keydown', l.key);
    });
  },
};
window.DismissLayer = DismissLayer;

/* ══════════════════════════════════════════════════════════════
   EdWin — micro-fenêtres flottantes (remplacent le panneau Propriétés).
   Ancrées au bouton déclencheur, jamais hors écran. Fermeture : DismissLayer.
══════════════════════════════════════════════════════════════ */
const EdWin = {
  el: null,
  /** cls : classe optionnelle (ex. 'wide') — appliquée AVANT la mesure, sinon
      la fenêtre serait positionnée d'après une largeur qui n'est plus la sienne. */
  open(anchor, title, html, onMount, cls) {
    // Fermer AVANT de créer la suivante : l'ancienne remet `this.el` à null en
    // se fermant, donc la fermer après l'avoir remplacée effacerait la nouvelle.
    this.close();
    const w = document.createElement('div');
    w.className = 'edwin' + (cls ? ' ' + cls : '');
    w.innerHTML = `<div class="edwin-h"><span>${title}</span><button class="edwin-x" title="Fermer (Échap)">✕</button></div><div class="edwin-b">${html}</div>`;
    document.body.appendChild(w);
    this.el = w;
    const ww = w.offsetWidth, wh = w.offsetHeight;
    let left, top;
    if (anchor) {
      const r = anchor.getBoundingClientRect();
      left = Math.min(Math.max(8, r.right - ww), innerWidth - ww - 8);
      top = r.bottom + 8;
      if (top + wh > innerHeight - 8) top = Math.max(8, r.top - wh - 8);
    } else { left = (innerWidth - ww) / 2; top = (innerHeight - wh) / 2; }
    w.style.left = Math.max(8, left) + 'px'; w.style.top = Math.max(8, top) + 'px';
    w.querySelector('.edwin-x').onclick = () => this.close();
    DismissLayer.open({ el: w, anchor, onClose: () => { this.el = null; } });
    if (onMount) onMount(w);
    // Focus au premier champ : la fenêtre devient utilisable au clavier sans
    // repasser par la souris (et Échap rend le focus au bouton d'origine).
    const first = w.querySelector('input,select,textarea,button:not(.edwin-x)');
    if (first) { try { first.focus({ preventScroll: true }); } catch (e) {} }
    return w;
  },
  close() { return DismissLayer.close('edwin'); },
};
window.EdWin = EdWin;

const _eesc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** applique une clé de config + rafraîchit (debounce pour les saisies continues) */
function edSet(k, v, live) { SiteConfig.set(k, v); SiteAutoPublish.queue(); live ? edUpdatePreview() : edRefreshPreview(); }

async function edUploadSiteAsset(file, kind) {
  if (!file) return '';
  const isAudio = kind === 'audio';
  if (!(isAudio ? /^audio\// : /^image\//).test(file.type)) throw new Error(isAudio ? 'Choisis un fichier audio.' : 'Choisis une image.');
  if (file.size > (isAudio ? 15 : 4) * 1024 * 1024) throw new Error('Fichier trop lourd pour le site public.');
  if (!Auth.ok()) throw new Error('Connecte GitHub pour importer ce fichier.');
  const cfg = SiteConfig.get(), owner = Auth.owner();
  const repo = (cfg.repo || '').split('/')[1] || SITE_REPO_NAME;
  await GH.ensureRepo(Auth.token(), owner, repo, false);
  const meta = await HubFiles.upload(file, { visibility: 'public', folder: 'site-assets' });
  return HubFiles.publicUrl(meta);
}
function edWinBrand() {
  const c = SiteConfig.get();
  EdWin.open(null, '✳ Identité du site', `
    <div class="edw-l">Logo personnalisé du site</div>
    <input class="edw-in" id="brand-logo" type="url" placeholder="https://…/logo.png" value="${_eesc(c.siteLogo || '')}"><input type="file" id="brand-logo-file" accept="image/*" data-max="4" data-label="Dépose ton logo ou clique pour parcourir">
    <div class="edw-l">Affichage dans la navigation</div>
    <select class="edw-in" id="brand-mode"><option value="auto">Automatique — logo si présent, sinon nom</option><option value="image">Logo seul</option><option value="both">Logo et nom</option><option value="text">Nom seul</option></select>
    <div class="edw-l">Taille du logo (20 à 64 px)</div><input class="edw-in" id="brand-size" type="number" min="20" max="64" value="${Math.max(20,Math.min(64,Number(c.brandSize)||32))}">
    <div class="edw-l">Icône de l'onglet (favicon)</div>
    <input class="edw-in" id="brand-icon" type="url" placeholder="https://…/favicon.png" value="${_eesc(c.favicon || '')}"><input type="file" id="brand-icon-file" accept="image/*" data-max="4" data-label="Dépose l’icône ou clique pour parcourir">
    <div class="edw-l">Effet du nom sur le site</div>
    <select class="edw-in" id="brand-effect"><option value="none">Aucun</option><option value="glow">Lueur</option><option value="gradient">Dégradé</option><option value="float">Flottement doux</option></select>
    <button class="edw-ok" id="brand-save">Enregistrer</button>`, w => {
    w.querySelector('#brand-effect').value = c.titleEffect || 'none';
    w.querySelector('#brand-mode').value = c.brandMode || 'auto';
    [['brand-logo-file','brand-logo'],['brand-icon-file','brand-icon']].forEach(([fileId,urlId]) => {
      w.querySelector('#'+fileId).onchange = async e => {
        const input = w.querySelector('#'+urlId); input.placeholder = 'Import en cours…';
        try { input.value = await edUploadSiteAsset(e.target.files[0], 'image'); showToast?.('Image envoyée dans le site public ✓','var(--green)',2500); }
        catch(err) { showToast?.(err.message,'#c0392b',4000); }
        input.placeholder = 'https://…';
      };
    });
    w.querySelector('#brand-save').onclick = () => {
      const logo = w.querySelector('#brand-logo').value.trim(), icon = w.querySelector('#brand-icon').value.trim();
      if ((logo && !publicMediaUrl(logo)) || (icon && !publicMediaUrl(icon))) return showToast?.('Utilise une URL HTTPS valide pour les images','#c0392b',3000);
      SiteConfig.set('siteLogo',logo);SiteConfig.set('brandMode',w.querySelector('#brand-mode').value);
      SiteConfig.set('brandSize',Math.max(20,Math.min(64,Number(w.querySelector('#brand-size').value)||32)));
      SiteConfig.set('favicon',icon);SiteConfig.set('titleEffect',w.querySelector('#brand-effect').value);
      SiteAutoPublish.queue();
      EdWin.close();edRefreshPreview();
    };
  });
}
function edWinAudio() {
  const c = SiteConfig.get();
  EdWin.open(null, '🔊 Son du site', `
    <div class="edw-l">Musique de fond</div><input class="edw-in" id="audio-music" type="url" placeholder="https://…/musique.mp3" value="${_eesc(c.backgroundMusic || '')}"><input type="file" id="audio-music-file" accept="audio/*" data-max="15" data-label="Dépose ta musique ou clique pour parcourir"> <button class="edw-sec-rst" data-haunt="audio-music" type="button">👻 Choisir sur haunt.gg</button>
    <div class="edw-l">Son de clic (optionnel)</div><input class="edw-in" id="audio-click" type="url" placeholder="https://…/clic.mp3" value="${_eesc(c.clickSound || '')}"><input type="file" id="audio-click-file" accept="audio/*" data-max="15" data-label="Dépose un son de clic ou clique pour parcourir"> <button class="edw-sec-rst" data-haunt="audio-click" type="button">👻 Choisir sur haunt.gg</button>
    <button class="edw-ok" id="audio-save">Enregistrer</button>`, w => {
    [['audio-music-file','audio-music'],['audio-click-file','audio-click']].forEach(([fileId,urlId]) => {
      w.querySelector('#'+fileId).onchange = async e => {
        const input = w.querySelector('#'+urlId); input.placeholder = 'Import en cours…';
        try { input.value = await edUploadSiteAsset(e.target.files[0], 'audio'); showToast?.('Audio envoyé dans le site public ✓','var(--green)',2500); }
        catch(err) { showToast?.(err.message,'#c0392b',4000); }
        input.placeholder = 'https://…';
      };
    });
    w.querySelectorAll('[data-haunt]').forEach(b => b.onclick = () => {
      if (typeof HauntPicker === 'undefined') return;
      HauntPicker.open({ type: 'audio', multiple: false, title: 'Sons — haunt.gg',
        onPick: items => { const u = items[0] && Haunt.src(items[0]); if (u) w.querySelector('#' + b.dataset.haunt).value = u; } });
    });
    w.querySelector('#audio-save').onclick = () => {
      const music = w.querySelector('#audio-music').value.trim(), click = w.querySelector('#audio-click').value.trim();
      if ((music && !publicMediaUrl(music)) || (click && !publicMediaUrl(click))) return showToast?.('Utilise une URL HTTPS valide pour les sons','#c0392b',3000);
      SiteConfig.set('backgroundMusic',music);SiteConfig.set('clickSound',click);
      SiteAutoPublish.queue();
      EdWin.close();edRefreshPreview();
    };
  });
}
window.edWinBrand = edWinBrand; window.edWinAudio = edWinAudio;

/* ── 🌌 Ambiance (v3.16, js/site-ambiance.js) : écran d'entrée, particules,
   curseur, machine à écrire, barre de défilement, grain, badge en coin. ── */
function edWinAmbiance(btn) {
  const S = SiteAmbiance.sanitize(SiteConfig.get().ambiance);
  const opt = (list, cur) => list.map(([v, n]) => `<option value="${v}"${cur === v ? ' selected' : ''}>${n}</option>`).join('');
  const html = `
    <div class="edw-l">Écran d'entrée <span class="edw-hint">un clic pour entrer, lance la musique du site</span></div>
    <label class="edw-tog"><input type="checkbox" id="amb-enter-on"${S.enter.on ? ' checked' : ''}> Afficher un écran « cliquer pour entrer »</label>
    <input class="edw-in" id="amb-enter-text" maxlength="40" placeholder="cliquer pour entrer" value="${_eesc(S.enter.text)}">
    <input class="edw-in" id="amb-enter-sub" maxlength="60" placeholder="Petite ligne sous le texte (facultatif)" value="${_eesc(S.enter.sub)}">
    <div class="edw-row"><button class="edw-sec-rst" id="amb-enter-test">▶ Tester l'écran d'entrée</button></div>
    <div class="edw-l">Particules animées</div>
    <select class="edw-in" id="amb-particles">${opt([['none', 'Aucune'], ['snow', '❄ Neige'], ['stars', '✦ Étoiles scintillantes'], ['embers', '🔥 Braises qui montent'], ['rain', '🌧 Pluie'], ['dust', '· Poussière flottante'], ['bubbles', '○ Bulles']], S.particles)}</select>
    <div class="edw-row"><label class="edw-tog" style="flex:1">Densité <input type="range" id="amb-density" min="1" max="3" value="${S.density}"></label>
      <select class="edw-in" id="amb-pcolor" style="flex:1">${opt([['accent', "Couleur d'accent"], ['white', 'Blanc'], ['mix', 'Mélange']], S.pColor)}</select></div>
    <div class="edw-l">Curseur <span class="edw-hint">ordinateur uniquement</span></div>
    <select class="edw-in" id="amb-cursor">${opt([['none', 'Normal'], ['dot', '● Point lumineux'], ['ring', '◎ Point + anneau qui suit'], ['trail', '∴ Traînée lumineuse']], S.cursor)}</select>
    <div class="edw-l">Accroche « machine à écrire » <span class="edw-hint">remplace la phrase sous le titre</span></div>
    <label class="edw-tog"><input type="checkbox" id="amb-tw-on"${S.typewriter.on ? ' checked' : ''}> Activer</label>
    <textarea class="edw-in" id="amb-tw-lines" rows="3" placeholder="Une phrase par ligne (6 max)&#10;Designer graphique&#10;Miniatures YouTube">${_eesc(S.typewriter.lines.join('\n'))}</textarea>
    <label class="edw-tog">Vitesse <input type="range" id="amb-tw-speed" min="1" max="3" value="${S.typewriter.speed}"></label>
    <div class="edw-l">Détails</div>
    <label class="edw-tog"><input type="checkbox" id="amb-progress"${S.progress ? ' checked' : ''}> Barre de défilement lumineuse (côté droit)</label>
    <label class="edw-tog"><input type="checkbox" id="amb-grain"${S.grain ? ' checked' : ''}> Grain animé sur le fond</label>
    <label class="edw-tog"><input type="checkbox" id="amb-corner-on"${S.corner.on ? ' checked' : ''}> Badge en bas à gauche</label>
    <input class="edw-in" id="amb-corner-text" maxlength="40" placeholder="📍 FR · disponible" value="${_eesc(S.corner.text)}">
    `;
  EdWin.open(btn, '🌌 Ambiance du site', html, w => {
    const v = id => w.querySelector('#' + id);
    const read = () => ({
      enter: { on: v('amb-enter-on').checked, text: v('amb-enter-text').value, sub: v('amb-enter-sub').value },
      particles: v('amb-particles').value, density: +v('amb-density').value, pColor: v('amb-pcolor').value,
      cursor: v('amb-cursor').value,
      typewriter: { on: v('amb-tw-on').checked, lines: v('amb-tw-lines').value.split('\n'), speed: +v('amb-tw-speed').value },
      progress: v('amb-progress').checked, grain: v('amb-grain').checked,
      corner: { on: v('amb-corner-on').checked, text: v('amb-corner-text').value },
    });
    const save = () => edSet('ambiance', SiteAmbiance.sanitize(read()));
    w.querySelectorAll('input[type=checkbox],select,input[type=range]').forEach(i => i.onchange = save);
    w.querySelectorAll('input.edw-in,textarea').forEach(i => i.onchange = save);
    v('amb-enter-test').onclick = () => {
      if (!v('amb-enter-on').checked) { v('amb-enter-on').checked = true; save(); }
      // L'aperçu se régénère après save() : on attend qu'il expose ambEnter.
      let n = 0; const t = setInterval(() => {
        const f = document.getElementById('ed-preview-frame');
        const fw = f && f.contentWindow;
        if ((fw && typeof fw.ambEnter === 'function') || ++n > 30) { clearInterval(t); if (fw && fw.ambEnter) fw.ambEnter(); else showToast?.("Aperçu indisponible : publie puis ouvre le site", '#e4b24a', 3000); }
      }, 150);
    };
  });
}
window.edWinAmbiance = edWinAmbiance;

/* Réglages de la barre latérale publique, raccordés au SiteConfig actuel.
   La fenêtre est distincte de la colonne historique « Blocs ». */
function edWinSidebar() {
  const c = SiteConfig.get(), s = c.sidebarPrefs || {};
  EdWin.open(null, '🎨 Barre latérale du site', `
    <div class="edw-l">Apparence et position</div>
    <label class="edw-l" for="side-position">Position</label><select class="edw-in" id="side-position"><option value="left">À gauche</option><option value="right">À droite</option></select>
    <div class="edw-l">Largeur (200–340 px)</div><input class="edw-in" id="side-width" type="number" min="200" max="340" value="${Number(s.width) || 230}">
    <div class="edw-l">Espacement avec le contenu (6–32 px)</div><input class="edw-in" id="side-gap" type="number" min="6" max="32" value="${Number(s.gap) || 14}">
    <div class="edw-l">Coins arrondis (0–32 px)</div><input class="edw-in" id="side-radius" type="number" min="0" max="32" value="${Number.isFinite(Number(s.radius)) ? Number(s.radius) : 14}">
    <div class="edw-l">Taille des liens (11–17 px)</div><input class="edw-in" id="side-font" type="number" min="11" max="17" value="${Number(s.fontSize) || 13}">
    <div class="edw-l">Couleurs</div><div class="edw-row"><label>Fond <input type="color" id="side-bg" value="${/^#[0-9a-f]{6}$/i.test(s.background || '') ? s.background : c.theme === '#f8f8f8' ? '#fafafa' : '#101010'}"></label><label>Liens <input type="color" id="side-text" value="${/^#[0-9a-f]{6}$/i.test(s.textColor || '') ? s.textColor : c.theme === '#f8f8f8' ? '#666666' : '#aaaaaa'}"></label></div>
    <div class="edw-l">Navigation et visibilité</div>
    <label class="edw-tog"><input type="checkbox" id="side-cats"${s.showCategories === false ? '' : ' checked'}> Afficher les tags de projets</label>
    <label class="edw-tog"><input type="checkbox" id="side-contact"${s.showContact === false ? '' : ' checked'}> Afficher le contact</label>
    <label class="edw-tog"><input type="checkbox" id="side-compact"${s.compact ? ' checked' : ''}> Navigation compacte</label>
    <label class="edw-tog"><input type="checkbox" id="side-hover"${s.hoverLift ? ' checked' : ''}> Décalage doux au survol</label>
    <div class="edw-row"><button class="edw-st" id="side-sections">Ordre et noms des sections</button><button class="edw-st" id="side-brand">Logo et identité</button></div>
    <div class="edw-row"><button class="edw-st" id="side-reset">Réinitialiser</button><button class="edw-ok" id="side-save">Appliquer</button></div>`, w => {
      w.querySelector('#side-position').value = s.position === 'right' ? 'right' : 'left';
      w.querySelector('#side-sections').onclick = () => { EdWin.close(); edWinSections(null); };
      w.querySelector('#side-brand').onclick = () => { EdWin.close(); edWinBrand(); };
      w.querySelector('#side-reset').onclick = () => { SiteConfig.set('sidebarPrefs', {}); SiteAutoPublish.queue(); EdWin.close(); edRefreshPreview(); };
      w.querySelector('#side-save').onclick = () => {
        const num = (id, lo, hi, fallback) => Math.max(lo, Math.min(hi, Number(w.querySelector(id).value) || fallback));
        SiteConfig.set('sidebarPrefs', {
          position:w.querySelector('#side-position').value,
          width:num('#side-width',200,340,230), gap:num('#side-gap',6,32,14),
          radius:Math.max(0,Math.min(32,Number(w.querySelector('#side-radius').value) || 0)),
          fontSize:num('#side-font',11,17,13),
          background:w.querySelector('#side-bg').value, textColor:w.querySelector('#side-text').value,
          showCategories:w.querySelector('#side-cats').checked, showContact:w.querySelector('#side-contact').checked,
          compact:w.querySelector('#side-compact').checked, hoverLift:w.querySelector('#side-hover').checked,
        });
        SiteAutoPublish.queue(); EdWin.close(); edRefreshPreview();
      };
    });
}
window.edWinSidebar = edWinSidebar;

/* ── 🎨 Thème (ex-groupe « Thème » du panneau) ── */
function edWinTheme(btn) {
  const c = SiteConfig.get();
  // aperçus miniatures : on voit la structure du style, pas seulement son nom
  const styles = [
    ['float', '📱 Barre flottante', '<b class="p1"></b><b class="p2"></b><b class="p2"></b>'],
    ['sidebar', '🖥 Barre latérale', '<b class="s1"></b><b class="s2"></b><b class="s3"></b>'],
    ['bento', '🧩 Bento', '<b class="b1"></b><b class="b2"></b><b class="b3"></b><b class="b4"></b>'],
  ];
  const html = `
    <div class="edw-l">Style du site</div>
    <div class="edw-styles">${styles.map(([v, n, mini]) =>
      `<button class="edw-sty${c.layoutStyle === v ? ' on' : ''}" data-v="${v}"><span class="edw-mini m-${v}">${mini}</span>${n}</button>`).join('')}</div>
    <div class="edw-l">Couleur d'accent</div>
    <input type="color" class="edw-color" id="edw-accent" value="${_eesc(c.accentColor || '#C8FF00')}">
    <div class="edw-l">Fond</div>
    <div class="edw-row"><button class="edw-st${c.theme !== '#f8f8f8' ? ' on' : ''}" data-t="#060606">Sombre</button><button class="edw-st${c.theme === '#f8f8f8' ? ' on' : ''}" data-t="#f8f8f8">Clair</button></div>
    <div class="edw-l">Colonnes de projets</div>
    <div class="edw-row">${['2', '3', '4'].map(n => `<button class="edw-st${String(c.layout) === n ? ' on' : ''}" data-c="${n}">${n}</button>`).join('')}</div>`;
  EdWin.open(btn, '🎨 Thème', html, w => {
    const pick = (sel, key) => w.querySelectorAll(sel).forEach(b => b.onclick = () => {
      w.querySelectorAll(sel).forEach(x => x.classList.toggle('on', x === b));
      edSet(key, b.dataset.v || b.dataset.t || b.dataset.c);
    });
    pick('[data-v]', 'layoutStyle'); pick('[data-t]', 'theme'); pick('[data-c]', 'layout');
    const a = w.querySelector('#edw-accent');
    a.oninput = () => edSet('accentColor', a.value, true);
  });
}

/* ── ⚡ Effets (ex-groupe « Animations & effets ») ── */
function edWinFx(btn) {
  const c = SiteConfig.get(), fx = c.fx || {};
  // La valeur 'premium' est conservée (configs déjà enregistrées) : seul le
  // LIBELLÉ change — plus aucun rapport avec un plan payant, qui n'existe plus.
  const lv = [['none', 'Aucune'], ['light', 'Légères'], ['smooth', 'Fluides'], ['premium', 'Intenses']];
  const tg = [['tilt', '✨ Effet 3D interactif'], ['shine', '🌟 Brillance'], ['lift', '↑ Hover Lift'], ['glow', '💡 Reflet lumineux'], ['mouseglow', '🔦 Halo qui suit la souris']];
  const html = `
    <div class="edw-l">Animations d'apparition</div>
    <div class="edw-row">${lv.map(([v, n]) => `<button class="edw-st${(c.animLevel || 'smooth') === v ? ' on' : ''}" data-a="${v}">${n}</button>`).join('')}</div>
    <div class="edw-l">Effets au survol <span class="edw-hint">ordinateur uniquement</span></div>
    ${tg.map(([k, n]) => `<label class="edw-tog"><input type="checkbox" data-f="${k}"${fx[k] ? ' checked' : ''}> ${n}</label>`).join('')}
    <div class="edw-l">Défilement</div>
    <label class="edw-tog"><input type="checkbox" id="edw-wheel"${c.smoothWheel ? ' checked' : ''}> Défilement fluide à la molette</label>
    
    <div class="edw-l" id="edw-int-l" style="${fx.tilt ? '' : 'display:none'}">Intensité 3D — <b id="edw-int-v">${fx.intensity || 7}</b>°</div>
    <input type="range" id="edw-int" min="3" max="16" value="${fx.intensity || 7}" style="${fx.tilt ? '' : 'display:none'};width:100%">`;
  EdWin.open(btn, '⚡ Animations & effets', html, w => {
    w.querySelectorAll('[data-a]').forEach(b => b.onclick = () => {
      w.querySelectorAll('[data-a]').forEach(x => x.classList.toggle('on', x === b));
      edSet('animLevel', b.dataset.a);
    });
    const sync = () => {
      const f = { ...(SiteConfig.get().fx || {}) };
      w.querySelectorAll('[data-f]').forEach(i => f[i.dataset.f] = i.checked);
      f.intensity = parseInt(w.querySelector('#edw-int').value) || 7;
      edSet('fx', f);
      const on = !!f.tilt;
      w.querySelector('#edw-int-l').style.display = on ? '' : 'none';
      w.querySelector('#edw-int').style.display = on ? '' : 'none';
    };
    w.querySelectorAll('[data-f]').forEach(i => i.onchange = sync);
    w.querySelector('#edw-wheel').onchange = e => edSet('smoothWheel', e.target.checked);
    const r = w.querySelector('#edw-int');
    r.oninput = () => { w.querySelector('#edw-int-v').textContent = r.value; };
    r.onchange = sync;
  });
}

/* ══════════════════════════════════════════════════════════════
   ☰ Sections — les noms ne sont plus imposés.

   Chaque section se renomme, se décrit, change d'icône, se masque et se
   réordonne. Ce qui n'est PAS modifié garde sa valeur d'origine (voir
   SEC_DEFAULTS dans core.js) : un site publié avant cette version ne
   change pas d'apparence tant qu'on n'y touche pas.
══════════════════════════════════════════════════════════════ */
const ED_SEC_DEFAULTS = {
  about:    { title: 'À propos',    heading: 'Qui suis-je ?',        icon: '◈' },
  projects: { title: 'Portfolio',   heading: 'Mes projets',          icon: '▦' },
  avis:     { title: 'Témoignages', heading: 'Avis clients',         icon: '★' },
  contact:  { title: 'Contact',     heading: 'Travaillons ensemble', icon: '✉' },
  stats:    { title: 'Chiffres clés', heading: 'Le hub en chiffres',  icon: '📊' },
  socials:  { title: 'Réseaux',     heading: 'Retrouve-moi ailleurs', icon: '🔗' },
};
const ED_SEC_KEYS = ['about', 'projects', 'avis', 'contact', 'stats', 'socials'];

/** Visibilités effectives : Stats & Réseaux sont MASQUÉES par défaut, pour
    qu'un site publié avant v3.9 ne change pas d'apparence tant qu'on ne les
    active pas (règle du générateur : jamais de surprise à la publication). */
function edSecVis() {
  const c = SiteConfig.get();
  return { projects: true, avis: true, contact: true, about: true, stats: false, socials: false, ...(c.sections || {}) };
}
/** Active Stats avec des chiffres déjà remplis : une section vide serait
    invisibile, l'utilisateur croirait que le bouton « ne fait rien ». */
function edEnsureStats() {
  const c = SiteConfig.get();
  if (Array.isArray(c.stats?.items) && c.stats.items.length) return;
  // Écriture silencieuse : l'activation de la section déclenche déjà un
  // rafraîchissement, un second ne ferait que doubler le travail.
  SiteConfig.set('stats', { mode: 'auto', items: [
    { kind: 'auto', id: 'projects' }, { kind: 'auto', id: 'clients' },
    { kind: 'auto', id: 'files' },    { kind: 'auto', id: 'thumbs' },
    { kind: 'auto', id: 'reviews' },
  ] });
}

/** Métadonnées effectives d'une section : valeurs d'origine + personnalisation. */
function edSecMeta(k) {
  const c = SiteConfig.get();
  return { ...(ED_SEC_DEFAULTS[k] || {}), ...(((c.sectionMeta || {})[k]) || {}) };
}
/** Écrit UN champ d'UNE section sans toucher aux autres. */
function edSecSet(k, field, value, live) {
  const c = SiteConfig.get();
  const all = { ...(c.sectionMeta || {}) };
  all[k] = { ...(all[k] || {}), [field]: value };
  edSet('sectionMeta', all, live);
}
/** Ordre courant, complété si la config est partielle ou ancienne. */
function edSecOrder() {
  const c = SiteConfig.get();
  const o = (Array.isArray(c.sectionOrder) && c.sectionOrder.length ? c.sectionOrder.slice() : ED_SEC_KEYS.slice())
            .filter(k => ED_SEC_KEYS.includes(k));
  ED_SEC_KEYS.forEach(k => { if (!o.includes(k)) o.push(k); });
  return o;
}

/* ── Configuration des Chiffres clés (section Stats) ─────────────────────
   Trois sources, une seule carte :
   • auto  → calculées chez toi à la génération (projets, clients, fichiers,
             miniatures, avis, CA…) : gratuit, instantané, sans compte ;
   • value → saisies à la main, pour un chiffre que le Hub ne connaît pas ;
   • api   → un compteur PUBLIC relu à chaque visite (URL JSON + chemin),
             avec la dernière valeur gravée dans la page comme repli.        */
/* État d'édition en ligne (v3.10) : index du chiffre déplié, plateforme
   en cours d'ajout pour les réseaux. Réinitialisé à chaque ouverture. */
let _edKpiEdit = null, _socAdd = null, _socPrefill = '', _socEdit = null;

function edStatsPanel() {
  const items = Array.isArray(SiteConfig.get().stats?.items) ? SiteConfig.get().stats.items : [];
  const disp = it => statItems({ stats: { items: [it] } })[0]
    || { value: '—', label: String((it && (it.label || it.id)) || '?'), kind: (it && it.kind) || 'auto' };
  const used = new Set(items.filter(i => i && i.kind === 'auto' && i.id !== items[_edKpiEdit]?.id).map(i => i.id));
  const srcOpts = Object.entries(STAT_SOURCES).filter(([id]) => !used.has(id))
    .map(([id, label]) => `<option value="${id}">${_eesc(label)}</option>`).join('');
  const KINDS = [['auto', 'Automatique'], ['value', 'Valeur saisie'], ['api', 'Compteur public (API)']];
  /* Formulaire d'édition DANS la carte (micro-fenêtre inline) : type, source,
     libellé, valeur, préfixe, suffixe — exactement ce que l'utilisateur voit. */
  const form = (it, i) => {
    const kind = KINDS.some(([v]) => v === it.kind) ? it.kind : 'auto';
    const field = (f, label, val, ph, type) =>
      `<div><div class="edw-l">${label}</div>${type === 'area'
        ? `<textarea class="edw-in" data-kf="${f}" rows="2">${_eesc(val)}</textarea>`
        : `<input class="edw-in" data-kf="${f}" value="${_eesc(val)}" placeholder="${_eesc(ph || '')}">`}</div>`;
    return `<div class="edw-kpif">
      <div><div class="edw-l">Type</div>
        <select class="edw-in" data-kpi-kind>${KINDS.map(([v, l]) =>
          `<option value="${v}"${kind === v ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
      ${kind === 'auto' ? `<div><div class="edw-l">Source</div>
        <select class="edw-in" data-kf="id">${Object.entries(STAT_SOURCES).map(([id, label]) =>
          `<option value="${id}"${it.id === id ? ' selected' : ''}>${_eesc(label)}</option>`).join('')}</select></div>` : ''}
      ${kind === 'value' ? field('value', 'Valeur', it.value ?? '', '35 k') : ''}
      ${kind === 'api' ? field('url', 'URL JSON', it.url || '', 'https://…/TOTAL.json')
        + field('path', 'Chemin JSON', it.path || '', 'views')
        + field('value', 'Valeur affichée jusqu’au premier rafraîchissement', it.value ?? '', '—') : ''}
      ${field('label', 'Libellé', it.label || '', kind === 'auto' ? 'Nom par défaut de la source' : 'Téléchargements')}
      <div class="edw-kpi-2">${field('prefix', 'Préfixe', it.prefix || '', '+')}${field('suffix', 'Suffixe', it.suffix || '', 'visites')}</div>
      <div class="edw-kpi-ok">
        <button class="edw-sec-rst" data-kpi-cancel>Annuler</button>
        <button class="edw-ok" data-kpi-save="${i}">Enregistrer</button>
      </div>
    </div>`;
  };
  return `
  <div class="edw-stats">
    <div class="edw-l">Chiffres affichés (dans cet ordre)</div>
    ${items.length ? items.map((it, i) => {
      const d = disp(it);
      const editing = _edKpiEdit === i;
      return `<div class="edw-kpi${editing ? ' on' : ''}"><b>${_eesc(d.value)}</b><span>${_eesc(d.label)}</span>
        <i class="${d.kind === 'api' ? 'api' : ''}" title="${d.kind === 'api' ? 'Compteur public — rafraîchi à chaque visite' : d.kind === 'value' ? 'Valeur saisie' : 'Calculée depuis tes données'}">${d.kind === 'api' ? 'API' : d.kind === 'value' ? 'saisi' : 'auto'}</i>
        <em class="edw-kpi-mv">
          <button data-kpi-up="${i}" title="Monter"${i === 0 ? ' disabled' : ''}>↑</button>
          <button data-kpi-down="${i}" title="Descendre"${i === items.length - 1 ? ' disabled' : ''}>↓</button>
        </em>
        <button data-kpi-ed="${i}" title="Modifier ce chiffre">${editing ? '▾' : '✎'}</button>
        <button data-kpi-rm="${i}" title="Retirer ce chiffre">✕</button>
      </div>${editing ? form(it, i) : ''}`;
    }).join('') : '<div class="edw-hint">Aucun chiffre : active la section puis ajoute-en un.</div>'}
    <div class="edw-add">
      <select class="edw-in" id="ed-st-src"${srcOpts ? '' : ' disabled'}>${srcOpts || '<option>— toutes les sources sont ajoutées —</option>'}</select>
      <button class="edw-sec-rst" id="ed-st-src-add">＋ Source</button>
    </div>
    <div class="edw-add">
      <input class="edw-in" id="ed-st-lbl" placeholder="Libellé (ex. Téléchargements)">
      <input class="edw-in" id="ed-st-val" placeholder="Valeur (ex. 35 k)">
      <button class="edw-sec-rst" id="ed-st-val-add">＋ Valeur</button>
    </div>
    <div class="edw-l">Compteur public (API)</div>
    <div class="edw-add">
      <input class="edw-in" id="ed-st-api-lbl" placeholder="Libellé">
      <input class="edw-in" id="ed-st-api-url" placeholder="https://…/TOTAL.json">
      <input class="edw-in" id="ed-st-api-path" placeholder="chemin JSON (views)">
      <button class="edw-sec-rst" id="ed-st-api-add">＋ API</button>
    </div>
    
  </div>`;
}

/* ── Gestionnaire de RÉSEAUX (section Réseaux, v3.10) ───────────────────
   Pas de système parallèle : tout vit dans `hub_links` + les blocs Lien,
   exactement ce que consomment la grille Bento, la section Réseaux et la
   zone Contact. Le registre SOCIAL_PLATFORMS fait foi — jamais on ne
   demande une URL quand on sait la construire. */
function edSocialsPanel() {
  const cfg = SiteConfig.get();
  const links = getLinks();
  const rows = getBlocks(cfg).filter(b => b.type === 'link')
    .map(b => ({ b, l: links.find(x => String(x.id) === String(bRef(b))) }))
    .filter(x => x.l && String(x.l.url || '').trim());   // ordre = ordre des blocs
  const STYLES = [['ic-texte', 'Icône + texte'], ['ic-seules', 'Icônes seules'],
                  ['boutons', 'Boutons'], ['cartes', 'Cartes'], ['barre', 'Barre']];
  const style = ['ic-texte', 'ic-seules', 'boutons', 'cartes', 'barre'].includes(cfg.socialsStyle)
    ? cfg.socialsStyle : 'ic-texte';
  const rowsHtml = rows.map(({ b, l }, i) => {
    const p = socialOfLink(l), icon = p ? p.icon : platIconOf(l.title, l.url), hidden = bHidden(b);
    if (_socEdit === String(l.id)) return `
      <div class="edw-soc on">
        <div class="edw-l">${icon} ${_eesc(p ? p.label : 'Lien')} — ${_eesc(p ? p.placeholder : 'adresse')}</div>
        <input class="edw-in" id="se-h" value="${_eesc(l.handle || l.url)}" placeholder="${_eesc(p ? p.placeholder : 'https://…')}">
        <div class="edw-l">Nom affiché</div>
        <input class="edw-in" id="se-t" value="${_eesc(l.title || '')}" placeholder="${_eesc(p ? p.label : 'Lien')}">
        <label class="edw-tog"><input type="checkbox" id="se-c"${l.inContact ? ' checked' : ''}> Afficher aussi dans Contact</label>
        <div class="edw-kpi-ok">
          <button class="edw-sec-rst" data-soc-cancel>Annuler</button>
          <button class="edw-ok" data-soc-save="${_eesc(l.id)}">Enregistrer</button>
        </div>
      </div>`;
    return `
      <div class="edw-soc${hidden ? ' off' : ''}">
        <span class="edw-soc-ic" style="color:${_eesc(p ? p.color : '#888')}">${icon}</span>
        <span class="edw-soc-tx"><b>${_eesc(l.title || (p ? p.label : 'Lien'))}</b><i>${_eesc(String(l.handle || l.url).slice(0, 44))}</i></span>
        <em class="edw-kpi-mv">
          <button data-soc-up="${_eesc(l.id)}" title="Monter"${i === 0 ? ' disabled' : ''}>↑</button>
          <button data-soc-down="${_eesc(l.id)}" title="Descendre"${i === rows.length - 1 ? ' disabled' : ''}>↓</button>
        </em>
        <button data-soc-eye="${_eesc(l.id)}" title="${hidden ? 'Afficher' : 'Masquer'} ce réseau">${hidden ? '◌' : '👁'}</button>
        <button data-soc-ed="${_eesc(l.id)}" title="Modifier">✎</button>
        <button data-soc-dup="${_eesc(l.id)}" title="Dupliquer">⧉</button>
        <button data-soc-rm="${_eesc(l.id)}" title="Retirer ce réseau">✕</button>
      </div>`;
  }).join('');
  const add = _socAdd ? (() => {
    const p = socialById(_socAdd);
    return `<div class="edw-soc on">
      <div class="edw-l">${p.icon} ${_eesc(p.label)} — ${_eesc(p.placeholder)}</div>
      <input class="edw-in" id="sa-h" value="${_eesc(_socPrefill || '')}" placeholder="${_eesc(p.placeholder)}">
      <div class="edw-l">Nom affiché (facultatif)</div>
      <input class="edw-in" id="sa-t" placeholder="${_eesc(p.label)}">
      <label class="edw-tog"><input type="checkbox" id="sa-c"> Afficher aussi dans Contact</label>
      <div class="edw-hint">L'URL est construite automatiquement : <code>${_eesc(p.buildUrl('exemple'))}</code></div>
      <div class="edw-kpi-ok">
        <button class="edw-sec-rst" data-soc-cancel>Annuler</button>
        <button class="edw-ok" id="sa-ok">✓ Ajouter au site</button>
      </div>
    </div>`;
  })() : `
    <div class="edp-grid edw-soc-grid">${SOCIAL_PLATFORMS.map(p =>
      `<button class="edp-b" data-soc-add="${p.id}" title="${_eesc(p.label)}"><span style="color:${p.color}">${p.icon}</span>${_eesc(p.label)}</button>`).join('')}</div>
    <div class="edw-add" style="margin-top:6px">
      <input class="edw-in" id="sa-url" placeholder="… ou colle une URL : instagram.com/ton-pseudo">
      <button class="edw-sec-rst" id="sa-detect">Détecter</button>
    </div>`;
  return `<div class="edw-socp">
    <div class="edw-l">Tes réseaux (dans cet ordre)</div>
    ${rowsHtml || '<div class="edw-hint">Aucun réseau : ajoute-en un ci-dessous — icône, couleur et URL créées automatiquement.</div>'}
    <div class="edw-l">${_socAdd ? 'Nouveau réseau' : 'Ajouter un réseau'}</div>
    ${add}
    <div class="edw-l">Présentation sur le site</div>
    <div class="edw-row">${STYLES.map(([v, l]) =>
      `<button class="edw-st${style === v ? ' on' : ''}" data-soc-style="${v}">${l}</button>`).join('')}</div>
    
  </div>`;
}

function edWinSections(btn) {
  /* Formulaires en ligne d'une session à l'autre : on repart d'un état propre. */
  _edKpiEdit = null; _socAdd = null; _socEdit = null; _socPrefill = '';
  const draw = () => {
    const c = SiteConfig.get();
    const vis = edSecVis();
    const ord = edSecOrder();
    return ord.map((k, i) => {
      const m = edSecMeta(k), off = vis[k] === false;
      return `
      <div class="edw-sec${off ? ' off' : ''}">
        <div class="edw-sec-h">
          <button class="edw-sec-mv" data-mv="up"   data-k="${k}"${i === 0 ? ' disabled' : ''} title="Monter">↑</button>
          <button class="edw-sec-mv" data-mv="down" data-k="${k}"${i === ord.length - 1 ? ' disabled' : ''} title="Descendre">↓</button>
          <input class="edw-sec-ic" data-k="${k}" data-f="icon" value="${_eesc(m.icon || '')}" maxlength="2" title="Icône">
          <input class="edw-sec-t"  data-k="${k}" data-f="title" value="${_eesc(m.title || '')}" placeholder="Nom de la section">
          <button class="edw-sec-eye" data-eye="${k}" title="${off ? 'Afficher' : 'Masquer'} la section">${off ? '◌' : '👁'}</button>
        </div>
        <div class="edw-sec-b">
          <input class="edw-sec-t" data-k="${k}" data-f="heading" value="${_eesc(m.heading || '')}" placeholder="Grand titre affiché">
          <textarea class="edw-sec-d" data-k="${k}" data-f="desc" rows="2" placeholder="Description (facultative)">${_eesc(m.desc || '')}</textarea>
          <label class="edw-tog"><input type="checkbox" data-k="${k}" data-f="showTitle"${m.showTitle === false ? '' : ' checked'}> Afficher le titre</label>
          <label class="edw-tog"><input type="checkbox" data-k="${k}" data-f="showDesc"${m.showDesc === false ? '' : ' checked'}> Afficher la description</label>
          ${k === 'stats' ? edStatsPanel() : ''}
          ${k === 'socials' ? edSocialsPanel() : ''}
          <button class="edw-sec-rst" data-rst="${k}">↺ Revenir au nom d'origine</button>
        </div>
      </div>`;
    }).join('');
  };

  EdWin.open(btn, '☰ Sections', `<div id="edw-sec-list">${draw()}</div>
    `, w => {
    const list = w.querySelector('#edw-sec-list');
    // Redessine SANS refermer la fenêtre (l'ordre et les icônes changent).
    const redraw = () => { list.innerHTML = draw(); bind(); };
    const bind = () => {
      list.querySelectorAll('input[data-f], textarea[data-f]').forEach(el => {
        if (el.type === 'checkbox') el.onchange = () => edSecSet(el.dataset.k, el.dataset.f, el.checked);
        // `live` : la frappe met à jour l'aperçu sans recharger toute l'iframe,
        // sinon on perdrait le focus du champ à chaque lettre.
        else el.oninput = () => edSecSet(el.dataset.k, el.dataset.f, el.value, true);
      });
      list.querySelectorAll('[data-mv]').forEach(b => b.onclick = () => {
        const o = edSecOrder(), i = o.indexOf(b.dataset.k), j = b.dataset.mv === 'up' ? i - 1 : i + 1;
        if (j < 0 || j >= o.length) return;
        [o[i], o[j]] = [o[j], o[i]];
        edSet('sectionOrder', o); redraw();
      });
      list.querySelectorAll('[data-eye]').forEach(b => b.onclick = () => {
        const k = b.dataset.eye;
        edSetSectionVisible(k, edSecVis()[k] === false);   // inverse l'état courant
        redraw();
      });
      list.querySelectorAll('[data-rst]').forEach(b => b.onclick = () => {
        const k = b.dataset.rst, c = SiteConfig.get();
        const all = { ...(c.sectionMeta || {}) };
        delete all[k];
        edSet('sectionMeta', all); redraw();
        showToast?.('Section « ' + ED_SEC_DEFAULTS[k].title + ' » réinitialisée', '#666', 1800);
      });
      /* ── Chiffres clés : retrait + 3 façons d'ajouter (v3.9) ── */
      const stWrite = mut => {
        const c = SiteConfig.get();
        const st = { ...(c.stats || {}) };
        st.items = mut(Array.isArray(st.items) ? st.items.slice() : []);
        edSet('stats', st); redraw();
      };
      list.querySelectorAll('[data-kpi-rm]').forEach(b => b.onclick = () => {
        const i = Number(b.dataset.kpiRm);
        stWrite(items => { items.splice(i, 1); return items; });
      });
      const stVal = id => String(list.querySelector('#' + id)?.value || '').trim();
      list.querySelector('#ed-st-src-add')?.addEventListener('click', () => {
        const id = stVal('ed-st-src'); if (!id) return;
        stWrite(items => [...items, { kind: 'auto', id }]);
      });
      list.querySelector('#ed-st-val-add')?.addEventListener('click', () => {
        const label = stVal('ed-st-lbl'), value = stVal('ed-st-val');
        if (!label || !value) return showToast?.('Libellé ET valeur sont nécessaires', '#e4b24a', 2400);
        stWrite(items => [...items, { kind: 'value', label, value }]);
      });
      list.querySelector('#ed-st-api-add')?.addEventListener('click', () => {
        const label = stVal('ed-st-api-lbl'), url = stVal('ed-st-api-url'), path = stVal('ed-st-api-path');
        if (!label || !url) return showToast?.('Libellé ET URL JSON sont nécessaires', '#e4b24a', 2400);
        if (!/^https?:\/\//i.test(url)) return showToast?.('L\'URL doit commencer par http(s)://', '#e4b24a', 2400);
        stWrite(items => [...items, { kind: 'api', label, url, path: path || 'value' }]);
      });
      /* ── Chiffres clés : édition ✎ et réordonnancement ↑↓ (v3.10) ── */
      list.querySelectorAll('[data-kpi-up]').forEach(b => b.onclick = () => {
        const i = Number(b.dataset.kpiUp);
        stWrite(items => { [items[i - 1], items[i]] = [items[i], items[i - 1]]; return items; });
      });
      list.querySelectorAll('[data-kpi-down]').forEach(b => b.onclick = () => {
        const i = Number(b.dataset.kpiDown);
        stWrite(items => { [items[i + 1], items[i]] = [items[i], items[i + 1]]; return items; });
      });
      list.querySelectorAll('[data-kpi-ed]').forEach(b => b.onclick = () => {
        const i = Number(b.dataset.kpiEd);
        _edKpiEdit = _edKpiEdit === i ? null : i;
        redraw();
        if (_edKpiEdit === i) setTimeout(() => list.querySelector('[data-kpif] input,[data-kpif] select')?.focus(), 20);
      });
      list.querySelectorAll('[data-kpi-cancel]').forEach(b => b.onclick = () => { _edKpiEdit = null; redraw(); });
      // Changer de type réécrit l'item avec des valeurs valides PUIS rouvre le
      // bon formulaire : on ne peut pas passer de « valeur saisie » à « auto »
      // sans source, ni à « API » sans URL.
      list.querySelectorAll('[data-kpi-kind]').forEach(sel => sel.onchange = () => {
        const v = sel.value;
        stWrite(items => {
          const i = _edKpiEdit; if (i == null || !items[i]) return items;
          const it = { ...items[i], kind: v };
          if (v === 'auto' && !STAT_SOURCES[it.id]) it.id = Object.keys(STAT_SOURCES)[0];
          if (v === 'value') { if (!String(it.label || '').trim()) it.label = 'Téléchargements'; if (String(it.value ?? '').trim() === '') it.value = ''; }
          if (v === 'api')   { if (!String(it.label || '').trim()) it.label = 'Compteur'; if (!it.path) it.path = 'value'; }
          items[i] = it; return items;
        });
      });
      list.querySelectorAll('[data-kpi-save]').forEach(b => b.onclick = () => {
        const i = Number(b.dataset.kpiSave);
        const f = key => { const el = list.querySelector('[data-kf="' + key + '"]'); return el ? String(el.value).trim() : undefined; };
        const kindSel = list.querySelector('[data-kpi-kind]');
        const kind = kindSel ? kindSel.value : 'auto';
        const next = { kind };
        if (kind === 'auto') {
          const id = f('id');
          if (!id || !STAT_SOURCES[id]) return showToast?.('Choisis une source', '#e4b24a', 2200);
          // 3.31.2 : une donnée financière ne part sur le site public qu'après confirmation.
          if (id === 'revenue' && !confirm('« CA encaissé » sera VISIBLE PUBLIQUEMENT sur ton site, figé à la publication. Continuer ?')) return;
          next.id = id;
        } else if (kind === 'value') {
          if (!f('label')) return showToast?.('Le libellé est obligatoire', '#e4b24a', 2200);
          if (!f('value')) return showToast?.('La valeur est obligatoire', '#e4b24a', 2200);
          next.label = f('label'); next.value = f('value');
        } else {
          if (!f('label')) return showToast?.('Le libellé est obligatoire', '#e4b24a', 2200);
          if (!/^https?:\/\//i.test(f('url') || '')) return showToast?.('URL JSON : http(s):// attendu', '#e4b24a', 2400);
          next.label = f('label'); next.url = f('url'); next.path = f('path') || 'value';
          next.value = f('value') || '—';
        }
        if (f('label') !== undefined) next.label = f('label');   // libellé : surcharge pour les sources auto
        if (f('prefix') !== undefined) next.prefix = f('prefix');
        if (f('suffix') !== undefined) next.suffix = f('suffix');
        stWrite(items => { items[i] = { ...items[i], ...next }; return items; });
        _edKpiEdit = null; redraw();
        showToast?.('Chiffre mis à jour ✓', 'var(--green)', 1600);
      });

      /* ── Réseaux : ordre, visibilité, édition, duplication, ajout, style ── */
      const socLinkBlocks = () => getBlocks(SiteConfig.get());
      const moveSoc = (id, dir) => {
        const blocks = socLinkBlocks();
        const idxs = blocks.map((b, i) => (b.type === 'link' ? i : -1)).filter(i => i >= 0);
        const at = blocks.findIndex(b => b.type === 'link' && String(bRef(b)) === String(id));
        const pos = idxs.indexOf(at), to = pos + dir;
        if (pos < 0 || to < 0 || to >= idxs.length) return;
        const t = blocks[idxs[pos]]; blocks[idxs[pos]] = blocks[idxs[to]]; blocks[idxs[to]] = t;
        edSet('blocks', blocks); redraw();
      };
      list.querySelectorAll('[data-soc-up]').forEach(b => b.onclick = () => moveSoc(b.dataset.socUp, -1));
      list.querySelectorAll('[data-soc-down]').forEach(b => b.onclick = () => moveSoc(b.dataset.socDown, 1));
      list.querySelectorAll('[data-soc-eye]').forEach(b => b.onclick = () => {
        const id = b.dataset.socEye;
        const blocks = socLinkBlocks();
        const i = blocks.findIndex(x => x.type === 'link' && String(bRef(x)) === String(id));
        if (i < 0) return;
        const wasHidden = bHidden(blocks[i]);
        blocks[i] = { ...blocks[i], visibility: { ...(blocks[i].visibility || {}), public: wasHidden } };
        edSet('blocks', blocks); redraw();
        showToast?.(wasHidden ? 'Réseau affiché ✓' : 'Réseau masqué — absent du site public', '#666', 1600);
      });
      list.querySelectorAll('[data-soc-ed]').forEach(b => b.onclick = () => {
        _socEdit = _socEdit === b.dataset.socEd ? null : b.dataset.socEd;
        _socAdd = null; redraw();
      });
      list.querySelectorAll('[data-soc-cancel]').forEach(b => b.onclick = () => { _socEdit = null; _socAdd = null; _socPrefill = ''; redraw(); });
      list.querySelectorAll('[data-soc-save]').forEach(b => b.onclick = () => {
        const id = b.dataset.socSave;
        const h  = String(list.querySelector('#se-h')?.value || '').trim();
        const t  = String(list.querySelector('#se-t')?.value || '').trim();
        const ck = !!list.querySelector('#se-c')?.checked;
        if (!h) return showToast?.('Renseigne ton identifiant ou ton lien', '#e4b24a', 2200);
        const ls = getLinks(), i = ls.findIndex(x => String(x.id) === String(id));
        if (i < 0) return;
        const old = ls[i], det = socialDetect(h);
        // Un lien collé (URL) fait foi sur l'ancienne plateforme ; un simple
        // pseudo garde la plateforme enregistrée à la création.
        const p = socialById(det.platform && /^https?:/i.test(h) ? det.platform : (old.platform || det.platform || 'custom'));
        ls[i] = { ...old, platform: p.id, title: t || old.title || p.label,
                  url: p.buildUrl(h), handle: det.handle || String(h).replace(/^@/, ''), inContact: ck };
        localStorage.setItem('hub_links', JSON.stringify(ls));
        SiteAutoPublish.queue();
        _socEdit = null; redraw();
        showToast?.('Réseau mis à jour ✓', 'var(--green)', 1600);
      });
      list.querySelectorAll('[data-soc-dup]').forEach(b => b.onclick = () => {
        const ls = getLinks(), i = ls.findIndex(x => String(x.id) === String(b.dataset.socDup));
        if (i < 0) return;
        ls.splice(i + 1, 0, { ...ls[i], id: Date.now().toString() + Math.random().toString(36).slice(2, 5) });
        localStorage.setItem('hub_links', JSON.stringify(ls));
        edSet('blocks', placeBlocks(getBlocks(SiteConfig.get())));   // réconcilie → bloc du doublon
        redraw();
        showToast?.('Réseau dupliqué ✓', 'var(--green)', 1500);
      });
      list.querySelectorAll('[data-soc-rm]').forEach(b => b.onclick = () => {
        const id = String(b.dataset.socRm);
        localStorage.setItem('hub_links', JSON.stringify(getLinks().filter(x => String(x.id) !== id)));
        edSet('blocks', getBlocks(SiteConfig.get())
          .filter(x => !(x.type === 'link' && String(bRef(x)) === id)));   // pas de bloc orphelin
        if (_socEdit === id) _socEdit = null;
        redraw();
        showToast?.('Réseau retiré', '#666', 1500);
      });
      list.querySelectorAll('[data-soc-add]').forEach(b => b.onclick = () => {
        _socAdd = b.dataset.socAdd; _socPrefill = ''; _socEdit = null; redraw();
        setTimeout(() => list.querySelector('#sa-h')?.focus(), 20);
      });
      list.querySelector('#sa-detect')?.addEventListener('click', () => {
        const v = String(list.querySelector('#sa-url')?.value || '').trim();
        if (!v) return showToast?.('Colle une adresse (URL ou email)', '#e4b24a', 2200);
        const d = socialDetect(v);
        _socAdd = d.platform || 'custom';
        _socPrefill = d.handle || v;
        _socEdit = null; redraw();
        setTimeout(() => list.querySelector('#sa-h')?.focus(), 20);
        showToast?.(d.platform ? 'Plateforme reconnue : ' + socialById(d.platform).label
                               : 'Lien personnalisé — vérifie l\'adresse', 'var(--green)', 2400);
      });
      const socAddGo = () => {
        const h = String(list.querySelector('#sa-h')?.value || '').trim();
        const t = String(list.querySelector('#sa-t')?.value || '').trim();
        const ck = !!list.querySelector('#sa-c')?.checked;
        if (!h) return showToast?.('Renseigne ton identifiant', '#e4b24a', 2200);
        const p = socialById(_socAdd), det = socialDetect(h);
        const ls = getLinks();
        ls.push({ id: Date.now().toString(), title: t || p.label, url: p.buildUrl(h), clicks: 0,
                  platform: p.id, handle: det.handle || String(h).replace(/^@/, ''), inContact: ck });
        localStorage.setItem('hub_links', JSON.stringify(ls));
        edSet('blocks', placeBlocks(getBlocks(SiteConfig.get())));       // réconcilie → bloc Lien créé
        _socAdd = null; _socPrefill = ''; redraw();
        showToast?.(p.icon + ' ' + p.label + ' ajouté ✓', 'var(--green)', 2000);
      };
      list.querySelector('#sa-ok')?.addEventListener('click', socAddGo);
      const sah = list.querySelector('#sa-h');
      if (sah) sah.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); socAddGo(); } };
      list.querySelectorAll('[data-soc-style]').forEach(b => b.onclick = () => {
        edSet('socialsStyle', b.dataset.socStyle); redraw();
      });
    };
    bind();
  }, 'wide');
}

/* ── 🖼 Bannière principale (nouvelle fenêtre, v3.9) ─────────────────────
   Avant, l'image et l'action de la bannière n'étaient modifiables QUE via un
   champ mort (`ep-hero-image`, absent du HTML) et l'action QUE pour le thème
   Latérale : « le hero est un bouton cassé ». Ici, tout est au même endroit
   et pour TOUS les thèmes qui ont une bannière (Flottante & Latérale).
   La carte Profil du thème Bento garde son dégradé : une photo en fond de
   grille rendrait le texte illisible — le rappel est affiché dans la fenêtre. */
function edWinBanner(anchor) {
  const HL_TYPES = [['none', 'Aucune action'], ['url', 'Ouvrir un lien'],
                    ['section', 'Aller vers une section'], ['project', 'Voir un projet']];
  const draw = () => {
    const c = SiteConfig.get();
    const hl = c.heroLink || { type: 'none' };
    const t = hl.type || 'none';
    const blocks = getBlocks(c);
    const hero = blocks.find(b => b.id === 'b_profile');
    const shown = !hero || !bHidden(hero);
    const projOpts = getProjects().map(p =>
      `<option value="${_eesc(p.id)}"${String(hl.projectId) === String(p.id) ? ' selected' : ''}>${_eesc(p.title || 'Projet')}</option>`).join('');
    const secOpts = ED_SEC_KEYS.map(k =>
      `<option value="${k}"${hl.section === k ? ' selected' : ''}>${_eesc(ED_SEC_DEFAULTS[k].title)}</option>`).join('');
    return `
    <div class="edw-l">Accroche (le petit texte au-dessus du nom)</div>
    <input class="edw-in" id="bn-text" value="${_eesc(c.heroText || '')}" placeholder="Créatif · Designer · Motion" live>
    <div class="edw-l">Image de fond</div>
    <div class="bn-img">
      ${c.heroImage ? `<img src="${_eesc(c.heroImage)}" alt="Bannière">` : '<span>🌄 Aucune image — dégradé du thème</span>'}
      <div class="bn-img-a">
        <button class="edw-sec-rst" id="bn-pick">📁 Importer une image ou un GIF</button>
        <input class="edw-in" id="bn-imgurl" value="${c.heroImage && !String(c.heroImage).startsWith('data:') ? _eesc(c.heroImage) : ''}" placeholder="… ou colle l'URL d'une image déjà en ligne">
        ${c.heroImage ? '<button class="edw-sec-rst" id="bn-clear">✖ Retirer</button>' : ''}
        <input type="file" id="bn-file" accept="image/png,image/jpeg,image/webp,image/avif,image/gif" hidden>
      </div>
    </div>
    <div class="edw-l">Action de la bannière</div>
    <select class="edw-in" id="bn-type">${HL_TYPES.map(([v, l]) => `<option value="${v}"${t === v ? ' selected' : ''}>${l}</option>`).join('')}</select>
    ${t === 'url' ? `<input class="edw-in" id="bn-urlv" value="${_eesc(hl.url || '')}" placeholder="https://…">` : ''}
    ${t === 'section' ? `<select class="edw-in" id="bn-sec">${secOpts}</select>` : ''}
    ${t === 'project' ? `<select class="edw-in" id="bn-proj">${projOpts || '<option>— aucun projet —</option>'}</select>` : ''}
    ${t !== 'none' ? `
    <input class="edw-in" id="bn-label" value="${_eesc(hl.label || '')}" placeholder="Libellé du bouton (ex. Découvrir)">
    <label class="edw-tog"><input type="checkbox" id="bn-blank"${hl.blank === false ? '' : ' checked'}> Ouvrir dans un nouvel onglet</label>` : ''}
    <div class="edw-l">Bannière</div>
    <button class="edw-sec-rst" id="bn-vis">${shown ? '🙈 Masquer la bannière' : '👁 Afficher la bannière'}</button>
    ${c.layoutStyle === 'bento' ? '<p class="edw-hint">Pas de bannière en thème Bento : passe en <b>Barre flottante</b> ou <b>Latérale</b>.</p>' : ''}`;
  };
  const w = EdWin.open(anchor, '🖼 Bannière principale', `<div id="bn-body">${draw()}</div>`, root => {
    const body = root.querySelector('#bn-body');
    const redraw = () => { body.innerHTML = draw(); bind(root); };
    bind(root);
    function bind(r) {
      const q = s => r.querySelector(s);
      const txt = q('#bn-text');
      if (txt) txt.oninput = () => edSet('heroText', txt.value, true);
      const setLink = patch => { const c = SiteConfig.get(); edSet('heroLink', { type: 'none', ...(c.heroLink || {}), ...patch }); redraw(); };
      const ty = q('#bn-type');
      if (ty) ty.onchange = () => setLink({ type: ty.value });
      const u = q('#bn-urlv');   if (u) u.onchange = () => setLink({ url: u.value });
      const s = q('#bn-sec');    if (s) s.onchange = () => setLink({ section: s.value });
      const p = q('#bn-proj');   if (p) p.onchange = () => setLink({ projectId: p.value });
      const l = q('#bn-label');  if (l) l.onchange = () => setLink({ label: l.value });
      const bl = q('#bn-blank'); if (bl) bl.onchange = () => setLink({ blank: bl.checked });
      const pick = q('#bn-file');
      if (q('#bn-pick')) q('#bn-pick').onclick = () => pick && pick.click();
      if (pick) pick.onchange = e => {
        const f = e.target.files[0]; if (!f) return;
        fileToDataURL(f, async d => {
          const gif = f.type === 'image/gif' || /\.gif$/i.test(f.name || '');
          // Un GIF peut dépasser le quota localStorage : placer l'original dans
          // le dépôt privé avant de ne garder qu'une miniature locale.
          if (gif && window.HubImages?.ready() && d.length >= HubImages.MIN_OFFLOAD) {
            try {
              const stored = (await HubImages.put([{ dataUrl: d, label: 'bannière animée' }]))[0];
              const thumb = await HubImages.thumb(d);
              if (stored?.path && thumb && thumb !== d) {
                HubImages._cache.set(stored.path, d);
                SiteConfig.set('heroFile', stored.path);
                edSet('heroImage', thumb);
                showToast?.('GIF animé conservé ✓', 'var(--green)', 2000); redraw(); return;
              }
            } catch (error) { console.warn('[bannière GIF]', error); }
          }
          try {
            SiteConfig.set('heroFile', ''); edSet('heroImage', d);
            showToast?.(gif ? 'GIF animé conservé ✓' : 'Image de bannière importée ✓', 'var(--green)', 2000); redraw();
          } catch (error) { showToast?.('Image trop volumineuse : connecte GitHub puis réessaie', '#c0392b', 4000); }
        });
        e.target.value = '';
      };
      const iu = q('#bn-imgurl');
      if (iu) iu.onchange = () => {
        const v = iu.value.trim();
        if (v === String(SiteConfig.get().heroImage || '')) return;
        SiteConfig.set('heroFile', ''); edSet('heroImage', v); redraw();
      };
      if (q('#bn-clear')) q('#bn-clear').onclick = () => { SiteConfig.set('heroFile', ''); edSet('heroImage', ''); redraw(); };
      if (q('#bn-vis')) q('#bn-vis').onclick = () => {
        const c = SiteConfig.get();
        const blocks = getBlocks(c);
        const i = blocks.findIndex(b => b.id === 'b_profile');
        if (i < 0) return;
        blocks[i] = { ...blocks[i], visibility: { ...(blocks[i].visibility || {}), public: bHidden(blocks[i]) } };
        edSet('blocks', blocks); redraw();
        showToast?.(bHidden(blocks[i]) ? 'Bannière masquée — absente du site public' : 'Bannière affichée ✓', '#666', 2200);
      };
    }
  }, 'wide');
  return w;
}
window.edWinBanner = edWinBanner;

/* ── ✎ Modifier : contenu du bloc sélectionné (ex-groupes « Contenu » / « Portfolio ») ── */
function edWinEdit(blockId) {
  const b = getBlocks(SiteConfig.get()).find(x => x.id === blockId);
  if (!b) return;
  const c = SiteConfig.get();
  const F = (id, label, val, type) => `<div class="edw-l">${label}</div>` +
    (type === 'area' ? `<textarea class="edw-in" id="${id}" rows="3">${_eesc(val)}</textarea>`
                     : `<input class="edw-in" id="${id}" value="${_eesc(val)}">`);
  let title = 'Modifier', html = '', save = null;

  if (b.type === 'profile') {
    title = '✎ Profil';
    // L'action de la bannière ne concerne que le thème Latérale (seul thème
    // qui affiche une grande bannière) : inutile de l'imposer aux autres.
    const isSidebar = c.layoutStyle === 'sidebar';
    const hl = c.heroLink || { type: 'none' };
    const projOpts = getProjects().map(p =>
      `<option value="${_eesc(p.id)}"${String(hl.projectId) === String(p.id) ? ' selected' : ''}>${_eesc(p.title || 'Projet')}</option>`).join('');
    const banner = !isSidebar ? '' : `
      <div class="edw-l">Action de la bannière</div>
      <select class="edw-in" id="hl-type">
        ${[['none', 'Aucune'], ['url', 'Ouvrir un lien'], ['section', 'Aller vers une section'],
           ['project', 'Ouvrir un projet'], ['file', 'Télécharger un document'], ['contact', 'Ouvrir le contact']]
          .map(([v, n]) => `<option value="${v}"${(hl.type || 'none') === v ? ' selected' : ''}>${n}</option>`).join('')}
      </select>
      <div id="hl-url" style="display:none">
        ${F('hl-u', 'Adresse', hl.url || '')}
        <label class="edw-tog"><input type="checkbox" id="hl-blank"${hl.blank === false ? '' : ' checked'}> Ouvrir dans un nouvel onglet</label>
      </div>
      <div id="hl-sec" style="display:none">
        <div class="edw-l">Section visée</div>
        <select class="edw-in" id="hl-s">${ED_SEC_KEYS.map(k =>
          `<option value="${k}"${hl.section === k ? ' selected' : ''}>${_eesc(edSecMeta(k).title)}</option>`).join('')}</select>
      </div>
      <div id="hl-proj" style="display:none">
        <div class="edw-l">Projet visé</div>
        <select class="edw-in" id="hl-p">${projOpts || '<option value="">(aucun projet)</option>'}</select>
      </div>
      <p class="edw-hint" id="hl-note" style="margin-top:8px"></p>`;
    html = F('e1', 'Nom du site', c.siteName) + F('e2', 'Accroche (hero)', c.heroText) + F('e3', 'Bio', c.bio, 'area') + banner;
    save = w => { const g = i => w.querySelector('#' + i).value;
      SiteConfig.set('siteName', g('e1')); SiteConfig.set('heroText', g('e2')); SiteConfig.set('bio', g('e3'));
      if (!isSidebar) return;
      const t = g('hl-type');
      const next = { type: t };
      if (t === 'url' || t === 'file') { next.url = g('hl-u'); next.blank = w.querySelector('#hl-blank').checked; }
      if (t === 'section') next.section = g('hl-s');
      if (t === 'project') next.projectId = g('hl-p');
      SiteConfig.set('heroLink', next);
    };
  } else if (b.type === 'text') {
    title = '✎ Texte';
    html = F('e1', 'Titre', bProps(b).title || '') + F('e2', 'Texte', bProps(b).text || '', 'area');
    save = w => { const bl = getBlocks(SiteConfig.get()); const x = bl.find(y => y.id === blockId);
      x.content = { ...(x.content || {}), title: w.querySelector('#e1').value, text: w.querySelector('#e2').value };
      SiteConfig.set('blocks', bl);
      if (x.content.title === 'À propos') SiteConfig.set('about', x.content.text); };
  } else if (b.type === 'file') {
    const pr = bProps(b);
    title = '✎ Document';
    html = F('e1', 'Titre affiché', pr.title || '') + F('e2', 'Sous-titre', pr.sub || '')
         + `<div class="edw-l">Fichier</div><div class="edw-hint" style="font-size:9px">${_eesc(pr.url || '(aucun)')}</div>`;
    save = w => {
      const bl = getBlocks(SiteConfig.get()); const x = bl.find(y => y.id === blockId);
      x.content = { ...(x.content || {}), title: w.querySelector('#e1').value, sub: w.querySelector('#e2').value };
      SiteConfig.set('blocks', bl);
    };
  } else if (b.type === 'contact') {
    title = '✎ Contact';
    // Config absente (site antérieur) → on part de l'email déjà saisi, activé.
    const saved = Array.isArray(c.contactMethods) ? c.contactMethods : null;
    const cur = id => (saved || []).find(m => m && m.id === id)
      || (id === 'email' && !saved && c.email ? { id: 'email', on: true, value: c.email } : null);
    const variants = [['boutons', 'Boutons'], ['liste', 'Liste compacte'], ['cartes', 'Cartes'],
                      ['icones', 'Icônes seules'], ['barre', 'Barre horizontale']];
    html = `<p class="edw-hint" style="margin-bottom:8px">Seules les lignes cochées sont publiées.</p>`
      + CONTACT_ORDER.map(id => {
          const k = CONTACT_KINDS[id], m = cur(id) || {};
          return `<div class="edw-ct" data-id="${id}">
            <label class="edw-tog"><input type="checkbox" data-on="${id}"${m.on ? ' checked' : ''}>
              <span class="edw-ct-ic">${k.icon}</span> ${k.label}</label>
            <input class="edw-in edw-ct-v" data-v="${id}" value="${_eesc(m.value || '')}" placeholder="${_eesc(k.placeholder)}">
          </div>`;
        }).join('')
      + `<div class="edw-l">Présentation</div>
         <select class="edw-in" id="ct-var">${variants.map(([v, n]) =>
           `<option value="${v}"${(c.contactVariant || 'boutons') === v ? ' selected' : ''}>${n}</option>`).join('')}</select>
         <p class="edw-hint" id="ct-note" style="margin-top:8px"></p>`;
    save = w => {
      const out = CONTACT_ORDER.map(id => ({
        id,
        on: w.querySelector(`[data-on="${id}"]`).checked,
        value: w.querySelector(`[data-v="${id}"]`).value.trim(),
      }));
      SiteConfig.set('contactMethods', out);
      SiteConfig.set('contactVariant', w.querySelector('#ct-var').value);
      // `email` reste la source de vérité pour le formulaire d'avis et le
      // bouton « Me contacter » de la barre latérale : on le garde aligné.
      const mail = out.find(m => m.id === 'email');
      SiteConfig.set('email', mail && mail.on ? mail.value : '');
    };
  } else if (b.type === 'link') {
    const l = getLinks().find(x => String(x.id) === String(bRef(b))) || {};
    title = '✎ Lien';
    html = F('e1', 'Libellé', l.title || '') + F('e2', 'URL', l.url || '');
    save = w => { const ls = getLinks(); const x = ls.find(y => String(y.id) === String(bRef(b)));
      if (x) { x.title = w.querySelector('#e1').value; x.url = w.querySelector('#e2').value;
               localStorage.setItem('hub_links', JSON.stringify(ls)); } };
  } else if (b.type === 'project') {
    const p = getProjects().find(x => String(x.id) === String(bRef(b))) || {};
    const f = bFocal(b);
    title = '✎ Projet';
    html = F('e1', 'Titre', p.title || '') + F('e2', 'Tags (séparés par une virgule)', (p.tags || []).join(', '))
         + F('e3', 'Lien du projet', p.url || '') + F('e4', 'Couverture — URL image', p.cover || '')
         // Cadrage NON destructif : on ne touche jamais au fichier (les GIF restent animés)
         + (p.cover ? `<div class="edw-l">Cadrage de la couverture <span class="edw-hint">le fichier n'est pas modifié</span></div>
             <div class="edw-focal" id="fz"><div id="fp" style="background:url('${_eesc(p.cover)}') ${f.x}% ${f.y}%/cover"></div></div>
             <div class="edw-fx2">
               <label>Horizontal <input type="range" id="fx" min="0" max="100" value="${f.x}"></label>
               <label>Vertical <input type="range" id="fy" min="0" max="100" value="${f.y}"></label>
             </div>` : '')
         // Fenêtre Behance : cadrage, image d'aperçu PNG (js/behance-editor.js)
         + (window.EdBehance ? EdBehance.projectSection(p) : '');
    save = w => {
      const ps = getProjects(); const x = ps.find(y => String(y.id) === String(bRef(b)));
      if (x) { x.title = w.querySelector('#e1').value;
               x.tags = w.querySelector('#e2').value.split(',').map(t => t.trim()).filter(Boolean);
               x.url = w.querySelector('#e3').value; x.cover = w.querySelector('#e4').value;
               localStorage.setItem('hub_projects', JSON.stringify(ps));
               if (typeof renderProjects === 'function') renderProjects(); }
      const fx = w.querySelector('#fx'), fy = w.querySelector('#fy');
      if (fx && fy) {   // le point focal vit dans le bloc (modèle V3), pas dans le fichier
        const bl = getBlocks(SiteConfig.get()); const y = bl.find(z => z.id === blockId);
        if (y) { y.content = { ...(y.content || {}), mediaPosition: { x: +fx.value, y: +fy.value } };
                 SiteConfig.set('blocks', bl); }
      }
    };
  } else if (b.type === 'reviews') {
    title = '✎ Avis';
    const m = c.avisMode || 'defile';
    html = `<div class="edw-l">Affichage</div><div class="edw-row">
      <button class="edw-st${m === 'defile' ? ' on' : ''}" data-m="defile">Défilement</button>
      <button class="edw-st${m === 'grille' ? ' on' : ''}" data-m="grille">Grille</button></div>`;
    save = null;
  }

  html += save ? `<button class="edw-ok" id="edw-save">Appliquer</button>` : '';
  EdWin.open(null, title, html, w => {
    w.querySelectorAll('[data-m]').forEach(x => x.onclick = () => {
      w.querySelectorAll('[data-m]').forEach(y => y.classList.toggle('on', y === x));
      edSet('avisMode', x.dataset.m);
    });
    // aperçu du cadrage en direct (aucun ré-encodage, juste du CSS)
    const fx = w.querySelector('#fx'), fy = w.querySelector('#fy'), fp = w.querySelector('#fp');
    if (fx && fy && fp) {
      const upd = () => { fp.style.backgroundPosition = fx.value + '% ' + fy.value + '%'; };
      fx.oninput = upd; fy.oninput = upd;
    }
    // Action de la bannière : n'afficher que les champs de l'action choisie.
    const hlT = w.querySelector('#hl-type');
    if (hlT) {
      const note = w.querySelector('#hl-note');
      const show = () => {
        const t = hlT.value;
        w.querySelector('#hl-url').style.display  = (t === 'url' || t === 'file') ? '' : 'none';
        w.querySelector('#hl-sec').style.display  = t === 'section' ? '' : 'none';
        w.querySelector('#hl-proj').style.display = t === 'project' ? '' : 'none';
        note.textContent = t === 'none' ? 'La bannière n’est pas cliquable.'
          : 'Dans l’éditeur, le clic sélectionne le bloc ; double-clic pour ouvrir le lien comme un visiteur.';
      };
      hlT.onchange = show; show();
    }
    // Contact : signaler tout de suite une valeur activée mais inutilisable —
    // sinon le moyen disparaît du site sans que rien ne l'explique.
    const ctVar = w.querySelector('#ct-var');
    if (ctVar) {
      const note = w.querySelector('#ct-note');
      const check = () => {
        const bad = CONTACT_ORDER.filter(id => {
          const on = w.querySelector(`[data-on="${id}"]`).checked;
          const v = w.querySelector(`[data-v="${id}"]`).value.trim();
          return on && v && !CONTACT_KINDS[id].href(v);
        });
        const vide = CONTACT_ORDER.filter(id =>
          w.querySelector(`[data-on="${id}"]`).checked && !w.querySelector(`[data-v="${id}"]`).value.trim());
        const msg = [];
        if (vide.length) msg.push('À remplir : ' + vide.map(i => CONTACT_KINDS[i].label).join(', ') + '.');
        if (bad.length) msg.push('Format non reconnu, ne sera pas affiché : '
          + bad.map(i => CONTACT_KINDS[i].label).join(', ') + '.');
        note.textContent = msg.join(' ');
        note.style.color = msg.length ? '#e4b24a' : '';
      };
      w.querySelectorAll('[data-on],[data-v]').forEach(el => { el.oninput = check; el.onchange = check; });
      check();
    }
    if (b.type === 'project' && window.EdBehance) EdBehance.bindProject(w, String(bRef(b)));
    const ok = w.querySelector('#edw-save');
    if (ok) ok.onclick = () => { save(w); SiteAutoPublish.queue(); EdWin.close(); edRefreshPreview(); showToast?.('Modifié ✓', 'var(--green)', 1500); };
  });
}
/* ── Catalogue de tags et affectation aux projets ── */
function edTagCatalog() {
  const cfg = SiteConfig.get();
  const all = [...(Array.isArray(cfg.projectTags) ? cfg.projectTags : []), ...getProjects().flatMap(p => p.tags || [])];
  return [...new Map(all.map(t => [String(t).trim().toLocaleLowerCase('fr'), String(t).trim()]).filter(x => x[0])).values()];
}
/* ── 🏷 Tags (3.28) : un vrai gestionnaire ──
   À gauche les tags (ordre = ordre de la barre de filtres du site, ↑↓), à
   droite le tag choisi : renommer, supprimer, CHOISIR SA PRÉSENTATION
   (barre de filtres + cartes, barre seule, cartes seules) et RANGER DES
   PROJETS dedans en cliquant leurs couvertures. */
const edTagKey = t => String(t ?? '').normalize('NFC').trim().toLocaleLowerCase('fr');
const ED_TAG_MODES = [
  ['both', '◫', 'Barre et cartes', 'Visible dans la barre de filtres et en étiquette sur les cartes des projets.'],
  ['bar', '▤', 'Barre de filtres', 'Sert à filtrer les projets (barre au-dessus de la grille), sans étiquette sur les cartes.'],
  ['card', '▣', 'Cartes seulement', 'Étiquette sur les cartes des projets, absent de la barre de filtres.'],
];
/** Où en est le site en ligne ? Sans publication automatique, un changement de
    tag n'apparaît sur le site publié qu'après 🚀 Publier (l'aperçu, lui, suit tout de suite). */
function edTagPubNote() {
  const c = SiteConfig.get(), live = !!(c.lastDeploy && c.lastDeploy.url);
  if (live && c.autoPublish) return '<p class="tg-pub ok">✓ Publication automatique : le site en ligne suit dans quelques secondes.</p>';
  return '<p class="tg-pub">' + (live ? 'Déjà visible dans l’aperçu. Sur le site en ligne : après publication.' : 'Visible dans l’aperçu. Publie ton site pour l’appliquer en ligne.')
    + ' <button type="button" class="tg-btn tg-btn-a" onclick="EdWin.close();edDeploy()">🚀 Publier</button></p>';
}
function edWinTags(focusTag) {
  let cur = focusTag || null, q = '';
  EdWin.open(null, '🏷 Tags', '<div class="tg-wrap" id="tg-wrap"></div>', w => {
    const wrap = w.querySelector('#tg-wrap');
    const has = (p, t) => (p.tags || []).some(x => edTagKey(x) === edTagKey(t));
    const changed = full => { SiteAutoPublish.queue(); full ? edRefreshPreview() : edUpdatePreview(); window.renderProjects?.(); };
    const saveProjects = ps => { try { localStorage.setItem('hub_projects', JSON.stringify(ps)); return true; } catch { showToast?.('Stockage local plein', '#c0392b', 3000); return false; } };
    const grid = () => {
      const ps = getProjects(), ql = edTagKey(q);
      const list = ps.filter(p => !ql || edTagKey(p.title).includes(ql));
      return list.length ? list.map(p => `<button type="button" class="tg-p${has(p, cur) ? ' on' : ''}" data-proj="${_eesc(p.id)}" aria-pressed="${has(p, cur)}" title="${has(p, cur) ? 'Retirer de' : 'Ajouter à'} « ${_eesc(cur)} »">
          <span class="tg-cv">${p.cover ? `<img src="${_eesc(p.cover)}" alt="" loading="lazy">` : ''}</span><span class="tg-pt">${_eesc(p.title || 'Sans titre')}</span><span class="tg-ck" aria-hidden="true">✓</span></button>`).join('')
        : `<p class="tg-empty">${ps.length ? 'Aucun projet ne correspond.' : 'Aucun projet pour le moment.'}</p>`;
    };
    const bindGrid = () => {
      wrap.querySelectorAll('[data-proj]').forEach(b => b.onclick = () => {
        const ps = getProjects(), p = ps.find(x => String(x.id) === b.dataset.proj); if (!p) return;
        p.tags = has(p, cur) ? (p.tags || []).filter(x => edTagKey(x) !== edTagKey(cur)) : [...(p.tags || []), cur];
        if (!saveProjects(ps)) return;
        changed(); render();
      });
    };
    const render = () => {
      const tags = edTagCatalog(), ps = getProjects(), cfg = SiteConfig.get();
      if (!cur || !tags.some(t => edTagKey(t) === edTagKey(cur))) cur = tags[0] || null;
      else cur = tags.find(t => edTagKey(t) === edTagKey(cur));
      const n = t => ps.filter(p => has(p, t)).length;
      const modeOf = t => siteTagMode(cfg, t), m = cur ? modeOf(cur) : 'both';
      const icon = t => ED_TAG_MODES.find(x => x[0] === modeOf(t))[1];
      wrap.innerHTML = `
        <div class="tg-new"><input class="edw-in" id="tag-new" maxlength="40" placeholder="Nouveau tag (ex. Motion)"><button type="button" class="tg-btn tg-btn-a" id="tag-add">＋ Créer</button></div>
        <div class="tg-cols">
          <div class="tg-list" role="list">${tags.map((t, i) => `<div class="tg-item${edTagKey(t) === edTagKey(cur) ? ' on' : ''}" role="listitem">
              <button type="button" class="tg-pick" data-pick="${_eesc(t)}" aria-current="${edTagKey(t) === edTagKey(cur)}"><span class="tg-name">${_eesc(t)}</span><span class="tg-n" title="${n(t)} projet(s)">${n(t)}</span><span class="tg-mi" title="${_eesc(ED_TAG_MODES.find(x => x[0] === modeOf(t))[2])}">${icon(t)}</span></button>
              <span class="tg-mv"><button type="button" data-up="${i}" title="Monter (ordre de la barre)" aria-label="Monter ${_eesc(t)}"${i === 0 ? ' disabled' : ''}>↑</button><button type="button" data-down="${i}" title="Descendre" aria-label="Descendre ${_eesc(t)}"${i === tags.length - 1 ? ' disabled' : ''}>↓</button></span></div>`).join('')
            || '<p class="tg-empty">Aucun tag. Crée le premier ci-dessus.</p>'}</div>
          <div class="tg-detail">${cur ? `
            <div class="tg-dh"><input class="edw-in" id="tg-rename" maxlength="40" value="${_eesc(cur)}" aria-label="Nom du tag" title="Renommer : modifie puis Entrée"><button type="button" class="tg-btn tg-del" id="tg-del" title="Supprimer ce tag de tous les projets">🗑</button></div>
            <div class="edw-l">Présentation sur le site</div>
            <div class="tg-seg" role="radiogroup" aria-label="Présentation du tag">${ED_TAG_MODES.map(([k, ic, label]) => `<button type="button" role="radio" aria-checked="${m === k}" class="${m === k ? 'on' : ''}" data-mode="${k}"><span>${ic}</span>${label}</button>`).join('')}</div>
            <p class="tg-mh">${ED_TAG_MODES.find(x => x[0] === m)[3]}</p>
            ${edTagPubNote()}
            <div class="edw-l">Projets dans « ${_eesc(cur)} » <span class="edw-hint">${n(cur)} / ${ps.length} · clique une couverture pour ajouter ou retirer</span></div>
            <div class="tg-tools"><input class="edw-in" id="tg-q" placeholder="Filtrer les projets…" value="${_eesc(q)}"><button type="button" class="tg-btn" id="tg-all">Tout ajouter</button><button type="button" class="tg-btn" id="tg-none">Tout retirer</button></div>
            <div class="tg-grid" id="tg-grid">${grid()}</div>` : '<p class="tg-empty">Crée un tag pour y ranger des projets et choisir comment il s’affiche.</p>'}</div>
        </div>`;
      const add = () => {
        const input = wrap.querySelector('#tag-new'), name = input.value.trim().replace(/\s+/g, ' ');
        if (!name) return;
        const list = edTagCatalog();
        if (list.some(t => edTagKey(t) === edTagKey(name))) { cur = name; render(); return showToast?.('Ce tag existe déjà — il est sélectionné', '#e4b24a', 2000); }
        list.push(name); SiteConfig.set('projectTags', list); cur = name; render();
        wrap.querySelector('#tg-q')?.focus();
      };
      wrap.querySelector('#tag-add').onclick = add;
      wrap.querySelector('#tag-new').onkeydown = e => { if (e.key === 'Enter') add(); };
      wrap.querySelectorAll('[data-pick]').forEach(b => b.onclick = () => { cur = b.dataset.pick; q = ''; render(); });
      wrap.querySelectorAll('[data-up],[data-down]').forEach(b => b.onclick = () => {
        const list = edTagCatalog(), i = +(b.dataset.up ?? b.dataset.down), j = b.dataset.up != null ? i - 1 : i + 1;
        if (j < 0 || j >= list.length) return;
        [list[i], list[j]] = [list[j], list[i]]; SiteConfig.set('projectTags', list); changed(true); render();
      });
      if (!cur) return;
      const ren = wrap.querySelector('#tg-rename');
      const doRename = () => {
        const name = ren.value.trim().replace(/\s+/g, ' ');
        if (!name || name === cur) { ren.value = cur; return; }
        if (edTagCatalog().some(t => edTagKey(t) === edTagKey(name) && edTagKey(t) !== edTagKey(cur))) { ren.value = cur; return showToast?.('Un tag porte déjà ce nom', '#e4b24a', 2000); }
        const old = cur, ps = getProjects();
        ps.forEach(p => { if (has(p, old)) p.tags = [...new Map((p.tags || []).map(x => edTagKey(x) === edTagKey(old) ? name : x).map(x => [edTagKey(x), x])).values()]; });
        if (!saveProjects(ps)) return;
        SiteConfig.set('projectTags', edTagCatalog().map(t => edTagKey(t) === edTagKey(old) ? name : t));
        const d = { ...(SiteConfig.get().tagDisplay || {}) };
        if (d[edTagKey(old)]) { d[edTagKey(name)] = d[edTagKey(old)]; delete d[edTagKey(old)]; SiteConfig.set('tagDisplay', d); }
        cur = name; changed(true); render(); showToast?.('Tag renommé ✓', 'var(--green)', 1500);
      };
      ren.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); doRename(); } if (e.key === 'Escape') { ren.value = cur; } };
      ren.onblur = doRename;
      wrap.querySelector('#tg-del').onclick = () => {
        const tag = cur;
        if (!confirm('Supprimer « ' + tag + ' » de tous les projets ?')) return;
        const ps = getProjects(); ps.forEach(p => { p.tags = (p.tags || []).filter(x => edTagKey(x) !== edTagKey(tag)); });
        if (!saveProjects(ps)) return;
        SiteConfig.set('projectTags', edTagCatalog().filter(t => edTagKey(t) !== edTagKey(tag)));
        const d = { ...(SiteConfig.get().tagDisplay || {}) }; delete d[edTagKey(tag)]; SiteConfig.set('tagDisplay', d);
        cur = null; changed(true); render();
      };
      wrap.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => {
        const d = { ...(SiteConfig.get().tagDisplay || {}) };
        if (b.dataset.mode === 'both') delete d[edTagKey(cur)]; else d[edTagKey(cur)] = b.dataset.mode;
        SiteConfig.set('tagDisplay', d); changed(true); render();
      });
      const qi = wrap.querySelector('#tg-q');
      qi.oninput = () => { q = qi.value; wrap.querySelector('#tg-grid').innerHTML = grid(); bindGrid(); };
      const bulk = on => {
        const ql = edTagKey(q), ps = getProjects();
        ps.filter(p => !ql || edTagKey(p.title).includes(ql)).forEach(p => {
          if (on && !has(p, cur)) p.tags = [...(p.tags || []), cur];
          if (!on) p.tags = (p.tags || []).filter(x => edTagKey(x) !== edTagKey(cur));
        });
        if (saveProjects(ps)) { changed(); render(); }
      };
      wrap.querySelector('#tg-all').onclick = () => bulk(true);
      wrap.querySelector('#tg-none').onclick = () => bulk(false);
      bindGrid();
    };
    render();
  }, 'xl');
}
window.edWinTags = edWinTags;

/* ── ＋ Ajouter un projet (remplace toute l'ancienne page Portfolio) ── */
function edAddProject() {
  const projs = getProjects();
  const html = `
    <button type="button" class="edw-quick" id="ap-behance">🅱 Ajout rapide depuis Behance <small>coche tes projets, ajoutés en une fois</small></button>
    <div class="edw-l">Couverture</div>
    <div class="edw-drop" id="ap-drop">
      <input type="file" id="ap-file" accept="image/png,image/jpeg,image/webp,image/avif,image/gif" hidden>
      <div id="ap-dz"><b>Glisse une image ou un GIF ici</b><span>ou clique pour choisir</span></div>
      <img id="ap-prev" alt="">
    </div>
    <div id="ap-info" class="edw-fileinfo"></div>
    <div class="edw-l">…ou coller une URL d'image</div>
    <input class="edw-in" id="ap-url" placeholder="https://…/image.jpg">
    <div class="edw-l">Titre</div>
    <input class="edw-in" id="ap-title" placeholder="Nom du projet">
    <div class="edw-l">Tags (séparés par une virgule)</div>
    <input class="edw-in" id="ap-tags" placeholder="branding, motion">
    <div class="edw-row" style="flex-wrap:wrap;margin-top:6px">${edTagCatalog().map(t => `<label class="edw-tog"><input type="checkbox" class="ap-tag" value="${_eesc(t)}"> ${_eesc(t)}</label>`).join('')}</div>
    <div class="edw-l">Lien du projet</div>
    <input class="edw-in" id="ap-link" placeholder="https://behance.net/…">
    ${projs.length ? `<div class="edw-l">…ou dupliquer un projet existant</div>
      <select class="edw-in" id="ap-dup"><option value="">— choisir —</option>${projs.map(p => `<option value="${_eesc(p.id)}">${_eesc(p.title || 'Sans titre')}</option>`).join('')}</select>` : ''}
    <button class="edw-ok" id="ap-ok">Créer le projet</button>`;
  EdWin.open(null, '＋ Nouveau projet', html, w => {
    w.querySelector('#ap-behance').onclick = () => { EdWin.close(); window.BehanceQuick && BehanceQuick.open(); };
    let cover = '', coverFile = '';
    const dz = w.querySelector('#ap-dz'), prev = w.querySelector('#ap-prev'),
          info = w.querySelector('#ap-info'), drop = w.querySelector('#ap-drop'), file = w.querySelector('#ap-file');
    const ko = n => n > 1048576 ? (n / 1048576).toFixed(1) + ' Mo' : Math.round(n / 1024) + ' Ko';
    const take = f => {
      if (!f || !/^image\//.test(f.type)) return showToast?.('Format non supporté', '#c0392b', 2200);
      const gif = f.type === 'image/gif';
      info.textContent = f.name + ' · ' + ko(f.size) + ' · ' + f.type.replace('image/', '').toUpperCase() + ' · lecture…';
      const rd = new FileReader();
      rd.onload = e => {
        const raw = e.target.result;
        const done = (src, note) => {
          cover = src; coverFile = ''; prev.src = src; drop.classList.add('has');
          info.textContent = f.name + ' · ' + ko(f.size) + ' → ' + ko(Math.round(src.length * 0.75)) + ' · ' + note;
        };
        // ⚠ Un GIF ne doit JAMAIS passer par la compression WebP : elle le figerait.
        if (gif) return done(raw, 'GIF conservé animé (non compressé)');
        compressImageSrc(raw, out => done(out || raw, out ? 'optimisé en WebP' : 'original conservé'));
      };
      rd.readAsDataURL(f);
    };
    dz.onclick = () => file.click();
    file.onchange = e => take(e.target.files[0]);
    ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
    ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
    drop.addEventListener('drop', e => take(e.dataTransfer.files[0]));
    const dup = w.querySelector('#ap-dup');
    if (dup) dup.onchange = () => {
      const p = projs.find(x => String(x.id) === dup.value); if (!p) return;
      w.querySelector('#ap-title').value = (p.title || '') + ' (copie)';
      w.querySelector('#ap-tags').value = (p.tags || []).join(', ');
      w.querySelector('#ap-link').value = p.url || '';
      if (p.cover) { cover = p.cover; coverFile = p.coverFile || ''; prev.src = p.cover; drop.classList.add('has'); info.textContent = 'Couverture reprise du projet dupliqué'; }
    };
    w.querySelector('#ap-ok').onclick = () => {
      const title = w.querySelector('#ap-title').value.trim();
      if (!title) return showToast?.('Donne un titre au projet', '#c0392b', 2000);
      const src = cover || w.querySelector('#ap-url').value.trim();
      const tags = [...new Map([...w.querySelector('#ap-tags').value.split(','), ...[...w.querySelectorAll('.ap-tag:checked')].map(x => x.value)]
        .map(t => [t.trim().toLocaleLowerCase('fr'), t.trim()]).filter(x => x[0])).values()];
      SiteConfig.set('projectTags', [...new Map([...edTagCatalog(), ...tags].map(t => [t.toLocaleLowerCase('fr'), t])).values()]);
      const p = { id: Date.now().toString(), title,
        tags,
        url: w.querySelector('#ap-link').value.trim(), cover: src, coverFile: coverFile || '',
        views: 0, createdAt: Date.now() };
      const ps = getProjects(); ps.push(p);
      try { localStorage.setItem('hub_projects', JSON.stringify(ps)); }
      catch (err) { return showToast?.('⚠ Image trop lourde pour le stockage local — utilise une URL', '#c0392b', 4000); }
      // getBlocks réconcilie → le bloc du nouveau projet apparaît tout seul
      EdWin.close();
      if (typeof renderProjects === 'function') renderProjects();
      if (typeof syncKPIs === 'function') syncKPIs();
      edRefreshPreview();
      SiteAutoPublish.queue();
      showToast?.('Projet « ' + title + ' » ajouté ✓', 'var(--green)', 2200);
      // T4 : couverture complète → dépôt privé, miniature conservée ici
      if (!p.coverFile && window.HubImages) {
        HubImages.offloadProject(p.id).then(q => {
          if (q) { if (typeof renderProjects === 'function') renderProjects(); if (typeof syncKPIs === 'function') syncKPIs(); edRefreshPreview(); }
        });
      }
    };
  });
}
window.edAddProject = edAddProject;

/* ── ＋ Palette d'ajout de blocs (multi-types) ── */
function edPushBlock(raw) {
  const blocks = getBlocks(SiteConfig.get());
  blocks.push(normalizeBlock(raw));
  EdCanvas.commit(placeBlocks(blocks));
  EdCanvas.rerender();
}
function edCreateText() {
  edPushBlock({ id: blockUid('text'), type: 'text', props: { title: '', text: 'Nouveau texte — double-clic pour modifier' }, w: 2, h: 1 });
  EdWin.close();
  showToast?.('Bloc texte ajouté ✓', 'var(--green)', 1800);
}
function edCreateSocial(pid) {
  const p = socialById(pid);
  EdWin.open(null, p.icon + ' ' + p.label, `
    <div class="edw-l">${p.label} — identifiant / lien</div>
    <input class="edw-in" id="soc-h" placeholder="${_eesc(p.placeholder)}">
    <div class="edw-hint" style="margin-top:6px">L'URL est construite automatiquement.</div>
    <button class="edw-ok" id="soc-ok">Ajouter le bloc ${_eesc(p.label)}</button>`, w => {
    const inp = w.querySelector('#soc-h'); setTimeout(() => inp.focus(), 30);
    const go = () => {
      const v = inp.value.trim(); if (!v) return showToast?.('Renseigne ton ' + p.label, '#c0392b', 1800);
      const links = getLinks(); const id = Date.now().toString();
      links.push({ id, title: p.label, url: p.buildUrl(v), clicks: 0, platform: p.id });
      localStorage.setItem('hub_links', JSON.stringify(links));
      EdCanvas.commit(placeBlocks(getBlocks(SiteConfig.get())));   // réconcilie → bloc lien créé
      EdCanvas.rerender(); EdWin.close();
      showToast?.('Bloc ' + p.label + ' ajouté ✓', 'var(--green)', 2000);
    };
    w.querySelector('#soc-ok').onclick = go;
    inp.onkeydown = e => { if (e.key === 'Enter') go(); };
  });
}
function edAddBlock() {
  const soc = SOCIAL_PLATFORMS.map(p =>
    `<button class="edp-b" data-soc="${p.id}" title="${_eesc(p.label)}"><span style="color:${p.color}">${p.icon}</span>${_eesc(p.label)}</button>`).join('');
  const html = `
    <div class="edw-l">Portfolio</div>
    <div class="edp-grid"><button class="edp-b" data-a="project"><span>🗂️</span>Projet</button></div>
    <div class="edw-l">Réseaux & liens</div>
    <div class="edp-grid">${soc}</div>
    <div class="edw-l">Contenu</div>
    <div class="edp-grid"><button class="edp-b" data-a="text"><span>✍️</span>Texte</button></div>
    <div class="edw-l">Sections (raccourci)</div>
    <div class="edp-grid">
      <button class="edp-b" data-sec="stats" title="Activer la section Chiffres clés puis la configurer"><span>📊</span>Chiffres clés</button>
      <button class="edp-b" data-sec="socials" title="Activer la section Réseaux (tes liens, enfin visibles hors Bento)"><span>🔗</span>Réseaux</button>
    </div>`;
  EdWin.open(null, '＋ Ajouter un bloc', html, w => {
    w.querySelectorAll('[data-soc]').forEach(b => b.onclick = () => edCreateSocial(b.dataset.soc));
    w.querySelectorAll('[data-a]').forEach(b => b.onclick = () => {
      if (b.dataset.a === 'project') { EdWin.close(); edAddProject(); }
      else if (b.dataset.a === 'text') edCreateText();
    });
    w.querySelectorAll('[data-sec]').forEach(b => b.onclick = () => {
      edSetSectionVisible(b.dataset.sec, true);   // active + rafraîchit
      edWinSections(null);                        // et ouvre directement la config
    });
  });
}
window.edAddBlock = edAddBlock;
window.edWinTheme = edWinTheme; window.edWinFx = edWinFx; window.edWinEdit = edWinEdit;

/* ── RACCOURCIS CLAVIER de l'éditeur (v3.9) ─────────────────────────────
   Une lettre seule, dans l'éditeur, quand on n'écrit PAS dans un champ :
   S = ☰ Sections, B = 🖼 Bannière, T = 🎨 Thème, E = ⚡ Effets, ? = aide.
   Les combinaisons (Ctrl+Z, Ctrl+S…) restent aux raccourcis du navigateur. */
document.addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const page = document.getElementById('page-editor');
  if (!page || !page.classList.contains('active')) return;
  const t = e.target;
  // Un bouton gardant le focus après un clic ne doit PAS bloquer les raccourcis :
  // les lettres n'y saisissent rien (contrairement à un champ de saisie).
  if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
  const K = {
    s: () => edWinSections(null),
    b: () => edWinBanner(null),
    t: () => edWinTheme(null),
    e: () => edWinFx(null),
    '?': () => showToast?.('Raccourcis : S sections · B bannière · T thème · E effets · Échap ferme', '#666', 4200),
  };
  const go = K[String(e.key || '').toLowerCase()] || K[e.key];
  if (!go) return;
  e.preventDefault();
  go();
});
