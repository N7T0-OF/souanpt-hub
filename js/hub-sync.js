'use strict';
/**
 * hub-sync.js — T3 : GitHub devient la SOURCE DE VÉRITÉ au login.
 *
 * Avant ce module, le hub ne tirait du dépôt privé que sur clic manuel
 * (« Restaurer »), et le miroir Firestore tirait de son côté — deux sources
 * qui se marchaient dessus selon l'ordre des promesses.
 *
 * Maintenant, à chaque session :
 *
 *   Firestore.syncPull()   →  HubSync.boot()   →  autoBackup()
 *   (1. temps réel)           (2. GitHub gagne)    (3. pousse le local)
 *
 * Le tirage est INCRÉMENTAL et en 3 voies, grâce à une baseline
 * (`souanpt_sync_hashes` = sha256 de chaque fichier au dernier accord) :
 *
 *   local == distant                          → rien à faire
 *   local == baseline, distant != baseline    → ON TIRE (GitHub a bougé ailleurs)
 *   local != baseline, distant == baseline    → ON POUSSE (autoBackup)
 *   les deux ont bougé / pas de baseline      → CONFLIT : le local gagne,
 *                                                la baseline est conservée pour
 *                                                ne pas répéter l'erreur, et un
 *                                                avertissement s'affiche.
 *
 * ⚠ Une seule règle à ne jamais casser : HubSync DOIT se terminer avant
 * autoBackup (celui-ci attend `HubSync.pending`), sinon on pousserait une
 * copie locale périmée par-dessus la sauvegarde.
 */
