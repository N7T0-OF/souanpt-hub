import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE_FILES = ['index.html', 'app.html', 'portal.html', 'classement.html', 'soutenir.html', '404.html', 'site-config.json',
  // Application web installable (raccourci mobile) : manifeste, service worker, page hors ligne.
  'manifest.webmanifest', 'sw.js', 'offline.html'];

export function buildDistribution({ channel, output, commitSha, builtAt = new Date().toISOString() }) {
  if (!['github-pages', 'cloudflare', 'release-pages', 'release-cloudflare'].includes(channel)) throw new Error('Canal inconnu');
  const out = path.resolve(output || path.join(os.tmpdir(), `souanpt-hub-dist-${channel}-${process.pid}`));
  if (out === ROOT || out.startsWith(ROOT + path.sep)) throw new Error('Le répertoire de sortie doit être hors du dépôt');
  fs.mkdirSync(out, { recursive: false });

  for (const file of BASE_FILES) copyFile(file, out);
  for (const dir of ['js', 'legal', 'icons']) copyTree(dir, out);
  copyFile('.nojekyll', out);
  copyFile('firebase/firebase-config.js', out);
  if (channel.includes('cloudflare')) {
    copyFile('_routes.json', out);
    copyTree('functions', out);
    // Importé par les Functions (../../firebase/edge-config.js) : sans lui, Wrangler
    // refuse de construire les Functions et rien n'est publié. Config Web publique.
    copyFile('firebase/edge-config.js', out);
  }

  const versionSource = fs.readFileSync(path.join(ROOT, 'js/quote.js'), 'utf8');
  const match = versionSource.match(/const\s+HUB_VERSIONS\s*=\s*\[\s*\[['"](\d+\.\d+\.\d+)['"]/);
  if (!match) throw new Error('Version applicative introuvable');
  const sha = commitSha || process.env.GITHUB_SHA || execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  const marker = { version: match[1], commit: sha, builtAt, channel };
  fs.writeFileSync(path.join(out, 'build-info.json'), JSON.stringify(marker, null, 2) + '\n', { flag: 'wx' });
  stampServiceWorker(out, sha);
  validateDistribution(out, channel);
  return { directory: out, ...marker };
}

/**
 * 3.31.6 — le service worker garde sur l'appareil le code public de l'application
 * (démarrage sans réseau). On lui écrit la liste exacte des fichiers et l'empreinte
 * de chacun : une nouvelle version ne retélécharge que ce qui a changé.
 * Contenu : app.html, tout ce qu'il charge localement, tous les scripts (modules à
 * la demande compris), le manifeste et ses icônes, la page hors ligne. Rien d'autre.
 */
export function shellFiles(out) {
  const rel = f => path.relative(out, f).replace(/\\/g, '/');
  const set = new Set(['app.html', 'manifest.webmanifest', 'offline.html']);
  for (const f of listFiles(path.join(out, 'js'))) if (f.endsWith('.js')) set.add(rel(f));
  for (const f of listFiles(path.join(out, 'icons'))) set.add(rel(f));
  const html = fs.readFileSync(path.join(out, 'app.html'), 'utf8');
  for (const [, ref] of html.matchAll(/(?:src|href)\s*=\s*["']([^"'#?]+)/gi)) {
    if (/^(?:[a-z]+:|\/\/|data:)/i.test(ref) || ref.includes('${') || ref.startsWith('/')) continue;
    if (!/^(?:\.\/)?(?:icons\/|js\/|firebase\/firebase-config\.js$|manifest\.webmanifest$)/.test(ref)) continue;   // pas les autres pages
    if (fs.existsSync(path.join(out, ref)) && fs.statSync(path.join(out, ref)).isFile()) set.add(ref.replace(/^\.\//, ''));
  }
  return [...set].sort();
}
export function stampServiceWorker(out, sha) {
  const build = String(sha).slice(0, 12);
  // 3.31.7 : app.html porte sa version ; ses modules à la demande la redemandent (?build=…),
  // le service worker sert alors exactement les fichiers de cette version.
  const appFile = path.join(out, 'app.html');
  const app = fs.readFileSync(appFile, 'utf8');
  if (!/<meta name="hub-build"/.test(app)) {
    if (!/<meta charset="UTF-8">/i.test(app)) throw new Error('app.html : balise charset introuvable');
    fs.writeFileSync(appFile, app.replace(/<meta charset="UTF-8">/i, m => m + '\n<meta name="hub-build" content="' + build + '">'));
  }
  const file = path.join(out, 'sw.js');
  let sw = fs.readFileSync(file, 'utf8');
  if (!sw.includes("'__SW_VERSION__'") || !sw.includes('/*__SW_SHELL__*/[]')) throw new Error('sw.js : emplacements de version introuvables');
  const shell = shellFiles(out).map(f => [f, createHash('sha256').update(fs.readFileSync(path.join(out, f))).digest('hex').slice(0, 12)]);
  sw = sw.replace("'__SW_VERSION__'", JSON.stringify(build)).replace('/*__SW_SHELL__*/[]', JSON.stringify(shell));
  fs.writeFileSync(file, sw);
  return shell;
}

export function validateDistribution(directory, channel) {
  const out = path.resolve(directory);
  const info = JSON.parse(fs.readFileSync(path.join(out, 'build-info.json'), 'utf8'));
  if (!/^\d+\.\d+\.\d+$/.test(info.version) || !info.commit || info.channel !== channel) throw new Error('build-info.json invalide');
  for (const file of ['index.html', 'app.html', 'js/core.js', 'js/cloud.js', 'firebase/firebase-config.js',
    'manifest.webmanifest', 'sw.js', 'offline.html']) {
    if (!fs.existsSync(path.join(out, file))) throw new Error('Fichier public requis absent : ' + file);
  }
  // Le raccourci mobile n'apparaît que si le manifeste est lisible et ses icônes présentes.
  const manifest = JSON.parse(fs.readFileSync(path.join(out, 'manifest.webmanifest'), 'utf8'));
  for (const icon of manifest.icons || []) {
    if (!fs.existsSync(path.join(out, icon.src))) throw new Error('Icône du manifeste absente : ' + icon.src);
  }
  // Une ressource absente de la liste STATIC ferait échouer l'installation du service worker.
  const swSource = fs.readFileSync(path.join(out, 'sw.js'), 'utf8');
  const swShell = /const SHELL = (\[[^\n]*\]);/.exec(swSource);
  if (!swShell || /__SW_VERSION__/.test(swSource)) throw new Error('Service worker non préparé (liste des fichiers absente)');
  const shell = JSON.parse(swShell[1]);
  for (const [asset, rev] of shell) {
    if (!/^(?:app\.html|manifest\.webmanifest|offline\.html|icons\/[\w.-]+|js\/[\w./-]+\.js|firebase\/firebase-config\.js)$/.test(asset))
      throw new Error('Fichier inattendu dans le cache du service worker : ' + asset);
    if (!fs.existsSync(path.join(out, asset))) throw new Error('Ressource du service worker absente : ' + asset);
    if (createHash('sha256').update(fs.readFileSync(path.join(out, asset))).digest('hex').slice(0, 12) !== rev) throw new Error('Empreinte périmée dans sw.js : ' + asset);
  }
  for (const need of ['app.html', 'js/core.js', 'js/finance.js', 'firebase/firebase-config.js'])
    if (!shell.some(([f]) => f === need)) throw new Error('Le service worker doit garder ' + need);
  const swVersion = /const VERSION = "([0-9a-f]{12})";/.exec(swSource);
  const appBuild = /<meta name="hub-build" content="([0-9a-f]{12})">/.exec(fs.readFileSync(path.join(out, 'app.html'), 'utf8'));
  if (!swVersion || !appBuild || swVersion[1] !== appBuild[1]) throw new Error('Version de app.html différente de celle du service worker');
  const swStatic = /const STATIC = \[([^\]]*)\]/.exec(swSource);
  if (!swStatic) throw new Error('Liste STATIC du service worker introuvable');
  for (const [, asset] of swStatic[1].matchAll(/'([^']+)'/g)) {
    if (!fs.existsSync(path.join(out, asset))) throw new Error('Ressource du service worker absente : ' + asset);
  }
  if (channel.includes('cloudflare') !== fs.existsSync(path.join(out, 'functions'))) throw new Error('Contenu Functions incorrect pour ce canal');
  // Chaque import relatif d'une Function doit exister dans l'artefact (sinon Wrangler échoue au déploiement).
  if (channel.includes('cloudflare')) {
    for (const fn of listFiles(path.join(out, 'functions')).filter(f => f.endsWith('.js'))) {
      for (const [, spec] of fs.readFileSync(fn, 'utf8').matchAll(/\bfrom\s+['"](\.{1,2}\/[^'"]+)['"]/g)) {
        if (!fs.existsSync(path.resolve(path.dirname(fn), spec)))
          throw new Error(`Import introuvable dans l'artefact : ${path.relative(out, fn).replace(/\\/g, '/')} → ${spec}`);
      }
    }
  }
  for (const jsonFile of ['site-config.json', ...(channel.includes('cloudflare') ? ['_routes.json'] : [])])
    JSON.parse(fs.readFileSync(path.join(out, jsonFile), 'utf8'));

  for (const page of ['index.html', 'app.html', 'portal.html', 'classement.html', 'soutenir.html', '404.html', 'offline.html']) {
    const source = fs.readFileSync(path.join(out, page), 'utf8');
    const refs = source.matchAll(/(?:src|href)\s*=\s*["']([^"']+)["']/gi);
    for (const [, ref] of refs) {
      if (/^(?:[a-z]+:|\/\/|#|data:)/i.test(ref) || ref.includes('${')) continue;
      const localPath = decodeURIComponent(ref.split(/[?#]/, 1)[0]);
      if (!localPath || localPath === '/') continue;
      const target = localPath.startsWith('/')
        ? path.resolve(out, localPath.slice(1))
        : path.resolve(out, path.dirname(page), localPath);
      if (!target.startsWith(out + path.sep) || !fs.existsSync(target)) throw new Error(`${page} référence une ressource absente : ${ref}`);
    }
  }

  const files = listFiles(out);
  for (const file of files) {
    const rel = path.relative(out, file).replace(/\\/g, '/');
    if (/^(?:\.git|\.github|\.claude|\.freebuff|\.wrangler|docs|scripts|tests)(?:\/|$)/i.test(rel)
      || /(?:^|\/)(?:\.env(?:\..*)?|.*\.(?:pem|p12|keystore|jks))$/i.test(rel)) throw new Error('Fichier interne dans l’artefact : ' + rel);
    const content = fs.readFileSync(file);
    const sample = content.subarray(0, Math.min(content.length, 2_000_000)).toString('utf8');
    if (/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|gh[pousr]_[A-Za-z0-9]{30,}|CLOUDFLARE_API_TOKEN\s*[=:]\s*[A-Za-z0-9_-]{24,}/.test(sample))
      throw new Error('Secret évident détecté dans l’artefact : ' + rel);
  }
  return { files: files.length, info };
}

function copyFile(rel, out) {
  const source = path.join(ROOT, rel);
  if (!fs.statSync(source).isFile()) throw new Error('Fichier absent : ' + rel);
  const target = path.join(out, rel);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
}
function copyTree(rel, out) {
  const source = path.join(ROOT, rel);
  if (!fs.statSync(source).isDirectory()) throw new Error('Dossier absent : ' + rel);
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const child = path.posix.join(rel.replace(/\\/g, '/'), entry.name);
    if (entry.isSymbolicLink()) throw new Error('Lien symbolique refusé : ' + child);
    if (entry.isDirectory()) copyTree(child, out);
    else if (entry.isFile()) copyFile(child, out);
  }
}
function listFiles(directory) {
  const all = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) all.push(...listFiles(target));
    else if (entry.isFile()) all.push(target);
  }
  return all;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const channelArg = process.argv.find(v => v.startsWith('--channel='));
    const outputArg = process.argv.find(v => v.startsWith('--output='));
    const result = buildDistribution({
      channel: channelArg && channelArg.slice('--channel='.length),
      output: outputArg && outputArg.slice('--output='.length),
      commitSha: process.env.GITHUB_SHA,
    });
    process.stdout.write(JSON.stringify(result) + '\n');
  } catch (error) {
    process.stderr.write(String(error && error.message || error) + '\n');
    process.exitCode = 1;
  }
}
