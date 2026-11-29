#!/usr/bin/env node
/**
 * Plancher de lisibilité sur téléphone (3.31.5).
 *   node scripts/mobile-readability.mjs           → réécrit le bloc dans app.html
 *   node scripts/mobile-readability.mjs --check   → code 1 si le bloc n'est plus à jour
 *
 * Le tableau de bord utilise beaucoup de textes de 8 à 10 px : lisibles à la souris
 * sur un grand écran, illisibles sur un téléphone. Ce script lit la feuille de style
 * d'app.html, repère chaque règle dont la taille de police est inférieure à 10,5 px
 * et écrit, sous 820 px de large, une règle de même sélecteur un peu plus grande.
 * Les styles écrits directement dans le HTML (style="font-size:9px") sont couverts
 * par des sélecteurs d'attribut. Pastilles, raccourcis clavier et icônes sont exclus.
 * Le bloc est généré : on ne le modifie pas à la main, on relance ce script.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILE = path.join(ROOT, 'app.html');
const START = '/* lisibilite:debut — généré par scripts/mobile-readability.mjs, ne pas modifier à la main */';
const END = '/* lisibilite:fin */';
const TARGET = { 7: 9.5, 7.5: 10, 8: 10.5, 8.5: 10.5, 9: 11, 9.5: 11.5, 10: 11.5 };
// Exclus : pastilles, touches de clavier, icônes, survol ; exposants/indices = balises <sup>/<sub> seulement
// (pas les classes qui finissent par « -sub », qui sont des textes ordinaires).
const EXCLUDE = /nbadge|badge|kbd|tbb|\.mic\b|::|:hover|:focus|:active|svg|@|#hub-tabbar|\.ni\b|(?:^|[\s>+~])(?:sup|sub)\b/;

/** Règles de premier niveau et celles des @media(max-width ≤ 820px). */
function rules(css) {
  const out = []; let i = 0;
  const block = from => { let depth = 0; for (let j = from; j < css.length; j++) { if (css[j] === '{') depth++; else if (css[j] === '}' && --depth === 0) return j; } return css.length; };
  while (i < css.length) {
    const open = css.indexOf('{', i); if (open < 0) break;
    const prelude = css.slice(i, open).replace(/\/\*[\s\S]*?\*\//g, '').trim();
    const close = block(open);
    if (prelude.startsWith('@media')) {
      const m = prelude.match(/max-width:\s*(\d+)px/);
      if (m && +m[1] <= 820 && !/min-width/.test(prelude)) out.push(...rules(css.slice(open + 1, close)));
    } else if (!prelude.startsWith('@')) out.push({ sel: prelude, body: css.slice(open + 1, close) });
    i = close + 1;
  }
  return out;
}

export function buildBlock(html) {
  const s = html.indexOf('<style>'), e = html.indexOf('</style>', s);
  let css = html.slice(s + 7, e);
  const a = css.indexOf(START), b = css.indexOf(END);
  if (a >= 0 && b > a) css = css.slice(0, a) + css.slice(b + END.length);
  const groups = new Map();
  for (const r of rules(css)) {
    const m = r.body.match(/(?:^|;)\s*font-size:\s*([\d.]+)px\s*(!important)?/);
    if (!m) continue;
    const size = +m[1]; if (!(size in TARGET)) continue;
    const sels = r.sel.split(',').map(x => x.trim()).filter(x => x && !EXCLUDE.test(x));
    if (!sels.length) continue;
    const key = TARGET[size] + (m[2] ? '!' : '');
    if (!groups.has(key)) groups.set(key, new Set());
    sels.forEach(x => groups.get(key).add(x));
  }
  const keys = [...groups.keys()].sort((x, y) => parseFloat(x) - parseFloat(y) || x.localeCompare(y));
  const lines = keys.map(k => [...groups.get(k)].join(',') + '{font-size:' + parseFloat(k) + 'px' + (k.endsWith('!') ? '!important' : '') + '}');
  // Tailles écrites dans le HTML ou dans les gabarits JS (style="font-size:9px").
  const inline = Object.entries(TARGET).map(([from, to]) => [`[style*="font-size:${from}px"]`, `[style*="font-size: ${from}px"]`].join(',') + '{font-size:' + to + 'px!important}');
  // <small> sans taille propre (0,83 em du parent) : jamais sous 10,5 px.
  const smallTag = 'small{font-size:max(10.5px,.85em)}';
  return START + '\n@media(max-width:820px){\n' + [smallTag, ...lines, ...inline].join('\n') + '\n}\n' + END;
}

export function apply(html) {
  const blockText = buildBlock(html);
  const a = html.indexOf(START), b = html.indexOf(END);
  if (a >= 0 && b > a) return html.slice(0, a) + blockText + html.slice(b + END.length);
  const e = html.indexOf('</style>');
  return html.slice(0, e) + blockText + '\n' + html.slice(e);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const html = fs.readFileSync(FILE, 'utf8');
  const next = apply(html);
  if (process.argv.includes('--check')) {
    if (next !== html) { console.error('Plancher de lisibilité à régénérer : node scripts/mobile-readability.mjs'); process.exit(1); }
    console.log('Plancher de lisibilité à jour.');
  } else {
    fs.writeFileSync(FILE, next);
    const n = (buildBlock(next).match(/\{font-size/g) || []).length;
    console.log('Plancher de lisibilité écrit (' + n + ' règles).');
  }
}
