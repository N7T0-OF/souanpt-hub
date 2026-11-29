/* ══════════════════════════════════════════════════════════════
   CHARGEMENT À LA DEMANDE (v3.31) — les modules d'une seule page ne sont
   plus lus au démarrage : ils arrivent quand on ouvre leur page.
     HubLazy.need('jobs') → Promise (une seule requête, même appelée 10 fois)
   Emploi est chargé en tâche de fond (moment calme) seulement s'il y a des
   candidatures suivies, pour que la pastille « à relancer » reste à jour.
   3.31.3 : Finances (59 Ko) et Outils (44 Ko) quittent aussi le démarrage ; ils
   arrivent à l'ouverture de leur page, sinon en tâche de fond quelques secondes
   après le chargement (dossier client, dépense, recherche les trouvent prêts).
   3.31.4 : Stockage (25 Ko) et la bibliothèque QR code (20 Ko) suivent le même
   chemin ; chaque QR (partage, Sankai Life, facture, connexion par QR) attend
   la bibliothèque avant de se dessiner.
══════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  // 3.31.7 : version de cette page (écrite au déploiement) — ses modules sont redemandés
  // avec elle, le service worker sert donc ceux de la même version, jamais d'une plus récente.
  const BUILD = (document.querySelector('meta[name="hub-build"]') || {}).content || '';
  const MAP = { jobs: 'js/jobs.js', clientImport: 'js/client-import.js', devicePair: 'js/device-pair.js', finance: 'js/finance.js', toolbox: 'js/toolbox.js', storageUi: 'js/storage-ui.js', qrcode: 'js/vendor/qrcode.min.js' };
  const pending = {};
  const Lazy = {
    MAP,
    need(name) {
      if (pending[name]) return pending[name];
      const src = MAP[name];
      if (!src) return Promise.reject(new Error('module inconnu : ' + name));
      pending[name] = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = BUILD ? src + '?build=' + encodeURIComponent(BUILD) : src; s.async = true;
        s.onload = () => resolve();
        s.onerror = () => { delete pending[name]; reject(new Error('chargement impossible : ' + src)); };
        document.head.appendChild(s);
      });
      return pending[name];
    },
    /** Exécute fn quand le navigateur est au calme (repli : délai simple). */
    idle(fn, timeout) {
      const run = () => { try { fn(); } catch {} };
      if ('requestIdleCallback' in window) requestIdleCallback(run, { timeout: timeout || 10000 }); else setTimeout(run, Math.min(timeout || 4000, 4000));
    },
  };
  window.HubLazy = Lazy;
  /* Points d'entrée stables (boutons, menus) : chargent le module puis l'ouvrent. */
  const needAll = names => [].concat(names).reduce((p, n) => p.then(() => Lazy.need(n)), Promise.resolve());
  const openWith = (names, run) => () => needAll(names).then(run).catch(() => { try { showToast('Module indisponible (réseau)', '#c0392b', 3000); } catch {} });
  Lazy.needAll = needAll;
  window.openClientImport = openWith('clientImport', () => window.ClientImport && ClientImport.open());
  window.openDevicePair = openWith(['qrcode', 'devicePair'], () => window.DevicePair && DevicePair.openPC());
  // Téléphone arrivé par le QR code (#pair=…) : le module est nécessaire tout de suite.
  try { if (/^#pair=/.test(location.hash)) needAll(['qrcode', 'devicePair']).catch(() => {}); } catch {}
  // Finances et Outils : préchargés au calme, après le premier affichage.
  setTimeout(() => Lazy.idle(() => { ['finance', 'toolbox', 'storageUi', 'qrcode'].forEach(n => Lazy.need(n).catch(() => {})); }, 6000), 2500);
  // Relances d'emploi : seulement si des candidatures existent.
  try {
    const j = JSON.parse(localStorage.getItem('hub_jobs') || '{}');
    if (j && Array.isArray(j.apps) && j.apps.length) setTimeout(() => Lazy.idle(() => Lazy.need('jobs').catch(() => {}), 8000), 3000);
  } catch {}
})();
