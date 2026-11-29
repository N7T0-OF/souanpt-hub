// 3.31.5 : lisibilité sur téléphone, contraste des textes secondaires, notifications dans l'écran.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { apply, buildBlock } from '../scripts/mobile-readability.mjs';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const app = read('app.html');

test('phone readability floor: generated from the stylesheet and up to date', () => {
  assert.equal(apply(app), app, 'run node scripts/mobile-readability.mjs after changing a font size');
  const block = buildBlock(app);
  assert.match(block, /^\/\* lisibilite:debut[\s\S]*@media\(max-width:820px\)\{/);
  assert.match(block, /(^|[,\n])\.kpi-label[,{][^\n]*\{font-size:10\.5px\}/m, '8 px labels become 10.5 px on phones');
  assert.match(block, /\[style\*="font-size:9px"\],\[style\*="font-size: 9px"\]\{font-size:11px!important\}/, 'inline sizes in templates are covered');
  assert.doesNotMatch(block.split('\n').filter(l => !l.startsWith('[style')).join('\n'), /nbadge|kbd/, 'badges and keyboard keys keep their size');
});

test('secondary text colours reach WCAG AA contrast (4.5:1) on the panels', () => {
  const token = n => app.match(new RegExp(`--${n}:(#[0-9a-fA-F]{3,6})`))[1];
  const rgb = h => { h = h.slice(1); if (h.length === 3) h = [...h].map(c => c + c).join(''); return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)); };
  const lum = c => { const [r, g, b] = c.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a, b) => { const [x, y] = [lum(rgb(a)), lum(rgb(b))].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  for (const bg of ['bg', 's1', 's2']) for (const fg of ['muted', 'muted2', 'muted3']) {
    assert.ok(ratio(token(fg), token(bg)) >= 4.5, `--${fg} on --${bg}: ${ratio(token(fg), token(bg)).toFixed(2)}:1`);
  }
});

test('notifications stay inside the phone screen, readable, with a close button and the active filter shown', () => {
  assert.match(app, /\.nt-panel\{position:fixed;left:10px;right:10px;top:calc\(env\(safe-area-inset-top,0px\) \+ 64px\);width:auto/);
  assert.match(app, /\.nt-filters\{flex-wrap:nowrap;overflow-x:auto/, 'one scrollable row of filters');
  assert.match(app, /\.nt-acts\{width:100%\}/, 'actions move under the text on phones');
  assert.match(app, /onclick="Notify\.toggleInbox\(\)" aria-label="Fermer les notifications"/);
  assert.match(app, /aria-label="Tout marquer comme lu">✓ Tout lu<\/button>/);
  const q = read('js/quote.js');
  assert.match(q, /<div class="nt-acts">/);
  assert.doesNotMatch(q, /style="font-size:9px;padding:3px 7px"/, 'no more 9 px action buttons');
  assert.match(q, /btn\.classList\.toggle\('on', \(btn\.getAttribute\('onclick'\) \|\| ''\)\.includes\("'" \+ f \+ "'"\)\)/);
  assert.match(app, /body:has\(#sh-btn:not\(\[hidden\]\)\) #sm2-toast\{bottom:calc\(150px/, 'a message never covers the “Ajouter un raccourci” button');
});

test('3.31.6: classes ending in “-sub” are ordinary text (only <sub>/<sup> tags are excluded), <small> never under 10.5 px', () => {
  const block = buildBlock(app);
  for (const c of ['an-card-sub', 'hd-sub', 'empty-sub', 'conn-sub']) assert.match(block, new RegExp('(^|[,\\n])\\.' + c + '[,{]'), c + ' gets the phone floor');
  assert.match(block, /^small\{font-size:max\(10\.5px,\.85em\)\}$/m);
});

test('3.31.6: the shortcut offers a ready update instead of reloading on its own', () => {
  const sh = read('js/install-shortcut.js');
  assert.match(sh, /if \(!w \|\| !navigator\.serviceWorker\.controller\) return;   \/\/ première installation : rien à annoncer/);
  assert.match(sh, /showToast\('✨ Nouvelle version prête · touche ici pour l’ouvrir', 'var\(--green\)', 15000, go\)/);
  assert.match(sh, /const go = \(\) => \{ wantReload = true; w\.postMessage\(\{ type: 'SKIP_WAITING' \}\); \};/);
  assert.match(sh, /navigator\.serviceWorker\.addEventListener\('controllerchange', \(\) => \{ if \(wantReload\) location\.reload\(\); \}\);/, 'reload only when asked');
  assert.match(read('manifest.webmanifest'), /"background_color": "#080808"/, 'launch screen colour = app background (no flash)');
});
