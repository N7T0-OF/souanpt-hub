// Petit serveur statique pour mesurer le démarrage de app.html (aucune dépendance).
//   node bench/static-server.cjs 5610=<dossier 3.30.0> 5611=.        (un port par version)
//   option --max-age=600 : comme GitHub Pages ; par défaut 0 + ETag, comme Cloudflare Pages
//   (une visite « chaude » revalide chaque fichier et reçoit 304).
// Les versions Git s'extraient sans toucher à la copie de travail :
//   git archive 92b296b | tar -x -C <dossier>
const http = require('http'), fs = require('fs'), path = require('path');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.wav': 'audio/wav' };
const args = process.argv.slice(2);
const maxAge = Number((args.find(a => a.startsWith('--max-age=')) || '=0').split('=')[1]) || 0;
for (const pair of args.filter(a => /^\d+=/.test(a))) {
  const [port, dir] = pair.split(/=(.*)/s);
  const root = path.resolve(dir);
  http.createServer((req, res) => {
    let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.join(root, rel);
    if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) { res.writeHead(404, { 'content-type': 'text/plain' }).end('404'); return; }
      const etag = '"' + st.size.toString(16) + '-' + Math.round(st.mtimeMs).toString(16) + '"';
      const headers = { 'content-type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', etag,
        'cache-control': maxAge ? 'public, max-age=' + maxAge : 'public, max-age=0, must-revalidate' };
      if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers).end(); return; }
      res.writeHead(200, { ...headers, 'content-length': st.size });
      fs.createReadStream(file).pipe(res);
    });
  }).listen(Number(port), '127.0.0.1', () => console.log('http://127.0.0.1:' + port + ' → ' + root));
}