const HubSync = {
  KEY: 'souanpt_sync_hashes',
  BLOCK_KEY: 'souanpt_sync_blocked',
  pending: null,          // promesse du tirage en cours — autoBackup l'attend
  _done: false,           // 1 tirage automatique par session
  _owner: null,
  _hold: new Set(),       // chemins SANS accord : leur baseline ne bouge pas

  blocked(owner) {
    try {
      const state = JSON.parse(localStorage.getItem(this.BLOCK_KEY) || 'null');
      return state && state.owner === String(owner || '').toLowerCase() ? state : null;
    } catch { return null; }
  },
  _block(owner, reason, conflicts = []) {
    localStorage.setItem(this.BLOCK_KEY, JSON.stringify({
      owner: String(owner || '').toLowerCase(), reason, conflicts,
    }));
  },
  _unblock() { localStorage.removeItem(this.BLOCK_KEY); },

  /* ─────────── conflit : choisir la version à garder (3.31.5) ───────────
     Avant, une donnée modifiée sur 2 appareils arrêtait la sauvegarde sans
     aucun moyen d'en sortir. 3.31.5 : comparaison lisible et choix de version.
     3.31.7 : réunion élément par élément (rien n'est effacé en silence), choix
     par élément modifié des deux côtés, conséquences annoncées, résolution en
     transaction (journal, annulation, reprise, vérification sur GitHub). */
  LABELS: { config: 'Réglages du site', projects: 'Projets du portfolio', links: 'Liens', clients: 'Clients', invoices: 'Factures',
    workspaces: 'Dossiers clients', wsruns: 'Historique des dossiers', catalog: 'Catalogue', reviews: 'Avis', portals: 'Portails',
    media: 'Médias', files: 'Fichiers', estimates: 'Devis', pricing: 'Tarifs', business: 'Infos de facturation', expenses: 'Dépenses',
    invtemplates: 'Modèles de facture', shortcuts: 'Raccourcis', jobs: 'Emploi', missionpay: 'Temps & tarifs', finance: 'Finances',
    settings: 'Qualité des images' },
  label(key) { return this.LABELS[key] || key; },
  /** Noms en clair des réglages du site les plus courants (sinon le nom technique). */
  KEY_LABELS: { siteName: 'Nom du site', bio: 'Bio', accentColor: 'Couleur d’accent', accent: 'Couleur d’accent', theme: 'Thème', layout: 'Disposition',
    layoutStyle: 'Style de mise en page', heroText: 'Accroche', heroImage: 'Image d’accueil', heroLink: 'Lien d’accueil', email: 'E-mail', behance: 'Behance',
    repo: 'Dépôt du site', sections: 'Sections affichées', sectionOrder: 'Ordre des sections', sectionMeta: 'Réglages des sections', about: 'À propos',
    avisMode: 'Avis', contactMethods: 'Moyens de contact', socialsStyle: 'Style des réseaux', animLevel: 'Animations', smoothWheel: 'Défilement doux',
    siteLogo: 'Logo', brandMode: 'Marque', brandSize: 'Taille de la marque', favicon: 'Icône d’onglet', titleEffect: 'Effet du titre',
    autoPublish: 'Publication automatique', backgroundMusic: 'Musique de fond', clickSound: 'Son de clic', fx: 'Effets', projectsLimit: 'Nombre de projets',
    sidebarPrefs: 'Barre latérale', stripeLink: 'Lien Stripe', paypalLink: 'Lien PayPal' },

  RESOLVE_KEY: 'souanpt_sync_resolution',     // résolution en cours : versions d'origine des deux côtés + résultat
  LAST_KEY: 'souanpt_sync_last_resolution',   // dernière résolution terminée : versions d'origine (exportables)
  LOCK_KEY: 'souanpt_sync_lock',              // un seul onglet envoie une résolution à la fois
  _resolving: null,                           // promesse de la résolution ou de la reprise en cours

  /** Version GitHub d'une collection : fichiers vérifiés par leur empreinte. */
  async _remoteGroup(key) {
    const token = Auth.token(), owner = Auth.user().login, repo = owner.toLowerCase() + REPO_DATA_SUFFIX;
    const manifest = JSON.parse(await this._remoteFile(token, owner, repo, 'data/manifest.json'));
    if (manifest?.hub !== 'souanpt-hub' || !Array.isArray(manifest.files)) throw new Error('Invalid GitHub backup manifest');
    const entry = this._entry(key);
    const map = {};
    for (const f of manifest.files.filter(f => f && this._entryOfPath(f.path) === entry)) {
      const c = await this._remoteFile(token, owner, repo, f.path);
      if (await HubData._sha256(c) !== f.sha256) throw new Error('GitHub backup checksum mismatch: ' + f.path);
      map[f.path] = c;
    }
    return { entry, map };
  },
  /** Valeur d'une collection reconstituée depuis ses fichiers (parties dans l'ordre). */
  _valueOf(entry, map) {
    const parts = Object.entries(map || {}).map(([p, c]) => ({ n: /\.part(\d+)\.json$/.test(p) ? +RegExp.$1 : 1, c })).sort((a, b) => a.n - b.n);
    if (!parts.length) return entry.type === 'array' ? [] : null;
    if (entry.type === 'array') return parts.flatMap(x => { const v = JSON.parse(x.c); return Array.isArray(v) ? v : []; });
    if (entry.type === 'value') { try { return JSON.parse(parts[0].c); } catch { return parts[0].c; } }
    return JSON.parse(parts[0].c);
  },
  _entry(key) { const e = HubData.LIST.find(x => x.key === key); if (!e) throw new Error('Donnée inconnue : ' + key); return e; },
  _idOf(x) { return x && typeof x === 'object' && !Array.isArray(x) ? (x.id ?? x.token ?? x.key ?? x.url ?? null) : null; },
  _isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); },

  /**
   * Fusion sans base commune (3.31.7) — RIEN n'est effacé en silence :
   *  · présent d'un seul côté → gardé (ajout d'un côté ou suppression de l'autre :
   *    impossible à distinguer sans version commune, donc on ne supprime jamais) ;
   *  · identique des deux côtés → gardé ;
   *  · élément de liste (même identifiant) modifié des deux côtés → conflit sur l'élément
   *    ENTIER (jamais un mélange champ par champ d'une facture) ;
   *  · réglage simple différent → conflit sur ce réglage.
   */
  merge(local, remote) {
    const st = { onlyHere: 0, onlyThere: 0, conflicts: [] };
    const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const none = v => v === undefined || v === null;
    const walk = (a, b, path) => {
      if (eq(a, b)) return a;
      if (none(a)) { st.onlyThere++; return b; }
      if (none(b)) { st.onlyHere++; return a; }
      if (Array.isArray(a) && Array.isArray(b) && [...a, ...b].every(x => this._idOf(x) != null)) {
        const R = new Map(b.map(x => [String(this._idOf(x)), x])), seen = new Set(), out = [];
        for (const x of a) {
          const id = String(this._idOf(x)); seen.add(id);
          if (!R.has(id)) { st.onlyHere++; out.push(x); }
          else if (eq(x, R.get(id))) out.push(x);
          else { st.conflicts.push({ path: [...path, id], here: x, there: R.get(id), kind: 'item' }); out.push(x); }
        }
        for (const x of b) { const id = String(this._idOf(x)); if (!seen.has(id)) { st.onlyThere++; out.push(x); } }
        return out;
      }
      if (this._isObj(a) && this._isObj(b)) {
        const out = {};
        for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { const v = walk(a[k], b[k], [...path, k]); if (v !== undefined) out[k] = v; }
        return out;
      }
      st.conflicts.push({ path, here: a, there: b, kind: 'value' });
      return a;
    };
    const value = walk(local, remote, []);
    return { value: value === undefined ? null : JSON.parse(JSON.stringify(value)), ...st };
  },
  _setAt(root, path, val) {
    if (!path.length) return val;
    const step = (node, seg) => (Array.isArray(node) ? node.findIndex(x => String(this._idOf(x)) === seg) : seg);
    let node = root;
    for (let i = 0; i < path.length - 1; i++) node = node[step(node, path[i])];
    node[step(node, path[path.length - 1])] = val;
    return root;
  },
  /** Plan d'une donnée : 'local' | 'remote' | { mode: 'merge', choices: { <n° de conflit>: 'here' | 'there' } }. */
  _planValue(local, remote, plan) {
    const p = typeof plan === 'string' ? { mode: plan } : (plan || {});
    if (p.mode === 'local') return local;
    if (p.mode === 'remote') return remote;
    if (p.mode !== 'merge') throw new Error('Choisis une version pour chaque donnée');
    const m = this.merge(local, remote);
    let value = m.value;
    m.conflicts.forEach((c, i) => {
      const ch = p.choices && p.choices[i];
      if (ch !== 'here' && ch !== 'there') throw new Error('Choisis une version pour chaque élément modifié des deux côtés');
      if (ch === 'there') value = this._setAt(value, c.path, JSON.parse(JSON.stringify(c.there)));
    });
    return value;
  },
  _serialize(entry, v) { return entry.type === 'value' ? String(v ?? '') : JSON.stringify(v); },
  _journal() { try { return JSON.parse(localStorage.getItem(this.RESOLVE_KEY) || 'null'); } catch { return null; } },
  _lock() {
    const now = Date.now();
    if (Number(localStorage.getItem(this.LOCK_KEY) || 0) > now) return false;
    try { localStorage.setItem(this.LOCK_KEY, String(now + 120000)); } catch {}
    return true;
  },
  _unlock() { try { localStorage.removeItem(this.LOCK_KEY); } catch {} },

  /** Résumé lisible d'une donnée en conflit (comptes + fusion proposée). */
  diffSummary(entry, local, remote) {
    const short = v => { let t = v === undefined || v === null || v === '' ? '—' : typeof v === 'string' ? v : JSON.stringify(v); t = String(t); return /^data:/.test(t) ? '(image)' : t.length > 60 ? t.slice(0, 57) + '…' : t; };
    const m = this.merge(local, remote);
    const lines = [];
    if (entry.type === 'array') lines.push((Array.isArray(local) ? local.length : 0) + ' élément(s) sur cet appareil · ' + (Array.isArray(remote) ? remote.length : 0) + ' sur GitHub');
    if (m.onlyHere) lines.push(m.onlyHere + ' seulement sur cet appareil');
    if (m.onlyThere) lines.push(m.onlyThere + ' seulement sur GitHub');
    if (m.conflicts.length) lines.push(m.conflicts.length + ' modifié(s) des deux côtés');
    const keys = m.conflicts.filter(c => c.kind === 'value' && c.path.length === 1).slice(0, 8)
      .map(c => ({ k: c.path[0], label: this.KEY_LABELS[c.path[0]] || '', here: short(c.here), there: short(c.there) }));
    return { lines: entry.type === 'array' ? lines : lines.filter(l => !/seulement|modifié/.test(l) || !keys.length), keys, more: 0, merge: m };
  },
  /** Nom court d'un élément ou d'un réglage en conflit, pour l'écran de choix. */
  conflictLabel(c) {
    if (c.kind === 'item') { const x = c.here || c.there || {}; return String(x.number || x.name || x.title || x.label || x.client || x.siteName || c.path[c.path.length - 1]); }
    const last = c.path[c.path.length - 1];
    return c.path.length ? (this.KEY_LABELS[last] || c.path.join(' › ')) : 'Valeur';
  },
  /** Champs qui diffèrent entre les deux versions d'un élément (pour expliquer le choix). */
  conflictFields(c) {
    const short = v => { let t = v === undefined || v === null || v === '' ? '—' : typeof v === 'string' ? v : JSON.stringify(v); t = String(t); return /^data:/.test(t) ? '(image)' : t.length > 40 ? t.slice(0, 37) + '…' : t; };
    if (!this._isObj(c.here) || !this._isObj(c.there)) return [{ k: '', here: short(c.here), there: short(c.there) }];
    return [...new Set([...Object.keys(c.here), ...Object.keys(c.there)])].filter(k => JSON.stringify(c.here[k]) !== JSON.stringify(c.there[k]))
      .slice(0, 4).map(k => ({ k, here: short(c.here[k]), there: short(c.there[k]) }));
  },

  /**
   * Résolution en transaction (3.31.7) :
   *  1. lecture des deux côtés, calcul du résultat — rien n'est écrit ;
   *  2. journal (versions d'origine des DEUX côtés + résultat) écrit AVANT toute modification ;
   *     pas de place pour lui (stockage plein) → arrêt, rien n'est modifié ;
   *  3. application ici, entièrement annulée si une écriture échoue ;
   *  4. envoi sur GitHub, puis vérification des empreintes distantes. Tant que ce n'est pas
   *     vérifié : état « resolving », sauvegarde automatique bloquée, journal conservé, reprise
   *     automatique (lancement suivant, essai suivant) sans doublon.
   */
  resolve(plan) {
    if (this._resolving) return Promise.reject(new Error('Une résolution est déjà en cours'));
    this._resolving = this._resolve(plan).finally(() => { this._resolving = null; });
    return this._resolving;
  },
  async _resolve(plan) {
    const owner = Auth.user()?.login, st = this.blocked(owner);
    if (!st || st.reason !== 'conflict') return { nothing: true };
    if (this.pending) { try { await this.pending; } catch {} }
    const keys = st.conflicts || [];
    if (!keys.length) return { nothing: true };
    const originals = {}, result = {};
    for (const k of keys) {
      if (!plan || !plan[k]) throw new Error('Choisis une version pour chaque donnée');
      const entry = this._entry(k), { map } = await this._remoteGroup(k);
      const local = HubData.read(entry), remote = this._valueOf(entry, map);
      result[k] = this._serialize(entry, this._planValue(local, remote, plan[k]));
      originals[k] = { local: localStorage.getItem(entry.ls), remote: map };
    }
    const journal = { owner: String(owner || '').toLowerCase(), at: Date.now(), keys, originals, result };
    try { localStorage.setItem(this.RESOLVE_KEY, JSON.stringify(journal)); }
    catch { throw new Error('Stockage plein : libère de la place, rien n’a été modifié'); }
    this._block(owner, 'resolving', keys);
    try { this._applyResult(journal); }
    catch { this._rollback(journal); throw new Error('Stockage plein pendant l’application : tout a été remis comme avant'); }
    try { window.reloadAllData && reloadAllData(); } catch {}
    return this._finish(journal);
  },
  _applyResult(journal) { for (const k of journal.keys) localStorage.setItem(this._entry(k).ls, journal.result[k]); },
  /** Annule une résolution non terminée : versions d'origine de cet appareil remises, conflit de nouveau visible. */
  _rollback(journal) {
    for (const k of journal.keys) {
      const ls = this._entry(k).ls, v = journal.originals[k].local;
      try { if (v === null || v === undefined) localStorage.removeItem(ls); else localStorage.setItem(ls, v); } catch {}
    }
    localStorage.removeItem(this.RESOLVE_KEY);
    this._block(journal.owner, 'conflict', journal.keys);
    try { window.reloadAllData && reloadAllData(); } catch {}
  },
  /** « Annuler et revenir à mes versions » (résolution appliquée ici mais pas encore envoyée). */
  cancelResolution() {
    const j = this._journal();
    if (!j || this._resolving) return false;
    this._rollback(j); this.paintState();
    return true;
  },
  /** Envoi + vérification. Idempotent : relancé autant de fois que nécessaire, jamais de doublon. */
  async _finish(journal) {
    if (!this._lock()) return { pending: true, reason: 'busy' };   // un autre onglet s'en occupe
    try {
      // Fermé pendant l'application ? le résultat est réécrit à l'identique.
      if (journal.keys.some(k => localStorage.getItem(this._entry(k).ls) !== journal.result[k])) this._applyResult(journal);
      const backup = typeof autoBackup === 'function' ? await autoBackup({ force: true, resolution: true }) : null;
      if (!backup || backup.blocked) { this.paintState(); return { pending: true, reason: backup ? (backup.reason || 'blocked') : 'network', backup }; }
      if (!(await this._verifyRemote(journal.keys))) { this.paintState(); return { pending: true, reason: 'verify', backup }; }
      try { localStorage.setItem(this.LAST_KEY, JSON.stringify({ at: Date.now(), keys: journal.keys, originals: journal.originals })); } catch {}
      localStorage.removeItem(this.RESOLVE_KEY);
      this._unblock(); this._hold = new Set(); this._done = true;
      try { this.record(await HubData.buildFiles(), false); } catch {}
      this.paintState();
      return { done: true, backup };
    } finally { this._unlock(); }
  },
  /** GitHub contient-il exactement la version de cet appareil pour ces données ? */
  async _verifyRemote(keys) {
    try {
      const token = Auth.token(), owner = Auth.user().login, repo = owner.toLowerCase() + REPO_DATA_SUFFIX;
      const manifest = JSON.parse(await this._remoteFile(token, owner, repo, 'data/manifest.json'));
      const local = await HubData.buildFiles();
      const sig = (list, e) => list.filter(f => f && this._entryOfPath(f.path) === e).map(f => f.path + '=' + f.sha256).sort().join('|');
      return keys.every(k => { const e = this._entry(k); return sig(local, e) === sig(manifest.files || [], e); });
    } catch { return false; }
  },
  /** Reprise d'une résolution interrompue (lancement suivant, bouton « Réessayer »). Une seule à la fois. */
  resume() {
    const j = this._journal(), owner = typeof Auth !== 'undefined' && Auth.ok() ? String(Auth.user()?.login || '').toLowerCase() : '';
    if (!j || j.owner !== owner) return Promise.resolve({ nothing: true });
    if (this._resolving) return this._resolving;
    this._resolving = this._finish(j).catch(e => ({ pending: true, reason: String(e && e.message || e) })).finally(() => { this._resolving = null; });
    return this._resolving;
  },
  /** Les deux versions d'origine (résolution en cours ou dernière terminée, sinon le conflit actuel) dans un fichier JSON. */
  async exportVersions() {
    let src = this._journal();
    if (!src) { try { src = JSON.parse(localStorage.getItem(this.LAST_KEY) || 'null'); } catch {} }
    const st = typeof Auth !== 'undefined' && Auth.ok() ? this.blocked(Auth.user()?.login) : null;
    if (st && st.reason === 'conflict') {   // conflit pas encore résolu : les versions actuelles des deux côtés
      src = { at: Date.now(), keys: st.conflicts, originals: {} };
      for (const k of st.conflicts) src.originals[k] = { local: localStorage.getItem(this._entry(k).ls), remote: (await this._remoteGroup(k)).map };
    }
    if (!src) return false;
    const out = { app: 'souanpt-hub', exportedAt: new Date().toISOString(), versionsOf: new Date(src.at).toISOString(), data: {} };
    for (const k of src.keys) {
      const e = this._entry(k), raw = src.originals[k].local;
      let here = raw; try { here = raw === null ? null : JSON.parse(raw); } catch {}
      out.data[k] = { label: this.label(k), thisDevice: here, github: this._valueOf(e, src.originals[k].remote) };
    }
    const blob = new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'souanpt-versions-' + new Date().toISOString().slice(0, 10) + '.json';
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    return true;
  },
  /** Bandeau permanent dans Paramètres › Intégrations › Sauvegarde. */
  paintState() {
    if (typeof document === 'undefined') return;
    const box = document.getElementById('int-sync-state'); if (!box) return;
    let st = null; try { st = typeof Auth !== 'undefined' && Auth.ok() ? this.blocked(Auth.user()?.login) : null; } catch {}
    if (!st || (st.reason !== 'conflict' && st.reason !== 'resolving')) { box.hidden = true; box.innerHTML = ''; return; }
    const names = (st.conflicts || []).map(k => this.label(k)).join(', ').replace(/[<>&]/g, '');
    box.hidden = false;
    box.innerHTML = st.reason === 'resolving'
      ? '<span>⏳ Ton choix est appliqué ici (<b>' + names + '</b>) mais pas encore confirmé sur GitHub. Tes deux versions d’origine sont gardées.</span><span class="sync-ba"><button type="button" class="btn btn-accent" onclick="HubSync.retry()">Réessayer l’envoi</button><button type="button" class="btn btn-ghost" onclick="HubSync.openResolver()">Détails</button></span>'
      : '<span>⚠ Sauvegarde en pause : <b>' + names + '</b> a changé sur 2 appareils.</span><button type="button" class="btn btn-accent" onclick="HubSync.openResolver()">Choisir la version</button>';
  },
  async retry() {
    const say = (m, c, ms) => { try { window.showToast && showToast(m, c, ms); } catch {} };
    say('⟳ Envoi de ta résolution sur GitHub…', '#666', 1500);
    const r = await this.resume();
    if (r && r.done) say('✓ Conflit résolu : sauvegarde vérifiée sur GitHub', 'var(--green)', 3500);
    else if (r && r.reason === 'busy') say('Un autre onglet envoie déjà ta résolution', '#e4b24a', 3500);
    else say('Toujours en attente (GitHub injoignable ou refus). Tes deux versions restent gardées.', '#e4b24a', 5000);
    return r;
  },
  /** Fenêtre : choix de version, ou suivi d'une résolution en attente d'envoi. */
  async openResolver() {
    const say = (m, c, ms) => { try { window.showToast && showToast(m, c, ms); } catch {} };
    const owner = typeof Auth !== 'undefined' && Auth.ok() ? Auth.user()?.login : null, st = owner ? this.blocked(owner) : null;
    if (!st) return say('✓ La sauvegarde n’est pas en pause', 'var(--green)', 2500);
    if (st.reason !== 'conflict' && st.reason !== 'resolving') return say(st.reason === 'legacy' ? 'Ancienne sauvegarde : utilise « Restaurer la sauvegarde complète »' : 'Lecture GitHub incomplète : réessaie avec « Récupérer depuis GitHub »', '#e4b24a', 5000);
    const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    document.getElementById('sync-modal')?.remove();
    const m = document.createElement('div');
    m.id = 'sync-modal'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true'); m.setAttribute('aria-labelledby', 'sync-title');
    const close = () => m.remove();
    m.addEventListener('click', e => { if (e.target === m || e.target.closest('[data-x]')) close(); });
    m.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
    const names = (st.conflicts || []).map(k => esc(this.label(k))).join(', ');
    if (st.reason === 'resolving') {
      m.innerHTML = '<div class="sync-card"><div class="sync-h"><b id="sync-title">Résolution en attente d’envoi</b><button type="button" class="btn btn-ghost" data-x aria-label="Fermer">✕</button></div>' +
        '<p class="sync-p">Ton choix pour <b>' + names + '</b> est appliqué sur cet appareil, mais GitHub ne l’a pas encore confirmé. La sauvegarde automatique reste en pause et <b>tes deux versions d’origine sont gardées</b> jusqu’à la confirmation.</p>' +
        '<div class="sync-f"><button type="button" class="btn btn-ghost" data-exp>Exporter les deux versions</button><button type="button" class="btn btn-ghost" data-cancel>Annuler et revenir à mes versions</button><button type="button" class="btn btn-accent" data-retry>Réessayer l’envoi</button></div></div>';
      document.body.appendChild(m);
      m.querySelector('[data-exp]').onclick = () => this.exportVersions().catch(e => say('✗ ' + (e.message || e), '#c0392b', 4000));
      m.querySelector('[data-cancel]').onclick = () => { if (this.cancelResolution()) { close(); say('Résolution annulée : tes versions d’origine sont revenues, le conflit est de nouveau à trancher', '#e4b24a', 5000); } };
      m.querySelector('[data-retry]').onclick = async () => { const r = await this.retry(); if (r && r.done) close(); };
      return;
    }
    m.innerHTML = '<div class="sync-card"><div class="sync-h"><b id="sync-title">Sauvegarde en pause</b><button type="button" class="btn btn-ghost" data-x aria-label="Fermer">✕</button></div>' +
      '<p class="sync-p">Ces données ont changé <b>sur cet appareil et sur un autre</b> depuis la dernière synchronisation. Rien n’a été écrasé. Pour chacune, choisis comment les réunir.</p>' +
      '<div id="sync-list"><p class="sync-p">Lecture de ta sauvegarde GitHub…</p></div>' +
      '<div class="sync-f"><button type="button" class="btn btn-ghost" data-exp>Exporter les deux versions</button><button type="button" class="btn btn-ghost" data-x>Plus tard</button><button type="button" class="btn btn-accent" id="sync-ok" disabled>Appliquer et sauvegarder</button></div></div>';
    document.body.appendChild(m);
    m.querySelector('[data-exp]').onclick = () => this.exportVersions().catch(e => say('✗ ' + (e.message || e), '#c0392b', 4000));
    const keys = st.conflicts || [], list = m.querySelector('#sync-list'), ok = m.querySelector('#sync-ok');
    const rows = [];
    for (const k of keys) {
      try {
        const { entry, map } = await this._remoteGroup(k), local = HubData.read(entry), remote = this._valueOf(entry, map);
        rows.push({ k, entry, d: this.diffSummary(entry, local, remote) });
      } catch (e) { rows.push({ k, err: e && e.message || String(e) }); }
    }
    if (!m.isConnected) return;
    const n = (x, one, many) => x + ' ' + (x > 1 ? many : one);
    list.innerHTML = rows.map((r, ri) => {
      if (r.err) return '<fieldset class="sync-i"><legend>' + esc(this.label(r.k)) + '</legend><p class="sync-err" title="' + esc(r.err) + '">GitHub ne répond pas pour l’instant : réessaie dans un moment (rien n’a été modifié).</p></fieldset>';
      const mg = r.d.merge, arr = r.entry.type === 'array', c = mg.conflicts.length;
      const head = (r.d.lines.length ? '<ul class="sync-l">' + r.d.lines.map(l => '<li>' + esc(l) + '</li>').join('') + '</ul>' : '');
      const modes = '<div class="sync-modes">' +
        '<label><input type="radio" name="sm-' + ri + '" value="merge" checked><span><b>Réunir les deux</b> (conseillé) — rien n’est effacé : ' + (mg.onlyHere + mg.onlyThere ? 'ce qui n’existe que d’un côté est gardé (un élément supprimé sur un seul appareil revient)' : 'les deux versions sont rapprochées') + (c ? ' ; tu choisis ci-dessous pour ' + n(c, 'élément modifié', 'éléments modifiés') + ' des deux côtés.' : '.') + '</span></label>' +
        '<label><input type="radio" name="sm-' + ri + '" value="local"><span><b>Garder tout cet appareil</b> — remplace la version de GitHub' + (mg.onlyThere ? ' : <em>' + n(mg.onlyThere, (arr ? 'élément' : 'réglage') + ' qui n’existe que sur GitHub sera perdu', (arr ? 'éléments' : 'réglages') + ' qui n’existent que sur GitHub seront perdus') + '</em>' : '') + (c ? (mg.onlyThere ? ', ' : ' : ') + n(c, 'modification de GitHub ignorée', 'modifications de GitHub ignorées') : '') + '.</span></label>' +
        '<label><input type="radio" name="sm-' + ri + '" value="remote"><span><b>Prendre tout GitHub</b> — remplace cet appareil' + (mg.onlyHere ? ' : <em>' + n(mg.onlyHere, (arr ? 'élément' : 'réglage') + ' qui n’existe qu’ici sera perdu', (arr ? 'éléments' : 'réglages') + ' qui n’existent qu’ici seront perdus') + '</em>' : '') + (c ? (mg.onlyHere ? ', ' : ' : ') + n(c, 'modification d’ici ignorée', 'modifications d’ici ignorées') : '') + '.</span></label></div>';
      const items = c ? '<div class="sync-items" data-items="' + ri + '"><div class="sync-bulk"><span>Éléments modifiés des deux côtés</span><button type="button" class="btn btn-ghost" data-all="here">Tout : cet appareil</button><button type="button" class="btn btn-ghost" data-all="there">Tout : GitHub</button></div>' +
        mg.conflicts.map((cf, ci) => '<div class="sync-it"><div class="sync-it-h">' + esc(this.conflictLabel(cf)) + '</div>' +
          '<div class="sync-it-f">' + this.conflictFields(cf).map(f => '<span>' + (f.k ? '<i>' + esc(this.KEY_LABELS[f.k] || f.k) + '</i> ' : '') + esc(f.here) + ' <b>ici</b> · ' + esc(f.there) + ' <b>GitHub</b></span>').join('') + '</div>' +
          '<div class="sync-c"><label><input type="radio" name="sc-' + ri + '-' + ci + '" value="here"> Cet appareil</label><label><input type="radio" name="sc-' + ri + '-' + ci + '" value="there"> GitHub</label></div></div>').join('') + '</div>' : '';
      return '<fieldset class="sync-i" data-row="' + ri + '"><legend>' + esc(this.label(r.k)) + '</legend>' + head + modes + items + '</fieldset>';
    }).join('');
    const planOf = () => {
      const plan = {};
      rows.forEach((r, ri) => {
        if (r.err) return;
        const mode = (m.querySelector('input[name="sm-' + ri + '"]:checked') || {}).value;
        if (mode !== 'merge') { plan[r.k] = mode; return; }
        const choices = {};
        r.d.merge.conflicts.forEach((cf, ci) => { const v = (m.querySelector('input[name="sc-' + ri + '-' + ci + '"]:checked') || {}).value; if (v) choices[ci] = v; });
        plan[r.k] = { mode: 'merge', choices };
      });
      return plan;
    };
    const complete = () => rows.every((r, ri) => {
      if (r.err) return false;
      const p = planOf()[r.k];
      if (!p) return false;
      if (typeof p === 'string') return true;
      return r.d.merge.conflicts.every((cf, ci) => p.choices[ci]);
    });
    const refresh = () => {
      rows.forEach((r, ri) => { const box = m.querySelector('[data-items="' + ri + '"]'); if (box) box.hidden = (m.querySelector('input[name="sm-' + ri + '"]:checked') || {}).value !== 'merge'; });
      ok.disabled = !complete();
    };
    list.addEventListener('change', refresh);
    list.addEventListener('click', e => {
      const b = e.target.closest('[data-all]'); if (!b) return;
      b.closest('.sync-items').querySelectorAll('input[value="' + b.dataset.all + '"]').forEach(i => { i.checked = true; });
      refresh();
    });
    refresh();
    ok.onclick = async () => {
      ok.disabled = true; ok.textContent = 'Application…';
      try {
        const r = await this.resolve(planOf());
        close();
        if (r.done) say('✓ Conflit résolu : sauvegarde vérifiée sur GitHub', 'var(--green)', 3500);
        else if (r.pending) say('Appliqué ici. Envoi sur GitHub en attente : tes deux versions restent gardées (Paramètres › Intégrations).', '#e4b24a', 7000, () => this.openResolver());
      } catch (e) { ok.disabled = false; ok.textContent = 'Appliquer et sauvegarder'; say('✗ ' + (e && e.message || e), '#c0392b', 5000); }
    };
  },

  async _remoteFile(token, owner, repo, path) {
    const file = await GH.api(token, `/repos/${owner}/${repo}/contents/${path}`);
    if (typeof file?.content !== 'string') throw new Error('GitHub file has no content: ' + path);
    return GH.b64dec(file.content);
  },

  /* ─────────── baseline (accord local ↔ distant) ─────────── */
  hashes() {
    try { return JSON.parse(localStorage.getItem(this.KEY) || '{}') || {}; }
    catch { return {}; }
  },
  /**
   * @param {Array} files        fichiers locaux (HubData.buildFiles())
   * @param {boolean} [keepHeld] true = ne PAS bouger la baseline des fichiers
   *   sans accord (conflit, ou « seul le local a bougé » — la poussée n'a pas
   *   encore eu lieu, on ne peut pas dire qu'on est d'accord). false (défaut,
   *   appelé par autoBackup après une poussée/skip) = accord rétabli partout.
   */
  record(files, keepHeld) {
    if (!keepHeld) this._hold = new Set();
    try {
      const h = this.hashes();
      const keep = new Set(files.map(f => f.path));
      Object.keys(h).forEach(p => { if (!keep.has(p)) delete h[p]; });
      files.forEach(f => {
        if (keepHeld && this._hold.has(f.path)) return;
        h[f.path] = f.sha256;
      });
      localStorage.setItem(this.KEY, JSON.stringify(h));
    } catch (e) { console.warn('[sync] baseline', e); }
  },

  /* ─────────── indexation fichier → collection ─────────── */
  _entryOfPath(path) {
    if (!path || !path.startsWith(HubData.PATH)) return null;
    const name = path.slice(HubData.PATH.length).replace(/\.part\d+\.json$/, '.json');
    return HubData.LIST.find(e => e.file === name) || null;
  },
  /** empreinte d'un ensemble de fichiers d'une collection (ordre indifférent) */
  _sig(list) {
    if (!list || !list.length) return null;
    return list.map(f => f.sha256).sort().join('|');
  },
  /** dernière baseline connue pour ces fichiers — undefined = jamais synchronisé */
  _lastSig(list, last) {
    if (!list || !list.length) return null;
    const parts = [];
    for (const f of list) {
      if (!last[f.path]) return undefined;
      parts.push(last[f.path]);
    }
    return parts.sort().join('|');
  },

  /* ─────────── tirage ─────────── */
  /** @returns {Promise<{pulled?:string[],conflicts?:string[],none?:boolean,skipped?:string}>} */
  async run() {
    const token = Auth.token(); const user = Auth.user();
    if (!Auth.ok() || !user) return { skipped: 'auth' };
    const owner = user.login;
    const repo  = owner.toLowerCase() + REPO_DATA_SUFFIX;

    let manifestRaw;
    try { manifestRaw = await this._remoteFile(token, owner, repo, 'data/manifest.json'); }
    catch (error) {
      if (error.status !== 404) throw error;
      // Un ancien backup.json ne doit jamais être remplacé par un dépôt vide.
      try {
        await this._remoteFile(token, owner, repo, 'backup.json');
        this._block(owner, 'legacy');
        return { legacy: true };
      } catch (legacyError) {
        if (legacyError.status !== 404) throw legacyError;
      }
      this._unblock();
      return { none: true };
    }
    let manifest;
    try { manifest = JSON.parse(manifestRaw); } catch { throw new Error('Invalid GitHub backup manifest'); }
    if (manifest?.hub !== 'souanpt-hub' || !Array.isArray(manifest.files)) {
      throw new Error('Invalid GitHub backup manifest');
    }

    const localFiles = await HubData.buildFiles();
    const last = this.hashes();

    // Regroupement des deux côtés par collection
    const byEntry = files => {
      const m = new Map();
      (files || []).forEach(f => {
        const e = this._entryOfPath(f.path);
        if (!e) return;
        if (!m.has(e)) m.set(e, []);
        m.get(e).push(f);
      });
      return m;
    };
    const remoteFiles = manifest.files;
    const seen = new Set();
    for (const f of remoteFiles) {
      if (!f || !this._entryOfPath(f.path) || !/^[a-f0-9]{64}$/i.test(f.sha256 || '') || seen.has(f.path)) {
        throw new Error('Invalid GitHub backup file list');
      }
      seen.add(f.path);
    }
    const L = byEntry(localFiles);
    const R = byEntry(remoteFiles);

    const pull = [], conflicts = [], hold = new Set();
    // `hold` = chemins SANS accord : leur baseline ne doit surtout pas bouger.
    const addHold = e => (L.get(e) || []).forEach(f => hold.add(f.path));
    const keys = new Set([...L.keys(), ...R.keys()]);
    for (const e of keys) {
      const localGroup = L.get(e) || [];
      const remoteSig = this._sig(R.get(e));
      const localSig  = this._sig(localGroup);

      if (!remoteSig) { addHold(e); continue; }                 // jamais sauvegardé → pas d'accord
      if (localSig && localSig === remoteSig) continue;          // déjà d'accord → baseline à jour

      const lastSig = this._lastSig(localGroup, last);
      if (lastSig === null)      { pull.push(e); continue; }     // local vide → GitHub gagne
      if (lastSig === undefined) {
        const value = HubData.read(e);
        if (value === null || (Array.isArray(value) && !value.length)) pull.push(e);
        else { conflicts.push(e); addHold(e); }
        continue;
      }
      if (lastSig === localSig)  { pull.push(e); continue; }     // seul GitHub a bougé → tiré = accord
      if (lastSig === remoteSig) { addHold(e); continue; }       // seul le local : la poussée tranchera
      conflicts.push(e); addHold(e);                             // les 2 ont bougé
    }

    const conflictKeys = conflicts.map(e => e.key);

    /* Rien à tirer : on n'écrit une baseline que pour ce qui EST d'accord,
       sinon un « seul le local a bougé » non poussé serait pris pour un
       accord, et la session suivante écraserait les données locales. */
    if (!pull.length) {
      this._hold = hold;
      this.record(localFiles, true);
      if (conflictKeys.length) this._block(owner, 'conflict', conflictKeys);
      else this._unblock();
      localStorage.setItem('souanpt_last_pull', Date.now().toString());
      return { pulled: [], conflicts: conflictKeys };
    }

    // Tirage séquentiel (Accept: raw) : une cascade de requêtes parallèles
    // se prend le rate-limit GitHub (5 000 requêtes/heure) dans la figure.
    const map = {};
    for (const e of pull) {
      for (const f of (R.get(e) || [])) {
        const c = await this._remoteFile(token, owner, repo, f.path);
        if (await HubData._sha256(c) !== f.sha256) throw new Error('GitHub backup checksum mismatch: ' + f.path);
        const parsed = JSON.parse(c);
        if (e.type === 'array' && !Array.isArray(parsed)) throw new Error('Invalid GitHub backup collection: ' + f.path);
        map[f.path] = c;
      }
    }
    const restored = HubData.applyFiles(map);
    if (restored.length !== pull.length) throw new Error('GitHub backup restoration was incomplete');

    // Nouvelle baseline = ce qui vient d'être écrit (accord rétabli), sauf les
    // chemins en `hold` (conflit / à pousser) qui gardent leur ancienne baseline.
    // Un tirage PARTIEL (un fichier en rate-limit) n'est pas non plus un accord.
    let expected = 0;
    pull.forEach(e => { expected += (R.get(e) || []).length; });
    this._hold = hold;
    if (restored.length && Object.keys(map).length >= expected) {
      this.record(await HubData.buildFiles(), true);
    }
    if (conflictKeys.length) this._block(owner, 'conflict', conflictKeys);
    else this._unblock();
    localStorage.setItem('souanpt_last_pull', Date.now().toString());
    return { pulled: restored, conflicts: conflictKeys };
  },

  /**
   * Point d'entrée unique, inévitable (appels multiples = 1 seul tirage).
   * @param {{force?:boolean}} [opts] force = tirer même si déjà fait cette session
   */
  boot(opts) {
    if (typeof Auth === 'undefined' || !Auth.ok()) return Promise.resolve({ skipped: 'auth' });
    const owner = Auth.user()?.login;
    if (this._owner !== owner) { this._owner = owner; this._done = false; }
    const held = this.blocked(owner);
    if (held && held.reason === 'resolving') {
      return this.resume().then(r => {
        if (r && r.done) return { resolved: true, pulled: [], conflicts: [] };
        try { window.showToast && showToast('⏳ Résolution pas encore confirmée sur GitHub : tes deux versions restent gardées. Touche ici pour voir.', '#e4b24a', 8000, () => this.openResolver()); } catch {}
        this.paintState();
        return { skipped: 'resolving', pending: true };
      });
    }
    if (this.pending) return this.pending;
    if (this._done && !(opts && opts.force)) return Promise.resolve({ skipped: 'done' });

    this.pending = this.run()
      .then(res => {
        this._done = true;
        const toast = (m, c, ms) => { try { window.showToast && showToast(m, c, ms); } catch {} };
        if (res && res.pulled && res.pulled.length) {
          try { window.reloadAllData && reloadAllData(); } catch {}
          toast('☁ ' + res.pulled.length + ' collection(s) récupérée(s) depuis ton GitHub privé',
                'var(--green)', 3500);
        }
        if (res && res.conflicts && res.conflicts.length) {
          // 3.31.5 : message court, en clair, et qui ouvre le choix de version.
          try { window.showToast && showToast('⚠ Sauvegarde en pause : ' + res.conflicts.map(k => this.label(k)).join(', ') +
                ' a changé sur 2 appareils. Touche ici pour choisir la version à garder.', '#e4b24a', 10000, () => this.openResolver()); } catch {}
        }
        this.paintState();
        if (res?.legacy) toast('⚠ Ancienne sauvegarde détectée : sauvegarde automatique arrêtée avant restauration', '#e4b24a', 8000);
        return res;
      })
      .catch(e => {
        console.warn('[sync]', e);
        this._block(owner, 'read');
        this._done = false;
        return { error: String(e && e.message || e) };
      })
      .finally(() => { this.pending = null; });
    return this.pending;
  },
};

window.HubSync = HubSync;
