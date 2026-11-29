// JS vs Rust/WASM sur les mêmes algorithmes (somme CSV, couleur dominante).
// Mesure : taille du .wasm (brut, gzip), compilation + instanciation, copie des
// données vers la mémoire WASM, exécution, mémoire. Usage : node wasm-bench.cjs <hubbench.wasm>
const fs = require('fs'), zlib = require('zlib');
const wasmPath = process.argv[2];
const bytes = fs.readFileSync(wasmPath);
const median = a => { const s = a.slice().sort((x, y) => x - y); return +s[Math.floor(s.length / 2)].toFixed(3); };
const t = fn => { const a = process.hrtime.bigint(); const r = fn(); return [Number(process.hrtime.bigint() - a) / 1e6, r]; };

// Données : CSV 20 000 lignes (comme le plafond du hub) et image 1 Mpx.
const csv = 'Date,Ad unit,Estimated earnings (EUR)\n' + Array.from({ length: 20000 }, (_, i) => `2026-${String(1 + i % 12).padStart(2, '0')}-01,Bloc ${i % 7},"${(i % 97) / 10},${i % 10}"`).join('\n');
const px = new Uint8Array(1000 * 1000 * 4); for (let i = 0; i < px.length; i += 4) { px[i] = (i / 4) % 256; px[i + 1] = (i / 1024) % 256; px[i + 2] = 128; px[i + 3] = 255; }

// JS : mêmes algorithmes que lib.rs.
function jsCsvSum(text, col) {
  let total = 0, field = 0, inQ = false, first = true, cell = '';
  const num = c => { let v = 0, frac = false, div = 1, neg = false, seen = false; for (let k = 0; k < c.length; k++) { const ch = c.charCodeAt(k); if (ch === 45) neg = true; else if (ch >= 48 && ch <= 57) { seen = true; if (frac) { div *= 10; v += (ch - 48) / div; } else v = v * 10 + (ch - 48); } else if (ch === 44 || ch === 46) frac = true; } return !seen ? 0 : neg ? -v : v; };
  const flush = () => { if (field === col && !first) total += num(cell); cell = ''; };
  for (let i = 0; i < text.length; i++) { const c = text[i];
    if (inQ) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else inQ = false; } else cell += c; }
    else if (c === '"') inQ = true; else if (c === ',') { flush(); field++; }
    else if (c === '\n' || c === '\r') { flush(); field = 0; first = false; if (c === '\r' && text[i + 1] === '\n') i++; } else cell += c; }
  flush(); return total;
}
function jsPaletteTop(p) { const b = new Uint32Array(4096); for (let i = 0; i + 3 < p.length; i += 16) if (p[i + 3] > 127) b[((p[i] >> 4) << 8) | ((p[i + 1] >> 4) << 4) | (p[i + 2] >> 4)]++; let best = 0, n = 0; for (let k = 0; k < 4096; k++) if (b[k] > n) { n = b[k]; best = k; } return best; }

(async () => {
  const out = { wasmBytes: bytes.length, wasmGzip: zlib.gzipSync(bytes, { level: 9 }).length };
  // Coût d'initialisation : compilation + instanciation (moyenne sur 20 instanciations fraîches).
  const init = []; let inst;
  for (let i = 0; i < 20; i++) { const a = process.hrtime.bigint(); const m = await WebAssembly.compile(bytes); inst = await WebAssembly.instantiate(m, {}); init.push(Number(process.hrtime.bigint() - a) / 1e6); }
  out.initMs = median(init);
  const ex = inst.exports, mem = ex.memory;
  // CSV : copie (encodage UTF-8 + écriture en mémoire WASM) puis exécution.
  const enc = new TextEncoder(), copy = [], runW = [], runJ = []; let wRes, jRes;
  for (let r = 0; r < 9; r++) {
    const [ct, buf] = t(() => enc.encode(csv)); const ptr = ex.alloc(buf.length);
    const [cw] = t(() => new Uint8Array(mem.buffer, ptr, buf.length).set(buf)); copy.push(ct + cw);
    const [rw, w] = t(() => ex.csv_sum(ptr, buf.length, 2)); runW.push(rw); wRes = w; ex.dealloc(ptr, buf.length);
    const [rj, j] = t(() => jsCsvSum(csv, 2)); runJ.push(rj); jRes = j;
  }
  out.csv = { rows: 20000, sameResult: Math.abs(wRes - jRes) < 1e-6, copyMs: median(copy), wasmMs: median(runW), jsMs: median(runJ) };
  // Palette : copie de l'image puis exécution.
  const pc = [], pw = [], pj = []; let pwr, pjr;
  for (let r = 0; r < 9; r++) {
    const ptr = ex.alloc(px.length); const [cw] = t(() => new Uint8Array(mem.buffer, ptr, px.length).set(px)); pc.push(cw);
    const [rw, w] = t(() => ex.palette_top(ptr, px.length)); pw.push(rw); pwr = w; ex.dealloc(ptr, px.length);
    const [rj, j] = t(() => jsPaletteTop(px)); pj.push(rj); pjr = j;
  }
  out.palette = { pixels: 1e6, sameResult: pwr === pjr, copyMs: median(pc), wasmMs: median(pw), jsMs: median(pj) };
  out.wasmMemoryBytesAfter = mem.buffer.byteLength;
  out.node = process.version;
  console.log(JSON.stringify(out, null, 1));
})();
