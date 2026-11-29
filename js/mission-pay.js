/* ══════════════════════════════════════════════════════════════
   RÉMUNÉRATION PAR MISSION (v3.30) — dans chaque dossier client :
   mode (forfait, jour, heure), tarif, temps passé (chrono ▶/⏸ ou ajout
   rapide), montant prévu, encaissé, reste à encaisser et TAUX HORAIRE RÉEL
   (encaissé ou prévu ÷ heures passées). En forfait, le tarif sert de taux
   horaire visé : le dossier dit si la mission reste rentable.
   Données : hub_mission_pay { [jeton du dossier]: {...} } — sauvegarde GitHub
   privée, rien ne part chez le client.
══════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  const KEY = 'hub_mission_pay';
  const MODES = [['forfait', 'Forfait'], ['jour', 'Jour'], ['heure', 'Heure']];
  const HOURS_PER_DAY = 7;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const eur = n => (Math.round((Number(n) || 0) * 100) / 100).toLocaleString('fr-FR', { maximumFractionDigits: 2 }) + ' €';
  const all = () => { try { const v = JSON.parse(localStorage.getItem(KEY) || '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };
  const put = o => { try { localStorage.setItem(KEY, JSON.stringify(o)); return true; } catch { return false; } };
  const get = t => ({ mode: 'forfait', rate: 0, minutes: 0, running: null, ...(all()[t] || {}) });
  const set = (t, v) => { const o = all(); o[t] = v; return put(o); };

  /** Minutes passées, chrono en cours compris. */
  function minutesOf(m, now) { return Math.max(0, Math.round((Number(m.minutes) || 0) + (m.running ? (now - m.running) / 60000 : 0))); }
  const hm = min => { const h = Math.floor(min / 60), r = min % 60; return h ? h + ' h' + (r ? ' ' + String(r).padStart(2, '0') : '') : r + ' min'; };
  /** Calcul pur (testé) : prévu, encaissé, reste, taux réel, rentabilité. */
  function compute(m, totals, now) {
    const min = minutesOf(m, now || Date.now()), hours = min / 60, rate = Number(m.rate) || 0;
    const mission = Number(totals && totals.mission) || 0, paid = Number(totals && totals.paid) || 0;
    const planned = m.mode === 'heure' ? rate * hours : m.mode === 'jour' ? rate * hours / HOURS_PER_DAY : mission;
    const base = paid || planned;
    const real = hours > 0.05 ? base / hours : 0;
    const target = m.mode === 'heure' ? rate : m.mode === 'jour' ? rate / HOURS_PER_DAY : rate;   // forfait : taux visé saisi
    return { minutes: min, hours, planned: Math.round(planned * 100) / 100, paid, due: Math.max(0, Math.round((planned - paid) * 100) / 100), real: Math.round(real * 100) / 100,
      target, ok: !target || !real ? null : real >= target };
  }

  const MP = {
    MODES, compute, minutesOf,
    /** Section du dossier (ClientWorkspace) : ré-affichée sur place à chaque action. */
    section(w, d) { return `<div class="mp-box" id="mp-box" data-token="${esc(w.token)}">${this._inner(w.token, (d && d.totals) || {})}</div>`; },
    _inner(token, totals) {
      const m = get(token), c = compute(m, totals, Date.now());
      this._totals = totals;
      const rateLabel = m.mode === 'forfait' ? 'Taux horaire visé' : m.mode === 'jour' ? 'Tarif jour' : 'Tarif horaire';
      return `<div class="mp-row"><div class="mp-seg" role="radiogroup" aria-label="Mode de rémunération">${MODES.map(([k, l]) => `<button type="button" role="radio" aria-checked="${m.mode === k}" class="${m.mode === k ? 'on' : ''}" onclick="MissionPay.setMode('${esc(token)}','${k}')">${l}</button>`).join('')}</div>
          <label class="mp-rate"><span>${rateLabel}</span><input class="prop-input" type="number" min="0" step="1" value="${Number(m.rate) || ''}" placeholder="€" onchange="MissionPay.setRate('${esc(token)}',this.value)"></label></div>
        <div class="mp-time"><span class="mp-clock" id="mp-clock">${hm(c.minutes)}</span>
          <button type="button" class="cw-mini-btn ${m.running ? 'mp-on' : ''}" onclick="MissionPay.toggle('${esc(token)}')">${m.running ? '⏸ Arrêter' : '▶ Démarrer'}</button>
          <button type="button" class="cw-mini-btn" onclick="MissionPay.add('${esc(token)}',15)">+15 min</button><button type="button" class="cw-mini-btn" onclick="MissionPay.add('${esc(token)}',60)">+1 h</button>
          <button type="button" class="cw-mini-btn" onclick="MissionPay.edit('${esc(token)}')" title="Corriger le temps passé">✎</button></div>
        <div class="mp-kpis"><div><small>Prévu</small><b>${eur(c.planned)}</b></div><div><small>Encaissé</small><b>${eur(c.paid)}</b></div><div><small>Reste</small><b>${eur(c.due)}</b></div>
          <div class="${c.ok === false ? 'mp-bad' : c.ok ? 'mp-good' : ''}"><small>Taux réel</small><b>${c.real ? eur(c.real) + '/h' : '—'}</b></div></div>
        ${c.ok === false ? `<p class="mp-note mp-bad">Sous ton taux visé (${eur(c.target)}/h) : pense à facturer le temps en plus ou à revoir le devis.</p>` : c.ok ? `<p class="mp-note mp-good">Au-dessus de ton taux visé (${eur(c.target)}/h) ✓</p>` : ''}`;
    },
    _redraw(token) { const box = document.getElementById('mp-box'); if (box && box.dataset.token === token) box.innerHTML = this._inner(token, this._totals || {}); },
    setMode(t, mode) { if (!MODES.some(x => x[0] === mode)) return; const m = get(t); m.mode = mode; set(t, m); this._redraw(t); },
    setRate(t, v) { const m = get(t); m.rate = Math.max(0, Math.min(100000, Number(v) || 0)); set(t, m); this._redraw(t); },
    toggle(t) { const m = get(t), now = Date.now(); if (m.running) { m.minutes = minutesOf(m, now); m.running = null; } else m.running = now; set(t, m); this._redraw(t); },
    add(t, n) { const m = get(t); m.minutes = Math.max(0, (Number(m.minutes) || 0) + n); set(t, m); this._redraw(t); },
    edit(t) {
      const m = get(t), cur = minutesOf(m, Date.now());
      const v = prompt('Temps passé (ex. 3h30, 90 min, 2.5)', hm(cur)); if (v == null) return;
      const s = String(v).toLowerCase().replace(',', '.'), hh = s.match(/(\d+(?:\.\d+)?)\s*h/), mm = s.match(/(\d+)\s*(?:min|m)(?!\w)/), after = s.match(/h\s*(\d{1,2})\b/);
      let min = hh ? Math.round(parseFloat(hh[1]) * 60) + (after ? +after[1] : 0) : mm ? +mm[1] : Math.round((parseFloat(s) || 0) * 60);
      if (!(min >= 0)) return;
      m.minutes = min; if (m.running) m.running = Date.now(); set(t, m); this._redraw(t);
    },
  };
  // Le chrono avance à l'écran tant que le dossier est ouvert.
  setInterval(() => { const box = document.getElementById('mp-box'); if (!box) return; const m = get(box.dataset.token); if (m.running) { const el = document.getElementById('mp-clock'); if (el) el.textContent = hm(minutesOf(m, Date.now())); } }, 20000);
  window.MissionPay = MP;
})();
