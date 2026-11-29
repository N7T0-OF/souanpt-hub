//! Banc d'essai souanpt.hub : mêmes traitements que le JavaScript du hub,
//! sans dépendance (aucun wasm-bindgen) pour mesurer le coût réel d'un module WASM.
use std::alloc::{alloc as sys_alloc, dealloc as sys_dealloc, Layout};

#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 { unsafe { sys_alloc(Layout::from_size_align(len.max(1), 8).unwrap()) } }
#[no_mangle]
pub extern "C" fn dealloc(ptr: *mut u8, len: usize) { unsafe { sys_dealloc(ptr, Layout::from_size_align(len.max(1), 8).unwrap()) } }

/// Lit un CSV (guillemets, « , ») et additionne la colonne `col` (décimales « , » ou « . »).
#[no_mangle]
pub extern "C" fn csv_sum(ptr: *const u8, len: usize, col: usize) -> f64 {
    let data = unsafe { std::slice::from_raw_parts(ptr, len) };
    let (mut total, mut field, mut in_q, mut first_line) = (0.0f64, 0usize, false, true);
    let mut cell: Vec<u8> = Vec::with_capacity(32);
    let flush = |cell: &mut Vec<u8>, field: usize, first: bool, total: &mut f64| {
        if field == col && !first { *total += parse_num(cell); }
        cell.clear();
    };
    let mut i = 0;
    while i < data.len() {
        let c = data[i];
        if in_q { if c == b'"' { if i + 1 < data.len() && data[i + 1] == b'"' { cell.push(b'"'); i += 1; } else { in_q = false; } } else { cell.push(c); } }
        else if c == b'"' { in_q = true; }
        else if c == b',' { flush(&mut cell, field, first_line, &mut total); field += 1; }
        else if c == b'\n' || c == b'\r' { flush(&mut cell, field, first_line, &mut total); field = 0; first_line = false; if c == b'\r' && i + 1 < data.len() && data[i + 1] == b'\n' { i += 1; } }
        else { cell.push(c); }
        i += 1;
    }
    flush(&mut cell, field, first_line, &mut total);
    total
}
fn parse_num(cell: &[u8]) -> f64 {
    let (mut v, mut frac, mut div, mut neg, mut seen) = (0.0f64, false, 1.0f64, false, false);
    for &b in cell { match b { b'-' => neg = true, b'0'..=b'9' => { seen = true; if frac { div *= 10.0; v += (b - b'0') as f64 / div; } else { v = v * 10.0 + (b - b'0') as f64; } }, b',' | b'.' => frac = true, _ => {} } }
    if !seen { 0.0 } else if neg { -v } else { v }
}

/// Couleur dominante d'une image RGBA (4 bits par canal, pixels transparents ignorés) : renvoie l'indice du seau le plus rempli.
#[no_mangle]
pub extern "C" fn palette_top(ptr: *const u8, len: usize) -> u32 {
    let px = unsafe { std::slice::from_raw_parts(ptr, len) };
    let mut buckets = [0u32; 4096];
    let mut i = 0;
    while i + 3 < px.len() { if px[i + 3] > 127 { let k = ((px[i] as usize >> 4) << 8) | ((px[i + 1] as usize >> 4) << 4) | (px[i + 2] as usize >> 4); buckets[k] += 1; } i += 16; }
    let (mut best, mut n) = (0u32, 0u32);
    for (k, &c) in buckets.iter().enumerate() { if c > n { n = c; best = k as u32; } }
    best
}
