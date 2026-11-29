/* Service worker de souanpt.hub.
 *
 * 3.31.6 — l'application démarre depuis l'appareil : plus d'attente réseau à
 * l'ouverture du raccourci (l'écran de lancement du téléphone ne fait que passer).
 *
 * Ce qui est gardé sur l'appareil : UNIQUEMENT le code public de l'application,
 * le même pour tout le monde — app.html, les scripts, les icônes, le manifeste,
 * la page hors ligne — et les polices Google. Aucune donnée personnelle : les
 * données (clients, devis, factures…) vivent dans le stockage local du navigateur,
 * jamais dans ces fichiers. Jamais en cache : les relais (/api/), le portail client
 * (/c/, /u/), build-info.json, les autres sites (GitHub, Firebase…), tout ce qui
 * n'est pas une lecture (GET).
 *
 * VERSION et SHELL sont écrits au déploiement par scripts/prepare-deploy.mjs :
 * chaque fichier porte son empreinte, une nouvelle version ne retélécharge que
 * les fichiers modifiés. L'ancienne version continue de servir la page ouverte
 * (code cohérent) jusqu'à ce que la nouvelle prenne la main : au prochain
 * lancement, ou tout de suite si l'utilisateur touche « Nouvelle version prête ».
 * En local (valeurs non remplacées), rien n'est mis en cache, comme avant.
 *
 * 3.31.7 — jamais de mélange de versions : la version précédente est gardée tant
 * qu'une page ouverte peut encore en dépendre ; une page restée sur l'ancienne
 * version demande ses modules avec ?build=<sa version> et reçoit les siens.
 * Les polices sont gardées dès l'installation (disponibles hors connexion).
 */
const VERSION = '__SW_VERSION__';
const SHELL = /*__SW_SHELL__*/[];
const STATIC = ['offline.html', 'icons/icon-192.png', 'icons/icon.svg'];
const ARMED = !VERSION.startsWith('__') && SHELL.length > 0;
const CACHE = ARMED ? 'souanpt-shell-' + VERSION : 'souanpt-static-v1';
const FONTS = 'souanpt-fonts-v1';
const META = 'souanpt-meta';   // ordre des versions installées (la courante, puis la précédente)
const FONT_CSS = 'https://fonts.googleapis.com/css2?family=Syne:wght@400;600;700;800&family=DM+Mono:wght@300;400&display=swap';
const REV = new Map(SHELL);
const scopeURL = rel => new URL(rel, self.registration.scope).href;
const keyOf = (rel, rev) => scopeURL(rel + '?__rev=' + rev);

/** Copie servable d'une réponse redirigée (Cloudflare : app.html → /app). */
async function plain(res) {
  if (!res.redirected) return res;
  return new Response(await res.blob(), { status: res.status, statusText: res.statusText, headers: res.headers });
}

async function precache(cache) {
  // Fichiers inchangés : recopiés depuis la version précédente (même empreinte), sans réseau.
  const olds = [];
  for (const name of await caches.keys()) if (name.startsWith('souanpt-shell-') && name !== CACHE) olds.push(await caches.open(name));
  const queue = SHELL.slice();
  const worker = async () => {
    for (let item = queue.shift(); item; item = queue.shift()) {
      const [rel, rev] = item, key = keyOf(rel, rev);
      let res = null;
      for (const old of olds) { res = await old.match(key); if (res) break; }
      if (!res) {
        const net = await fetch(new Request(scopeURL(rel), { cache: 'reload', credentials: 'same-origin' }));
        if (!net.ok) throw new Error('precache ' + rel + ' ' + net.status);   // version incomplète → l'ancienne reste en place
        res = await plain(net);
      }
      await cache.put(key, res);
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
}

/** Polices Google gardées dès l'installation (au mieux : sans réseau, l'installation n'échoue pas pour elles). */
async function precacheFonts() {
  try {
    const cache = await caches.open(FONTS);
    if (await cache.match(FONT_CSS)) return;
    const css = await fetch(FONT_CSS);
    if (!css.ok) return;
    const text = await css.clone().text();
    await cache.put(FONT_CSS, css);
    for (const [, u] of text.matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/g)) {
      try { if (!(await cache.match(u))) { const r = await fetch(u); if (r.ok) await cache.put(u, r); } } catch {}
    }
  } catch {}
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(STATIC);
    if (ARMED) { await precache(cache); await precacheFonts(); }
    else await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    // Versions gardées : celle-ci et la précédente (une page encore ouverte sur l'ancienne
    // version continue de recevoir SES fichiers). Les plus anciennes sont supprimées.
    const meta = await caches.open(META);
    let order = [];
    try { order = await (await meta.match('versions')).json(); } catch {}
    order = [CACHE, ...(Array.isArray(order) ? order : []).filter(n => n !== CACHE)].slice(0, 2);
    await meta.put('versions', new Response(JSON.stringify(order), { headers: { 'content-type': 'application/json' } }));
    const keep = new Set([...order, FONTS, META]);
    for (const k of await caches.keys()) if (k.startsWith('souanpt-') && !keep.has(k)) await caches.delete(k);
    await self.clients.claim();
  })());
});

// « Nouvelle version prête » touché dans l'application : la nouvelle version prend la main.
self.addEventListener('message', event => { if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting(); });

/** Fichier d'une version précise (page restée sur l'ancienne version). Version disparue → version actuelle. */
async function fromVersion(build, rel, req) {
  const name = 'souanpt-shell-' + build;
  if (await caches.has(name)) {
    const cache = await caches.open(name), prefix = scopeURL(rel) + '?__rev=';
    const key = (await cache.keys()).find(r => r.url.startsWith(prefix));
    if (key) { const hit = await cache.match(key); if (hit) return hit; }
  }
  return fromShell(rel, req);
}

async function fromShell(rel, req) {
  const hit = await caches.match(keyOf(rel, REV.get(rel)), { cacheName: CACHE });
  if (hit) return hit;
  try { return await fetch(req); }
  catch (e) { if (req.mode === 'navigate') return caches.match('offline.html'); throw e; }
}

async function fonts(event) {
  const cache = await caches.open(FONTS), req = event.request;
  const hit = await cache.match(req);
  const net = fetch(req).then(res => { if (res && (res.ok || res.type === 'opaque')) return cache.put(req, res.clone()).then(() => res); return res; }).catch(() => null);
  event.waitUntil(net);
  return hit || (await net) || Response.error();
}

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === 'https://fonts.googleapis.com' || url.origin === 'https://fonts.gstatic.com') {
    if (ARMED) event.respondWith(fonts(event));
    return;
  }
  const scope = new URL(self.registration.scope).pathname;
  if (url.origin !== self.location.origin || !url.pathname.startsWith(scope)) return;
  const rel = decodeURIComponent(url.pathname.slice(scope.length));
  if (/^(api|c|u)\//.test(rel) || rel === 'build-info.json' || rel === 'sw.js') return;   // toujours le réseau
  if (req.mode === 'navigate') {
    // Le tableau de bord (app.html, ou /app chez Cloudflare) s'ouvre depuis l'appareil.
    if (ARMED && (rel === 'app.html' || rel === 'app')) { event.respondWith(fromShell('app.html', req)); return; }
    // Les autres pages : réseau d'abord, page hors ligne propre si le réseau manque.
    event.respondWith(fetch(req).catch(() => caches.match('offline.html')));
    return;
  }
  if (ARMED && REV.has(rel)) {
    const build = url.searchParams.get('build');
    event.respondWith(build && build !== VERSION ? fromVersion(build, rel, req) : fromShell(rel, req));
  }
});
