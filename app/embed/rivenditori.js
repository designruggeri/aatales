/*
 * MÖVAT! — box dei rivenditori per altri siti (es. la pagina MÖVAT! del sito Busa Logistica).
 *
 * I dati arrivano dalla web-app (CMS → Rivenditori) a ogni visita: sito e app mostrano sempre
 * le stesse informazioni. Nessun dato riservato: lo script legge solo /api/public/rivenditori.
 *
 * Uso (in un modulo "Codice" di Divi o in un blocco HTML di WordPress):
 *
 *   <div data-movat-rivenditori></div>
 *   <script src="https://movat.busalogistica.it/embed/rivenditori.js" defer></script>
 *
 * Opzioni sul <div> (facoltative):
 *   data-filtri="no"      nasconde i filtri Tutti / Copie disponibili / Preordini attivi
 *   data-preordine="no"   nasconde la voce "Come preordinare MÖVAT!?"
 *   data-stato="no"       nasconde la riga con lo stato del gioco e il prossimo rifornimento
 */
(function () {
  'use strict';
  var script = document.currentScript;
  var BASE = script && script.src ? new URL(script.src).origin : 'https://movat.busalogistica.it';

  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  };
  // Solo link http(s), mailto e tel: qualunque altro valore viene scartato.
  var safeUrl = function (u) { return /^(https?:\/\/|mailto:|tel:\+?[\d]+$)/i.test(String(u || '')) ? String(u) : ''; };

  // Icone (SVG, senza dipendenze dal tema del sito).
  var P = {
    store: 'M4 4h16l1.5 5a3 3 0 0 1-5.5 1.7A3 3 0 0 1 12 12a3 3 0 0 1-4-1.3A3 3 0 0 1 2.5 9L4 4zm1 9.6V20h14v-6.4a4.9 4.9 0 0 1-3-.6 5 5 0 0 1-4 1.3 5 5 0 0 1-4-1.3 4.9 4.9 0 0 1-3 .6zM10 15h4v5h-4z',
    check: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm-1.3 14.2-4-4 1.4-1.4 2.6 2.6 5.6-5.6 1.4 1.4z',
    hourglass: 'M6 2h12v5.2L13.4 12l4.6 4.8V22H6v-5.2l4.6-4.8L6 7.2zm2 2v2.4l4 4.2 4-4.2V4z',
    block: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM4 12a8 8 0 0 1 12.9-6.3L5.7 16.9A8 8 0 0 1 4 12zm8 8a8 8 0 0 1-4.9-1.7L18.3 7.1A8 8 0 0 1 12 20z',
    help: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 17h-2v-2h2zm2.1-7.7-.9.9c-.7.7-1.2 1.3-1.2 2.8h-2v-.5c0-1.1.5-2.1 1.2-2.8l1.2-1.3a2 2 0 1 0-3.4-1.4H8a4 4 0 1 1 7.1 2.3z',
    event: 'M7 2v2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2V2h-2v2H9V2zM5 9h14v11H5zm5.6 9.2-3.1-3.1 1.4-1.4 1.7 1.7 4.2-4.2 1.4 1.4z',
    phone: 'M6.6 10.8a15 15 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.2 11.4 11.4 0 0 0 3.6.6 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.2.2 2.5.6 3.6a1 1 0 0 1-.2 1z',
    pin: 'M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7zm0 9.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5z',
    open: 'M14 3h7v7h-2V6.4l-9.3 9.3-1.4-1.4L17.6 5H14zM5 5h6v2H5v12h12v-6h2v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z',
    mail: 'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zm0 4.2V18h16V8.2l-8 5-8-5zM4.3 6 12 10.8 19.7 6z',
    truck: 'M3 5h11v3h4l3 4v5h-2a3 3 0 0 1-6 0H9a3 3 0 0 1-6 0H1V7a2 2 0 0 1 2-2zm13 5v2h3.5L18 10zM6 16a1 1 0 1 0 0 2 1 1 0 0 0 0-2zm10 0a1 1 0 1 0 0 2 1 1 0 0 0 0-2z',
    chev: 'M7.4 8.6 12 13.2l4.6-4.6L18 10l-6 6-6-6z',
  };
  var ico = function (n) { return '<svg class="mvr-i" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="' + P[n] + '"/></svg>'; };
  var AV = { available: ['Disponibile', 'check'], last: ['Ultime copie', 'hourglass'], soldout: ['Esaurito', 'block'], unverified: ['Disponibilità non verificata', 'help'] };

  var CSS = [
    '.mvr{--mvr-green:#52AE32;--mvr-green-dark:#2E6B1B;--mvr-green-soft:#E8F5E9;--mvr-ink:#111827;--mvr-text:#4B5563;--mvr-muted:#6B7280;--mvr-line:#E5E7EB;font-family:Nunito,"Nunito Sans",Helvetica,Arial,sans-serif;color:var(--mvr-text);text-align:left}',
    '.mvr *{box-sizing:border-box}',
    '.mvr-i{width:1.15em;height:1.15em;fill:currentColor;flex:none;vertical-align:-.2em}',
    '.mvr-top{display:flex;flex-wrap:wrap;gap:12px;align-items:stretch;margin:0 0 20px}',
    '.mvr-status{display:flex;align-items:center;gap:10px;padding:12px 16px;border-radius:16px;background:#fff;border:1px solid var(--mvr-line);font-weight:700;font-size:15px;color:var(--mvr-ink)}',
    '.mvr-status .mvr-i{width:22px;height:22px;color:var(--mvr-green)}',
    '.mvr-status small{display:block;font-weight:600;font-size:13px;color:var(--mvr-muted)}',
    '.mvr-status.st-last{background:#FFF3E5;border-color:#F6C58F}.mvr-status.st-last .mvr-i{color:#E07A12}',
    '.mvr-status.st-soldout{background:#F3F4F6}.mvr-status.st-soldout .mvr-i{color:#6B7280}',
    '.mvr-how{flex:1 1 320px;border-radius:16px;background:#fff;border:1px solid var(--mvr-green);overflow:hidden}',
    '.mvr-how summary{list-style:none;cursor:pointer;display:flex;align-items:center;gap:10px;padding:12px 16px;font-weight:800;font-size:15px;color:var(--mvr-ink)}',
    '.mvr-how summary::-webkit-details-marker{display:none}',
    '.mvr-how summary .mvr-tag{padding:3px 8px 2px;border-radius:6px;background:#FFC300;color:#3d2e00;font:400 11px/1.1 "Titan One",fantasy;letter-spacing:.04em;text-transform:uppercase;white-space:nowrap}',
    '.mvr-how summary .mvr-chev{margin-left:auto;width:28px;height:28px;border-radius:50%;background:var(--mvr-green);color:#fff;display:grid;place-items:center;transition:transform .2s}',
    '.mvr-how[open] summary .mvr-chev{transform:rotate(180deg)}',
    '.mvr-how ol{margin:0;padding:0 16px 0 44px;font-size:15px;line-height:1.5;font-weight:600}',
    '.mvr-how li{margin:0 0 6px;padding:0}',
    '.mvr-how li b{color:var(--mvr-ink)}',
    '.mvr-how p{margin:8px 16px 14px;padding-top:8px;border-top:1px dashed var(--mvr-line);font-weight:800;font-size:14px;color:var(--mvr-green-dark)}',
    '.mvr-filters{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 20px}',
    '.mvr-chip{appearance:none;border:1px solid var(--mvr-line);background:#fff;border-radius:999px;padding:9px 16px;font:800 14px/1.2 Nunito,"Nunito Sans",Helvetica,Arial,sans-serif;color:#374151;cursor:pointer;display:inline-flex;align-items:center;gap:6px}',
    '.mvr-chip[aria-pressed="true"]{background:var(--mvr-green);border-color:var(--mvr-green);color:#fff}',
    '.mvr-chip:focus-visible,.mvr-btn:focus-visible,.mvr-how summary:focus-visible{outline:3px solid #1E88E5;outline-offset:2px}',
    '.mvr-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:24px}',
    '.mvr-card{background:#fff;border:1px solid var(--mvr-line);border-radius:24px;padding:24px;box-shadow:0 1px 3px rgba(0,0,0,.06);display:flex;flex-direction:column}',
    '.mvr-head{display:flex;align-items:center;gap:16px}',
    '.mvr-ic{flex:none;width:58px;height:58px;border-radius:10px;background:var(--mvr-green-soft);color:var(--mvr-green);display:grid;place-items:center}',
    '.mvr-ic .mvr-i{width:26px;height:26px}',
    '.mvr-card h3{margin:0 0 4px;padding:0;font:400 19px/1.2 "Titan One",fantasy;color:var(--mvr-ink)}',
    '.mvr-city{margin:0;padding:0;font-weight:700;font-size:13px;line-height:1.4;color:var(--mvr-muted)}',
    '.mvr-tags{display:flex;flex-wrap:wrap;gap:6px;margin-top:16px}',
    '.mvr-av,.mvr-pre{display:inline-flex;align-items:center;gap:5px;padding:5px 10px 5px 8px;border-radius:999px;font-weight:800;font-size:13px;line-height:1.2}',
    '.mvr-av.av-available{background:#E5F4D9;color:var(--mvr-green-dark);box-shadow:inset 0 0 0 1px #A8D88F}',
    '.mvr-av.av-last{background:#FFF1E0;color:#8A4500;box-shadow:inset 0 0 0 1px #F6C58F}',
    '.mvr-av.av-soldout{background:#ECEEEB;color:#5D655A}',
    '.mvr-av.av-unverified{background:#fff;color:var(--mvr-muted);box-shadow:inset 0 0 0 1px var(--mvr-line)}',
    '.mvr-pre{background:#155200;color:#fff}.mvr-pre .mvr-i{color:#B7F338}',
    '.mvr-note,.mvr-date{margin:8px 0 0;padding:0;font-size:13px;font-weight:700;line-height:1.4;color:var(--mvr-muted)}',
    '.mvr-preinfo{margin:10px 0 0;padding:8px 10px;border-radius:12px;background:#F0F7EC;font-size:14px;font-weight:600;line-height:1.45}',
    '.mvr-addr{margin:16px 0 20px;padding:0;font-weight:600;font-size:15px;line-height:1.6;color:var(--mvr-text)}',
    '.mvr-addr a{font-weight:700;color:var(--mvr-green-dark);text-decoration:none}',
    '.mvr-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:auto}',
    '.mvr-btn{display:inline-flex;align-items:center;gap:8px;padding:12px 16px;border-radius:12px;background:#F3F4F6;color:#374151;font-weight:800;font-size:14px;line-height:1.4;text-decoration:none;transition:background-color .3s,color .3s}',
    '.mvr-btn:hover{background:var(--mvr-green);color:#fff}',
    '.mvr-btn .mvr-i{color:var(--mvr-green)}.mvr-btn:hover .mvr-i{color:#fff}',
    '.mvr-empty{padding:24px;border-radius:24px;background:#fff;border:1px dashed var(--mvr-line);text-align:center;font-weight:700}',
    '.mvr-empty a{color:var(--mvr-green-dark)}',
    '.mvr-foot{margin:16px 0 0;font-size:13px;font-weight:600;color:var(--mvr-muted)}',
    '.mvr-foot a{color:var(--mvr-green-dark);font-weight:800}',
    '@media (prefers-reduced-motion:reduce){.mvr-how summary .mvr-chev,.mvr-btn{transition:none}}',
  ].join('\n');

  function addCss() {
    if (document.getElementById('mvr-css')) return;
    var st = document.createElement('style'); st.id = 'mvr-css'; st.textContent = CSS;
    document.head.appendChild(st);
  }

  function card(r) {
    var av = AV[r.availability] || AV.unverified, verified = r.availability !== 'unverified';
    var siteLabel = (r.availability === 'available' || r.availability === 'last') ? r.websiteLabel : 'Sito del negozio';
    var place = [r.zip, r.city].filter(Boolean).join(' ') + (r.province && r.province !== r.city ? ' (' + r.province + ')' : '');
    var tel = safeUrl(r.phoneHref), maps = safeUrl(r.mapsUrl), web = safeUrl(r.website), mail = r.shopEmail ? safeUrl('mailto:' + r.shopEmail) : '';
    var day = r.availabilityUpdatedAt ? new Date(r.availabilityUpdatedAt + 'T12:00:00').toLocaleDateString('it-IT', { day: 'numeric', month: 'long' }) : '';
    return '<article class="mvr-card av-' + esc(r.availability) + '">' +
      '<div class="mvr-head"><span class="mvr-ic">' + ico('store') + '</span><div><h3>' + esc(r.name) + '</h3><p class="mvr-city">' + esc([r.city, r.province].filter(Boolean).join(' · ')) + '</p></div></div>' +
      '<div class="mvr-tags"><span class="mvr-av av-' + esc(r.availability) + '">' + ico(av[1]) + esc(av[0]) + '</span>' +
        (r.preordersActive ? '<span class="mvr-pre">' + ico('event') + 'Preordini attivi</span>' : '') + '</div>' +
      (verified ? (day ? '<p class="mvr-date">Aggiornato il ' + esc(day) + '</p>' : '') : '<p class="mvr-note">Chiama il negozio per sapere se ha copie prima di andare.</p>') +
      (r.preordersActive && r.preorderInfo ? '<p class="mvr-preinfo"><b>Come preordinare qui:</b> ' + esc(r.preorderInfo) + '</p>' : '') +
      '<p class="mvr-addr">' + esc(r.address) + (place.trim() ? '<br>' + esc(place) : '') + (tel ? '<br>Tel <a href="' + esc(tel) + '">' + esc(r.phone) + '</a>' : '') + '</p>' +
      '<div class="mvr-actions">' +
        (maps ? '<a class="mvr-btn" href="' + esc(maps) + '" target="_blank" rel="noopener">' + ico('pin') + 'Indicazioni</a>' : '') +
        (web ? '<a class="mvr-btn" href="' + esc(web) + '" target="_blank" rel="noopener">' + ico('open') + esc(siteLabel || 'Sito del negozio') + '</a>' : '') +
        (mail ? '<a class="mvr-btn" href="' + esc(mail) + '">' + ico('mail') + 'Email</a>' : '') +
      '</div></article>';
  }

  function render(el, data) {
    var opt = function (k) { return (el.getAttribute('data-' + k) || '').toLowerCase() !== 'no'; };
    var g = data.game || {}, list = data.retailers || [], campaign = !!g.preorderCampaign;
    var f = { disp: false, pre: false };
    var page = data.page || BASE + '/rivenditori';
    var top = '';
    if (opt('stato') && g.statusLabel) {
      var sIco = { available: 'check', last: 'hourglass', soldout: 'block', incoming: 'truck' }[g.status] || 'truck';
      top += '<div class="mvr-status st-' + esc(g.status) + '">' + ico(sIco) + '<span>' + esc(g.statusLabel) +
        (g.restock && g.status !== 'available' ? '<small>Prossimo rifornimento: ' + esc(g.restock) + '</small>' : '') + '</span></div>';
    }
    if (opt('preordine') && campaign) {
      top += '<details class="mvr-how"><summary><span class="mvr-tag">Carico extra!</span>Come preordinare MÖVAT!?<span class="mvr-chev">' + ico('chev') + '</span></summary><ol>' +
        '<li><b>Scegli uno dei rivenditori aderenti.</b></li><li><b>Acquista e paga il gioco</b> direttamente presso il negozio.</li><li><b>Ritira la tua copia</b> non appena tornerà disponibile.</li></ol>' +
        '<p>' + (g.restock ? 'Nuove copie previste indicativamente per ' + esc(g.restock) + '.' : 'Nuove copie in arrivo a breve.') + '</p></details>';
    }
    var filters = opt('filtri') ? '<div class="mvr-filters" role="group" aria-label="Filtra i rivenditori">' +
      '<button type="button" class="mvr-chip" data-mvr-f="">Tutti i rivenditori</button>' +
      '<button type="button" class="mvr-chip" data-mvr-f="disp">' + ico('check') + 'Copie disponibili</button>' +
      (campaign ? '<button type="button" class="mvr-chip" data-mvr-f="pre">' + ico('event') + 'Preordini attivi</button>' : '') + '</div>' : '';
    el.innerHTML = '<div class="mvr">' + (top ? '<div class="mvr-top">' + top + '</div>' : '') + filters + '<div class="mvr-list" aria-live="polite"></div></div>';
    var $list = el.querySelector('.mvr-list');
    function draw() {
      el.querySelectorAll('[data-mvr-f]').forEach(function (b) {
        var k = b.getAttribute('data-mvr-f'); b.setAttribute('aria-pressed', String(k ? f[k] : !f.disp && !f.pre));
      });
      var out = list.filter(function (r) {
        return (!f.disp || r.availability === 'available' || r.availability === 'last') && (!f.pre || r.preordersActive);
      });
      if (!out.length) {
        $list.innerHTML = '<div class="mvr-empty">' + (f.pre && !list.some(function (r) { return r.preordersActive; })
          ? 'I negozi stanno confermando l’adesione ai preordini: torna a controllare presto.'
          : list.length ? 'Nessun negozio con questi filtri. Prova a toglierne uno oppure chiama il negozio più vicino.' : 'L’elenco dei negozi è in aggiornamento.') + '</div>';
        return;
      }
      $list.innerHTML = '<div class="mvr-grid">' + out.map(card).join('') + '</div>';
    }
    el.addEventListener('click', function (e) {
      var b = e.target.closest('[data-mvr-f]'); if (!b || !el.contains(b)) return;
      var k = b.getAttribute('data-mvr-f');
      if (!k) { f.disp = false; f.pre = false; } else f[k] = !f[k];
      draw();
    });
    draw();
  }

  function fail(el) {
    el.innerHTML = '<div class="mvr"><div class="mvr-empty">Non riusciamo a caricare l’elenco dei negozi in questo momento. <a href="' + esc(BASE) + '/rivenditori" target="_blank" rel="noopener">Apri la pagina dei negozi</a></div></div>';
  }

  function start() {
    var els = document.querySelectorAll('[data-movat-rivenditori]');
    if (!els.length) return;
    addCss();
    els.forEach(function (el) { if (!el.innerHTML.trim()) el.innerHTML = '<div class="mvr"><p class="mvr-foot">Caricamento dei negozi…</p></div>'; });
    fetch(BASE + '/api/public/rivenditori', { mode: 'cors', credentials: 'omit' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (data) { els.forEach(function (el) { render(el, data); }); })
      .catch(function () { els.forEach(fail); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
