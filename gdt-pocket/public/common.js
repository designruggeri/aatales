// Funzioni condivise tra app e CMS.
(function () {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  async function api(path, opts = {}) {
    const o = Object.assign({ method: 'GET', headers: {} }, opts);
    if (o.body && !(o.body instanceof Blob) && typeof o.body !== 'string') {
      o.body = JSON.stringify(o.body);
      o.headers['Content-Type'] = 'application/json';
    }
    const r = await fetch(path, o);
    let data = null;
    try { data = await r.json(); } catch { /* vuoto */ }
    if (!r.ok) {
      const err = new Error((data && data.error) || `Errore ${r.status}`);
      err.status = r.status;
      throw err;
    }
    return data;
  }

  function toastBox() {
    let b = document.querySelector('.toasts');
    if (!b) { b = document.createElement('div'); b.className = 'toasts'; document.body.appendChild(b); }
    return b;
  }
  function toast(msg, kind = '', ms = 3500, ic) {
    const t = document.createElement('div');
    t.className = 'toast ' + kind;
    const name = ic || { err: 'alert', ok: 'check', big: 'bell' }[kind] || 'info';
    t.innerHTML = `${icon(name)}<span>${esc(msg)}</span>`;
    t.title = 'Tocca per chiudere';
    t.addEventListener('click', () => t.remove());
    const box = toastBox();
    box.appendChild(t);
    while (box.children.length > 3) box.firstElementChild.remove();
    setTimeout(() => { t.style.transition = 'opacity .3s'; t.style.opacity = '0'; setTimeout(() => t.remove(), 300); }, ms);
  }

  // Finestra modale. content: stringa HTML. Restituisce l'elemento e una funzione close.
  function modal({ title, body, footer, wide, onClose }) {
    const bg = document.createElement('div');
    bg.className = 'modal-bg';
    bg.innerHTML = `<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">
      <div class="modal-h"><h3>${esc(title)}</h3><button class="btn ghost icon" data-close aria-label="Chiudi">${icon('x')}</button></div>
      <div class="modal-b">${body || ''}</div>
      ${footer ? `<div class="modal-f">${footer}</div>` : ''}
    </div>`;
    const close = () => { bg.remove(); document.removeEventListener('keydown', onKey); onClose && onClose(); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    bg.addEventListener('mousedown', (e) => { if (e.target === bg) close(); });
    bg.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
    document.addEventListener('keydown', onKey);
    document.body.appendChild(bg);
    const first = bg.querySelector('input:not([type=hidden]), textarea, select');
    if (first) setTimeout(() => first.focus(), 30);
    return { el: bg, close };
  }

  function confirmBox(text, okLabel = 'Conferma', danger = true) {
    return new Promise((resolve) => {
      let done = false;
      const m = modal({
        title: 'Conferma',
        body: `<p style="margin:0">${esc(text)}</p>`,
        footer: `<button class="btn" data-close>Annulla</button><button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${esc(okLabel)}</button>`,
        onClose: () => { if (!done) resolve(false); },
      });
      m.el.querySelector('[data-ok]').addEventListener('click', () => { done = true; m.close(); resolve(true); });
    });
  }

  // Lightbox con navigazione tra più immagini.
  function lightbox(items, index = 0) {
    if (!items.length) return;
    let i = index;
    let deg = 0;
    const lb = document.createElement('div');
    lb.className = 'lightbox';
    // Rotazione di 90° in 90°: di traverso l'immagine usa altezza e larghezza scambiate dello schermo.
    const turn = () => {
      const img = lb.querySelector('img');
      if (!img) return;
      const side = Math.abs(deg / 90) % 2 === 1;
      img.classList.toggle('side', side);
      img.style.transform = deg ? `rotate(${deg}deg)` : '';
    };
    const draw = () => {
      const it = items[i];
      deg = 0;
      lb.innerHTML = `<div class="lb-stage">${it.src ? `<img src="${esc(it.src)}" alt="">` : `<div class="lb-word word-face">${esc(it.text || it.caption || '')}</div>`}</div>${it.caption ? `<div class="cap">${esc(it.caption)}</div>` : ''}
        <div class="nav">${items.length > 1 ? `<button class="btn" data-p aria-label="Precedente">${icon('chevronLeft')}</button><span style="color:#fff;align-self:center">${i + 1} / ${items.length}</span><button class="btn" data-n aria-label="Successiva">${icon('chevronRight')}</button>` : ''}
          <button class="btn" data-rl aria-label="Ruota a sinistra" title="Ruota a sinistra">${icon('rotateCcw')}</button><button class="btn" data-rr aria-label="Ruota a destra" title="Ruota a destra">${icon('rotateCw')}</button><button class="btn" data-x aria-label="Chiudi">${icon('x')}</button></div>`;
    };
    const close = () => { lb.remove(); document.removeEventListener('keydown', key); };
    const key = (e) => {
      if (e.key === 'Escape') close();
      if (e.key === 'ArrowRight') { i = (i + 1) % items.length; draw(); }
      if (e.key === 'ArrowLeft') { i = (i - 1 + items.length) % items.length; draw(); }
      if (e.key === 'r' || e.key === 'R') { deg += e.key === 'r' ? 90 : -90; turn(); }
    };
    lb.addEventListener('click', (e) => {
      if (e.target.closest('[data-n]')) { i = (i + 1) % items.length; draw(); return; }
      if (e.target.closest('[data-p]')) { i = (i - 1 + items.length) % items.length; draw(); return; }
      if (e.target.closest('[data-rr]')) { deg += 90; turn(); return; }
      if (e.target.closest('[data-rl]')) { deg -= 90; turn(); return; }
      if (e.target.closest('img')) return;
      close();
    });
    document.addEventListener('keydown', key);
    draw();
    document.body.appendChild(lb);
  }

  const pad = (n) => String(n).padStart(2, '0');
  function fmtTime(iso, withDate) {
    const d = new Date(iso);
    const t = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    if (!withDate) return t;
    return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${t}`;
  }
  function fmtDay(iso) {
    const d = new Date(iso);
    const today = new Date();
    if (d.toDateString() === today.toDateString()) return 'Oggi';
    const y = new Date(today); y.setDate(y.getDate() - 1);
    if (d.toDateString() === y.toDateString()) return 'Ieri';
    return d.toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  }

  function initials(name) {
    return String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
  }
  function colorFor(s) {
    let h = 0;
    for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) % 360;
    return ['#FF71CE', '#86CCCA', '#FFCE5C', '#6A7BB4', '#F7A56B'][h % 5];
  }


  // Set di icone in stile Lucide (24x24, tratto 2), come SVG in linea.
  const ICONS = {
    cards: '<rect x="3" y="5" width="12" height="16" rx="2" transform="rotate(-10 9 13)"/><rect x="9" y="3" width="12" height="16" rx="2"/>',
    dice: '<rect width="18" height="18" x="3" y="3" rx="3"/><path d="M8 8h.01M16 8h.01M12 12h.01M8 16h.01M16 16h.01"/>',
    trophy: '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6M18 9h1.5a2.5 2.5 0 0 0 0-5H18M4 22h16M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>',
    book: '<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2zM22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>',
    message: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
    history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5M12 7v5l4 2"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
    user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
    plus: '<path d="M5 12h14M12 5v14"/>',
    shuffle: '<path d="m18 14 4 4-4 4M18 2l4 4-4 4M2 18h1.97a4 4 0 0 0 3.3-1.7l5.45-7.6A4 4 0 0 1 16.03 7H22M2 6h1.97a4 4 0 0 1 3.6 2.2M22 18h-6.04a4 4 0 0 1-3.3-1.8l-.36-.45"/>',
    recycle: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8M21 3v5h-5M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16M8 16H3v5"/>',
    reset: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5"/>',
    rotateCw: '<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/>',
    rotateCcw: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
    orient: '<rect x="3" y="7" width="10" height="14" rx="2"/><rect x="11" y="3" width="10" height="7" rx="2"/><path d="M17 14a4 4 0 0 1-4 4"/>',
    trash: '<path d="M3 6h18M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
    toTop: '<path d="M5 3h14M18 13l-6-6-6 6M12 7v14"/>',
    megaphone: '<path d="m3 11 18-5v12L3 14v-3zM11.6 16.8a3 3 0 1 1-5.8-1.6"/>',
    pencil: '<path d="M21.17 6.81a1 1 0 0 0-3.99-3.99L3.84 16.17a2 2 0 0 0-.5.83l-1.32 4.35a.5.5 0 0 0 .62.62l4.35-1.32a2 2 0 0 0 .83-.5z"/>',
    skip: '<path d="M5 4l10 8-10 8zM19 5v14"/>',
    note: '<path d="M15.5 3H5a2 2 0 0 0-2 2v14c0 1.1.9 2 2 2h14a2 2 0 0 0 2-2V8.5L15.5 3ZM15 3v6h6"/>',
    qr: '<rect width="5" height="5" x="3" y="3" rx="1"/><rect width="5" height="5" x="16" y="3" rx="1"/><rect width="5" height="5" x="3" y="16" rx="1"/><path d="M21 16h-3a2 2 0 0 0-2 2v3M21 21v.01M12 7v3a2 2 0 0 1-2 2H7M3 12h.01M12 3h.01M12 16v.01M16 12h1M21 12v.01M12 21v-1"/>',
    sliders: '<path d="M20 7h-9M14 17H5"/><circle cx="17" cy="17" r="3"/><circle cx="7" cy="7" r="3"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    checklist: '<path d="m3 7 2 2 4-4"/><path d="m3 17 2 2 4-4"/><path d="M13 6h8"/><path d="M13 12h8"/><path d="M13 18h8"/>',
    box: '<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>',
    search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20M2 12h20"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
    file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7ZM14 2v4a2 2 0 0 0 2 2h4M10 9H8M16 13H8M16 17H8"/>',
    image: '<rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21"/>',
    upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
    home: '<path d="M3 10a2 2 0 0 1 .71-1.53l7-6a2 2 0 0 1 2.58 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM9 21v-8h6v8"/>',
    chevronLeft: '<path d="m15 18-6-6 6-6"/>',
    chevronRight: '<path d="m9 18 6-6-6-6"/>',
    bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
    sparkles: '<path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"/>',
    external: '<path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
    alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3M12 9v4M12 17h.01"/>',
    info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
    door: '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3"/>',
    key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6M15.5 7.5l3 3L22 7l-3-3"/>',
    clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
    compass: '<circle cx="12" cy="12" r="10"/><path d="m16.24 7.76-2.12 6.36-6.36 2.12 2.12-6.36z"/>',
    phone: '<rect width="14" height="20" x="5" y="2" rx="2"/><path d="M12 18h.01"/>',
    ban: '<circle cx="12" cy="12" r="10"/><path d="m4.9 4.9 14.2 14.2"/>',
    eyeOff: '<path d="M9.88 9.88a3 3 0 1 0 4.24 4.24M10.73 5.08A10.4 10.4 0 0 1 12 5c7 0 10 7 10 7a13.2 13.2 0 0 1-1.67 2.68M6.61 6.61A13.5 13.5 0 0 0 2 12s3 7 10 7a9.7 9.7 0 0 0 5.39-1.61M2 2l20 20"/>',
    crown: '<path d="M11.56 3.27a.5.5 0 0 1 .88 0l2.95 5.6a1 1 0 0 0 1.52.29l4.27-3.66a.5.5 0 0 1 .82.5l-2.83 10.25a1 1 0 0 1-.96.75H5.8a1 1 0 0 1-.97-.75L2.01 6.01a.5.5 0 0 1 .82-.51l4.27 3.66a1 1 0 0 0 1.52-.29zM5 21h14"/>',
    copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
    moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
    medal: '<circle cx="12" cy="15" r="6"/><path d="M8.2 10.2 5 2h4l3 6 3-6h4l-3.2 8.2"/>',
    dot: '<circle cx="12" cy="12" r="3"/>',
  };
  function icon(name, cls = '') {
    return `<svg class="ico ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ICONS.dot}</svg>`;
  }

  // Scheletri animati al posto degli spinner.
  function skeleton(kind = 'block', n = 3) {
    if (kind === 'line') return `<span class="skel skel-line" style="width:9em"></span>`;
    if (kind === 'cards') return `<div class="games">${Array.from({ length: n }, () => '<div class="skel skel-card"></div>').join('')}</div>`;
    return `<div class="skel-wrap">${Array.from({ length: n }, (_, i) => `<div class="skel skel-line" style="width:${[92, 76, 84, 60][i % 4]}%"></div>`).join('')}</div>`;
  }

  // Tema chiaro/scuro: segue il sistema, con scelta manuale salvata sul dispositivo.
  function getTheme() { try { return localStorage.getItem('gdt.theme'); } catch { return null; } }
  function applyTheme(t) {
    if (t) document.documentElement.setAttribute('data-theme', t); else document.documentElement.removeAttribute('data-theme');
  }
  applyTheme(getTheme());
  function themeToggle(btn) {
    const isDark = () => (document.documentElement.getAttribute('data-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark';
    const draw = () => { btn.innerHTML = icon(isDark() ? 'sun' : 'moon'); btn.title = isDark() ? 'Tema chiaro' : 'Tema scuro'; btn.setAttribute('aria-label', btn.title); };
    btn.addEventListener('click', () => { const t = isDark() ? 'light' : 'dark'; applyTheme(t); try { localStorage.setItem('gdt.theme', t); } catch { /* privato */ } draw(); });
    draw();
  }

  const LOGO = '<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="11" cy="12" r="8" fill="#FF71CE"/><path d="M15 28 23 12l8 16z" fill="#86CCCA"/><rect x="3" y="20" width="9" height="9" rx="1.5" fill="#FFCE5C" transform="rotate(-12 7.5 24.5)"/><path d="M14 6c2-3 4 3 6 0s4 3 6 0" fill="none" stroke="#6A7BB4" stroke-width="2.4" stroke-linecap="round"/></svg>';

  window.GDT = { esc, api, toast, modal, confirmBox, lightbox, fmtTime, fmtDay, initials, colorFor, LOGO, icon, skeleton, themeToggle };
})();
