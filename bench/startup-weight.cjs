// Poids chargé au démarrage de app.html — reproductible, pour n'importe quelle version.
//   node bench/startup-weight.cjs            → copie de travail
//   node bench/startup-weight.cjs 92b296b    → une version Git (ex. 3.30.0)
// Mesure : octets bruts (= JavaScript à analyser), gzip niveau 9 et brotli niveau 11
// (≈ ce que GitHub Pages / Cloudflare transfèrent), nombre de requêtes de scripts,
// avec Firebase ACTIVÉ et DÉSACTIVÉ. Le SDK Firebase (gstatic.com) est mesuré en ligne
// si possible, sinon avec les tailles relevées le 28/11/2026.
const fs = require('fs'), path = require('path'), zlib = require('zlib'), { execSync } = require('child_process');
const root = path.resolve(__dirname, '..');
const ref = process.argv[2] || '';
const readFile = rel => ref ? execSync(`git show ${ref}:${rel}`, { cwd: root, maxBuffer: 64 << 20 }) : fs.readFileSync(path.join(root, rel));
const sizes = buf => ({ raw: buf.length, gzip: zlib.gzipSync(buf, { level: 9 }).length, br: zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } }).length });
const add = (a, b) => ({ raw: a.raw + b.raw, gzip: a.gzip + b.gzip, br: a.br + b.br });
const FIREBASE_RECORDED = { raw: 512200, transfer: 150843, files: 3 };   // relevé du 28/11/2026 (app + auth + firestore compat 10.12.2)

(async () => {
  const html = readFile('app.html');
  const text = html.toString('utf8');
  // Scripts réellement inclus par des balises (pas ceux cités dans un commentaire ou une chaîne).
  const tags = [...text.matchAll(/^\s*<script\b[^>]*\bsrc="([^"]+)"[^>]*><\/script>/gm)].map(m => m[1]);
  const local = tags.filter(s => !/^https?:/.test(s)), staticExternal = tags.filter(s => /^https?:/.test(s));
  let js = { raw: 0, gzip: 0, br: 0 };
  for (const s of local) js = add(js, sizes(readFile(s.split('?')[0])));
  const page = sizes(html);
  const firebaseStatic = staticExternal.filter(s => /firebasejs/.test(s)).length;          // ancienne version : balises fixes
  const firebaseConditional = /firebasejs\/[\d.]+\/firebase-'\s*\+\s*n/.test(text);         // 3.31+ : chargé seulement si actif
  let fb = { ...FIREBASE_RECORDED, source: 'relevé du 28/11/2026' };
  try {
    let raw = 0, transfer = 0;
    for (const n of ['app', 'auth', 'firestore']) {
      const url = `https://www.gstatic.com/firebasejs/10.12.2/firebase-${n}-compat.js`;
      const r = await fetch(url, { headers: { 'accept-encoding': 'br, gzip' } });
      const body = Buffer.from(await r.arrayBuffer()); raw += body.length;
      transfer += Number(r.headers.get('content-length')) || zlib.brotliCompressSync(body).length;
    }
    fb = { raw, transfer, files: 3, source: 'mesuré en ligne' };
  } catch {}
  const base = add(page, js);
  const report = {
    version: ref || 'copie de travail',
    page: page, localScripts: { count: local.length, ...js },
    firebase: { mode: firebaseStatic ? 'toujours chargé (balises fixes)' : firebaseConditional ? 'chargé seulement si la configuration est active' : 'absent', sdk: fb },
    demarrage: {
      firebaseDesactive: { requetesScripts: local.length + (firebaseStatic ? 3 : 0), brut: base.raw + (firebaseStatic ? fb.raw : 0), transfertGzip: base.gzip + (firebaseStatic ? fb.transfer : 0), transfertBrotli: base.br + (firebaseStatic ? fb.transfer : 0) },
      firebaseActive: { requetesScripts: local.length + 3, brut: base.raw + fb.raw, transfertGzip: base.gzip + fb.transfer, transfertBrotli: base.br + fb.transfer },
    },
    note: 'Octets seulement. Les temps de chargement à froid dépendent du réseau : à mesurer avec Lighthouse ou DevTools (cache désactivé + limitation réseau), pas avec ce script.',
  };
  console.log(JSON.stringify(report, null, 1));
})();
