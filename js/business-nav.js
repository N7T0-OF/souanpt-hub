/* ══════════════════════════════════════════════════════════════
   PAGES FUSIONNÉES — une entrée de barre latérale par espace, des onglets en haut.
   • Clients & Projets (3.27) : 🗂 Projets · 📥 Demandes & Devis · 🔗 Portails
     (les étapes d'un même projet client : demande → devis → mission → livraison).
   • Finances (3.31.3) : 🧾 Factures & dépenses · 📊 Vue d’ensemble ·
     📁 Projets & produits · 💶 Revenus & import (tout l'argent au même endroit ;
     les trois derniers sont les vues de la page Finances, qui n'affiche plus
     ses propres onglets).
   • Fichiers & outils (3.31.3) : 🗄 Stockage · 🛠 Outils.
   Les pages restent (`cp`, `devis`, `portals`, `facturation`, `finances`,
   `storage`, `tools`) : raccourcis, recherche, notifications et liens existants
   continuent de fonctionner. Les pastilles gardent leurs identifiants (elles
   sont déplacées dans les onglets) ; l'entrée de l'espace reprend la pastille
   à surveiller. L'entrée de la barre latérale rouvre le dernier onglet vu.
══════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  const GROUPS = [
    { id: 'clients', lead: 'cp', title: 'Clients & Projets', aria: 'Clients et projets', barId: 'biz-tabs', hint: 'demandes, devis et portails inclus',
      tabs: [{ page: 'cp', icon: '🗂', label: 'Projets' }, { page: 'devis', icon: '📥', label: 'Demandes & Devis', badge: 'devis-badge' }, { page: 'portals', icon: '🔗', label: 'Portails', badge: 'portals-badge' }],
      mirror: { from: 'devis-badge', id: 'cp-req-badge', title: 'Demandes à traiter' } },
    { id: 'money', lead: 'finances', title: 'Finances', aria: 'Finances', barId: 'pg-tabs-money', hint: 'factures, dépenses, revenus et rentabilité',
      tabs: [{ page: 'facturation', icon: '🧾', label: 'Factures & dépenses', badge: 'fac-badge' },
        { page: 'finances', sub: 'overview', icon: '📊', label: 'Vue d’ensemble' },
        { page: 'finances', sub: 'projects', icon: '📁', label: 'Projets & produits' },
        { page: 'finances', sub: 'incomes', icon: '💶', label: 'Revenus & import' }],
      mirror: { from: 'fac-badge', id: 'fin-fac-badge', title: 'Factures à suivre' } },
    { id: 'files', lead: 'storage', title: 'Fichiers & outils', navLabel: 'Fichiers & outils', aria: 'Fichiers et outils', barId: 'pg-tabs-files', hint: 'stockage et outils locaux (image, palette, QR…)',
      tabs: [{ page: 'storage', icon: '🗄', label: 'Stockage' }, { page: 'tools', icon: '🛠', label: 'Outils' }] },
  ];
  const groupOf = page => GROUPS.find(g => g.tabs.some(t => t.page === page)) || null;
  const finTab = () => (window.HubFinance && HubFinance._tab) || 'overview';
  const last = {};   // dernier onglet vu par espace (session)
  const navOf = page => document.querySelector(`.sidebar .ni[data-page="${page}"]`);

  const BizNav = {
    groups: GROUPS, groupOf,
    is(id) { return !!groupOf(id); },
    leadOf(id) { const g = groupOf(id); return g ? g.lead : id; },
    /** Ouvre un onglet (avec la vue de Finances, voire une fiche projet). Finances est
        chargé à la demande (js/lazy.js) : la vue est posée une fois le module là. */
    open(page, sub, sheet) {
      const go = () => {
        if (sub && window.HubFinance) { HubFinance._tab = sub; HubFinance._open = sheet || null; }
        if (typeof showPage === 'function') showPage(page);
      };
      if (sub && !window.HubFinance && window.HubLazy) return HubLazy.need('finance').then(go, go);
      go();
    },
    /** Entrée de la barre latérale : dernier onglet vu, sinon le premier. */
    openGroup(id) {
      const g = GROUPS.find(x => x.id === id); if (!g) return;
      const t = last[g.id] || g.tabs[0];
      this.open(t.page, t.sub);
    },
    mount() { GROUPS.forEach(g => { try { this._mount(g); } catch {} }); },
    _mount(g) {
      if (document.getElementById(g.barId)) return;
      const pages = g.tabs.map(t => document.getElementById('page-' + t.page)).filter(Boolean); if (!pages.length) return;
      // La barre se place avant la première page de l'espace : les autres pages étant
      // masquées, elle apparaît juste au-dessus de celle qui est affichée.
      const first = pages.reduce((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_PRECEDING ? b : a));
      const bar = document.createElement('div');
      bar.id = g.barId; bar.className = 'biz-tabs'; bar.setAttribute('role', 'tablist'); bar.setAttribute('aria-label', g.aria); bar.hidden = true;
      bar.innerHTML = g.tabs.map((t, i) => `<button type="button" role="tab" data-i="${i}" data-tab="${t.page}" aria-selected="false"><span>${t.icon}</span> ${t.label}<span class="biz-tab-b" data-slot="${i}"></span></button>`).join('');
      first.parentNode.insertBefore(bar, first);
      pages.forEach(p => p.classList.add('pg-merged'));   // titre en double masqué (CSS), l'onglet nomme la page
      bar.addEventListener('click', e => { const b = e.target.closest('[data-i]'); if (!b) return; const t = g.tabs[+b.dataset.i]; this.open(t.page, t.sub); });
      // Pastilles d'origine (mises à jour par leurs modules) déplacées dans les onglets.
      g.tabs.forEach((t, i) => { if (!t.badge) return; const b = document.getElementById(t.badge), slot = bar.querySelector(`[data-slot="${i}"]`); if (b && slot) slot.appendChild(b); });
      // Entrées fusionnées : retirées de la barre latérale (les pages restent).
      g.tabs.forEach(t => { if (t.page === g.lead) return; const n = navOf(t.page); if (n) { n.hidden = true; n.classList.add('ni-merged'); } });
      const lead = navOf(g.lead); if (!lead) return;
      if (g.navLabel) {
        const txt = [...lead.childNodes].find(n => n.nodeType === 3 && n.textContent.trim());
        if (txt) txt.textContent = ' ' + g.navLabel + ' ';
      }
      lead.removeAttribute('onclick');
      lead.addEventListener('click', () => this.openGroup(g.id));
      const title = lead.getAttribute('title');
      lead.setAttribute('title', (title ? title + ' — ' : '') + g.hint);
      // Ce qui demande une action reste visible depuis la barre latérale.
      const src = g.mirror && document.getElementById(g.mirror.from);
      if (src && !document.getElementById(g.mirror.id)) {
        const m = document.createElement('span'); m.id = g.mirror.id; m.className = 'nbadge nb-warn'; m.style.display = 'none'; m.title = g.mirror.title;
        lead.appendChild(m);
        const copy = () => { m.textContent = src.textContent; m.style.display = src.style.display === 'none' || !String(src.textContent || '').trim() ? 'none' : ''; };
        copy(); new MutationObserver(copy).observe(src, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['style'] });
      }
    },
    sync(id) {
      const g = groupOf(id);
      GROUPS.forEach(x => { const bar = document.getElementById(x.barId); if (bar) bar.hidden = x !== g; });
      if (!g) return;
      const bar = document.getElementById(g.barId); if (!bar) return;
      const idx = g.tabs.findIndex(t => t.page === id && (!t.sub || t.sub === finTab()));
      const active = idx >= 0 ? idx : g.tabs.findIndex(t => t.page === id);
      bar.querySelectorAll('[data-i]').forEach(b => { const a = +b.dataset.i === active; b.classList.toggle('on', a); b.setAttribute('aria-selected', a); });
      if (active >= 0) last[g.id] = g.tabs[active];
      navOf(g.lead)?.classList.add('active');
      const t = document.getElementById('topbar-title'); if (t) t.textContent = g.title;
    },
  };

  function install() {
    BizNav.mount();
    if (typeof window.showPage === 'function' && !window.showPage.__bizNav) {
      const orig = window.showPage;
      const wrapped = function (id) { const r = orig.apply(this, arguments); try { BizNav.sync(id); } catch {} return r; };
      wrapped.__bizNav = true;
      Object.keys(orig).forEach(k => { if (k.startsWith('__')) wrapped[k] = orig[k]; });
      window.showPage = wrapped;
    }
    const active = document.querySelector('.page.active');
    if (active) BizNav.sync(active.id.replace(/^page-/, ''));
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install); else install();
  window.BizNav = BizNav;
})();
