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
  function toast(msg, kind = '', ms = 3500) {
    const t = document.createElement('div');
    t.className = 'toast ' + kind;
    t.textContent = msg;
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
      <div class="modal-h"><h3>${esc(title)}</h3><button class="btn ghost icon" data-close aria-label="Chiudi">✕</button></div>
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
    const lb = document.createElement('div');
    lb.className = 'lightbox';
    const draw = () => {
      const it = items[i];
      lb.innerHTML = `<img src="${esc(it.src)}" alt="">${it.caption ? `<div class="cap">${esc(it.caption)}</div>` : ''}
        ${items.length > 1 ? `<div class="nav"><button class="btn" data-p>‹ Prec.</button><span style="color:#fff;align-self:center">${i + 1} / ${items.length}</span><button class="btn" data-n>Succ. ›</button></div>` : ''}`;
    };
    const close = () => { lb.remove(); document.removeEventListener('keydown', key); };
    const key = (e) => {
      if (e.key === 'Escape') close();
      if (e.key === 'ArrowRight') { i = (i + 1) % items.length; draw(); }
      if (e.key === 'ArrowLeft') { i = (i - 1 + items.length) % items.length; draw(); }
    };
    lb.addEventListener('click', (e) => {
      if (e.target.closest('[data-n]')) { i = (i + 1) % items.length; draw(); return; }
      if (e.target.closest('[data-p]')) { i = (i - 1 + items.length) % items.length; draw(); return; }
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
    return `hsl(${h} 45% 42%)`;
  }

  const LOGO = '<svg viewBox="0 0 24 24" fill="none"><rect x="3" y="3" width="18" height="18" rx="4" fill="#fff"/><circle cx="8" cy="8" r="1.7" fill="#ff5100"/><circle cx="16" cy="16" r="1.7" fill="#ff5100"/><circle cx="12" cy="12" r="1.7" fill="#262450"/><circle cx="16" cy="8" r="1.7" fill="#262450"/><circle cx="8" cy="16" r="1.7" fill="#262450"/></svg>';

  window.GDT = { esc, api, toast, modal, confirmBox, lightbox, fmtTime, fmtDay, initials, colorFor, LOGO };
})();
