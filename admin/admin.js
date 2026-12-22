/* MÖVAT! — CMS (vanilla JS, routing via hash). */
(function () {
  'use strict';

  const $root = document.getElementById('root');
  let DATA = null;
  let ME = null;

  /* ---------------- Utility ---------------- */
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = (n, cls = '') => `<span class="ms ${cls}" aria-hidden="true">${n}</span>`;
  const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const pad2 = (n) => String(n).padStart(2, '0');
  const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString('it-IT', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
  const fmtAvg = (sum, count) => (count ? (sum / count).toLocaleString('it-IT', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : '—');
  const asset = (u) => (!u ? '' : /^(https?:)?\//.test(u) ? u : '/' + u);
  const STATUS = { pending: 'In attesa', published: 'Pubblicata', rejected: 'Rifiutata' };
  // Giocatori: "2", "2–5" oppure "5+" (stesse regole dell'app).
  function parsePlayers(v) {
    const t = String(v || '').trim(); let m;
    if ((m = t.match(/^(\d+)\s*(\+|o più)$/))) return { from: m[1], to: '', plus: true };
    if ((m = t.match(/^(\d+)\s*[–-]\s*(\d+)$/))) return { from: m[1], to: m[2], plus: false };
    if ((m = t.match(/^(\d+)$/))) return { from: m[1], to: m[1], plus: false };
    return { from: '', to: '', plus: false };
  }
  function playersFrom(from, to, plus) {
    const a = String(from || '').trim(), b = String(to || '').trim();
    if (!a && !b) return { value: '', error: plus ? 'Inserisci il numero minimo prima del “+”.' : '' };
    if (!a) return { value: '', error: 'Inserisci anche il numero minimo di giocatori.' };
    const na = Number(a);
    if (!(na >= 1)) return { value: '', error: 'Il numero di giocatori deve essere almeno 1.' };
    if (plus) return { value: `${na}+`, error: '' };
    if (!b || Number(b) === na) return { value: String(na), error: '' };
    if (Number(b) < na) return { value: '', error: 'Il primo numero di giocatori deve essere più piccolo del secondo.' };
    return { value: `${na}–${Number(b)}`, error: '' };
  }
  const statusBadge = (s) => `<span class="badge ${s}">${STATUS[s] || s}</span>`;
  let toastTimer;
  function toast(msg, err) {
    const t = document.getElementById('toast');
    t.textContent = msg; t.className = 'toast show' + (err ? ' err' : '');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2800);
  }

  async function api(method, url, body) {
    const res = await fetch('/api/admin/' + url, {
      method, credentials: 'same-origin',
      headers: { 'X-Movat-Cms': '1', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const out = await res.json().catch(() => ({}));
    if (res.status === 401 && !['login', 'password', 'me'].includes(url)) { ME = null; DATA = null; go('#/login'); throw new Error('Sessione scaduta: accedi di nuovo.'); }
    if (!res.ok) throw new Error(out.error || 'Operazione non riuscita');
    return out;
  }
  async function reload() { DATA = await api('GET', 'data'); document.documentElement.style.setProperty('--card-ratio', DATA.settings.cardRatio); }
  // Esegue un salvataggio, ricarica i dati e mostra un messaggio.
  async function act(btn, fn, okMsg) {
    const label = btn?.innerHTML; if (btn) { btn.disabled = true; btn.innerHTML = icon('progress_activity', 'spin') + 'Attendi…'; }
    try { const r = await fn(); await reload(); if (okMsg) toast(okMsg); return r ?? true; }
    catch (e) { toast(e.message, true); return false; }
    finally { if (btn && document.body.contains(btn)) { btn.disabled = false; btn.innerHTML = label; } }
  }
  function readFileB64(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(',')[1]); r.onerror = reject; r.readAsDataURL(file);
    });
  }
  const cardById = (id) => DATA.cards.find((c) => c.id === id);
  // Carte citate da una FAQ (una FAQ può riguardare più carte).
  const faqCards = (f) => (Array.isArray(f.cardIds) ? f.cardIds : f.cardId ? [f.cardId] : []);
  const sortedCards = () => [...DATA.cards].sort((a, b) => a.number - b.number);
  const modeTotal = (m) => Object.values(m.cards || {}).reduce((a, b) => a + b, 0);
  function cardArt(c) {
    if (c.image) return `<div class="card-art"><img class="real" src="${esc(asset(c.image))}" alt=""></div>`;
    return `<div class="card-art"><div class="art-bg"></div><div class="art-name">${esc(c.name)}</div>
      <div class="art-icon" style="background:${esc(c.color || '#439626')}">${icon(esc(c.icon || 'style'))}</div>
      <img class="art-truck" src="/assets/img/camioncino.png" alt=""><div class="art-num">${esc(c.number)}</div></div>`;
  }
  // Avviso per le modifiche non salvate.
  let dirty = false;
  window.addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });
  function watchDirty(form) { dirty = false; form.addEventListener('input', () => { dirty = true; }); }

  /* ---------------- Router ---------------- */
  const go = (h) => { if (location.hash === h) route(); else location.hash = h; };
  let lastHash = location.hash;
  // A ogni cambio di sezione i dati vengono riletti dal server (es. nuove proposte o voti).
  let stale = false;
  window.addEventListener('hashchange', () => {
    if (dirty && !confirm('Ci sono modifiche non salvate. Vuoi uscire comunque?')) { history.replaceState(null, '', lastHash); return; }
    dirty = false; stale = true; route();
  });

  const NAV = [
    ['', 'dashboard', 'Panoramica'],
    ['carte', 'style', 'Carte'],
    ['modalita', 'stadia_controller', 'Modalità'],
    ['carte-proposte', 'draw', 'Carte proposte'],
    ['voti', 'star', 'Voti'],
    ['messaggi', 'mail', 'Messaggi'],
    ['come-giocare', 'smart_display', 'Come giocare'],
    ['rivenditori', 'storefront', 'Rivenditori'],
    ['faq', 'help', 'FAQ'],
    ['impostazioni', 'tune', 'Testi e impostazioni'],
    ['backup', 'cloud_download', 'Backup'],
  ];

  async function route() {
    lastHash = location.hash;
    const parts = location.hash.replace(/^#\/?/, '').split('?')[0].split('/').filter(Boolean).map(decodeURIComponent);
    if (!ME) {
      try { ME = await api('GET', 'me'); } catch { ME = null; }
    }
    if (!ME) return viewLogin();
    if (parts[0] === 'login') return go('#/');
    if (DATA && stale) { stale = false; try { await reload(); ME = { ...ME, ...(await api('GET', 'me')) }; } catch { /* si usano i dati già caricati */ } }
    if (!DATA) { $root.innerHTML = `<div class="empty">${icon('progress_activity', 'spin')} Caricamento…</div>`; try { await reload(); } catch (e) { $root.innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; } }
    const [sec, id] = parts;
    const views = { carte: id === 'importa' ? viewImport : id === 'audio' ? viewAudioImport : id ? viewCard : viewCards, modalita: id ? viewMode : viewModes, 'carte-proposte': id ? viewUserCardAdmin : viewUserCardsAdmin, voti: viewVotes, messaggi: viewMessages, 'come-giocare': id ? viewTutorial : viewTutorials, rivenditori: id ? viewRetailer : viewRetailers, faq: id ? viewFaqItem : viewFaq, impostazioni: viewSettings, backup: viewBackup };
    const view = sec ? views[sec] : viewDashboard;
    if (!view) return go('#/');
    const pending = DATA.modes.filter((m) => m.status === 'pending').length;
    const pendingCards = (DATA.userCards || []).filter((c) => c.status === 'pending').length;
    const newMsgs = (DATA.messages || []).filter((m) => m.status === 'new').length;
    const secSt = ME.security || {};
    $root.innerHTML = `<div class="layout">
      <nav class="side" aria-label="Sezioni del CMS">
        <a class="brand" href="#/"><img src="/assets/img/logo-movat.png" alt="MÖVAT!"><span>CMS</span></a>
        ${NAV.map(([k, ic, l]) => `<a class="nav-link" href="#/${k}" ${(sec || '') === k ? 'aria-current="page"' : ''}>${icon(ic)}<span class="lbl">${l}</span>${k === 'modalita' && pending ? `<span class="badge count" title="Proposte in attesa">${pending}</span>` : ''}${k === 'carte-proposte' && pendingCards ? `<span class="badge count" title="Carte in attesa">${pendingCards}</span>` : ''}${k === 'messaggi' && newMsgs ? `<span class="badge count" title="Messaggi nuovi">${newMsgs}</span>` : ''}</a>`).join('')}
        <div class="bottom">
          <a class="nav-link" href="/" target="_blank" rel="noopener">${icon('open_in_new')}<span class="lbl">Apri l’app</span></a>
          <a class="nav-link" href="#" id="logout">${icon('logout')}<span class="lbl">Esci</span></a>
        </div>
      </nav>
      <main class="main" id="main"></main>
      ${ME.restartNeeded ? `<div class="restart-banner" role="alert">${icon('restart_alt')}<span><b>Riavvia il server.</b> I file del progetto sono stati aggiornati ma il server sta ancora usando la versione precedente: alcune modifiche (come il logo o i nuovi campi) potrebbero non essere salvate. Nel Terminale premi <b>Ctrl + C</b>, poi avvia di nuovo <code>node server/server.js</code> e ricarica questa pagina.</span></div>` : ''}
    </div>`;
    document.getElementById('logout').onclick = async (e) => {
      e.preventDefault(); await api('POST', 'logout', {}).catch(() => {}); ME = null; DATA = null; go('#/login');
    };
    const $main = document.getElementById('main');
    const secBanner = secSt.antibot === 'misconfigured' ? `<div class="notice warn" style="margin-bottom:16px;border-color:var(--red)">${icon('gpp_bad')}<span><b>Antibot non configurato in produzione:</b> voti, proposte e messaggi vengono rifiutati finché non imposti <code>TURNSTILE_SITE_KEY</code> e <code>TURNSTILE_SECRET_KEY</code> sul server. <a href="#/impostazioni?sezione=protezioni">Dettagli</a></span></div>`
        : secSt.antibot === 'off' ? `<div class="notice" style="margin-bottom:16px">${icon('science')}<span>Modalità sviluppo: l’antibot Turnstile non è configurato e i controlli antibot vengono saltati. In produzione sono obbligatori. <a href="#/impostazioni?sezione=protezioni">Dettagli</a></span></div>` : '';
    Promise.resolve(view($main, id)).then(() => { if (secBanner && document.body.contains($main)) $main.insertAdjacentHTML('afterbegin', secBanner); });
    window.scrollTo(0, 0);
  }

  /* ---------------- Login ---------------- */
  function viewLogin() {
    if (!location.hash.startsWith('#/login')) history.replaceState(null, '', '#/login');
    $root.innerHTML = `<div class="login"><form class="box form" id="f" novalidate>
      <img src="/assets/img/logo-movat.png" alt="MÖVAT!">
      <h1>Gestione contenuti</h1>
      <div class="field"><label for="u">Utente</label><input id="u" type="text" autocomplete="username" required autofocus></div>
      <div class="field"><label for="p">Password</label><input id="p" type="password" autocomplete="current-password" required></div>
      <p class="notice err" id="err" hidden></p>
      <button class="btn" type="submit" style="min-height:48px">${icon('login')}Accedi</button>
    </form></div>`;
    document.getElementById('f').onsubmit = async (e) => {
      e.preventDefault();
      const btn = e.target.querySelector('button'), $err = document.getElementById('err');
      btn.disabled = true; $err.hidden = true;
      try {
        const r = await api('POST', 'login', { user: document.getElementById('u').value, password: document.getElementById('p').value });
        ME = { user: r.user }; ME = await api('GET', 'me'); await reload(); go('#/');
      } catch (er) { $err.textContent = er.message; $err.hidden = false; btn.disabled = false; }
    };
  }

  /* ---------------- Panoramica ---------------- */
  function viewDashboard($m) {
    const pending = [
      ...DATA.modes.filter((m) => m.status === 'pending').map((m) => ({ ...m, kind: 'Modalità', href: '#/modalita/' + m.id, info: `${modeTotal(m)} carte` })),
      ...DATA.userCards.filter((c) => c.status === 'pending').map((c) => ({ ...c, kind: 'Carta', href: '#/carte-proposte/' + c.id, info: 'nuova carta Busa' })),
    ].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const published = DATA.modes.filter((m) => m.status === 'published');
    const demoCards = DATA.cards.filter((c) => c.demo).length;
    const noAudio = DATA.cards.filter((c) => !c.audio).length;
    const noImg = DATA.cards.filter((c) => !c.image).length;
    const demoFaq = DATA.faq.filter((f) => f.demo || /segnaposto/i.test(f.q)).length;
    const demoVotes = DATA.votes.filter((v) => v.demo).length;
    const demoModes = DATA.modes.filter((m) => m.source === 'demo').length;
    const todo = [
      demoCards && `<b>${demoCards}</b> carte hanno ancora i dati dimostrativi. <a href="#/carte">Aggiorna le carte</a>`,
      noImg && `<b>${noImg}</b> carte non hanno l’immagine reale (viene mostrata l’illustrazione segnaposto). <a href="#/carte">Carica le immagini</a>`,
      noAudio && `<b>${noAudio}</b> carte non hanno l’audio (nell’app compare “Audio non ancora disponibile”). <a href="#/carte">Carica gli audio</a>`,
      demoFaq && `<b>${demoFaq}</b> domande FAQ sono segnaposto. <a href="#/faq">Scrivi le FAQ</a>`,
      DATA.settings.privacyIsPlaceholder && `L’informativa privacy è ancora un segnaposto. <a href="#/impostazioni">Inserisci il testo</a>`,
      demoModes && `<b>${demoModes}</b> modalità sono di esempio. <a href="#/modalita?filtro=demo">Rivedile o eliminale</a>`,
      demoVotes && `<b>${demoVotes}</b> voti sono dimostrativi. <a href="#/voti">Gestisci i voti</a>`,
      !DATA.settings.notifyEmails && `Nessuna email impostata per le notifiche delle nuove proposte. <a href="#/impostazioni">Impostala</a>`,
    ].filter(Boolean);
    $m.innerHTML = `
      <div class="page-head"><div><h1>Ciao ${esc(ME.user)}!</h1><p class="muted">Da qui gestisci tutti i contenuti dell’app MÖVAT!.</p></div></div>
      <div class="grid-4">
        <a class="stat ${pending.length ? 'warn' : ''}" href="${pending.length && pending.every((x) => x.kind === 'Carta') ? '#/carte-proposte?filtro=pending' : '#/modalita?filtro=pending'}"><b>${pending.length}</b><span>Proposte da controllare</span></a>
        <a class="stat" href="#/modalita?filtro=published"><b>${published.length}</b><span>Modalità pubblicate</span></a>
        <a class="stat" href="#/carte"><b>${DATA.cards.length}</b><span>Carte nel catalogo</span></a>
        <a class="stat" href="#/voti"><b>${DATA.votes.filter((v) => !v.excluded).length}</b><span>Voti validi</span></a>
        <a class="stat ${DATA.messages.some((x) => x.status === 'new') ? 'warn' : ''}" href="#/messaggi"><b>${DATA.messages.filter((x) => x.status === 'new').length}</b><span>Messaggi nuovi</span></a>
      </div>
      <div class="panel" style="margin-top:16px">
        <div class="panel-head"><h2>Proposte in attesa</h2><div class="row"><a class="btn secondary sm" href="#/modalita?filtro=pending">Modalità</a><a class="btn secondary sm" href="#/carte-proposte?filtro=pending">Carte</a></div></div>
        ${pending.length ? `<div class="table-wrap"><table><tbody>${pending.slice(0, 8).map((m) => `
          <tr class="clickable" data-href="${esc(m.href)}"><td><span class="badge">${m.kind}</span> <span class="title">${esc(m.title)}</span><div class="muted small">di ${esc(m.author)} · ${esc(m.info)}</div></td>
          <td class="muted small">${fmtDate(m.createdAt)}</td><td style="text-align:right"><span class="btn sm">Controlla${icon('chevron_right')}</span></td></tr>`).join('')}</tbody></table></div>`
          : `<p class="empty">${icon('task_alt')} Nessuna proposta da controllare.</p>`}
      </div>
      <div class="panel">
        <div class="panel-head"><h2>Da completare</h2></div>
        ${todo.length ? todo.map((t) => `<div class="notice warn">${icon('construction')}<span>${t}</span></div>`).join('') : `<p class="notice">${icon('verified')}Tutti i contenuti segnaposto sono stati sostituiti.</p>`}
      </div>`;
    bindRows($m);
  }
  function bindRows($m) { $m.querySelectorAll('tr[data-href]').forEach((tr) => tr.addEventListener('click', () => go(tr.dataset.href))); }

  /* ---------------- Carte ---------------- */
  function viewCards($m) {
    const q = new URLSearchParams(location.hash.split('?')[1] || '').get('q') || '';
    $m.innerHTML = `
      <div class="page-head"><div><h1>Carte</h1><p class="muted">Catalogo delle carte Busa: nomi, copie, frasi in dialetto, immagini e audio.</p></div>
        <div class="row"><a class="btn secondary" href="#/carte/importa">${icon('photo_library')}Caricamento massivo immagini</a><a class="btn secondary" href="#/carte/audio">${icon('library_music')}Caricamento massivo audio</a><a class="btn" href="#/carte/nuova">${icon('add')}Nuova carta</a></div></div>
      <div class="panel">
        <div class="panel-head"><div class="search-box">${icon('search')}<input type="search" id="q" placeholder="Cerca per numero o nome" value="${esc(q)}"></div>
          <span class="muted small">Le “copie” sono il massimo selezionabile nel configuratore Crea.</span></div>
        <div class="table-wrap"><table>
          <thead><tr><th></th><th>N.</th><th>Nome</th><th>Copie</th><th>Frase</th><th>Immagine</th><th>Audio</th><th></th></tr></thead>
          <tbody id="rows"></tbody></table></div>
      </div>`;
    const draw = (q) => {
      const n = norm(q);
      const list = sortedCards().filter((c) => !n || norm(c.name).includes(n) || String(c.number) === n.replace('#', ''));
      document.getElementById('rows').innerHTML = list.map((c) => `
        <tr class="clickable" data-href="#/carte/${esc(c.id)}">
          <td><div class="thumb">${cardArt(c)}</div></td><td class="num"><b>#${pad2(c.number)}</b></td>
          <td><span class="title">${esc(c.name)}</span> ${c.demo ? '<span class="badge demo">Demo</span>' : ''}</td>
          <td class="num">${c.copies}</td>
          <td>${c.dialect ? icon('check_circle', 'fill yes') : icon('remove', 'no')}</td>
          <td>${c.image ? icon('check_circle', 'fill yes') : icon('remove', 'no')}</td>
          <td>${c.audio ? icon('check_circle', 'fill yes') : icon('remove', 'no')}</td>
          <td style="text-align:right">${icon('chevron_right', 'muted')}</td>
        </tr>`).join('') || `<tr><td colspan="8" class="empty">Nessuna carta trovata.</td></tr>`;
      bindRows($m);
    };
    draw(q);
    document.getElementById('q').addEventListener('input', (e) => { history.replaceState(null, '', '#/carte' + (e.target.value ? '?q=' + encodeURIComponent(e.target.value) : '')); draw(e.target.value); });
  }

  // kind: 'image' o 'audio'. name: campo del modulo. empty: testo quando non c'è nessun file.
  function uploadField(kind, value, { name = kind, empty = '' } = {}) {
    const isImg = kind === 'image';
    return `<div class="upload" data-upload="${kind}" data-name="${esc(name)}" data-empty="${esc(empty)}">
      <div class="preview">${value && isImg ? `<img src="${esc(asset(value))}" alt="">` : icon(isImg ? 'image' : 'graphic_eq')}</div>
      <div class="info">
        <b>${value ? esc(value.split('/').pop()) : empty ? esc(empty) : isImg ? 'Nessuna immagine: si usa l’illustrazione segnaposto' : 'Nessun audio: compare “Audio non ancora disponibile”'}</b>
        ${value && !isImg ? `<audio controls preload="none" src="${esc(asset(value))}"></audio>` : ''}
      </div>
      <input type="hidden" name="${esc(name)}" value="${esc(value || '')}">
      <label class="btn secondary sm">${icon('upload')}${value ? 'Sostituisci' : 'Carica'}<input type="file" accept="${isImg ? 'image/png,image/jpeg,image/webp,image/gif' : 'audio/*'}" hidden></label>
      ${value ? `<button type="button" class="btn danger sm" data-remove>${icon('delete')}Rimuovi</button>` : ''}
    </div>`;
  }
  function bindUploads($scope, onChange) {
    $scope.querySelectorAll('[data-upload]:not([data-bound])').forEach((box) => {
      box.dataset.bound = '1';
      const kind = box.dataset.upload;
      const setVal = (v) => { box.outerHTML = uploadField(kind, v, { name: box.dataset.name, empty: box.dataset.empty }); bindUploads($scope, onChange); dirty = true; onChange?.(); };
      box.querySelector('input[type=file]').addEventListener('change', async (e) => {
        const file = e.target.files[0]; if (!file) return;
        if (file.size > 15 * 1024 * 1024) return toast('Il file supera i 15 MB', true);
        box.querySelector('.info b').textContent = 'Caricamento in corso…';
        try {
          const r = await api('POST', 'upload', { name: file.name, type: file.type, data: await readFileB64(file) });
          setVal(r.url); toast('File caricato: ricordati di salvare');
        } catch (er) { toast(er.message, true); setVal(box.querySelector('input[type=hidden]').value); }
      });
      box.querySelector('[data-remove]')?.addEventListener('click', () => setVal(''));
    });
  }

  function viewCard($m, id) {
    const isNew = id === 'nuova';
    const c = isNew ? { number: Math.max(0, ...DATA.cards.map((x) => x.number)) + 1, name: '', copies: 1, color: '#439626', icon: 'style', dialect: '', translation: '', text: '', image: '', audio: '', audioNote: '' } : cardById(id);
    if (!c) { $m.innerHTML = `<p class="empty">Carta non trovata. <a href="#/carte">Torna alle carte</a></p>`; return; }
    const usedIn = isNew ? [] : DATA.modes.filter((m) => m.cards[c.id]);
    $m.innerHTML = `
      <a class="crumb" href="#/carte">${icon('arrow_back')}Carte</a>
      <div class="page-head"><h1>${isNew ? 'Nuova carta' : esc(c.name)}</h1>
        ${c.demo ? '<span class="badge demo">Dati dimostrativi: sostituiscili</span>' : ''}</div>
      <form class="split" id="f" novalidate>
        <div>
          <div class="panel form">
            <div class="grid-3">
              <div class="field"><label for="number">Numero</label><input id="number" name="number" type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off" value="${esc(c.number)}" required></div>
              <div class="field" style="grid-column:span 2"><label for="name">Nome della carta</label><input id="name" name="name" type="text" maxlength="60" value="${esc(c.name)}" required></div>
            </div>
            <div class="field"><label for="copies">Copie presenti nella scatola</label><input id="copies" name="copies" type="number" min="1" max="99" value="${esc(c.copies)}" required style="max-width:140px">
              <p class="help">È il massimo che i giocatori possono selezionare in “Crea”. Nell’elenco Ascolta la carta compare comunque una sola volta.</p></div>
          </div>
          <div class="panel form">
            <h2>Frase parlante</h2>
            <div class="field"><label for="dialect">Frase in piacentino</label><textarea id="dialect" name="dialect" maxlength="300" rows="2">${esc(c.dialect)}</textarea></div>
            <div class="field"><label for="translation">Traduzione italiana</label><textarea id="translation" name="translation" maxlength="300" rows="2">${esc(c.translation)}</textarea></div>
            <div class="field"><label for="text">Testo della carta <span class="opt">(effetto o regola stampati sulla carta)</span></label><textarea id="text" name="text" maxlength="1500" rows="3">${esc(c.text || '')}</textarea>
              <p class="help">Nell’app compare sotto la frase, quando si apre la carta.</p></div>
            <div class="field"><span class="label">Audio</span>${uploadField('audio', c.audio)}
              <p class="help">MP3 o M4A consigliati, massimo 15 MB.</p></div>
            <div class="field"><label for="audioNote">Avviso prima dell’ascolto <span class="opt">(facoltativo)</span></label>
              <textarea id="audioNote" name="audioNote" rows="2" maxlength="200" placeholder="Es. nella frase c’è una parola non adatta ai bambini">${esc(c.audioNote || '')}</textarea>
              <p class="help">Compare sopra il lettore audio della carta in Guarda; dalle liste viene chiesta una conferma prima di ascoltare. <a href="#" id="note-suggest">Usa il testo suggerito</a></p></div>
          </div>
          <div class="panel form">
            <h2>Immagine</h2>
            <div class="field">${uploadField('image', c.image)}
              <p class="help">Carica la scansione o il file grafico della carta (PNG, JPG o WEBP). Viene ritagliata alle proporzioni impostate in “Testi e impostazioni”.</p></div>
            <details><summary class="muted" style="cursor:pointer;font-weight:700">Illustrazione segnaposto (usata se manca l’immagine)</summary>
              <div class="grid-2" style="margin-top:12px">
                <div class="field"><label for="color">Colore</label><input id="color" name="color" type="color" value="${esc(c.color || '#439626')}"></div>
                <div class="field"><label for="icon">Icona</label><input id="icon" name="icon" type="text" value="${esc(c.icon || '')}">
                  <p class="help">Nome di un’icona <a href="https://fonts.google.com/icons" target="_blank" rel="noopener">Material Symbols</a>, ad esempio “back_hand”.</p></div>
              </div></details>
          </div>
          ${usedIn.length ? `<div class="notice">${icon('info')}<span>Usata in ${usedIn.length} modalità: ${usedIn.map((m) => `<a href="#/modalita/${esc(m.id)}">${esc(m.title)}</a>`).join(', ')}.</span></div>` : ''}
          ${isNew ? '' : `<div class="panel" style="margin-top:16px"><div class="panel-head"><h2>FAQ di questa carta</h2><a class="btn secondary sm" href="#/faq/nuova?carta=${esc(c.id)}">${icon('add')}Nuova FAQ</a></div>
            ${(() => { const fq = DATA.faq.filter((f) => faqCards(f).includes(c.id)); return fq.length
              ? fq.map((f) => `<p style="margin-top:6px"><a href="#/faq/${esc(f.id)}"><b>${esc(f.q)}</b></a> ${f.showInList === false ? '<span class="badge">Solo sulla carta</span>' : '<span class="badge">Anche nella lista FAQ</span>'}</p>`).join('')
              : '<p class="muted">Nessuna FAQ collegata. Quelle che crei compaiono nell’app sotto la carta.</p>'; })()}</div>`}
        </div>
        <aside class="sticky">
          <div class="panel"><div class="preview-card" id="preview"></div>
            <div class="row" style="margin-top:16px;flex-direction:column;align-items:stretch">
              <button class="btn" type="submit">${icon('save')}${isNew ? 'Crea la carta' : 'Salva le modifiche'}</button>
              ${!isNew ? `<a class="btn secondary" href="/#/ascolta/${esc(c.id)}" target="_blank" rel="noopener">${icon('open_in_new')}Vedi nell’app</a>
              <button class="btn danger" type="button" id="del">${icon('delete')}Elimina la carta</button>` : ''}
            </div></div>
        </aside>
      </form>`;
    const $f = document.getElementById('f');
    const values = () => Object.fromEntries(new FormData($f));
    document.getElementById('note-suggest').addEventListener('click', (e) => {
      e.preventDefault();
      document.getElementById('audioNote').value = 'Attenzione: nella frase in dialetto c’è una parola un po’ volgare. Se ci sono bambini, valuta tu se farla ascoltare.';
      dirty = true;
    });
    const preview = () => { const v = values(); document.getElementById('preview').innerHTML = cardArt({ ...v, number: v.number || '?' }); };
    preview(); watchDirty($f);
    // Il numero accetta solo cifre (campo di testo, senza frecce su/giù).
    const $num = document.getElementById('number');
    $num.addEventListener('input', () => { const v = $num.value.replace(/\D/g, ''); if (v !== $num.value) $num.value = v; });
    $f.addEventListener('input', preview);
    bindUploads($f, preview);
    $f.onsubmit = async (e) => {
      e.preventDefault();
      const v = values();
      if (!v.name.trim()) return toast('Inserisci il nome della carta', true);
      const r = await act(e.submitter, () => (isNew ? api('POST', 'cards', v) : api('PUT', 'cards/' + c.id, v)), isNew ? 'Carta creata' : 'Modifiche salvate');
      if (r) { dirty = false; if (isNew) go('#/carte/' + r.id); else route(); }
    };
    document.getElementById('del')?.addEventListener('click', async (e) => {
      const msg = usedIn.length ? `La carta è usata in ${usedIn.length} modalità e verrà tolta anche da lì. Eliminarla definitivamente?` : 'Eliminare definitivamente questa carta?';
      if (!confirm(msg)) return;
      if (await act(e.currentTarget, () => api('DELETE', 'cards/' + c.id + (usedIn.length ? '?force=1' : '')), 'Carta eliminata')) { dirty = false; go('#/carte'); }
    });
  }

  /* ---------------- Carte: caricamento massivo ---------------- */
  // Lo stato resta in memoria finché la pagina del CMS è aperta, anche cambiando sezione.
  const IMPORT = { rows: [], seq: 0, queue: [], running: 0 };
  // Ridimensiona l'immagine nel browser prima di caricarla, così l'app resta leggera.
  function resizeImage(file, maxSide, type, quality) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
        const w = Math.round(img.naturalWidth * k), h = Math.round(img.naturalHeight * k);
        const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
        const ctx = cv.getContext('2d');
        if (type === 'image/jpeg') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); }
        ctx.drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url);
        cv.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Immagine non leggibile'))), type, quality);
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Immagine non leggibile')); };
      img.src = url;
    });
  }
  const blobB64 = (blob) => readFileB64(blob);
  function guessNumber(name) { const m = String(name).match(/\d+/); return m ? Number(m[0]) : null; }
  function matchFor(row) { return row.number != null && row.number !== '' ? DATA.cards.find((c) => c.number === Number(row.number)) : null; }

  async function processRow(row) {
    try {
      row.status = 'upload'; drawImportRow(row);
      const forApp = await resizeImage(row.file, 1400, 'image/webp', 0.9);
      const appType = forApp.type || 'image/png';
      const up = await api('POST', 'upload', { name: row.file.name, type: appType, data: await blobB64(forApp) });
      row.image = up.url;
      const m = matchFor(row);
      row.action = m ? 'update' : 'create';
      if (m && !row.copies) row.copies = m.copies;
      row.status = 'ready';
    } catch (e) { row.status = 'error'; row.error = e.message; }
    drawImportRow(row); drawImportBar();
  }
  function pumpQueue() {
    while (IMPORT.running < 2 && IMPORT.queue.length) {
      const row = IMPORT.queue.shift(); IMPORT.running++;
      processRow(row).finally(() => { IMPORT.running--; pumpQueue(); });
    }
  }
  const STATUS_LBL = {
    wait: [icon('schedule'), 'In coda'], upload: [icon('progress_activity', 'spin'), 'Caricamento…'],
    ready: [icon('edit_note'), 'Da compilare'], error: [icon('error', 'fill'), 'Errore'], saved: [icon('task_alt', 'fill yes'), 'Salvata'],
  };
  function rowHtml(r) {
    const m = matchFor(r);
    const dup = r.number != null && r.number !== '' && IMPORT.rows.filter((x) => x.status !== 'saved' && x.action !== 'skip' && String(x.number) === String(r.number)).length > 1;
    const busy = ['wait', 'upload'].includes(r.status);
    const locked = busy || r.status === 'saved';
    const missCopies = r.action === 'create' && !(Number(r.copies) >= 1);
    return `<div class="imp-row ${r.status}" data-row="${r.key}">
      <div class="imp-thumb">${r.preview ? `<img src="${r.preview}" alt="">` : ''}</div>
      <div class="imp-body">
        <div class="row" style="justify-content:space-between">
          <span class="imp-status">${STATUS_LBL[r.status][0]}${STATUS_LBL[r.status][1]} <span class="muted small">· ${esc(r.file.name)}</span></span>
          <div class="row">
            ${r.status === 'error' ? `<button type="button" class="btn secondary sm" data-retry="${r.key}">${icon('refresh')}Riprova</button>` : ''}
            ${r.status !== 'saved' ? `<button type="button" class="btn ghost sm icon" data-drop="${r.key}" aria-label="Togli dall’elenco">${icon('close')}</button>` : ''}
          </div>
        </div>
        ${r.status === 'error' ? `<p class="notice err small">${icon('error')}${esc(r.error)}</p>` : ''}
        <fieldset ${locked ? 'disabled' : ''} class="imp-fields">
          <div class="imp-grid">
            <div class="field"><label>N.</label><input type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off" data-k="number" value="${esc(r.number ?? '')}"></div>
            <div class="field"><label>Nome</label><input type="text" maxlength="60" data-k="name" value="${esc(r.name || '')}"></div>
            <div class="field ${missCopies ? 'need' : ''}"><label>Copie nel mazzo</label><input type="number" min="1" max="99" data-k="copies" value="${esc(r.copies || '')}" placeholder="?"></div>
            <div class="field"><label>Azione</label><select data-k="action">
              <option value="create" ${r.action === 'create' ? 'selected' : ''}>Crea nuova carta</option>
              ${m ? `<option value="update" ${r.action === 'update' ? 'selected' : ''}>Aggiorna #${pad2(m.number)} ${esc(m.name)}</option>` : ''}
              <option value="skip" ${r.action === 'skip' ? 'selected' : ''}>Non importare</option></select></div>
          </div>
          <div class="imp-grid-3">
            <div class="field"><label>Frase in piacentino</label><textarea rows="2" maxlength="300" data-k="dialect">${esc(r.dialect || '')}</textarea></div>
            <div class="field"><label>Traduzione</label><textarea rows="2" maxlength="300" data-k="translation">${esc(r.translation || '')}</textarea></div>
            <div class="field"><label>Testo della carta</label><textarea rows="2" maxlength="1500" data-k="text">${esc(r.text || '')}</textarea></div>
          </div>
          ${dup ? `<p class="notice warn small">${icon('content_copy')}Ci sono più carte con il numero ${esc(r.number)} in questo caricamento.</p>` : ''}
          ${m && r.action === 'create' ? `<p class="notice warn small">${icon('warning')}Esiste già la carta #${pad2(m.number)} “${esc(m.name)}”: scegli “Aggiorna” per sostituirla.</p>` : ''}
        </fieldset>
      </div>
    </div>`;
  }
  function drawImportRow(r) {
    const el = document.querySelector(`[data-row="${r.key}"]`);
    if (el) el.outerHTML = rowHtml(r);
  }
  function drawImportBar() {
    const bar = document.getElementById('imp-bar'); if (!bar) return;
    const todo = IMPORT.rows.filter((r) => r.status === 'ready' && r.action !== 'skip');
    const busy = IMPORT.rows.filter((r) => ['wait', 'upload'].includes(r.status)).length;
    const miss = todo.filter((r) => r.action === 'create' && !(Number(r.copies) >= 1) || !String(r.name || '').trim() || r.number === '' || r.number == null).length;
    bar.innerHTML = `<span class="muted">${busy ? `${busy} in lavorazione · ` : ''}${todo.length} pronte${miss ? ` · <b style="color:var(--red)">${miss} da completare</b>` : ''}</span>
      <button class="btn" id="imp-save" ${todo.length && !busy ? '' : 'disabled'}>${icon('save')}Salva ${todo.length || ''} ${todo.length === 1 ? 'carta' : 'carte'}</button>`;
    document.getElementById('imp-save').onclick = saveImport;
    dirty = IMPORT.rows.some((r) => r.status !== 'saved');
  }
  async function saveImport(e) {
    const todo = IMPORT.rows.filter((r) => r.status === 'ready' && r.action !== 'skip');
    const bad = todo.filter((r) => !String(r.name || '').trim() || r.number === '' || r.number == null || (r.action === 'create' && !(Number(r.copies) >= 1)));
    if (bad.length) { toast(`Completa nome, numero e copie di ${bad.length} ${bad.length === 1 ? 'carta' : 'carte'}`, true); document.querySelector(`[data-row="${bad[0].key}"]`)?.scrollIntoView({ block: 'center' }); return; }
    const btn = e.currentTarget; btn.disabled = true;
    let ok = 0;
    for (const r of todo) {
      const fields = { number: r.number, name: r.name, dialect: r.dialect || '', translation: r.translation || '', text: r.text || '', image: r.image };
      try {
        if (r.action === 'update') {
          const c = matchFor(r);
          if (!c) throw new Error('La carta da aggiornare non esiste più');
          await api('PUT', 'cards/' + c.id, { ...c, ...fields, copies: Number(r.copies) || c.copies });
        } else await api('POST', 'cards', { ...fields, copies: Number(r.copies), color: '#439626', icon: 'style', audio: '' });
        r.status = 'saved'; ok++;
      } catch (er) { r.status = 'error'; r.error = er.message; }
      drawImportRow(r);
    }
    await reload().catch(() => {});
    IMPORT.rows.forEach((r) => r.status !== 'saved' && drawImportRow(r));
    drawImportBar();
    toast(`${ok} ${ok === 1 ? 'carta salvata' : 'carte salvate'}`, ok !== todo.length);
  }

  async function viewImport($m) {
    $m.innerHTML = `
      <a class="crumb" href="#/carte">${icon('arrow_back')}Carte</a>
      <div class="page-head"><div><h1>Caricamento massivo</h1>
        <p class="muted">Carica tutte le immagini delle carte insieme, poi compila per ognuna numero, nome, copie nel mazzo, frase, traduzione e testo. Se il nome del file contiene un numero (es. “carta-07.png”) viene usato come numero della carta.</p></div></div>
      <label class="drop" id="drop">
        <input type="file" id="files" accept="image/png,image/jpeg,image/webp" multiple hidden>
        ${icon('add_photo_alternate')}<b>Trascina qui le immagini delle carte</b><span class="muted">oppure clicca per sceglierle (PNG, JPG o WEBP)</span>
      </label>
      <div id="rows" class="imp-list"></div>
      <div class="imp-bar" id="imp-bar"></div>`;
    const $rows = document.getElementById('rows');
    $rows.innerHTML = IMPORT.rows.map(rowHtml).join('');
    drawImportBar();
    const addFiles = (files) => {
      const imgs = [...files].filter((f) => /^image\/(png|jpeg|webp)$/.test(f.type));
      if (!imgs.length) return toast('Seleziona immagini PNG, JPG o WEBP', true);
      imgs.sort((a, b) => a.name.localeCompare(b.name, 'it', { numeric: true }));
      for (const file of imgs) {
        const row = { key: 'r' + ++IMPORT.seq, file, preview: URL.createObjectURL(file), status: 'wait', number: guessNumber(file.name), name: '', dialect: '', translation: '', text: '', copies: '', action: 'create' };
        IMPORT.rows.push(row); IMPORT.queue.push(row);
        $rows.insertAdjacentHTML('beforeend', rowHtml(row));
      }
      drawImportBar(); pumpQueue();
    };
    document.getElementById('files').addEventListener('change', (e) => { addFiles(e.target.files); e.target.value = ''; });
    const $drop = document.getElementById('drop');
    ['dragenter', 'dragover'].forEach((t) => $drop.addEventListener(t, (e) => { e.preventDefault(); $drop.classList.add('over'); }));
    ['dragleave', 'drop'].forEach((t) => $drop.addEventListener(t, (e) => { e.preventDefault(); $drop.classList.remove('over'); }));
    $drop.addEventListener('drop', (e) => addFiles(e.dataTransfer.files));
    const rowOf = (el) => IMPORT.rows.find((r) => r.key === el.closest('[data-row]')?.dataset.row);
    $rows.addEventListener('input', (e) => {
      const r = rowOf(e.target), k = e.target.dataset.k; if (!r || !k) return;
      if (k === 'number') e.target.value = e.target.value.replace(/\D/g, '');
      r[k] = k === 'number' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value;
      // Il numero aggiorna l'abbinamento con le carte esistenti quando si esce dal campo (evento change).
      if (k === 'copies') { const f = e.target.closest('.field'); f.classList.toggle('need', r.action === 'create' && !(Number(r.copies) >= 1)); }
      drawImportBar();
    });
    $rows.addEventListener('change', (e) => {
      const k = e.target.dataset.k, r = rowOf(e.target); if (!r) return;
      if (k === 'action') r.action = e.target.value;
      else if (k === 'number') { const m = matchFor(r); r.action = m ? 'update' : 'create'; if (m && !r.copies) r.copies = m.copies; }
      else return;
      drawImportRow(r); drawImportBar();
    });
    $rows.addEventListener('click', (e) => {
      const rt = e.target.closest('[data-retry]'), dp = e.target.closest('[data-drop]');
      if (rt) { const r = rowOf(rt); r.status = 'wait'; r.error = ''; drawImportRow(r); IMPORT.queue.push(r); pumpQueue(); }
      if (dp) { const r = rowOf(dp); if (r.status === 'upload') return toast('Attendi la fine del caricamento', true); IMPORT.rows.splice(IMPORT.rows.indexOf(r), 1); IMPORT.queue = IMPORT.queue.filter((x) => x !== r); dp.closest('[data-row]').remove(); drawImportBar(); }
    });
  }

  /* ---------------- Caricamento massivo degli audio ---------------- */
  // Il file "7.mp3" (o "07.mp3") va alla carta numero 7. Gli altri nomi si abbinano a mano prima del caricamento.
  const AUDIO = { rows: [], seq: 0, busy: false };
  const AUDIO_TYPES = { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', webm: 'audio/webm' };
  const audioType = (f) => (f.type && /^audio\//.test(f.type) ? f.type : AUDIO_TYPES[(f.name.split('.').pop() || '').toLowerCase()] || '');
  const numberFromName = (name) => { const m = /^\s*0*(\d+)\s*$/.exec(String(name).replace(/\.[^.]+$/, '')); return m ? Number(m[1]) : null; };
  function viewAudioImport($m) {
    $m.innerHTML = `
      <a class="crumb" href="#/carte">${icon('arrow_back')}Carte</a>
      <div class="page-head"><div><h1>Caricamento massivo audio</h1>
        <p class="muted">Carica tutti gli audio delle carte insieme. Se il nome del file è un numero viene associato da solo alla carta con lo stesso numero: <b>1.mp3</b> va alla carta 1, <b>07.mp3</b> alla carta 7. Per gli altri file scegli tu la carta. Controlla gli abbinamenti, poi premi “Carica e associa”.</p></div>
        <a class="btn secondary" href="#/carte/importa">${icon('photo_library')}Caricamento massivo immagini</a></div>
      <label class="drop" id="drop">
        <input type="file" id="files" accept="audio/*,.mp3,.m4a,.aac,.wav,.ogg,.oga,.webm" multiple hidden>
        ${icon('library_music')}<b>Trascina qui gli audio delle carte</b><span class="muted">oppure clicca per sceglierli (MP3, M4A, AAC, WAV, OGG)</span>
      </label>
      <div id="rows" class="imp-list"></div>
      <div class="imp-bar" id="imp-bar"></div>`;
    const cards = sortedCards();
    const $rows = document.getElementById('rows');
    const used = () => { const c = {}; AUDIO.rows.forEach((r) => { if (r.cardId && r.status !== 'done') c[r.cardId] = (c[r.cardId] || 0) + 1; }); return c; };
    const rowHtml = (r) => {
      const card = cardById(r.cardId), dup = r.cardId && used()[r.cardId] > 1;
      const note = r.status === 'done' ? `<span class="badge published">${icon('check')}Associato a #${pad2(card?.number)} ${esc(card?.name || '')}</span>`
        : r.status === 'error' ? `<span class="badge rejected">${esc(r.error)}</span>`
        : r.status === 'upload' ? `<span class="muted">${icon('progress_activity', 'spin')} Caricamento…</span>`
        : dup ? `<span class="badge pending">${icon('warning')}Un altro file è associato alla stessa carta</span>`
        : !r.cardId ? `<span class="badge pending">Scegli la carta</span>`
        : r.auto ? `<span class="muted small">${icon('auto_awesome')} Associato dal nome del file</span>` : '';
      return `<div class="aud-row ${r.status}" data-row="${r.key}">
        <div class="aud-file">${icon('music_note')}<b title="${esc(r.file.name)}">${esc(r.file.name)}</b><span class="muted small">${r.file.size < 1048576 ? Math.max(1, Math.round(r.file.size / 1024)) + ' KB' : (r.file.size / 1048576).toLocaleString('it-IT', { maximumFractionDigits: 1 }) + ' MB'}</span></div>
        <audio controls preload="none" src="${r.preview}"></audio>
        <select data-k="card" ${r.status === 'done' || r.status === 'upload' ? 'disabled' : ''} aria-label="Carta per ${esc(r.file.name)}">
          <option value="">Scegli la carta…</option>
          ${cards.map((c) => `<option value="${esc(c.id)}" ${c.id === r.cardId ? 'selected' : ''}>#${pad2(c.number)} ${esc(c.name)}${c.audio ? ' (ha già un audio)' : ''}</option>`).join('')}
        </select>
        <div class="aud-note">${note}${card?.audio && r.status !== 'done' ? `<span class="muted small">Sostituirà l’audio attuale della carta.</span>` : ''}</div>
        <button type="button" class="btn danger sm icon" data-drop ${r.status === 'upload' ? 'disabled' : ''} aria-label="Togli ${esc(r.file.name)}">${icon('close')}</button>
      </div>`;
    };
    const draw = () => {
      $rows.innerHTML = AUDIO.rows.map(rowHtml).join('');
      const ready = AUDIO.rows.filter((r) => r.cardId && ['ready', 'error'].includes(r.status));
      const dups = Object.values(used()).some((n) => n > 1);
      const done = AUDIO.rows.filter((r) => r.status === 'done').length, missing = AUDIO.rows.filter((r) => !r.cardId && r.status !== 'done').length;
      document.getElementById('imp-bar').innerHTML = AUDIO.rows.length ? `<span>${done ? `<b>${done}</b> caricati · ` : ''}<b>${ready.length}</b> pronti${missing ? ` · <b>${missing}</b> senza carta` : ''}${dups ? ' · <span style="color:var(--red)">due file sulla stessa carta</span>' : ''}</span>
        <div class="row">${done ? `<button type="button" class="btn secondary" id="clear-done">${icon('playlist_remove')}Togli i caricati</button>` : ''}
        <button type="button" class="btn" id="upload" ${!ready.length || dups || AUDIO.busy ? 'disabled' : ''}>${icon('cloud_upload')}Carica e associa ${ready.length || ''}</button></div>` : '<span class="muted">Nessun file scelto.</span>';
    };
    const addFiles = (files) => {
      const list = [...files].filter((f) => audioType(f));
      if (!list.length) return toast('Seleziona file audio (MP3, M4A, AAC, WAV, OGG)', true);
      list.sort((a, b) => a.name.localeCompare(b.name, 'it', { numeric: true }));
      for (const file of list) {
        const n = numberFromName(file.name), c = n != null ? DATA.cards.find((x) => x.number === n) : null;
        AUDIO.rows.push({ key: 'a' + ++AUDIO.seq, file, preview: URL.createObjectURL(file), cardId: c ? c.id : '', auto: !!c, status: 'ready' });
      }
      const skipped = files.length - list.length;
      if (skipped) toast(`${skipped} ${skipped === 1 ? 'file ignorato perché non è' : 'file ignorati perché non sono'} audio`, true);
      draw();
    };
    draw();
    document.getElementById('files').addEventListener('change', (e) => { addFiles(e.target.files); e.target.value = ''; });
    const $drop = document.getElementById('drop');
    ['dragenter', 'dragover'].forEach((t) => $drop.addEventListener(t, (e) => { e.preventDefault(); $drop.classList.add('over'); }));
    ['dragleave', 'drop'].forEach((t) => $drop.addEventListener(t, (e) => { e.preventDefault(); $drop.classList.remove('over'); }));
    $drop.addEventListener('drop', (e) => addFiles(e.dataTransfer.files));
    const rowOf = (el) => AUDIO.rows.find((r) => r.key === el.closest('[data-row]')?.dataset.row);
    $rows.addEventListener('change', (e) => { const r = rowOf(e.target); if (!r || e.target.dataset.k !== 'card') return; r.cardId = e.target.value; r.auto = false; if (r.status === 'error') r.status = 'ready'; draw(); });
    $rows.addEventListener('click', (e) => {
      const b = e.target.closest('[data-drop]'); if (!b) return;
      const r = rowOf(b); URL.revokeObjectURL(r.preview); AUDIO.rows.splice(AUDIO.rows.indexOf(r), 1); draw();
    });
    document.getElementById('imp-bar').addEventListener('click', async (e) => {
      if (e.target.closest('#clear-done')) { AUDIO.rows = AUDIO.rows.filter((r) => r.status !== 'done'); return draw(); }
      if (!e.target.closest('#upload') || AUDIO.busy) return;
      AUDIO.busy = true; dirty = true;
      for (const r of AUDIO.rows.filter((x) => x.cardId && ['ready', 'error'].includes(x.status))) {
        r.status = 'upload'; draw();
        try {
          const up = await api('POST', 'upload', { name: r.file.name, type: audioType(r.file), data: await readFileB64(r.file) });
          const card = cardById(r.cardId);
          const saved = await api('PUT', 'cards/' + encodeURIComponent(card.id), { ...card, audio: up.url });
          Object.assign(card, saved);
          r.status = 'done';
        } catch (err) { r.status = 'error'; r.error = err.message || 'Caricamento non riuscito'; }
        draw();
      }
      AUDIO.busy = false; dirty = false;
      const ok = AUDIO.rows.filter((r) => r.status === 'done').length, ko = AUDIO.rows.filter((r) => r.status === 'error').length;
      toast(ko ? `${ko} ${ko === 1 ? 'file non caricato' : 'file non caricati'}: riprova` : `Audio associati: ${ok}`, !!ko);
      draw();
    });
  }

  /* ---------------- Carte proposte dai giocatori ---------------- */
  // Grandezza delle carte singole nell'app: [chiave, titolo, dove, min, max, unità]
  const CARD_SIZE_DEF = { list: 78, detail: 68, preview: 74, ucard: 82, maker: 32 };
  const CARD_SIZE_ROWS = [
    ['list', '1 carta per riga', 'Guarda, Scopri → Carte dei giocatori e scelta delle carte in Crea, con la vista “1 per riga”', 40, 100, '%'],
    ['detail', 'Scheda della carta', 'Guarda, quando si tocca una carta per vederne frase, audio e testo', 40, 100, '%'],
    ['preview', 'Anteprima ingrandita', 'Quando si tocca una carta nelle modalità di Scopri o mentre si crea una modalità', 40, 100, '%'],
    ['ucard', 'Carta dei giocatori', 'Scopri → Carte dei giocatori, quando si apre una carta (e la conferma dopo l’invio)', 40, 100, '%'],
    ['maker', 'Anteprima in “Crea una carta Busa”', 'Resta in alto mentre si scrive: qui si regola l’altezza, in % dello schermo', 20, 60, '% alt.'],
  ];
  const cmCfg = (extra = {}) => ({ template: DATA.settings.cardMaker?.template, layout: DATA.settings.cardMaker?.layout, ratio: DATA.settings.cardRatio, base: '/', ...extra });
  function fillCardThumbs($scope) {
    $scope.querySelectorAll('img[data-uc]').forEach(async (img) => {
      const c = DATA.userCards.find((x) => x.id === img.dataset.uc); if (!c) return;
      try { img.src = await window.MovatCardRender.toDataURL(c, cmCfg({ width: 160 }), 'image/jpeg', 0.85); } catch { /* */ }
    });
  }
  function viewUserCardsAdmin($m) {
    const params = new URLSearchParams(location.hash.split('?')[1] || '');
    const list0 = DATA.userCards;
    const state = { filtro: params.get('filtro') || (list0.some((x) => x.status === 'pending') ? 'pending' : 'published'), q: params.get('q') || '' };
    const counts = { pending: 0, published: 0, rejected: 0, demo: 0 };
    list0.forEach((x) => { counts[x.status]++; if (x.source === 'demo') counts.demo++; });
    $m.innerHTML = `
      <div class="page-head"><div><h1>Carte proposte</h1><p class="muted">Carte Busa inventate dai giocatori in “Crea → Carta Busa”. Quelle pubblicate compaiono in “Scopri → Carte dei giocatori”.</p></div>
        <div class="row"><label class="btn secondary" for="imp-file" style="cursor:pointer">${icon('upload_file')}Importa proposte</label>
          <input type="file" id="imp-file" accept="application/json,.json" hidden>
          <label class="btn secondary" for="upd-file" style="cursor:pointer">${icon('edit_note')}Aggiorna effetti da file</label>
          <input type="file" id="upd-file" accept="application/json,.json" hidden>
          <a class="btn secondary" href="#/impostazioni?sezione=carta">${icon('tune')}Template e limiti</a></div></div>
      <div class="tabs" role="group" aria-label="Filtra">
        ${[['pending', 'In attesa'], ['published', 'Pubblicate'], ['rejected', 'Rifiutate'], ['tutte', 'Tutte'], ['demo', 'Di esempio']].map(([k, l]) =>
          `<button class="tab" data-f="${k}" aria-pressed="${state.filtro === k}">${l} <span class="badge">${k === 'tutte' ? list0.length : counts[k]}</span></button>`).join('')}
      </div>
      <div class="panel">
        <div class="panel-head"><div class="search-box">${icon('search')}<input type="search" id="q" placeholder="Cerca per titolo, autore o testo" value="${esc(state.q)}"></div></div>
        <div class="table-wrap"><table><thead><tr><th></th><th>Carta</th><th>Stato</th><th>Voto</th><th>Data</th><th></th></tr></thead><tbody id="rows"></tbody></table></div>
      </div>`;
    const draw = () => {
      const n = norm(state.q);
      const list = list0.filter((x) => (state.filtro === 'tutte' || (state.filtro === 'demo' ? x.source === 'demo' : x.status === state.filtro))
        && (!n || norm(`${x.title} ${x.author} ${x.dialect} ${x.translation} ${x.text}`).includes(n))).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      document.getElementById('rows').innerHTML = list.map((x) => `
        <tr class="clickable" data-href="#/carte-proposte/${esc(x.id)}">
          <td style="width:58px"><img data-uc="${esc(x.id)}" alt="" style="width:44px;aspect-ratio:var(--card-ratio);border-radius:6px;background:var(--lime-soft);display:block"></td>
          <td><span class="title">${esc(x.title)}</span> ${x.source === 'demo' ? '<span class="badge demo">Esempio</span>' : ''}
            <div class="muted small">di ${esc(x.author)}${x.email ? ' · ' + icon('mail') : ''}</div></td>
          <td>${statusBadge(x.status)}</td>
          <td class="num">${x.ratingCount ? `<span class="stars">★</span> ${fmtAvg(x.ratingSum, x.ratingCount)} <span class="muted">(${x.ratingCount})</span>` : '<span class="muted">—</span>'}</td>
          <td class="muted small">${fmtDate(x.createdAt)}</td><td style="text-align:right">${icon('chevron_right', 'muted')}</td>
        </tr>`).join('') || `<tr><td colspan="6" class="empty">Nessuna carta in questo elenco.</td></tr>`;
      bindRows($m); fillCardThumbs($m);
    };
    const sync = () => history.replaceState(null, '', '#/carte-proposte?' + new URLSearchParams(Object.entries(state).filter(([, v]) => v)));
    draw();
    $m.querySelectorAll('[data-f]').forEach((b) => b.onclick = () => { state.filtro = b.dataset.f; $m.querySelectorAll('[data-f]').forEach((x) => x.setAttribute('aria-pressed', x === b)); sync(); draw(); });
    document.getElementById('q').addEventListener('input', (e) => { state.q = e.target.value; sync(); draw(); });
    // Importazione da file JSON: le carte arrivano tutte "In attesa", da completare e poi pubblicare o rifiutare.
    document.getElementById('imp-file').addEventListener('change', async (e) => {
      const file = e.target.files[0]; e.target.value = ''; if (!file) return;
      let json;
      try { json = JSON.parse(await file.text()); } catch { return toast('Il file non è un file di importazione valido', true); }
      const cards = Array.isArray(json) ? json : json.cards;
      if (!Array.isArray(cards) || !cards.length) return toast('Il file non contiene carte', true);
      if (!confirm(`Importare ${cards.length} carte come proposte “In attesa”? Non verranno pubblicate finché non le approvi.`)) return;
      const r = await act(null, () => api('POST', 'user-cards/import', { cards }));
      if (!r) return;
      const parts = [`${r.created} carte importate`];
      if (r.skipped.length) parts.push(`${r.skipped.length} già presenti`);
      if (r.errors.length) parts.push(`${r.errors.length} con errori`);
      toast(parts.join(' · '), r.errors.length > 0);
      if (r.errors.length) alert('Carte non importate:\n\n' + r.errors.join('\n'));
      history.replaceState(null, '', '#/carte-proposte?filtro=pending'); route();
    });
    // Aggiornamento del solo testo (effetto di gioco) di carte proposte già presenti.
    document.getElementById('upd-file').addEventListener('change', async (e) => {
      const file = e.target.files[0]; e.target.value = ''; if (!file) return;
      let json;
      try { json = JSON.parse(await file.text()); } catch { return toast('Il file non è un file di aggiornamento valido', true); }
      const updates = Array.isArray(json) ? json : json.updates;
      if (!Array.isArray(updates) || !updates.length) return toast('Il file non contiene aggiornamenti', true);
      if (!confirm(`Aggiornare il testo dell’effetto di ${updates.length} carte proposte? Cambia solo il testo della carta: titoli, frasi, traduzioni, immagini, autori e stato restano come sono. Le carte Busa originali non vengono toccate.`)) return;
      const r = await act(null, () => api('POST', 'user-cards/update-texts', { updates }));
      if (!r) return;
      const changed = r.results.reduce((n, x) => n + x.updated, 0), copies = r.results.reduce((n, x) => n + x.found.length, 0);
      const lines = [`Carte trovate: ${r.results.length} su ${updates.length} (${copies} proposte nel CMS, comprese le copie).`, `Testi aggiornati: ${changed}${copies - changed ? ` · già uguali: ${copies - changed}` : ''}.`];
      const multi = r.results.filter((x) => x.found.length > 1);
      if (multi.length) lines.push('', 'Con più copie (aggiornate tutte):', ...multi.map((x) => `• ${x.title}: ${x.found.length} copie`));
      if (r.notFound.length) lines.push('', 'Non trovate:', ...r.notFound.map((t) => '• ' + t));
      if (r.errors.length) lines.push('', 'Non aggiornate:', ...r.errors.map((t) => '• ' + t));
      if (r.overPlayerLimit?.length) lines.push('', `Più lunghe del limite dei giocatori (${DATA.settings.cardMaker.limits.text} caratteri), salvate comunque per intero:`, ...r.overPlayerLimit.map((t) => '• ' + t));
      alert(lines.join('\n'));
      route();
    });
  }

  function viewUserCardAdmin($m, id) {
    const c = DATA.userCards.find((x) => x.id === id);
    if (!c) { $m.innerHTML = `<p class="empty">Carta non trovata. <a href="#/carte-proposte">Torna alle carte proposte</a></p>`; return; }
    const L = DATA.settings.cardMaker.limits;
    // Per il testo della carta il team può superare il limite dei giocatori (fino a 600 caratteri).
    const maxOf = (k) => (k === 'text' ? Math.max(L.text, 600) : L[k]);
    const tf = (k, label, rows) => `<div class="field"><label for="${k}">${label}</label>
      ${rows ? `<textarea id="${k}" name="${k}" maxlength="${maxOf(k)}" rows="${rows}">${esc(c[k] || '')}</textarea>` : `<input id="${k}" name="${k}" type="text" maxlength="${maxOf(k)}" value="${esc(c[k] || '')}">`}
      <p class="help" style="text-align:right"><span data-cnt="${k}">${(c[k] || '').length}</span>/${L[k]}${k === 'text' ? ' <span class="muted">(limite dei giocatori)</span>' : ''}</p></div>`;
    $m.innerHTML = `
      <a class="crumb" href="#/carte-proposte">${icon('arrow_back')}Carte proposte</a>
      <div class="page-head"><div><h1>${esc(c.title)}</h1>
        <p class="muted">${statusBadge(c.status)} · ${c.source === 'demo' ? 'Carta di esempio' : c.source === 'importata' ? 'Importata da file' : 'Proposta da un giocatore'} il ${fmtDate(c.createdAt)}</p></div></div>
      ${c.status === 'pending' ? `<div class="notice warn" style="margin-bottom:16px">${icon('pending_actions')}<span>Questa carta non è visibile nell’app. Controllala, correggi eventuali errori e poi pubblicala o rifiutala.</span></div>` : ''}
      ${proposalInfo(c, 'carte-proposte')}
      <form class="split" id="f" novalidate>
        <div>
          <div class="panel form">
            ${tf('title', 'Titolo')}
            ${tf('dialect', 'Frase del camioncino (dialetto)', 2)}
            ${tf('translation', 'Traduzione', 2)}
            ${tf('text', 'Testo della carta', 4)}
          </div>
          <div class="panel form">
            <div class="grid-2">
              <div class="field"><label for="author">Nickname pubblico</label><input id="author" name="author" type="text" maxlength="30" value="${esc(c.author)}"></div>
              <div class="field"><label for="email">Email privata ${icon('lock')}</label><input id="email" name="email" type="email" value="${esc(c.email || '')}" placeholder="Non indicata">
                ${c.email ? `<p class="help"><a href="mailto:${esc(c.email)}?subject=${encodeURIComponent('La tua carta MÖVAT! “' + c.title + '”')}">Scrivi al giocatore</a></p>` : ''}</div>
            </div>
            ${c.note ? `<div class="field"><span class="label">Note del giocatore</span><p class="notice">${icon('chat')}<span>${esc(c.note)}</span></p></div>` : ''}
            <div class="field"><label for="adminNote">Note interne</label><textarea id="adminNote" name="adminNote" rows="2" placeholder="Visibili solo nel CMS">${esc(c.adminNote || '')}</textarea></div>
          </div>
          ${votesSummaryPanel(c, 'card:' + c.id)}
        </div>
        <aside class="sticky">
          ${c.sourceImage ? `<div class="panel"><div class="panel-head" style="margin-bottom:8px"><h2>Immagine originale</h2><a class="btn secondary sm" href="${esc(asset(c.sourceImage))}" target="_blank" rel="noopener">${icon('open_in_new')}Apri</a></div>
            <img src="${esc(asset(c.sourceImage))}" alt="Immagine con cui è arrivata la proposta" style="width:100%;border-radius:12px;display:block">
            <p class="help">Come è arrivata la carta: confrontala con i testi qui a fianco.</p></div>` : ''}
          <div class="panel"><canvas id="uc-prev" style="width:100%;border-radius:12px;display:block"></canvas>
            <button type="button" class="btn secondary sm" id="dl" style="margin-top:10px;width:100%">${icon('download')}Scarica immagine PNG</button></div>
          <div class="panel form">
            <div class="field"><label for="status">Stato</label>
              <select id="status" name="status">${Object.entries(STATUS).map(([k, l]) => `<option value="${k}" ${k === c.status ? 'selected' : ''}>${l}</option>`).join('')}</select>
              <p class="help">Solo le carte “Pubblicate” compaiono in Scopri.</p></div>
            ${c.status === 'pending' ? `<button type="button" class="btn" id="approve">${icon('check_circle')}Approva e pubblica</button>
              <button type="button" class="btn danger" id="reject">${icon('block')}Rifiuta</button><hr style="margin:4px 0">` : ''}
            <button class="btn ${c.status === 'pending' ? 'secondary' : ''}" type="submit">${icon('save')}Salva le modifiche</button>
            ${c.status === 'published' ? `<a class="btn secondary" href="/#/scopri/carte/${esc(c.id)}" target="_blank" rel="noopener">${icon('open_in_new')}Vedi nell’app</a>` : ''}
            <button type="button" class="btn danger" id="del">${icon('delete')}Elimina la carta</button>
          </div>
        </aside>
      </form>`;
    const $f = document.getElementById('f'); watchDirty($f);
    const vals = () => Object.fromEntries(new FormData($f));
    const canvas = document.getElementById('uc-prev');
    const draw = () => window.MovatCardRender.render(canvas, vals(), cmCfg({ width: 600 }));
    draw();
    $f.addEventListener('input', (e) => { const k = e.target.name; const n = $m.querySelector(`[data-cnt="${k}"]`); if (n) n.textContent = e.target.value.length; draw(); });
    document.getElementById('dl').onclick = async () => {
      const blob = await window.MovatCardRender.toBlob(vals(), cmCfg({ width: 1080 }), 'image/png');
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `carta-${c.id}.png`; a.click();
    };
    const saveWith = async (btn, extra, msg) => {
      const v = { ...vals(), ...extra };
      if (!v.title.trim()) { toast('Il titolo è obbligatorio', true); return; }
      if (await act(btn, () => api('PUT', 'user-cards/' + c.id, v), msg)) { dirty = false; route(); }
    };
    $f.onsubmit = (e) => { e.preventDefault(); saveWith(e.submitter, {}, 'Modifiche salvate'); };
    document.getElementById('approve')?.addEventListener('click', (e) => saveWith(e.currentTarget, { status: 'published' }, 'Carta pubblicata in Scopri'));
    document.getElementById('reject')?.addEventListener('click', (e) => { if (confirm('Rifiutare questa carta? Non comparirà nell’app.')) saveWith(e.currentTarget, { status: 'rejected' }, 'Carta rifiutata'); });
    document.getElementById('del').addEventListener('click', async (e) => {
      if (!confirm('Eliminare definitivamente questa carta e i suoi voti?')) return;
      if (await act(e.currentTarget, () => api('DELETE', 'user-cards/' + c.id), 'Carta eliminata')) { dirty = false; go('#/carte-proposte'); }
    });
  }

  /* ---------------- Modalità ---------------- */
  function viewModes($m) {
    const params = new URLSearchParams(location.hash.split('?')[1] || '');
    const state = { filtro: params.get('filtro') || (DATA.modes.some((x) => x.status === 'pending') ? 'pending' : 'published'), q: params.get('q') || '' };
    const counts = { pending: 0, published: 0, rejected: 0, demo: 0 };
    DATA.modes.forEach((x) => { counts[x.status]++; if (x.source === 'demo') counts.demo++; });
    $m.innerHTML = `
      <div class="page-head"><div><h1>Modalità</h1><p class="muted">Proposte dei giocatori e modalità pubblicate in “Scopri”.</p></div>
        <a class="btn" href="#/modalita/nuova">${icon('add')}Nuova modalità</a></div>
      <div class="tabs" role="group" aria-label="Filtra">
        ${[['pending', 'In attesa'], ['published', 'Pubblicate'], ['rejected', 'Rifiutate'], ['tutte', 'Tutte'], ['demo', 'Di esempio']].map(([k, l]) =>
          `<button class="tab" data-f="${k}" aria-pressed="${state.filtro === k}">${l} <span class="badge">${k === 'tutte' ? DATA.modes.length : counts[k]}</span></button>`).join('')}
      </div>
      <div class="panel">
        <div class="panel-head"><div class="search-box">${icon('search')}<input type="search" id="q" placeholder="Cerca per nome, autore o descrizione" value="${esc(state.q)}"></div></div>
        <div class="table-wrap"><table><thead><tr><th>Modalità</th><th>Stato</th><th>Carte</th><th>Voto</th><th>Data</th><th></th></tr></thead><tbody id="rows"></tbody></table></div>
      </div>`;
    const draw = () => {
      const n = norm(state.q);
      const list = DATA.modes.filter((x) => (state.filtro === 'tutte' || (state.filtro === 'demo' ? x.source === 'demo' : x.status === state.filtro))
        && (!n || norm(x.title + ' ' + x.author + ' ' + x.description).includes(n)))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      document.getElementById('rows').innerHTML = list.map((x) => `
        <tr class="clickable" data-href="#/modalita/${esc(x.id)}">
          <td><span class="title">${esc(x.title)}</span> ${x.source === 'demo' ? '<span class="badge demo">Esempio</span>' : ''}${x.source === 'busa' ? '<span class="badge">Team Busa</span>' : ''}
            <div class="muted small">di ${esc(x.author)}${x.email ? ' · ' + icon('mail') : ''}</div></td>
          <td>${statusBadge(x.status)}</td><td class="num">${modeTotal(x)}</td>
          <td class="num">${x.ratingCount ? `<span class="stars">★</span> ${fmtAvg(x.ratingSum, x.ratingCount)} <span class="muted">(${x.ratingCount})</span>` : '<span class="muted">—</span>'}</td>
          <td class="muted small">${fmtDate(x.createdAt)}</td><td style="text-align:right">${icon('chevron_right', 'muted')}</td>
        </tr>`).join('') || `<tr><td colspan="6" class="empty">Nessuna modalità in questo elenco.</td></tr>`;
      bindRows($m);
    };
    const sync = () => history.replaceState(null, '', '#/modalita?' + new URLSearchParams(Object.entries(state).filter(([, v]) => v)));
    draw();
    $m.querySelectorAll('[data-f]').forEach((b) => b.onclick = () => { state.filtro = b.dataset.f; $m.querySelectorAll('[data-f]').forEach((x) => x.setAttribute('aria-pressed', x === b)); sync(); draw(); });
    document.getElementById('q').addEventListener('input', (e) => { state.q = e.target.value; sync(); draw(); });
  }

  function viewMode($m, id) {
    const isNew = id === 'nuova';
    const m = isNew ? { title: '', author: 'Team Busa', email: '', players: '', description: '', rules: '', tried: '', cards: {}, status: 'published', note: '', icon: '', iconScale: 70, iconX: 0, iconY: 0, ratingSum: 0, ratingCount: 0 } : DATA.modes.find((x) => x.id === id);
    if (!m) { $m.innerHTML = `<p class="empty">Modalità non trovata. <a href="#/modalita">Torna alle modalità</a></p>`; return; }
    const cards = { ...m.cards };
    const pl = parsePlayers(m.players);
    $m.innerHTML = `
      <a class="crumb" href="#/modalita">${icon('arrow_back')}Modalità</a>
      <div class="page-head"><div><h1>${isNew ? 'Nuova modalità' : esc(m.title)}</h1>
        ${isNew ? '<p class="muted">Creata dal team Busa: puoi pubblicarla subito.</p>' : `<p class="muted">${statusBadge(m.status)} · ${m.source === 'utente' ? 'Proposta da un giocatore' : m.source === 'demo' ? 'Modalità di esempio' : 'Creata dal team Busa'} il ${fmtDate(m.createdAt)}</p>`}</div></div>
      ${!isNew && m.status === 'pending' ? `<div class="notice warn" style="margin-bottom:16px">${icon('pending_actions')}<span>Questa proposta non è visibile nell’app. Controllala, correggi eventuali errori e poi pubblicala o rifiutala.</span></div>` : ''}
      ${isNew ? '' : proposalInfo(m, 'modalita')}
      <form class="split" id="f" novalidate>
        <div>
          <div class="panel form">
            <div class="grid-2">
              <div class="field"><label for="title">Nome della modalità</label><input id="title" name="title" type="text" maxlength="60" value="${esc(m.title)}" required></div>
              <div class="field"><label for="author">Nickname pubblico</label><input id="author" name="author" type="text" maxlength="30" value="${esc(m.author)}"></div>
            </div>
            <div class="field"><label for="description">Descrizione</label><textarea id="description" name="description" maxlength="1000" rows="4">${esc(m.description)}</textarea></div>
            <div class="field"><label for="rules">Regole aggiuntive <span class="opt">(facoltative)</span></label><textarea id="rules" name="rules" maxlength="1500" rows="3">${esc(m.rules)}</textarea></div>
            <div class="grid-2">
              <div class="field"><span class="label">Giocatori consigliati</span>
                <div class="row" style="flex-wrap:nowrap">
                  <span class="muted">da</span><input id="p-from" type="text" inputmode="numeric" maxlength="2" value="${esc(pl.from)}" style="width:64px;text-align:center" aria-label="Minimo">
                  <label class="check" style="font-weight:800"><input type="checkbox" id="p-plus" ${pl.plus ? 'checked' : ''}>+</label>
                  <span class="muted">a</span><input id="p-to" type="text" inputmode="numeric" maxlength="2" value="${esc(pl.plus ? '' : pl.to)}" style="width:64px;text-align:center" aria-label="Massimo" ${pl.plus ? 'disabled' : ''}>
                </div>
                <p class="help" id="p-preview"></p></div>
              <div class="field"><label for="tried">L’ha già provata?</label><select id="tried" name="tried">${['', 'Non ancora', 'Una volta', 'Più volte'].map((p) => `<option value="${p}" ${p === m.tried ? 'selected' : ''}>${p || 'Non indicato'}</option>`).join('')}</select></div>
            </div>
          </div>
          <div class="panel">
            <div class="panel-head"><h2>Carte Busa</h2><span class="badge" id="tot"></span></div>
            <div class="qty-grid" id="qty"></div>
          </div>
          ${isNew ? '' : votesSummaryPanel(m, 'mode:' + m.id)}
        </div>
        <aside>
          <div class="panel form">
            <div class="field"><label for="status">Stato</label>
              <select id="status" name="status">${Object.entries(STATUS).map(([k, l]) => `<option value="${k}" ${k === m.status ? 'selected' : ''}>${l}</option>`).join('')}</select>
              <p class="help">Solo le modalità “Pubblicate” compaiono in Scopri.</p></div>
            ${!isNew && m.status === 'pending' ? `<button type="button" class="btn" id="approve">${icon('check_circle')}Approva e pubblica</button>
              <button type="button" class="btn danger" id="reject">${icon('block')}Rifiuta</button><hr style="margin:4px 0">` : ''}
            <button class="btn ${!isNew && m.status === 'pending' ? 'secondary' : ''}" type="submit">${icon('save')}${isNew ? 'Crea la modalità' : 'Salva le modifiche'}</button>
            ${!isNew && m.status === 'published' ? `<a class="btn secondary" href="/#/scopri/${esc(m.id)}" target="_blank" rel="noopener">${icon('open_in_new')}Vedi nell’app</a>` : ''}
          </div>
          <div class="panel form">
            <div class="field"><span class="label">Copertina</span>${uploadField('image', m.cover, { name: 'cover', empty: 'Nessuna copertina: si usa quella automatica colorata con il camioncino' })}
              ${m.cover ? `<img src="${esc(asset(m.cover))}" alt="" style="width:100%;aspect-ratio:1;object-fit:cover;border-radius:12px;margin-top:8px">` : ''}
              <p class="help">Quadrata, 1024 × 1024 px · JPG, PNG o WEBP.</p></div>
          </div>
          <div class="panel form">
            <div class="field"><span class="label">Icona accanto al titolo</span>${uploadField('image', m.icon, { name: 'icon', empty: 'Nessuna icona' })}
              <p class="help">PNG con sfondo trasparente, quadrata (es. 256 × 256 px). Nell’app compare in un cerchio verde a destra di titolo e autore.</p></div>
            <div class="icon-preview" id="icon-prev">
              <div class="ip-text"><b id="ip-title">${esc(m.title || 'Titolo della modalità')}</b><span>di <b>${esc(m.author || 'Team Busa')}</b></span></div>
              <span class="ip-circle"><img id="ip-img" alt="" ${m.icon ? `src="${esc(asset(m.icon))}"` : 'hidden'}></span>
            </div>
            <label class="field"><span class="label">Dimensione dell’icona nel cerchio: <output id="ip-val">${m.iconScale || 70}%</output></span>
              <input type="range" id="ip-scale" min="30" max="130" step="1" value="${m.iconScale || 70}" style="width:100%;accent-color:var(--green)"></label>
            <input type="hidden" name="iconScale" value="${m.iconScale || 70}">
            <div class="field"><span class="label">Posizione dell’icona nel cerchio</span>
              <div class="ip-move">
                <span class="ip-circle ip-big" id="ip-drag" title="Trascina l’icona per centrarla"><img id="ip-img2" alt="" draggable="false" hidden></span>
                <div class="ip-axes">
                  <label class="field"><span class="label">Orizzontale: <output id="ip-xval">${m.iconX || 0}</output></span>
                    <input type="range" id="ip-x" min="-50" max="50" step="1" value="${m.iconX || 0}" style="width:100%;accent-color:var(--green)"></label>
                  <label class="field"><span class="label">Verticale: <output id="ip-yval">${m.iconY || 0}</output></span>
                    <input type="range" id="ip-y" min="-50" max="50" step="1" value="${m.iconY || 0}" style="width:100%;accent-color:var(--green)"></label>
                  <button type="button" class="btn ghost" id="ip-center">${icon('center_focus_strong')}Centra</button>
                </div>
              </div>
              <p class="help">Trascina l’icona nel cerchio grande oppure usa i cursori; le frecce della tastiera la spostano di 1 quando il cerchio è selezionato.</p></div>
            <input type="hidden" name="iconX" value="${m.iconX || 0}">
            <input type="hidden" name="iconY" value="${m.iconY || 0}">
          </div>
          <div class="panel form">
            <div class="field"><label for="email">Email privata ${icon('lock')}</label><input id="email" name="email" type="email" value="${esc(m.email)}" placeholder="Non indicata">
              <p class="help">Mai pubblicata.${m.email ? ` <a href="mailto:${esc(m.email)}?subject=${encodeURIComponent('La tua modalità MÖVAT! “' + m.title + '”')}">Scrivi al giocatore</a>` : ''}</p></div>
            <div class="field"><label for="note">Note interne</label><textarea id="note" name="note" rows="3" placeholder="Visibili solo nel CMS">${esc(m.note)}</textarea></div>
            ${!isNew ? `<button type="button" class="btn danger" id="del">${icon('delete')}Elimina la modalità</button>` : ''}
          </div>
        </aside>
      </form>`;
    const drawQty = () => {
      document.getElementById('qty').innerHTML = sortedCards().map((c) => {
        const q = cards[c.id] || 0;
        return `<div class="qty-item ${q ? 'on' : ''}"><div class="thumb" style="width:30px">${cardArt(c)}</div>
          <div class="nm"><small>#${pad2(c.number)} · max ${c.copies}</small>${esc(c.name)}</div>
          <div class="stepper"><button type="button" data-q="${esc(c.id)}" data-d="-1" ${q ? '' : 'disabled'} aria-label="Togli">${icon('remove')}</button>
          <output>${q}</output><button type="button" data-q="${esc(c.id)}" data-d="1" ${q >= c.copies ? 'disabled' : ''} aria-label="Aggiungi">${icon('add')}</button></div></div>`;
      }).join('');
      document.getElementById('tot').textContent = Object.values(cards).reduce((a, b) => a + b, 0) + ' carte';
    };
    drawQty();
    const $f = document.getElementById('f'); watchDirty($f);
    // Anteprima dell'icona nel cerchio verde
    const drawIcon = () => {
      const v = $f.querySelector('input[name=icon]').value, sc = $f.querySelector('input[name=iconScale]').value;
      const x = $f.querySelector('input[name=iconX]').value, y = $f.querySelector('input[name=iconY]').value;
      for (const img of [document.getElementById('ip-img'), document.getElementById('ip-img2')]) {
        img.hidden = !v; if (v) img.src = asset(v);
        img.style.width = img.style.height = sc + '%';
        img.style.left = x + '%'; img.style.top = y + '%';
      }
      document.getElementById('ip-val').textContent = sc + '%';
      document.getElementById('ip-x').value = x; document.getElementById('ip-y').value = y;
      document.getElementById('ip-xval').textContent = x; document.getElementById('ip-yval').textContent = y;
      document.getElementById('ip-title').textContent = $f.querySelector('#title').value || 'Titolo della modalità';
    };
    bindUploads($f, drawIcon);
    document.getElementById('ip-scale').addEventListener('input', (e) => { $f.querySelector('input[name=iconScale]').value = e.target.value; dirty = true; drawIcon(); });
    $f.querySelector('#title').addEventListener('input', drawIcon);
    // Spostamento dell'icona: trascinamento, cursori, frecce e "Centra"
    const setOffset = (x, y) => {
      const cl = (n) => Math.max(-50, Math.min(50, Math.round(n)));
      $f.querySelector('input[name=iconX]').value = cl(x); $f.querySelector('input[name=iconY]').value = cl(y);
      dirty = true; drawIcon();
    };
    const getOffset = () => [Number($f.querySelector('input[name=iconX]').value) || 0, Number($f.querySelector('input[name=iconY]').value) || 0];
    document.getElementById('ip-x').addEventListener('input', (e) => setOffset(Number(e.target.value), getOffset()[1]));
    document.getElementById('ip-y').addEventListener('input', (e) => setOffset(getOffset()[0], Number(e.target.value)));
    document.getElementById('ip-center').addEventListener('click', () => setOffset(0, 0));
    const $drag = document.getElementById('ip-drag'); $drag.tabIndex = 0;
    let drag = null;
    $drag.addEventListener('pointerdown', (e) => {
      if (!$f.querySelector('input[name=icon]').value) return;
      e.preventDefault(); $drag.setPointerCapture(e.pointerId);
      drag = { px: e.clientX, py: e.clientY, start: getOffset(), size: $drag.getBoundingClientRect().width };
    });
    $drag.addEventListener('pointermove', (e) => {
      if (!drag) return;
      setOffset(drag.start[0] + (e.clientX - drag.px) / drag.size * 100, drag.start[1] + (e.clientY - drag.py) / drag.size * 100);
    });
    const endDrag = () => { drag = null; };
    $drag.addEventListener('pointerup', endDrag); $drag.addEventListener('pointercancel', endDrag);
    $drag.addEventListener('keydown', (e) => {
      const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (!d) return;
      e.preventDefault(); const [x, y] = getOffset(); setOffset(x + d[0], y + d[1]);
    });
    drawIcon();
    document.getElementById('qty').addEventListener('click', (e) => {
      const b = e.target.closest('[data-q]'); if (!b) return;
      const c = cardById(b.dataset.q);
      const q = Math.max(0, Math.min(c.copies, (cards[c.id] || 0) + Number(b.dataset.d)));
      if (q) cards[c.id] = q; else delete cards[c.id];
      dirty = true; drawQty();
    });
    const $pf = document.getElementById('p-from'), $pt = document.getElementById('p-to'), $pp = document.getElementById('p-plus'), $pv = document.getElementById('p-preview');
    const playersNow = () => playersFrom($pf.value, $pt.value, $pp.checked);
    const showPlayers = () => {
      const r = playersNow();
      $pv.innerHTML = r.error ? `<span style="color:var(--red);font-weight:800">${esc(r.error)}</span>` : r.value ? `Nell’app: <b>${r.value === '1' ? '1 giocatore' : r.value + ' giocatori'}</b>` : 'Non specificato';
    };
    [$pf, $pt].forEach(($i) => $i.addEventListener('input', () => { $i.value = $i.value.replace(/\D/g, '').slice(0, 2); showPlayers(); }));
    $pp.addEventListener('change', () => { $pt.disabled = $pp.checked; if ($pp.checked) $pt.value = ''; showPlayers(); });
    showPlayers();
    const payload = (extra = {}) => ({ ...Object.fromEntries(new FormData($f)), players: playersNow().value, cards, ...extra });
    const saveWith = async (btn, extra, msg) => {
      if (playersNow().error) { toast(playersNow().error, true); $pf.focus(); return; }
      const v = payload(extra);
      if (!v.title.trim()) { toast('Inserisci il nome della modalità', true); return; }
      const r = await act(btn, () => (isNew ? api('POST', 'modes', v) : api('PUT', 'modes/' + m.id, v)), msg);
      if (r) { dirty = false; if (isNew) go('#/modalita/' + r.id); else route(); }
    };
    $f.onsubmit = (e) => { e.preventDefault(); saveWith(e.submitter, {}, isNew ? 'Modalità creata' : 'Modifiche salvate'); };
    document.getElementById('approve')?.addEventListener('click', (e) => saveWith(e.currentTarget, { status: 'published' }, 'Modalità pubblicata in Scopri'));
    document.getElementById('reject')?.addEventListener('click', (e) => { if (confirm('Rifiutare questa proposta? Non comparirà nell’app.')) saveWith(e.currentTarget, { status: 'rejected' }, 'Proposta rifiutata'); });
    document.getElementById('del')?.addEventListener('click', async (e) => {
      if (!confirm('Eliminare definitivamente questa modalità e i suoi voti?')) return;
      if (await act(e.currentTarget, () => api('DELETE', 'modes/' + m.id), 'Modalità eliminata')) { dirty = false; go('#/modalita'); }
    });

  }

  // Riquadro voti nelle schede di modalità e carte: riepilogo e collegamento alla revisione dei voti.
  function votesSummaryPanel(item, key) {
    const vs = votesOf(key), sig = voteSignals(vs).length, ex = vs.filter((v) => v.excluded).length;
    return `<div class="panel">
      <div class="panel-head"><h2>Voti</h2><span class="muted">${item.ratingCount ? `Media ${fmtAvg(item.ratingSum, item.ratingCount)} su 5 · ${item.ratingCount} voti validi` : 'Ancora nessun voto valido'}${ex ? ` · ${ex} esclusi` : ''}</span></div>
      ${vs.length ? distBars(vs) : ''}
      ${item.votingSuspended ? `<p class="notice warn">${icon('pause_circle')}<span>Votazioni sospese.</span></p>` : ''}
      ${sig ? `<p class="notice warn">${icon('flag')}<span>${sig} ${sig === 1 ? 'segnale' : 'segnali'} da verificare.</span></p>` : ''}
      <div class="row" style="margin-top:10px"><a class="btn secondary sm" href="#/voti/${esc(key)}">${icon('fact_check')}Controlla i voti, escludi o sospendi</a></div></div>`;
  }
  const NOTIFY = { none: ['Nessuna notifica richiesta', ''], pending: ['In attesa di conferma: nessuna email verrà inviata finché l’indirizzo non è confermato', 'pending'], verified: ['Indirizzo confermato: riceverà un’email quando la proposta viene pubblicata o rifiutata', 'published'], unavailable: ['Notifiche richieste ma email non configurate sul server', ''], expired: ['Conferma scaduta: nessuna notifica', ''], off: ['Notifiche disattivate dalla persona', 'rejected'] };
  function proposalInfo(x, base) {
    const [txt, cls] = NOTIFY[x.notifyStatus] || NOTIFY.none;
    const dups = x.possibleDuplicates || [];
    return `${dups.length ? `<div class="notice warn" style="margin-bottom:16px">${icon('content_copy')}<span><b>Possibile duplicato</b> (solo una segnalazione, controlla tu): ${dups.map((d) => `<a href="#/${base}/${esc(d.id)}">${esc(d.title)}</a> ${statusBadge(d.status)}${d.sameBrowser ? ' <span class="muted">stesso browser</span>' : ''}`).join(', ')}</span></div>` : ''}
      ${x.source === 'utente' && x.email ? `<p class="help"><span class="badge ${cls}">${icon('mail')}</span> ${esc(txt)}</p>` : ''}
      ${x.browserTag ? `<p class="help">Browser <code>${esc(x.browserTag)}</code>${x.networkTag ? ` · rete <code>${esc(x.networkTag)}</code>` : ''} (etichette anonime, cancellate dopo ${ME.security?.retentionDays || 30} giorni)</p>` : ''}`;
  }

  /* ---------------- Voti ---------------- */
  // Contenuti votabili: modalità e carte dei giocatori. Chiave "mode:<id>" o "card:<id>".
  const voteTargets = () => [
    ...DATA.modes.map((x) => ({ key: 'mode:' + x.id, kind: 'Modalità', item: x, href: '#/modalita/' + x.id })),
    ...DATA.userCards.map((x) => ({ key: 'card:' + x.id, kind: 'Carta', item: x, href: '#/carte-proposte/' + x.id })),
  ];
  const votesOf = (key) => DATA.votes.filter((v) => (v.cardId ? 'card:' + v.cardId : 'mode:' + v.modeId) === key);
  const dayOf = (iso) => String(iso || '').slice(0, 10);
  /*
   * Segnali da verificare: aiutano la revisione, non sono prove di abuso.
   * Nessun voto viene escluso automaticamente (persone diverse possono condividere la stessa rete Wi-Fi).
   */
  function voteSignals(votes) {
    const out = [];
    const valid = votes.filter((v) => !v.excluded && !v.demo);
    // Picchi: giorni con molti più voti del solito per questo contenuto.
    const perDay = {};
    valid.forEach((v) => { const d = dayOf(v.createdAt || v.at); perDay[d] = (perDay[d] || 0) + 1; });
    const counts = Object.values(perDay).sort((a, b) => a - b);
    const median = counts.length ? counts[Math.floor(counts.length / 2)] : 0;
    Object.entries(perDay).forEach(([d, n]) => { if (n >= Math.max(5, median * 3)) out.push({ icon: 'trending_up', text: `Picco: ${n} voti il ${new Date(d).toLocaleDateString('it-IT')} (di solito ${median} al giorno).` }); });
    // Raffiche: 5 o più voti nuovi in 10 minuti.
    const times = valid.map((v) => Date.parse(v.createdAt || v.at)).sort((a, b) => a - b);
    for (let i = 0, j = 0; j < times.length; j++) {
      while (times[j] - times[i] > 600e3) i++;
      if (j - i + 1 >= 5) { out.push({ icon: 'bolt', text: `Raffica: ${j - i + 1} voti in 10 minuti (${new Date(times[i]).toLocaleString('it-IT')}).` }); break; }
    }
    // Stessa rete: 3 o più voti validi dalla stessa rete (può essere una Wi-Fi condivisa).
    const perNet = {};
    valid.forEach((v) => { if (v.networkTag) (perNet[v.networkTag] = perNet[v.networkTag] || []).push(v); });
    Object.entries(perNet).forEach(([n, l]) => { if (l.length >= 3) out.push({ icon: 'lan', net: n, text: `${l.length} voti dalla stessa rete (${n}), media ${fmtAvg(l.reduce((a, v) => a + v.value, 0), l.length)}. Può essere una Wi-Fi condivisa.` }); });
    // Modifiche ripetute dello stesso voto.
    valid.filter((v) => v.changes >= 3).forEach((v) => out.push({ icon: 'edit_note', text: `Il browser ${v.voterTag} ha cambiato il voto ${v.changes} volte.` }));
    return out;
  }
  const distribution = (votes) => { const d = [0, 0, 0, 0, 0]; votes.forEach((v) => { if (!v.excluded) d[v.value - 1]++; }); return d; };
  function distBars(votes) {
    const d = distribution(votes), max = Math.max(1, ...d);
    return `<div class="dist">${[5, 4, 3, 2, 1].map((n) => `<div class="dist-row"><span>${n} ★</span><span class="bar"><span style="width:${(d[n - 1] / max) * 100}%"></span></span><b>${d[n - 1]}</b></div>`).join('')}</div>`;
  }

  function viewVotes($m, id) {
    if (id) return viewVoteTarget($m, id);
    const demo = DATA.votes.filter((v) => v.demo).length;
    const rows = voteTargets().map((t) => {
      const vs = votesOf(t.key);
      return { ...t, total: vs.length, excluded: vs.filter((v) => v.excluded).length, signals: voteSignals(vs).length };
    }).filter((t) => t.total || t.item.status === 'published').sort((a, b) => b.signals - a.signals || b.total - a.total);
    // Browser con molti voti in poco tempo su contenuti diversi.
    const perVoter = {};
    DATA.votes.filter((v) => !v.demo && v.voterTag).forEach((v) => (perVoter[v.voterTag] = perVoter[v.voterTag] || []).push(Date.parse(v.createdAt || v.at)));
    const busy = Object.entries(perVoter).filter(([, l]) => { l.sort((a, b) => a - b); for (let i = 0, j = 0; j < l.length; j++) { while (l[j] - l[i] > 3600e3) i++; if (j - i + 1 >= 10) return true; } return false; });
    $m.innerHTML = `
      <div class="page-head"><div><h1>Voti</h1><p class="muted">Voti anonimi: uno per browser e contenuto, modificabile. Puoi escludere un voto dalla media indicando il motivo e ripristinarlo in qualsiasi momento.</p></div>
        ${demo ? `<button class="btn danger" id="clear-demo">${icon('delete_sweep')}Elimina i ${demo} voti dimostrativi</button>` : ''}</div>
      <div class="notice" style="margin-bottom:16px">${icon('info')}<span>I segnali indicano attività da controllare, non prove di abuso: persone diverse possono condividere la stessa rete Wi-Fi e un voto basso non è un abuso. Senza account non si può garantire “una persona, un voto”.</span></div>
      ${busy.length ? `<div class="notice warn" style="margin-bottom:16px">${icon('person_alert')}<span>${busy.length} ${busy.length === 1 ? 'browser ha' : 'browser hanno'} dato 10 o più voti in un’ora: ${busy.map(([t]) => `<code>${esc(t)}</code>`).join(', ')}.</span></div>` : ''}
      <div class="panel"><div class="panel-head"><h2>Per contenuto</h2></div>
        <div class="table-wrap"><table><thead><tr><th>Contenuto</th><th>Media</th><th>Voti validi</th><th>Esclusi</th><th>Segnali</th><th></th></tr></thead><tbody>
        ${rows.map((t) => `<tr class="clickable" data-href="#/voti/${esc(t.key)}"><td><span class="badge">${t.kind}</span> <span class="title">${esc(t.item.title)}</span> ${statusBadge(t.item.status)} ${t.item.votingSuspended ? '<span class="badge rejected">Votazioni sospese</span>' : ''}</td>
          <td class="num">${t.item.ratingCount ? `<span class="stars">★</span> ${fmtAvg(t.item.ratingSum, t.item.ratingCount)}` : '—'}</td><td class="num">${t.item.ratingCount}</td>
          <td class="num">${t.excluded || ''}</td><td>${t.signals ? `<span class="badge pending">${icon('flag')}${t.signals}</span>` : ''}</td><td style="text-align:right">${icon('chevron_right', 'muted')}</td></tr>`).join('') || '<tr><td colspan="6" class="empty">Ancora nessun voto.</td></tr>'}
        </tbody></table></div></div>`;
    bindRows($m);
    document.getElementById('clear-demo')?.addEventListener('click', async (e) => {
      if (!confirm('Eliminare tutti i voti dimostrativi? Resteranno solo quelli veri dei giocatori.')) return;
      if (await act(e.currentTarget, () => api('POST', 'votes/clear', { demoOnly: true }), 'Voti dimostrativi eliminati')) route();
    });
  }

  function viewVoteTarget($m, key) {
    const t = voteTargets().find((x) => x.key === key);
    if (!t) { $m.innerHTML = `<p class="empty">Contenuto non trovato. <a href="#/voti">Torna ai voti</a></p>`; return; }
    const params = new URLSearchParams(location.hash.split('?')[1] || '');
    const netFilter = params.get('rete') || '';
    const all = votesOf(key).sort((a, b) => String(b.at).localeCompare(String(a.at)));
    const list = netFilter ? all.filter((v) => v.networkTag === netFilter) : all;
    const signals = voteSignals(all);
    // Attività degli ultimi 30 giorni (voti nuovi per giorno).
    const days = [...Array(30)].map((_, i) => dayOf(new Date(Date.now() - (29 - i) * 86400e3).toISOString()));
    const perDay = Object.fromEntries(days.map((d) => [d, 0]));
    all.forEach((v) => { const d = dayOf(v.createdAt || v.at); if (d in perDay) perDay[d]++; });
    const maxDay = Math.max(1, ...Object.values(perDay));
    const it = t.item;
    $m.innerHTML = `
      <a class="crumb" href="#/voti">${icon('arrow_back')}Voti</a>
      <div class="page-head"><div><h1>${esc(it.title)}</h1><p class="muted">${t.kind} · ${statusBadge(it.status)} · ${it.ratingCount ? `Media ${fmtAvg(it.ratingSum, it.ratingCount)} su 5 · ${it.ratingCount} voti validi` : 'Nessun voto valido'}${all.some((v) => v.excluded) ? ` · ${all.filter((v) => v.excluded).length} esclusi` : ''}</p></div>
        <div class="row"><a class="btn secondary" href="${esc(t.href)}">${icon('open_in_new')}Apri ${t.kind === 'Carta' ? 'la carta' : 'la modalità'}</a>
          <button class="btn ${it.votingSuspended ? '' : 'danger'}" id="suspend">${icon(it.votingSuspended ? 'play_circle' : 'pause_circle')}${it.votingSuspended ? 'Riattiva le votazioni' : 'Sospendi le votazioni'}</button></div></div>
      ${it.votingSuspended ? `<div class="notice warn" style="margin-bottom:16px">${icon('pause_circle')}<span>Votazioni sospese: nell’app media e voti restano visibili, ma non si possono dare o modificare voti.</span></div>` : ''}
      <div class="split" style="grid-template-columns:minmax(0,1fr) minmax(0,1fr)">
        <div class="panel"><div class="panel-head"><h2>Distribuzione delle stelle</h2><span class="muted small">solo voti validi</span></div>${distBars(all)}</div>
        <div class="panel"><div class="panel-head"><h2>Nuovi voti, ultimi 30 giorni</h2></div>
          <div class="spark" role="img" aria-label="Voti al giorno negli ultimi 30 giorni">${days.map((d) => `<span title="${new Date(d).toLocaleDateString('it-IT')}: ${perDay[d]}" style="height:${Math.max(3, (perDay[d] / maxDay) * 100)}%" class="${perDay[d] ? 'on' : ''}"></span>`).join('')}</div></div>
      </div>
      <div class="panel"><div class="panel-head"><h2>Segnali da verificare</h2></div>
        ${signals.length ? signals.map((x) => `<div class="notice warn">${icon(x.icon)}<span>${esc(x.text)}${x.net ? ` <a href="#/voti/${esc(key)}?rete=${esc(x.net)}">Mostra solo questi voti</a>` : ''}</span></div>`).join('') : `<p class="muted">${icon('task_alt')} Nessuna attività insolita.</p>`}</div>
      <div class="panel"><div class="panel-head"><h2>Tutti i voti ${netFilter ? `dalla rete ${esc(netFilter)} <a class="btn secondary sm" href="#/voti/${esc(key)}">Mostra tutti</a>` : ''}</h2></div>
        <div class="table-wrap"><table><thead><tr><th>Voto</th><th>Browser</th><th>Rete</th><th>Primo voto</th><th>Ultima modifica</th><th>Stato</th><th></th></tr></thead><tbody>
        ${list.map((v) => `<tr class="${v.excluded ? 'excluded' : ''}"><td><span class="stars">${'★'.repeat(v.value)}</span><span class="muted">${'★'.repeat(5 - v.value)}</span></td>
          <td class="muted small"><code>${esc(v.voterTag)}</code>${v.demo ? ' <span class="badge demo">Demo</span>' : ''}</td>
          <td class="muted small">${v.networkTag ? `<a href="#/voti/${esc(key)}?rete=${esc(v.networkTag)}"><code>${esc(v.networkTag)}</code></a>` : '—'}</td>
          <td class="muted small">${fmtDate(v.createdAt || v.at)}</td><td class="muted small">${v.changes ? `${fmtDate(v.at)} (${v.changes} ${v.changes === 1 ? 'modifica' : 'modifiche'})` : '—'}</td>
          <td class="small">${v.excluded ? `<span class="badge rejected">Escluso</span><div class="muted">${esc(v.excluded.reason)} · ${esc(v.excluded.by || '')}, ${fmtDate(v.excluded.at)}</div>` : '<span class="badge published">Valido</span>'}
            ${(v.history || []).length ? `<details class="muted"><summary>Storico</summary>${v.history.map((h) => `<div>${h.action === 'exclude' ? 'Escluso' : 'Ripristinato'} il ${fmtDate(h.at)} da ${esc(h.by || '')}: ${esc(h.reason)}</div>`).join('')}</details>` : ''}</td>
          <td style="text-align:right">${v.excluded ? `<button class="btn secondary sm" data-restore="${esc(v.id)}">${icon('undo')}Ripristina</button>` : `<button class="btn danger sm" data-exclude="${esc(v.id)}">${icon('block')}Escludi</button>`}</td></tr>`).join('') || '<tr><td colspan="7" class="empty">Nessun voto.</td></tr>'}
        </tbody></table></div>
        <p class="help" style="margin-top:8px">Browser e rete sono etichette brevi e anonime: servono solo a riconoscere voti dallo stesso browser o dalla stessa rete. L’indirizzo IP non viene salvato, e l’etichetta della rete si cancella dopo ${ME.security?.retentionDays || 30} giorni.</p></div>`;
    $m.querySelectorAll('[data-exclude]').forEach((b) => b.addEventListener('click', async () => {
      const reason = prompt('Perché escludi questo voto dalla media? (resterà registrato e potrai ripristinarlo)');
      if (!reason || !reason.trim()) return;
      if (await act(b, () => api('POST', `votes/${encodeURIComponent(b.dataset.exclude)}/exclude`, { reason: reason.trim() }), 'Voto escluso dalla media')) route();
    }));
    $m.querySelectorAll('[data-restore]').forEach((b) => b.addEventListener('click', async () => {
      const reason = prompt('Perché ripristini questo voto?');
      if (!reason || !reason.trim()) return;
      if (await act(b, () => api('POST', `votes/${encodeURIComponent(b.dataset.restore)}/restore`, { reason: reason.trim() }), 'Voto ripristinato')) route();
    }));
    document.getElementById('suspend').addEventListener('click', async (e) => {
      const on = !it.votingSuspended;
      if (on && !confirm('Sospendere le votazioni? Media e voti restano visibili, ma nessuno potrà votare finché non le riattivi.')) return;
      const path = (t.kind === 'Carta' ? 'user-cards/' : 'modes/') + encodeURIComponent(it.id);
      if (await act(e.currentTarget, () => api('PUT', path, { votingSuspended: on }), on ? 'Votazioni sospese' : 'Votazioni riattivate')) route();
    });
  }

  /* ---------------- Messaggi (modulo contatti) ---------------- */
  const MSG_STATUS = { new: 'Nuovo', read: 'Letto', answered: 'Risposto', archived: 'Archiviato' };
  const MSG_TOPIC = { domanda: 'Domanda sul gioco', segnalazione: 'Segnalazione', altro: 'Altro' };
  function viewMessages($m, id) {
    if (id) return viewMessage($m, id);
    const params = new URLSearchParams(location.hash.split('?')[1] || '');
    const filtro = params.get('filtro') || 'aperti';
    const list = DATA.messages.filter((x) => (filtro === 'tutti' ? true : filtro === 'archiviati' ? x.status === 'archived' : x.status !== 'archived'))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    $m.innerHTML = `
      <div class="page-head"><div><h1>Messaggi</h1><p class="muted">Domande e segnalazioni inviate dal modulo contatti dell’app. Sono visibili solo qui. Si cancellano da soli dopo ${ME.security?.messageRetentionDays || 365} giorni.</p></div></div>
      <div class="tabs" role="group" aria-label="Filtra">${[['aperti', 'Da gestire'], ['archiviati', 'Archiviati'], ['tutti', 'Tutti']].map(([k, l]) => `<a class="tab" href="#/messaggi?filtro=${k}" aria-pressed="${filtro === k}">${l}</a>`).join('')}</div>
      <div class="panel"><div class="table-wrap"><table><thead><tr><th>Messaggio</th><th>Argomento</th><th>Risposta</th><th>Stato</th><th>Data</th><th></th></tr></thead><tbody>
      ${list.map((x) => `<tr class="clickable" data-href="#/messaggi/${esc(x.id)}"><td><span class="title">${esc(x.message.slice(0, 90))}${x.message.length > 90 ? '…' : ''}</span></td>
        <td class="small">${esc(MSG_TOPIC[x.topic] || x.topic)}</td><td class="small">${x.replies?.length ? icon('done_all') + ' Risposto' : x.replyVia === 'email' ? icon('mail') + ' Via email' : x.replyVia === 'app' ? icon('smartphone') + ' Nell’app' : '<span class="muted">Non richiesta</span>'}</td>
        <td><span class="badge ${x.status === 'new' ? 'pending' : ''}">${MSG_STATUS[x.status] || x.status}</span></td><td class="muted small">${fmtDate(x.createdAt)}</td><td style="text-align:right">${icon('chevron_right', 'muted')}</td></tr>`).join('') || '<tr><td colspan="6" class="empty">Nessun messaggio.</td></tr>'}
      </tbody></table></div></div>`;
    bindRows($m);
  }
  async function viewMessage($m, id) {
    const x = DATA.messages.find((m) => m.id === id);
    if (!x) { $m.innerHTML = `<p class="empty">Messaggio non trovato. <a href="#/messaggi">Torna ai messaggi</a></p>`; return; }
    if (x.status === 'new') { try { await api('PUT', 'messages/' + encodeURIComponent(x.id), { status: 'read' }); x.status = 'read'; } catch { /* resta "nuovo" */ } }
    const mail = ME.security?.mail && ME.security.mail !== 'off';
    const via = x.replyVia || (x.wantsReply ? 'email' : 'none');
    // Dove arriverà la risposta, detto in chiaro prima di scriverla.
    const where = [];
    if (x.inApp) where.push(`${icon('smartphone')} <b>nell’app</b>, sul telefono da cui ha scritto (pagina Contatti)`);
    if (via === 'email' && x.email) where.push(mail ? `${icon('mail')} <b>via email</b> a ${esc(x.email)} <span class="muted">(indirizzo non verificato)</span>` : `${icon('mail')} via email a ${esc(x.email)}: <span class="muted">le email non sono configurate sul server, usa “Rispondi con la tua posta”</span>`);
    const canReply = x.inApp || (via === 'email' && x.email && mail);
    const choice = via === 'email' ? 'ha chiesto una risposta via email' : via === 'app' ? 'ha chiesto una risposta nell’app' : 'non ha chiesto una risposta';
    // Il testo dell'utente è mostrato come testo semplice (mai come HTML).
    $m.innerHTML = `
      <a class="crumb" href="#/messaggi">${icon('arrow_back')}Messaggi</a>
      <div class="page-head"><div><h1>${esc(MSG_TOPIC[x.topic] || 'Messaggio')}</h1><p class="muted">Ricevuto il ${fmtDate(x.createdAt)} · <span class="badge">${MSG_STATUS[x.status]}</span>${x.browserTag ? ` · browser <code>${esc(x.browserTag)}</code>` : ''}</p></div></div>
      <div class="split">
        <div>
          <div class="panel"><p class="msg-text">${esc(x.message)}</p></div>
          ${(x.replies || []).map((r) => `<div class="panel msg-reply"><p class="muted small">${icon('support_agent')} Risposta di ${esc(r.by || 'team')} · ${fmtDate(r.at)} · ${[r.inApp ? 'nell’app' : '', r.emailed ? 'inviata via email' : ''].filter(Boolean).join(' e ') || 'solo registrata'}</p><p class="msg-text">${esc(r.text)}</p></div>`).join('')}
          <div class="panel form">
            <h2 style="font-size:18px">Rispondi</h2>
            <p class="small">La persona ${choice}.</p>
            ${where.length ? `<p class="small">La risposta arriverà:</p><ul class="small" style="margin:0 0 4px 18px">${where.map((w) => `<li>${w}</li>`).join('')}</ul>`
              : `<p class="notice warn">${icon('info')}<span>Non c’è modo di far arrivare una risposta: il messaggio non ha un’email e il collegamento con il browser di chi ha scritto non è più disponibile (messaggi precedenti a questa funzione o arrivati da un browser che ha cancellato i dati).</span></p>`}
            ${canReply ? `<div class="field"><label for="reply">Testo della risposta</label><textarea id="reply" rows="5" maxlength="3000" placeholder="Scrivi qui la risposta del team Busa"></textarea></div>
              <div class="row"><button class="btn" id="send-reply">${icon('send')}Invia la risposta</button>
              ${via === 'email' && x.email ? `<a class="btn secondary" href="mailto:${esc(x.email)}?subject=${encodeURIComponent('Risposta dal team MÖVAT!')}">${icon('reply')}Rispondi con la tua posta</a>` : ''}</div>`
              : via === 'email' && x.email ? `<a class="btn" href="mailto:${esc(x.email)}?subject=${encodeURIComponent('Risposta dal team MÖVAT!')}">${icon('reply')}Rispondi con la tua posta</a>` : ''}
          </div>
        </div>
        <aside><div class="panel form">
          <div class="field"><label for="note">Note interne</label><textarea id="note" rows="3">${esc(x.adminNote || '')}</textarea></div>
          <div class="row"><select id="st">${Object.entries(MSG_STATUS).map(([k, l]) => `<option value="${k}" ${k === x.status ? 'selected' : ''}>${l}</option>`).join('')}</select>
            <button class="btn" id="save">${icon('save')}Salva</button></div>
          <button class="btn danger" id="del">${icon('delete')}Elimina il messaggio</button>
        </div></aside>
      </div>`;
    document.getElementById('send-reply')?.addEventListener('click', async (e) => {
      const text = document.getElementById('reply').value.trim();
      if (!text) return toast('Scrivi la risposta', true);
      const sendEmail = via === 'email' && !!x.email && mail;
      const r = await act(e.currentTarget, () => api('POST', `messages/${encodeURIComponent(x.id)}/reply`, { text, sendEmail }));
      if (!r) return;
      toast(r.emailed ? 'Risposta inviata via email e visibile nell’app' : r.inApp ? 'Risposta visibile nell’app' : 'Risposta registrata', false);
      route();
    });
    document.getElementById('save').onclick = async (e) => { if (await act(e.currentTarget, () => api('PUT', 'messages/' + encodeURIComponent(x.id), { status: document.getElementById('st').value, adminNote: document.getElementById('note').value }), 'Messaggio aggiornato')) route(); };
    document.getElementById('del').onclick = async (e) => { if (confirm('Eliminare definitivamente questo messaggio?') && await act(e.currentTarget, () => api('DELETE', 'messages/' + encodeURIComponent(x.id)), 'Messaggio eliminato')) go('#/messaggi'); };
  }

  /* ---------------- Come giocare: video tutorial ---------------- */
  const tutorials = () => [...(DATA.tutorials || [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  function viewTutorials($m) {
    const list = tutorials();
    $m.innerHTML = `
      <div class="page-head"><div><h1>Come giocare</h1><p class="muted">Video tutorial mostrati nella voce “Come giocare” della Home. I video restano sul vostro server.</p></div>
        <a class="btn" href="#/come-giocare/nuovo">${icon('add')}Nuovo tutorial</a></div>
      ${(() => { const on = DATA.settings.tutorialsPublic === true; return `<div class="panel pub-panel ${on ? 'on' : ''}">
        <div class="panel-head" style="margin-bottom:6px"><h2>${icon(on ? 'public' : 'visibility_off')} ${on ? 'Pubblicata: la vedono tutti' : 'In prova: la vedi solo tu'}</h2></div>
        <p class="small">${on ? 'La voce “Come giocare” compare nella Home dell’app per tutti.' : 'La voce “Come giocare” non compare nell’app per i giocatori. Tu la vedi, con l’etichetta “Anteprima”, aprendo l’app nello stesso browser in cui sei collegato al CMS.'}</p>
        <label class="check" style="margin-top:10px"><input type="checkbox" id="tut-public" ${on ? 'checked' : ''}><span><b>Pubblica la voce “Come giocare” per tutti</b></span></label>
        <div class="row" style="margin-top:10px"><button class="btn" id="tut-pub-save">${icon('save')}Salva</button><a class="btn secondary" href="/#/come-giocare" target="_blank" rel="noopener">${icon('open_in_new')}Apri nell’app</a></div>
      </div>`; })()}
      <div class="panel"><div class="panel-head"><h2>Video</h2><span class="muted small">Usa le frecce per cambiare l’ordine.</span></div>
        ${list.length ? `<div class="table-wrap"><table><thead><tr><th>Tutorial</th><th>Video</th><th>Stato</th><th>Ordine</th></tr></thead><tbody>
          ${list.map((t, i) => `<tr><td><a href="#/come-giocare/${esc(t.id)}" class="title" style="text-decoration:none;color:inherit">${esc(t.title)}</a>${t.description ? `<div class="muted small">${esc(t.description.slice(0, 90))}${t.description.length > 90 ? '…' : ''}</div>` : ''}</td>
            <td class="small">${t.video ? icon('check_circle', 'fill yes') + ' Caricato' : '<span class="muted">Manca</span>'}</td>
            <td>${t.published !== false && t.video ? '<span class="badge published">Visibile</span>' : '<span class="badge">Nascosto</span>'}</td>
            <td class="row" style="flex-wrap:nowrap"><button class="btn secondary sm icon" data-mv="${i}" data-d="-1" ${i ? '' : 'disabled'} aria-label="Sposta su">${icon('arrow_upward')}</button>
              <button class="btn secondary sm icon" data-mv="${i}" data-d="1" ${i < list.length - 1 ? '' : 'disabled'} aria-label="Sposta giù">${icon('arrow_downward')}</button></td></tr>`).join('')}
          </tbody></table></div>` : `<p class="empty">${icon('smart_display')} Nessun tutorial: nell’app compare “I video tutorial arrivano presto”.</p>`}
      </div>`;
    document.getElementById('tut-pub-save').addEventListener('click', async (e) => {
      const on = document.getElementById('tut-public').checked;
      if (on && !list.some((t) => t.published !== false && t.video) && !confirm('Non c’è ancora nessun video visibile: i giocatori vedranno “I video tutorial arrivano presto”. Pubblicare comunque?')) return;
      if (await act(e.currentTarget, () => api('PUT', 'settings', { tutorialsPublic: on }), on ? 'Come giocare pubblicata per tutti' : 'Come giocare nascosta: la vedi solo tu')) route();
    });
    $m.querySelectorAll('[data-mv]').forEach((b) => b.addEventListener('click', async () => {
      const i = Number(b.dataset.mv), j = i + Number(b.dataset.d), ids = list.map((t) => t.id);
      [ids[i], ids[j]] = [ids[j], ids[i]];
      if (await act(b, () => api('POST', 'tutorials-order', { ids }))) route();
    }));
  }
  // Caricamento del video con barra di avanzamento: il file viene inviato così com'è (fino a 500 MB).
  function uploadVideo(file, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/admin/upload-video');
      xhr.setRequestHeader('X-Movat-Cms', '1');
      xhr.setRequestHeader('X-Filename', encodeURIComponent(file.name));
      xhr.setRequestHeader('Content-Type', file.type);
      xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
      xhr.onload = () => { let out = {}; try { out = JSON.parse(xhr.responseText); } catch { /* risposta non JSON */ }
        if (xhr.status === 200) resolve(out); else reject(new Error(out.error || (xhr.status === 413 ? 'Video troppo grande' : 'Caricamento non riuscito'))); };
      xhr.onerror = () => reject(new Error('Connessione interrotta durante il caricamento'));
      xhr.send(file);
    });
  }
  function viewTutorial($m, id) {
    const isNew = id === 'nuovo';
    const t = isNew ? { title: '', label: '', description: '', video: '', poster: '', published: true } : (DATA.tutorials || []).find((x) => x.id === id);
    if (!t) { $m.innerHTML = `<p class="empty">Tutorial non trovato. <a href="#/come-giocare">Torna ai tutorial</a></p>`; return; }
    let video = t.video;
    $m.innerHTML = `
      <a class="crumb" href="#/come-giocare">${icon('arrow_back')}Come giocare</a>
      <div class="page-head"><h1>${isNew ? 'Nuovo tutorial' : esc(t.title)}</h1></div>
      <form class="split" id="f" novalidate>
        <div class="panel form">
          <div class="field"><label for="label">Scritta sopra il titolo <span class="opt">(facoltativa)</span></label><input id="label" name="label" type="text" maxlength="40" value="${esc(t.label || '')}" placeholder="Video ${isNew ? (DATA.tutorials || []).length + 1 : (DATA.tutorials || []).filter((x) => x.published !== false && x.video).sort((a, z) => (a.order ?? 0) - (z.order ?? 0)).findIndex((x) => x.id === t.id) + 1 || 1}"><p class="help">La piccola scritta verde sotto la copertina, ad esempio “Video 1”, “Base” o “Per esperti”. Se la lasci vuota compare “Video” con il numero in elenco.</p></div>
          <div class="field"><label for="title">Titolo</label><input id="title" name="title" type="text" maxlength="80" value="${esc(t.title)}" placeholder="Es. Come si prepara il mazzo"></div>
          <div class="field"><label for="description">Descrizione <span class="opt">(facoltativa)</span></label><textarea id="description" name="description" rows="3" maxlength="600">${esc(t.description || '')}</textarea></div>
          <div class="field"><span class="label">Video</span>
            <div class="vid-box" id="vid-box"></div>
            <label class="btn secondary sm" style="margin-top:8px;cursor:pointer">${icon('upload')}<span id="vid-btn">${video ? 'Sostituisci il video' : 'Carica il video'}</span><input type="file" id="vid-file" accept="video/mp4,video/webm" hidden></label>
            <div class="vid-progress" id="vid-progress" hidden><div class="bar"><span id="vid-bar"></span></div><span id="vid-pct">0%</span></div>
            <p class="help">MP4 (consigliato) o WebM, fino a 500 MB. Meglio video brevi in 720p o 1080p: si caricano prima anche sui telefoni.</p></div>
          <div class="field"><span class="label">Immagine di copertina <span class="opt">(facoltativa)</span></span>${uploadField('image', t.poster, { name: 'poster', empty: 'Nessuna copertina: si vede il primo fotogramma del video' })}</div>
          <label class="check"><input type="checkbox" id="published" ${t.published !== false ? 'checked' : ''}>Visibile nell’app</label>
          <div class="row"><button class="btn" type="submit">${icon('save')}${isNew ? 'Crea il tutorial' : 'Salva le modifiche'}</button>
            ${isNew ? '' : `<span class="spacer"></span><button class="btn danger" type="button" id="del">${icon('delete')}Elimina</button>`}</div>
        </div>
        <aside></aside>
      </form>`;
    const $f = document.getElementById('f'); watchDirty($f); bindUploads($f);
    const drawVid = () => {
      document.getElementById('vid-box').innerHTML = video ? `<video controls preload="metadata" src="${esc(asset(video))}#t=0.1"></video><p class="muted small">${esc(video.split('/').pop())}</p>` : `<p class="muted">${icon('smart_display')} Nessun video caricato.</p>`;
      document.getElementById('vid-btn').textContent = video ? 'Sostituisci il video' : 'Carica il video';
    };
    drawVid();
    document.getElementById('vid-file').addEventListener('change', async (e) => {
      const file = e.target.files[0]; e.target.value = ''; if (!file) return;
      if (!/^video\/(mp4|webm)$/.test(file.type)) return toast('Usa un video MP4 o WebM', true);
      if (file.size > 500 * 1024 * 1024) return toast('Il video supera i 500 MB', true);
      const $p = document.getElementById('vid-progress'); $p.hidden = false;
      try {
        const r = await uploadVideo(file, (f) => { document.getElementById('vid-bar').style.width = Math.round(f * 100) + '%'; document.getElementById('vid-pct').textContent = Math.round(f * 100) + '%'; });
        video = r.url; dirty = true; drawVid(); toast('Video caricato: ricordati di salvare');
      } catch (er) { toast(er.message, true); }
      finally { $p.hidden = true; }
    });
    $f.onsubmit = async (e) => {
      e.preventDefault();
      const v = { ...Object.fromEntries(new FormData($f)), video, published: document.getElementById('published').checked };
      if (!v.title.trim()) return toast('Il titolo è obbligatorio', true);
      if (!video) return toast('Carica il video prima di salvare', true);
      const r = await act(e.submitter, () => (isNew ? api('POST', 'tutorials', v) : api('PUT', 'tutorials/' + encodeURIComponent(t.id), v)), isNew ? 'Tutorial creato' : 'Modifiche salvate');
      if (r) { dirty = false; go('#/come-giocare'); }
    };
    document.getElementById('del')?.addEventListener('click', async (e) => {
      if (!confirm('Eliminare questo tutorial e il suo video?')) return;
      if (await act(e.currentTarget, () => api('DELETE', 'tutorials/' + encodeURIComponent(t.id)), 'Tutorial eliminato')) { dirty = false; go('#/come-giocare'); }
    });
  }

  /* ---------------- Rivenditori: disponibilità e preordini ---------------- */
  // Stessi stati del server (server/shop.js). Disponibilità e preordini sono indipendenti.
  const AVAIL = { unverified: ['Non verificata', 'av-unverified', 'help'], available: ['Disponibile', 'av-available', 'check_circle'], last: ['Ultime copie', 'av-last', 'hourglass_bottom'], soldout: ['Esaurito', 'av-soldout', 'block'] };
  const PREORD = { pending: ['In attesa di conferma', 'pending', 'schedule'], active: ['Attivi', 'published', 'event_available'], inactive: ['Non attivi', '', 'do_not_disturb_on'] };
  const GAME_ST = { available: 'Disponibile', last: 'Ultime copie', soldout: 'Temporaneamente esaurito', incoming: 'Nuove copie in arrivo' };
  const RESTOCK_PARTS = [['', '— (solo il mese)'], ['inizio', 'Inizio'], ['meta', 'Metà'], ['fine', 'Fine']];
  const MONTHS_IT = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
  const restockText = (r) => { if (!r?.month) return ''; const [y, m] = r.month.split('-').map(Number); return [{ inizio: 'inizio', meta: 'metà', fine: 'fine' }[r.part] || '', MONTHS_IT[m - 1], y].filter(Boolean).join(' '); };
  const availBadge = (k) => { const [l, c, ic] = AVAIL[k] || AVAIL.unverified; return `<span class="badge ${c}">${icon(ic)}${l}</span>`; };
  const preBadge = (k) => { const [l, c, ic] = PREORD[k] || PREORD.pending; return `<span class="badge ${c}">${icon(ic)}${l}</span>`; };
  const retailers = () => [...(DATA.retailers || [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const fmtDay = (d) => (d ? new Date(d + 'T12:00:00').toLocaleDateString('it-IT', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
  const num = (n) => (n === null || n === undefined ? '<span class="muted">—</span>' : esc(n));

  function viewRetailers($m) {
    const list = retailers();
    const sh = DATA.settings.shop || {};
    const bn = sh.banner || {};
    const sum = (k) => list.reduce((a, r) => a + (Number(r[k]) || 0), 0);
    const count = (k, v) => list.filter((r) => r[k] === v).length;
    const pubUrl = location.origin + '/rivenditori';
    $m.innerHTML = `
      <div class="page-head"><div><h1>Rivenditori</h1><p class="muted">Punti vendita, disponibilità e preordini mostrati nella pagina “Dove trovarlo” dell’app. Copie, preordini raccolti e note restano solo qui.</p></div>
        <div class="row"><a class="btn secondary" href="/#/rivenditori" target="_blank" rel="noopener">${icon('open_in_new')}Apri la pagina</a><a class="btn" href="#/rivenditori/nuovo">${icon('add')}Nuovo rivenditore</a></div></div>
      <form class="panel form" id="shop-form" novalidate>
        <h2>Stato del gioco e preordini</h2>
        <div class="grid-2">
          <div class="field"><label for="sh-status">Stato commerciale di MÖVAT!</label>
            <select id="sh-status" name="status">${Object.entries(GAME_ST).map(([k, l]) => `<option value="${k}" ${sh.status === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
            <p class="help">Compare in cima alla pagina dei rivenditori.</p></div>
          <div class="field"><span class="label">Data indicativa del prossimo rifornimento</span>
            <div class="row" style="flex-wrap:nowrap"><select name="restockPart" style="max-width:170px" aria-label="Periodo del mese">${RESTOCK_PARTS.map(([k, l]) => `<option value="${k}" ${(sh.restock?.part || '') === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
              <input type="month" name="restockMonth" value="${esc(sh.restock?.month || '')}" aria-label="Mese e anno"></div>
            <p class="help">Si legge “<b id="sh-restock-preview">${esc(restockText(sh.restock) || 'nessuna data')}</b>”. Lascia vuoto il mese se non c’è ancora una data.</p></div>
        </div>
        <label class="check"><input type="checkbox" name="preorderCampaign" ${sh.preorderCampaign ? 'checked' : ''}><span><b>Campagna preordini attiva</b> <span class="muted small">— mostra “Preordini attivi” sui negozi che hanno aderito, il filtro e la spiegazione “Come preordinare”.</span></span></label>
        <label class="check"><input type="checkbox" name="appLink" ${sh.appLink !== false ? 'checked' : ''}><span><b>Mostra il link “Dove trovarlo” nella web-app</b> <span class="muted small">— nel footer della Home. Se lo togli, le disponibilità restano pubblicate: il sito Busa continua a mostrarle e la pagina si apre dall’indirizzo diretto, dal QR code e dal banner (se attivo).</span></span></label>
        <div class="field"><label for="sh-email">Email per i negozi che vogliono vendere MÖVAT!</label><input id="sh-email" name="contactEmail" type="email" maxlength="200" value="${esc(sh.contactEmail || '')}">
          <p class="help">In fondo alla pagina: “Vuoi proporre MÖVAT! nel tuo negozio?”. Se lasci vuoto il box non compare.</p></div>
        <fieldset class="field banner-fs"><legend class="label">Banner in Home</legend>
          <label class="check"><input type="checkbox" name="bannerOn" ${bn.on ? 'checked' : ''}><span><b>Mostra il banner nella Home dell’app</b></span></label>
          <div class="grid-2" style="margin-top:10px">
            <div class="field"><label for="bn-label">Etichetta <span class="opt">(facoltativa)</span></label><input id="bn-label" name="bannerLabel" type="text" maxlength="30" value="${esc(bn.label || '')}"></div>
            <div class="field"><label for="bn-title">Titolo</label><input id="bn-title" name="bannerTitle" type="text" maxlength="80" value="${esc(bn.title || '')}"></div>
          </div>
          <div class="field"><label for="bn-text">Testo</label><textarea id="bn-text" name="bannerText" rows="2" maxlength="240">${esc(bn.text || '')}</textarea>
            <p class="help">Scrivi <code>{data}</code> dove vuoi la data del rifornimento (diventa “${esc(restockText(sh.restock) || 'breve')}”).</p></div>
          <div class="field"><label for="bn-cta">Testo del pulsante</label><input id="bn-cta" name="bannerCta" type="text" maxlength="40" value="${esc(bn.cta || '')}"></div>
          <p class="help">Il pulsante porta alla pagina dei rivenditori. Chi chiude il banner con la X non lo rivede finché non ne cambi titolo o testo.</p>
        </fieldset>
        <div class="row"><button class="btn" type="submit">${icon('save')}Salva</button></div>
      </form>
      <div class="panel">
        <div class="panel-head"><h2>Negozi</h2><span class="muted small">Usa le frecce per cambiare l’ordine nella pagina.</span></div>
        <div class="shop-sum">
          <span>${availBadge('available')} ${count('availability', 'available')}</span><span>${availBadge('last')} ${count('availability', 'last')}</span>
          <span>${availBadge('soldout')} ${count('availability', 'soldout')}</span><span>${availBadge('unverified')} ${count('availability', 'unverified')}</span>
          <span>${preBadge('active')} ${count('preorders', 'active')}</span>
          <span class="muted small"><b>${sum('preordersCount')}</b> preordini raccolti · <b>${sum('restockRequested')}</b> copie richieste per il rifornimento · <b>${sum('stockLeft')}</b> copie residue indicate</span>
        </div>
        ${list.length ? `<div class="table-wrap"><table><thead><tr><th>Negozio</th><th>Disponibilità</th><th>Preordini</th><th title="Copie residue">Residue</th><th title="Copie richieste per il prossimo rifornimento">Richieste</th><th title="Preordini raccolti">Preordini</th><th>Aggiornato</th><th>Ordine</th></tr></thead><tbody>
          ${list.map((r, i) => `<tr><td><a href="#/rivenditori/${esc(r.id)}" class="title" style="text-decoration:none;color:inherit">${esc(r.name)}</a> ${r.published === false ? '<span class="badge">Nascosto</span>' : ''}<div class="muted small">${esc([r.city, r.province].filter(Boolean).join(' · '))}</div>${r.internalNotes ? `<div class="small note-line" title="Nota interna">${icon('sticky_note_2')}${esc(r.internalNotes.slice(0, 70))}${r.internalNotes.length > 70 ? '…' : ''}</div>` : ''}</td>
            <td>${availBadge(r.availability)}</td><td>${preBadge(r.preorders)}</td>
            <td class="num">${num(r.stockLeft)}</td><td class="num">${num(r.restockRequested)}</td><td class="num">${num(r.preordersCount)}</td>
            <td class="small">${fmtDay(r.availabilityUpdatedAt)}</td>
            <td><div class="row" style="flex-wrap:nowrap"><button class="btn secondary sm icon" data-mv="${i}" data-d="-1" ${i ? '' : 'disabled'} aria-label="Sposta su">${icon('arrow_upward')}</button>
              <button class="btn secondary sm icon" data-mv="${i}" data-d="1" ${i < list.length - 1 ? '' : 'disabled'} aria-label="Sposta giù">${icon('arrow_downward')}</button>
              <a class="btn ghost sm icon" href="#/rivenditori/${esc(r.id)}" aria-label="Modifica">${icon('edit')}</a></div></td></tr>`).join('')}
          </tbody></table></div>` : `<p class="empty">${icon('storefront')} Nessun rivenditore.</p>`}
      </div>
      <div class="panel">
        <h2>Collegamenti per il sito Busa, i social e i QR code</h2>
        <p class="small" style="margin-top:6px">Indirizzo stabile della pagina: <a href="${esc(pubUrl)}" target="_blank" rel="noopener"><code>${esc(pubUrl)}</code></a></p>
        <p class="small" style="margin-top:6px">Dati in sola lettura per il sito (JSON, senza copie, preordini raccolti né note): <a href="/api/public/rivenditori" target="_blank" rel="noopener"><code>${esc(location.origin)}/api/public/rivenditori</code></a></p>
        <h3 style="margin-top:16px">Box dei negozi sul sito Busa</h3>
        <p class="small" style="margin-top:6px">Incolla questo codice nella pagina MÖVAT! del sito (in Divi: modulo <b>Codice</b> al posto dei box dei negozi). I box si aggiornano da soli con i dati di questa pagina, a ogni visita.</p>
        <pre class="embed-code" id="embed-code">${esc(`<div data-movat-rivenditori></div>\n<script src="${location.origin}/embed/rivenditori.js" defer></script>`)}</pre>
        <div class="row"><button type="button" class="btn secondary sm" id="embed-copy">${icon('content_copy')}Copia il codice</button>
          <span class="muted small">Facoltativo sul &lt;div&gt;: <code>data-filtri="no"</code>, <code>data-preordine="no"</code>, <code>data-stato="no"</code>.</span></div>
      </div>`;
    document.getElementById('embed-copy').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(document.getElementById('embed-code').textContent); toast('Codice copiato'); }
      catch { toast('Seleziona il codice e copialo a mano', true); }
    });
    const $f = document.getElementById('shop-form'); watchDirty($f);
    const preview = () => { const fd = new FormData($f); document.getElementById('sh-restock-preview').textContent = restockText({ month: fd.get('restockMonth'), part: fd.get('restockPart') }) || 'nessuna data'; };
    $f.addEventListener('input', preview); $f.addEventListener('change', preview);
    $f.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData($f);
      const body = { shop: {
        status: fd.get('status'), preorderCampaign: fd.has('preorderCampaign'), appLink: fd.has('appLink'), contactEmail: fd.get('contactEmail'),
        restock: { month: fd.get('restockMonth') || '', part: fd.get('restockPart') || '' },
        banner: { on: fd.has('bannerOn'), label: fd.get('bannerLabel'), title: fd.get('bannerTitle'), text: fd.get('bannerText'), cta: fd.get('bannerCta') },
      } };
      if (await act(e.submitter, () => api('PUT', 'settings', body), 'Impostazioni salvate')) { dirty = false; route(); }
    };
    $m.querySelectorAll('[data-mv]').forEach((b) => b.addEventListener('click', async () => {
      const i = Number(b.dataset.mv), j = i + Number(b.dataset.d), ids = list.map((r) => r.id);
      [ids[i], ids[j]] = [ids[j], ids[i]];
      if (await act(b, () => api('POST', 'retailers-order', { ids }))) route();
    }));
  }

  function viewRetailer($m, id) {
    const isNew = id === 'nuovo';
    const r = isNew ? { name: '', province: 'PC', availability: 'unverified', preorders: 'pending', published: true } : (DATA.retailers || []).find((x) => x.id === id);
    if (!r) { $m.innerHTML = `<p class="empty">Rivenditore non trovato. <a href="#/rivenditori">Torna ai rivenditori</a></p>`; return; }
    const v = (k) => esc(r[k] ?? '');
    const radios = (name, opts, cur) => `<div class="radio-row" role="radiogroup">${Object.entries(opts).map(([k, [l, c, ic]]) => `<label class="radio-pill ${c}"><input type="radio" name="${name}" value="${k}" ${cur === k ? 'checked' : ''}>${icon(ic)}${l}</label>`).join('')}</div>`;
    const campaignOff = !(DATA.settings.shop || {}).preorderCampaign;
    $m.innerHTML = `
      <a class="crumb" href="#/rivenditori">${icon('arrow_back')}Rivenditori</a>
      <div class="page-head"><h1>${isNew ? 'Nuovo rivenditore' : esc(r.name)}</h1></div>
      <form class="split" id="f" novalidate>
        <div>
          <div class="panel form">
            <h2>${icon('storefront')} Negozio <span class="muted small" style="font-family:var(--font);font-weight:700">· visibile nell’app</span></h2>
            <div class="field"><label for="name">Nome</label><input id="name" name="name" type="text" maxlength="80" value="${v('name')}" placeholder="Es. Libreria Romagnosi"></div>
            <div class="field"><label for="address">Indirizzo</label><input id="address" name="address" type="text" maxlength="120" value="${v('address')}" placeholder="Via, numero civico"></div>
            <div class="grid-3c">
              <div class="field"><label for="zip">CAP</label><input id="zip" name="zip" type="text" inputmode="numeric" maxlength="10" value="${v('zip')}"></div>
              <div class="field"><label for="city">Comune</label><input id="city" name="city" type="text" maxlength="60" value="${v('city')}"></div>
              <div class="field"><label for="province">Provincia</label><input id="province" name="province" type="text" maxlength="4" value="${v('province')}" placeholder="PC"></div>
            </div>
            <div class="grid-2">
              <div class="field"><label for="phone">Telefono</label><input id="phone" name="phone" type="text" inputmode="tel" maxlength="30" value="${v('phone')}"></div>
              <div class="field"><label for="email">Email <span class="opt">(facoltativa)</span></label><input id="email" name="email" type="email" maxlength="120" value="${v('email')}"></div>
            </div>
            <div class="grid-2">
              <div class="field"><label for="website">Sito o negozio online <span class="opt">(facoltativo)</span></label><input id="website" name="website" type="url" maxlength="500" value="${v('website')}" placeholder="https://"></div>
              <div class="field"><label for="websiteLabel">Testo del pulsante</label><input id="websiteLabel" name="websiteLabel" type="text" maxlength="30" value="${v('websiteLabel')}" placeholder="Sito del negozio"></div>
            </div>
            <div class="field"><label for="mapsUrl">Link per le indicazioni <span class="opt">(facoltativo)</span></label><input id="mapsUrl" name="mapsUrl" type="url" maxlength="500" value="${v('mapsUrl')}" placeholder="Vuoto: Google Maps con nome e indirizzo">
              <p class="help">Lascialo vuoto: il pulsante “Indicazioni” apre Google Maps con nome e indirizzo del negozio.</p></div>
            <label class="check"><input type="checkbox" name="published" ${r.published !== false ? 'checked' : ''}>Visibile nella pagina dei rivenditori</label>
          </div>
          <div class="panel form">
            <h2>${icon('inventory_2')} Disponibilità e preordini</h2>
            <div class="field"><span class="label">Disponibilità</span>${radios('availability', AVAIL, r.availability)}
              <p class="help">“Non verificata” finché il negozio non vi ha comunicato le copie: nell’app compare l’invito a contattarlo.</p></div>
            <div class="field"><span class="label">Preordini</span>${radios('preorders', PREORD, r.preorders)}
              <p class="help">Nell’app compare “Preordini attivi” solo con <b>Attivi</b>, cioè quando il negozio ha confermato l’adesione${campaignOff ? ', e solo con la campagna preordini attiva (ora è <b>disattivata</b>)' : ''}.</p></div>
            <div class="field"><label for="preorderInfo">Istruzioni per il preordine <span class="opt">(facoltative, visibili con i preordini attivi)</span></label>
              <textarea id="preorderInfo" name="preorderInfo" rows="2" maxlength="400" placeholder="Es. Prenota in cassa o chiamando il negozio: paghi subito e ritiri quando arrivano le copie.">${v('preorderInfo')}</textarea></div>
            <div class="field"><label for="availabilityUpdatedAt">Data dell’ultimo aggiornamento della disponibilità</label><input id="availabilityUpdatedAt" name="availabilityUpdatedAt" type="date" value="${v('availabilityUpdatedAt')}" style="max-width:200px">
              <p class="help">Si aggiorna da sola a oggi quando cambi disponibilità, preordini o copie residue. Nell’app si vede solo per i negozi verificati.</p></div>
          </div>
          <div class="panel form private-panel">
            <h2>${icon('lock')} Dati riservati <span class="muted small" style="font-family:var(--font);font-weight:700">· solo nel CMS</span></h2>
            <div class="grid-3c">
              <div class="field"><label for="stockLeft">Copie residue <span class="opt">(facoltative)</span></label><input id="stockLeft" name="stockLeft" type="text" inputmode="numeric" maxlength="6" value="${v('stockLeft')}"></div>
              <div class="field"><label for="restockRequested">Copie richieste per il rifornimento</label><input id="restockRequested" name="restockRequested" type="text" inputmode="numeric" maxlength="6" value="${v('restockRequested')}"></div>
              <div class="field"><label for="preordersCount">Preordini raccolti</label><input id="preordersCount" name="preordersCount" type="text" inputmode="numeric" maxlength="6" value="${v('preordersCount')}"></div>
            </div>
            <div class="field"><label for="internalNotes">Note interne</label><textarea id="internalNotes" name="internalNotes" rows="3" maxlength="2000">${v('internalNotes')}</textarea></div>
          </div>
          <div class="row"><button class="btn" type="submit">${icon('save')}${isNew ? 'Crea il rivenditore' : 'Salva le modifiche'}</button>
            ${isNew ? '' : `<span class="spacer"></span><button class="btn danger" type="button" id="del">${icon('delete')}Elimina</button>`}</div>
        </div>
        <aside class="panel"><h3>Cosa vede il pubblico</h3>
          <p class="small" style="margin-top:8px">Nome, indirizzo, telefono, email e sito; l’indicatore di disponibilità; “Preordini attivi” con le istruzioni, se il negozio ha aderito.</p>
          <p class="small" style="margin-top:8px">${icon('lock')} Copie residue, copie richieste, preordini raccolti e note interne non escono mai dal CMS: non sono nella pagina dell’app né nei dati per il sito Busa.</p>
          ${isNew ? '' : `<p class="small muted" style="margin-top:8px">Ultima modifica: ${fmtDate(r.updatedAt)}</p>`}</aside>
      </form>`;
    const $f = document.getElementById('f'); watchDirty($f);
    $f.onsubmit = async (e) => {
      e.preventDefault();
      const body = { ...Object.fromEntries(new FormData($f)), published: $f.elements.published.checked };
      if (!body.name.trim()) return toast('Il nome del negozio è obbligatorio', true);
      const out = await act(e.submitter, () => (isNew ? api('POST', 'retailers', body) : api('PUT', 'retailers/' + encodeURIComponent(r.id), body)), isNew ? 'Rivenditore creato' : 'Modifiche salvate');
      if (out) { dirty = false; go('#/rivenditori'); }
    };
    document.getElementById('del')?.addEventListener('click', async (e) => {
      if (!confirm(`Eliminare “${r.name}” dall’elenco dei rivenditori?`)) return;
      if (await act(e.currentTarget, () => api('DELETE', 'retailers/' + encodeURIComponent(r.id)), 'Rivenditore eliminato')) { dirty = false; go('#/rivenditori'); }
    });
  }

  /* ---------------- FAQ ---------------- */
  function viewFaq($m) {
    const faq = [...DATA.faq].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    $m.innerHTML = `
      <div class="page-head"><div><h1>FAQ</h1><p class="muted">Domande e risposte mostrate nella sezione “FAQ” dell’app.</p></div>
        <a class="btn" href="#/faq/nuova">${icon('add')}Nuova domanda</a></div>
      <div class="panel"><div class="panel-head"><h2>Domande</h2><span class="muted small">Usa le frecce per cambiare l’ordine.</span></div>
        <div class="table-wrap"><table><thead><tr><th>Domanda</th><th>Categoria</th><th>Carta</th><th>Ordine</th></tr></thead><tbody>
        ${faq.map((f, i) => `<tr><td><a href="#/faq/${esc(f.id)}" class="title" style="text-decoration:none;color:inherit">${esc(f.q)}</a> ${f.demo || /segnaposto/i.test(f.q) ? '<span class="badge demo">Segnaposto</span>' : ''} ${faqCards(f).length && f.showInList === false ? `<span class="badge" title="Non compare nella lista FAQ">${icon('style')}Solo sulle carte</span>` : ''}</td>
          <td><span class="badge">${esc(f.category)}</span></td><td class="small">${(() => { const n = faqCards(f).map((id) => cardById(id)?.name).filter(Boolean); return n.length ? esc(n.slice(0, 3).join(', ')) + (n.length > 3 ? ` <span class="muted">+${n.length - 3}</span>` : '') : '<span class="muted">—</span>'; })()}</td>
          <td><div class="row" style="flex-wrap:nowrap"><button class="btn secondary sm icon" data-move="${i}" data-d="-1" ${i ? '' : 'disabled'} aria-label="Sposta su">${icon('arrow_upward')}</button>
            <button class="btn secondary sm icon" data-move="${i}" data-d="1" ${i < faq.length - 1 ? '' : 'disabled'} aria-label="Sposta giù">${icon('arrow_downward')}</button>
            <a class="btn ghost sm icon" href="#/faq/${esc(f.id)}" aria-label="Modifica">${icon('edit')}</a></div></td></tr>`).join('') || '<tr><td colspan="4" class="empty">Nessuna domanda.</td></tr>'}
        </tbody></table></div></div>
      <div class="panel"><div class="panel-head"><h2>Categorie</h2><button class="btn secondary sm" id="add-cat">${icon('add')}Aggiungi</button></div>
        <form id="cats" class="list-edit"></form>
        <div class="row end" style="margin-top:12px"><button class="btn" id="save-cats">${icon('save')}Salva le categorie</button></div>
        <p class="help muted small" style="margin-top:8px">Rinominando una categoria, le domande collegate vengono spostate automaticamente. Eliminandola, finiscono nella prima categoria.</p>
      </div>`;
    $m.querySelectorAll('[data-move]').forEach((b) => b.addEventListener('click', async () => {
      const i = Number(b.dataset.move), j = i + Number(b.dataset.d);
      [faq[i], faq[j]] = [faq[j], faq[i]];
      if (await act(b, () => api('POST', 'faq-order', { ids: faq.map((f) => f.id) }))) route();
    }));
    let cats = DATA.faqCategories.map((c) => ({ orig: c, name: c }));
    const drawCats = () => {
      document.getElementById('cats').innerHTML = cats.map((c, i) => `<div class="row" style="flex-wrap:nowrap">
        <input type="text" data-cat="${i}" value="${esc(c.name)}" maxlength="40" aria-label="Nome categoria">
        <span class="badge" style="min-width:70px">${DATA.faq.filter((f) => f.category === c.orig).length} dom.</span>
        <button type="button" class="btn danger sm icon" data-rm="${i}" aria-label="Elimina categoria" ${cats.length > 1 ? '' : 'disabled'}>${icon('delete')}</button></div>`).join('');
    };
    drawCats();
    document.getElementById('cats').addEventListener('input', (e) => { if (e.target.dataset.cat) { cats[e.target.dataset.cat].name = e.target.value; dirty = true; } });
    document.getElementById('cats').addEventListener('click', (e) => { const b = e.target.closest('[data-rm]'); if (b) { cats.splice(Number(b.dataset.rm), 1); dirty = true; drawCats(); } });
    document.getElementById('add-cat').onclick = () => { cats.push({ orig: null, name: '' }); drawCats(); document.querySelector(`[data-cat="${cats.length - 1}"]`).focus(); };
    document.getElementById('save-cats').onclick = async (e) => {
      const renames = Object.fromEntries(cats.filter((c) => c.orig && c.orig !== c.name.trim()).map((c) => [c.orig, c.name.trim()]));
      if (await act(e.currentTarget, () => api('PUT', 'faq-categories', { categories: cats.map((c) => c.name), renames }), 'Categorie salvate')) { dirty = false; route(); }
    };
  }

  function viewFaqItem($m, id) {
    const isNew = id === 'nuova';
    const fromCard = new URLSearchParams(location.hash.split('?')[1] || '').get('carta');
    const f = isNew ? { q: '', a: [], category: DATA.faqCategories[0], cardIds: fromCard && cardById(fromCard) ? [fromCard] : [], showInList: true } : DATA.faq.find((x) => x.id === id);
    if (!f) { $m.innerHTML = `<p class="empty">Domanda non trovata. <a href="#/faq">Torna alle FAQ</a></p>`; return; }
    let picked = faqCards(f).filter((cid) => cardById(cid));
    $m.innerHTML = `
      <a class="crumb" href="#/faq">${icon('arrow_back')}FAQ</a>
      <div class="page-head"><h1>${isNew ? 'Nuova domanda' : 'Modifica domanda'}</h1></div>
      <form class="panel form" id="f" novalidate style="max-width:760px">
        <div class="field"><label for="q">Domanda</label><input id="q" name="q" type="text" maxlength="300" value="${esc(f.q)}" required></div>
        <div class="field"><label for="a">Risposta</label><textarea id="a" name="a" rows="7">${esc(f.a.join('\n\n'))}</textarea>
          <p class="help">Lascia una riga vuota per iniziare un nuovo paragrafo. Meglio paragrafi brevi, da leggere durante la partita.</p></div>
        <div class="field" style="max-width:360px"><label for="category">Categoria</label><select id="category" name="category">${DATA.faqCategories.map((c) => `<option ${c === f.category ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></div>
        <div class="field"><span class="label">Carte citate <span class="opt">(facoltative, anche più di una)</span></span>
          <div class="card-picks" id="picks"></div>
          <select id="add-card" aria-label="Aggiungi una carta" style="max-width:360px;margin-top:8px"></select>
          <p class="help">La risposta compare anche quando si apre ognuna di queste carte nell’app, nel box “Dubbi su questa carta”.</p></div>
        <fieldset class="field" id="vis" ${picked.length ? '' : 'hidden'} style="border:0;padding:0;margin:0">
          <legend class="label">Dove mostrarla</legend>
          <label class="check"><input type="radio" name="showInList" value="true" ${f.showInList !== false ? 'checked' : ''}>Nella lista FAQ e sulle carte</label>
          <label class="check" style="margin-top:6px"><input type="radio" name="showInList" value="false" ${f.showInList === false ? 'checked' : ''}>Solo sulle carte</label>
        </fieldset>
        <div class="row">
          <button class="btn" type="submit">${icon('save')}${isNew ? 'Crea la domanda' : 'Salva le modifiche'}</button>
          ${isNew ? '' : `<a class="btn secondary" href="/#/faq?open=${esc(f.id)}" target="_blank" rel="noopener">${icon('open_in_new')}Vedi nell’app</a><span class="spacer"></span>
          <button class="btn danger" type="button" id="del">${icon('delete')}Elimina</button>`}
        </div>
      </form>`;
    const $f = document.getElementById('f'); watchDirty($f);
    // Scelta di più carte: etichette rimovibili + menu per aggiungerne altre.
    const drawPicks = () => {
      const cards = picked.map(cardById).filter(Boolean).sort((a, b) => a.number - b.number);
      document.getElementById('picks').innerHTML = cards.length
        ? cards.map((c) => `<span class="card-pick"><span class="thumb" style="width:26px">${cardArt(c)}</span>#${pad2(c.number)} ${esc(c.name)}<button type="button" class="btn secondary icon sm" data-unpick="${esc(c.id)}" aria-label="Togli ${esc(c.name)}">${icon('close')}</button></span>`).join('')
        : '<span class="muted small">Nessuna carta: la FAQ compare solo nella lista.</span>';
      document.getElementById('add-card').innerHTML = '<option value="">+ Aggiungi una carta…</option>' +
        sortedCards().filter((c) => !picked.includes(c.id)).map((c) => `<option value="${esc(c.id)}">#${pad2(c.number)} ${esc(c.name)}</option>`).join('');
      document.getElementById('vis').hidden = !cards.length;
    };
    drawPicks();
    document.getElementById('add-card').addEventListener('change', (e) => { if (e.target.value) { picked.push(e.target.value); dirty = true; drawPicks(); } });
    document.getElementById('picks').addEventListener('click', (e) => {
      const b = e.target.closest('[data-unpick]'); if (!b) return;
      picked = picked.filter((cid) => cid !== b.dataset.unpick); dirty = true; drawPicks();
    });
    $f.onsubmit = async (e) => {
      e.preventDefault();
      const v = Object.fromEntries(new FormData($f));
      v.cardIds = picked;
      v.showInList = v.showInList !== 'false';
      if (!v.q.trim() || !v.a.trim()) return toast('Domanda e risposta sono obbligatorie', true);
      const r = await act(e.submitter, () => (isNew ? api('POST', 'faq', v) : api('PUT', 'faq/' + f.id, v)), isNew ? 'Domanda creata' : 'Modifiche salvate');
      if (r) { dirty = false; go('#/faq'); }
    };
    document.getElementById('del')?.addEventListener('click', async (e) => {
      if (!confirm('Eliminare questa domanda?')) return;
      if (await act(e.currentTarget, () => api('DELETE', 'faq/' + f.id), 'Domanda eliminata')) { dirty = false; go('#/faq'); }
    });
  }

  /* ---------------- Testi e impostazioni ---------------- */
  function viewSettings($m) {
    const s = DATA.settings;
    const cs = { ...CARD_SIZE_DEF, ...(s.cardSizes || {}) };
    const cmS = JSON.parse(JSON.stringify(s.cardMaker || { template: '', limits: { title: 22, dialect: 70, translation: 80, text: 200 }, layout: { ...window.MovatCardRender.DEFAULT_LAYOUT } }));
    const RATIOS = [['63x88', 'Poker 63 × 88 mm', 63 / 88], ['57x89', 'Bridge 57 × 89 mm', 57 / 89], ['70x120', 'Tarocco 70 × 120 mm', 70 / 120], ['1x1', 'Quadrata', 1]];
    const curRatio = RATIOS.find(([, , r]) => Math.abs(r - s.cardRatio) < 0.002);
    let privacy = (s.privacy || []).map((p) => ({ ...p }));
    $m.innerHTML = `
      <div class="page-head"><div><h1>Testi e impostazioni</h1><p class="muted">Testi generali dell’app, informativa privacy, notifiche e accesso al CMS.</p></div></div>
      <form class="panel form" id="general" novalidate>
        <h2>Testi generali</h2>
        <div class="field"><label for="welcome">Frase di benvenuto in Home</label><input id="welcome" name="welcome" type="text" maxlength="80" value="${esc(s.welcome)}"></div>
        <fieldset class="field" style="border:0;padding:0;margin:0"><legend class="label">Testi sotto le voci del menu in Home</legend>
          ${[['ascolta', 'Guarda', 'Le carte e ascolta il dialetto'], ['scopri', 'Scopri', 'Le modalità e carte create dagli utenti'], ['crea', 'Crea', 'Le tue modalità di gioco'], ['faq', 'FAQ', 'Le risposte alle domande sul gioco'], ['tutorial', 'Come giocare', 'I video tutorial per imparare a giocare']].map(([k, t, d]) =>
            `<label class="field" style="margin-top:6px"><span class="label" style="font-weight:700">${t}</span><input name="homeSub_${k}" type="text" style="font-weight:500" maxlength="80" value="${esc((s.homeSubs && s.homeSubs[k]) || d)}" placeholder="${esc(d)}"></label>`).join('')}
          <p class="help">Se lasci un campo vuoto si usa il testo predefinito.</p></fieldset>
        <fieldset class="field" style="border:0;padding:0;margin:0"><legend class="label">Box “Contattaci” in fondo alle FAQ</legend>
          <label class="field" style="margin-top:6px"><span class="label" style="font-weight:700">Testo del box</span><input name="contactText" type="text" maxlength="80" style="font-weight:500" value="${esc(s.contact?.text || 'Non trovi la risposta? Contattaci!')}"></label>
          <label class="field" style="margin-top:6px"><span class="label" style="font-weight:700">Email del destinatario</span><input name="contactEmail" type="email" maxlength="200" style="font-weight:500" value="${esc(s.contact?.email || 'a.ruggeri@busatrasportisrl.it')}"></label>
          <label class="field" style="margin-top:6px"><span class="label" style="font-weight:700">Oggetto della mail</span><input name="contactSubject" type="text" maxlength="120" style="font-weight:500" value="${esc(s.contact?.subject || 'Ho una domanda riguardo a Movat')}"></label>
          <p class="help">Toccando il box si apre l’app di posta con destinatario e oggetto già compilati. Se lasci un campo vuoto si usa il valore predefinito.</p></fieldset>
        <div class="field"><span class="label">Logo Busa (in fondo alla Home)</span>${uploadField('image', s.busaLogo, { name: 'busaLogo', empty: 'Nessun logo: si usa la scritta “busa” segnaposto' })}
          <p class="help">PNG con sfondo trasparente consigliato, circa 600 px di larghezza. Accettati anche JPG e WEBP.</p></div>
        <div class="field"><label for="footerText">Testo del footer</label><input id="footerText" name="footerText" type="text" maxlength="200" value="${esc(s.footerText)}"></div>
        <div class="field"><label for="credits">Credits <span class="opt">(voce “Credits” nel footer dell’app)</span></label>
          <textarea id="credits" name="credits" rows="4" style="font-weight:500">${esc(s.credits ?? 'Sviluppo web-app: Andrea Ruggeri\nPronuncia in dialetto: Andrea Bergonzi\nProdotta da: Busa Logistica S.r.l.')}</textarea>
          <p class="help">Una riga per voce, nella forma “Ruolo: Nome”. Se lasci vuoto, la voce Credits non compare.</p></div>
        <div class="field"><label for="ratio">Formato delle carte</label>
          <div class="row"><select id="ratio" style="max-width:260px">${RATIOS.map(([k, l]) => `<option value="${k}" ${curRatio?.[0] === k ? 'selected' : ''}>${l}</option>`).join('')}<option value="custom" ${curRatio ? '' : 'selected'}>Personalizzato…</option></select>
            <span id="custom" ${curRatio ? 'hidden' : ''}><input type="number" id="rw" min="10" max="300" style="width:90px" placeholder="larg."> × <input type="number" id="rh" min="10" max="300" style="width:90px" placeholder="alt."> mm</span></div>
          <p class="help">Proporzioni usate per mostrare le immagini delle carte.</p></div>
        <div class="field"><label for="notifyEmails">Email per le notifiche delle nuove proposte</label><input id="notifyEmails" name="notifyEmails" type="text" value="${esc(s.notifyEmails)}" placeholder="team@busa.it, altro@busa.it">
          <p class="help">Separale con una virgola. Le email partono solo se sul server è configurato l’invio (vedi la guida).</p></div>
        <div class="row"><button class="btn" type="submit">${icon('save')}Salva</button></div>
      </form>
      <form class="panel form" id="protect" novalidate>
        <h2>Protezioni e classifica</h2>
        <p class="muted">Limiti per gli invii anonimi dall’app (nessun account). Gli altri limiti e le chiavi si impostano sul server: vedi la guida nel README.</p>
        <div class="grid-2">
          <div class="field"><label for="proposalsPerDay">Proposte al giorno per browser</label><input id="proposalsPerDay" name="proposalsPerDay" type="text" inputmode="numeric" maxlength="2" value="${esc(s.proposalsPerDay || 3)}">
            <p class="help">Modalità e carte contate insieme (da 1 a 50).</p></div>
          <div class="field"><label for="rankMinVotes">Voti minimi per la classifica</label><input id="rankMinVotes" name="rankMinVotes" type="text" inputmode="numeric" maxlength="3" value="${esc(s.rankMinVotes || 5)}">
            <p class="help">Sotto questa soglia i contenuti restano visibili ma non entrano nell’ordinamento “Valutazione più alta”.</p></div>
        </div>
        ${(() => { const st = ME.security || {}; const row = (ok, l, d) => `<li>${icon(ok ? 'check_circle' : 'error', ok ? 'fill' : '')} <b>${l}</b> ${d}</li>`;
          return `<ul class="sec-status">
            ${row(st.antibot === 'on', 'Antibot Cloudflare Turnstile:', st.antibot === 'on' ? 'attivo.' : st.antibot === 'misconfigured' ? 'mancano le chiavi: in produzione gli invii sono bloccati.' : 'non configurato (sviluppo: controlli saltati).')}
            ${row(st.mail !== 'off', 'Email:', st.mail === 'smtp' ? 'attive (SMTP).' : st.mail === 'outbox' ? 'solo prova (scritte in data/outbox.log).' : 'non configurate: le proposte arrivano, le notifiche no.')}
            ${row(st.publicUrl, 'Indirizzo pubblico (PUBLIC_URL):', st.publicUrl ? 'impostato.' : 'non impostato (serve in produzione per i link nelle email).')}
            ${row(true, 'Cookie anonimo del browser:', `dura ${st.anonIdDays || 180} giorni.`)}
            ${row(true, 'Dati tecnici:', `etichette di rete e browser cancellate dopo ${st.retentionDays || 30} giorni; messaggi dopo ${st.messageRetentionDays || 365}.`)}
            ${row(true, 'Proxy fidati:', `${st.trustProxyHops || 0}.`)}
          </ul>`; })()}
        <div class="row"><button class="btn" type="submit">${icon('save')}Salva</button></div>
      </form>
      <form class="panel form" id="sizes" novalidate>
        <h2>Grandezza delle carte</h2>
        <p class="muted">Quanto è grande una carta quando nell’app viene mostrata da sola. Muovi un cursore per vederla nell’anteprima del telefono.</p>
        <div class="split" style="grid-template-columns:minmax(0,1fr) 200px;align-items:start">
          <div>
            ${CARD_SIZE_ROWS.map(([k, l, h, min, max, unit]) => `<label class="range-row cs-row" data-cs-row="${k}"><span>${l}<small class="muted" style="display:block;font-weight:600">${h}</small></span>
              <input type="range" min="${min}" max="${max}" data-cs="${k}" value="${cs[k]}"><output>${cs[k]}${unit}</output></label>`).join('')}
            <div class="row" style="margin-top:12px"><button class="btn" type="submit">${icon('save')}Salva</button>
              <button type="button" class="btn secondary" id="cs-reset">${icon('restart_alt')}Valori predefiniti</button></div>
          </div>
          <div class="cs-phone" aria-hidden="true"><div class="cs-screen"><small id="cs-label"></small><div class="cs-card" id="cs-card"></div></div></div>
        </div>
      </form>
      <form class="panel form" id="cardmaker" novalidate>
        <h2>Crea una carta Busa</h2>
        <p class="muted">Template, numero massimo di caratteri e posizione dei testi per le carte create dai giocatori in “Crea → Carta Busa”.</p>
        <div class="split" style="grid-template-columns:minmax(0,1fr) 260px">
          <div class="form">
            <div class="field"><span class="label">Template della carta</span>${uploadField('image', cmS.template, { name: 'template', empty: 'Nessun template: si usa lo sfondo automatico con il camioncino' })}
              <p class="help">Carta vuota con sfondo e camioncino, nelle proporzioni della carta (es. 1080 × 1509 px). PNG o JPG.</p></div>
            <div class="field"><span class="label">Numero massimo di caratteri</span>
              <div class="grid-4">
                ${[['title', 'Titolo'], ['dialect', 'Frase (balloon)'], ['translation', 'Traduzione (balloon)'], ['text', 'Testo della carta']].map(([k, l]) =>
                  `<label class="small" style="font-weight:700">${l}<input type="text" inputmode="numeric" data-limit="${k}" value="${cmS.limits[k]}" style="margin-top:4px"></label>`).join('')}
              </div></div>
            <div class="field"><span class="label">Posizione dei testi (% della carta)</span>
              ${[['titleY', 'Titolo: altezza'], ['balloonTop', 'Balloon: inizio'], ['balloonBottom', 'Balloon: fine massima'], ['tailX', 'Balloon: punta verso il camioncino (da sinistra)'], ['textTop', 'Testo: inizio riquadro'], ['textBottom', 'Testo: fine riquadro']].map(([k, l]) =>
                `<label class="range-row"><span>${l}</span><input type="range" min="0" max="100" data-layout="${k}" value="${cmS.layout[k]}"><output>${cmS.layout[k]}%</output></label>`).join('')}
            </div>
          </div>
          <div>
            <canvas id="cm-prev" style="width:100%;border-radius:12px;display:block;box-shadow:0 4px 14px rgba(0,0,0,.15)"></canvas>
            <label class="check small" style="margin-top:10px"><input type="checkbox" id="cm-long">Prova con testi lunghi (al limite)</label>
          </div>
        </div>
        <div class="row"><button class="btn" type="submit">${icon('save')}Salva</button><button class="btn ghost" type="button" id="cm-reset">${icon('restart_alt')}Posizioni predefinite</button></div>
      </form>
      <form class="panel form" id="privacy" novalidate>
        <div class="panel-head" style="margin:0"><h2>Informativa privacy</h2><a class="btn secondary sm" href="/#/privacy" target="_blank" rel="noopener">${icon('open_in_new')}Vedi nell’app</a></div>
        <p class="muted">Una riga vuota crea un nuovo paragrafo; le righe che iniziano con “•” diventano elenchi. Gli indirizzi web diventano link.</p>
        <div id="ptodo"></div>
        <div class="list-edit" id="psec"></div>
        <div class="row"><button type="button" class="btn secondary sm" id="add-sec">${icon('add')}Aggiungi sezione</button>
          <button type="button" class="btn secondary sm" id="use-template">${icon('policy')}Usa il modello aggiornato</button></div>
        <label class="check"><input type="checkbox" id="placeholder" ${s.privacyIsPlaceholder ? 'checked' : ''}>Mostra l’avviso “testo segnaposto” nell’app</label>
        <div class="row"><button class="btn" type="submit">${icon('save')}Salva l’informativa</button></div>
      </form>
      <form class="panel form" id="pw" novalidate>
        <h2>Accesso al CMS</h2>
        ${ME.passwordFromEnv ? `<p class="notice">${icon('info')}Utente e password sono impostati nelle variabili d’ambiente del server (ADMIN_USER e ADMIN_PASSWORD): per cambiarli modifica lì.</p>` : `
        <div class="grid-3">
          <div class="field"><label for="user">Utente</label><input id="user" name="user" type="text" value="${esc(ME.user)}" autocomplete="username"></div>
          <div class="field"><label for="current">Password attuale</label><input id="current" name="current" type="password" autocomplete="current-password"></div>
          <div class="field"><label for="next">Nuova password</label><input id="next" name="next" type="password" minlength="10" autocomplete="new-password"><p class="help">Almeno 10 caratteri.</p></div>
        </div>
        <div class="row"><button class="btn" type="submit">${icon('key')}Aggiorna l’accesso</button></div>`}
      </form>`;
    watchDirty(document.getElementById('general')); bindUploads(document.getElementById('general')); document.getElementById('privacy').addEventListener('input', () => { dirty = true; });
    const $ratio = document.getElementById('ratio');
    $ratio.onchange = () => { document.getElementById('custom').hidden = $ratio.value !== 'custom'; dirty = true; };
    document.getElementById('general').onsubmit = async (e) => {
      e.preventDefault();
      const v = Object.fromEntries(new FormData(e.target));
      if ($ratio.value === 'custom') {
        const w = Number(document.getElementById('rw').value), h = Number(document.getElementById('rh').value);
        if (w && h) v.cardRatio = w / h;
      } else v.cardRatio = RATIOS.find(([k]) => k === $ratio.value)[2];
      if (await act(e.submitter, () => api('PUT', 'settings', v), 'Impostazioni salvate')) { dirty = false; route(); }
    };
    const drawP = () => {
      const todo = privacy.reduce((n, p) => n + (`${p.title} ${p.text}`.match(/\[DA (COMPLETARE|VERIFICARE)/g) || []).length, 0);
      document.getElementById('ptodo').innerHTML = todo ? `<div class="notice warn">${icon('edit_note')}<span><b>${todo}</b> ${todo === 1 ? 'parte da completare o verificare' : 'parti da completare o verificare'} (cerca “[DA COMPLETARE” e “[DA VERIFICARE”). Finché ci sono, lascia attivo l’avviso “testo segnaposto”.</span></div>` : '';
      document.getElementById('psec').innerHTML = privacy.map((p, i) => `<div class="item">
        <div class="row" style="flex-wrap:nowrap"><input type="text" data-p="${i}" data-k="title" value="${esc(p.title)}" placeholder="Titolo della sezione">
          <button type="button" class="btn secondary sm icon" data-pm="${i}" data-d="-1" ${i ? '' : 'disabled'} aria-label="Sposta su">${icon('arrow_upward')}</button>
          <button type="button" class="btn secondary sm icon" data-pm="${i}" data-d="1" ${i < privacy.length - 1 ? '' : 'disabled'} aria-label="Sposta giù">${icon('arrow_downward')}</button>
          <button type="button" class="btn danger sm icon" data-prm="${i}" aria-label="Elimina sezione">${icon('delete')}</button></div>
        <textarea data-p="${i}" data-k="text" rows="4" placeholder="Testo (riga vuota = nuovo paragrafo)">${esc(p.text)}</textarea></div>`).join('') || '<p class="muted">Nessuna sezione.</p>';
    };
    drawP();
    const $ps = document.getElementById('psec');
    $ps.addEventListener('input', (e) => { const t = e.target; if (t.dataset.p) privacy[t.dataset.p][t.dataset.k] = t.value; });
    $ps.addEventListener('click', (e) => {
      const mv = e.target.closest('[data-pm]'), rm = e.target.closest('[data-prm]');
      if (mv) { const i = Number(mv.dataset.pm), j = i + Number(mv.dataset.d); [privacy[i], privacy[j]] = [privacy[j], privacy[i]]; drawP(); dirty = true; }
      if (rm && confirm('Eliminare questa sezione?')) { privacy.splice(Number(rm.dataset.prm), 1); drawP(); dirty = true; }
    });
    document.getElementById('add-sec').onclick = () => { privacy.push({ title: '', text: '' }); drawP(); };
    // Modello di informativa basato sulle funzioni dell'app (server/privacy-template.json).
    document.getElementById('use-template').onclick = async (e) => {
      if (privacy.some((p) => p.title || p.text) && !confirm('Sostituire le sezioni attuali con il modello aggiornato? Le modifiche diventano definitive solo quando premi “Salva l’informativa”.')) return;
      try { const t = await api('GET', 'privacy-template'); privacy = t.sections.map((x) => ({ ...x })); dirty = true; drawP(); toast('Modello caricato: completa le parti [DA COMPLETARE] e salva'); }
      catch (err) { toast(err.message, true); }
    };
    document.getElementById('privacy').onsubmit = async (e) => {
      e.preventDefault();
      if (await act(e.submitter, () => api('PUT', 'settings', { privacy, privacyIsPlaceholder: document.getElementById('placeholder').checked }), 'Informativa salvata')) { dirty = false; route(); }
    };
    // Crea una carta: anteprima dal vivo di template, limiti e posizioni
    const $cm = document.getElementById('cardmaker');
    bindUploads($cm, () => drawCm());
    const sample = (k, n) => {
      const base = { title: 'Fermo lì!', dialect: "T'è svelt cmé un gatt ad màrmul!", translation: 'Sei svelto come un gatto di marmo!', text: 'Quando un giocatore rimane senza carte, prima che vinca puoi giocare questa carta: quel giocatore pesca 4 carte.' }[k];
      if (!document.getElementById('cm-long')?.checked) return base;
      let t = base; while (t.length < n) t += ' ' + base; return t.slice(0, n);
    };
    const cmVals = () => {
      const limits = {}, layout = {};
      $cm.querySelectorAll('[data-limit]').forEach((i) => { limits[i.dataset.limit] = Number(i.value) || 0; });
      $cm.querySelectorAll('[data-layout]').forEach((i) => { layout[i.dataset.layout] = Number(i.value); i.nextElementSibling.textContent = i.value + '%'; });
      return { template: $cm.querySelector('input[name=template]').value, limits, layout };
    };
    const drawCm = () => {
      const v = cmVals();
      const data = Object.fromEntries(['title', 'dialect', 'translation', 'text'].map((k) => [k, sample(k, v.limits[k])]));
      window.MovatCardRender.render(document.getElementById('cm-prev'), data, { template: v.template, layout: v.layout, ratio: s.cardRatio, base: '/', width: 520 });
    };
    const $pr = document.getElementById('protect');
    $pr.addEventListener('input', (e) => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 3); dirty = true; });
    $pr.onsubmit = async (e) => {
      e.preventDefault();
      const ppd = Number($pr.proposalsPerDay.value), rmv = Number($pr.rankMinVotes.value);
      if (!(ppd >= 1 && ppd <= 50)) return toast('Proposte al giorno: da 1 a 50', true);
      if (!(rmv >= 1 && rmv <= 100)) return toast('Voti minimi: da 1 a 100', true);
      if (await act(e.submitter, () => api('PUT', 'settings', { proposalsPerDay: ppd, rankMinVotes: rmv }), 'Impostazioni salvate')) { dirty = false; route(); }
    };
    if (new URLSearchParams(location.hash.split('?')[1] || '').get('sezione') === 'protezioni') setTimeout(() => $pr.scrollIntoView(), 0);
    const $sz = document.getElementById('sizes');
    let csKey = 'list';
    const drawCs = () => {
      const row = CARD_SIZE_ROWS.find((r) => r[0] === csKey), v = Number($sz.querySelector(`[data-cs="${csKey}"]`).value);
      $sz.querySelectorAll('[data-cs]').forEach((i) => { i.nextElementSibling.textContent = i.value + CARD_SIZE_ROWS.find((r) => r[0] === i.dataset.cs)[5]; });
      $sz.querySelectorAll('[data-cs-row]').forEach((r) => r.classList.toggle('on', r.dataset.csRow === csKey));
      document.getElementById('cs-label').textContent = row[1];
      const $c = document.getElementById('cs-card');
      // Telefono di prova 360 × 740: larghezza in % dello spazio utile, oppure altezza in % dello schermo
      if (csKey === 'maker') { $c.style.height = v + '%'; $c.style.width = 'auto'; }
      else { $c.style.width = v * 0.9 + '%'; $c.style.height = 'auto'; }
    };
    $sz.addEventListener('input', (e) => { if (e.target.dataset.cs) { csKey = e.target.dataset.cs; dirty = true; drawCs(); } });
    $sz.addEventListener('focusin', (e) => { if (e.target.dataset.cs) { csKey = e.target.dataset.cs; drawCs(); } });
    document.getElementById('cs-reset').onclick = () => { $sz.querySelectorAll('[data-cs]').forEach((i) => { i.value = CARD_SIZE_DEF[i.dataset.cs]; }); dirty = true; drawCs(); };
    $sz.onsubmit = async (e) => {
      e.preventDefault();
      const v = Object.fromEntries([...$sz.querySelectorAll('[data-cs]')].map((i) => [i.dataset.cs, Number(i.value)]));
      if (await act(e.submitter, () => api('PUT', 'settings', { cardSizes: v }), 'Grandezza delle carte salvata')) { dirty = false; route(); }
    };
    drawCs();
    drawCm();
    $cm.addEventListener('input', (e) => { if (e.target.dataset.limit) e.target.value = e.target.value.replace(/\D/g, '').slice(0, 3); dirty = true; drawCm(); });
    document.getElementById('cm-long').addEventListener('change', drawCm);
    document.getElementById('cm-reset').onclick = () => { const d = window.MovatCardRender.DEFAULT_LAYOUT; $cm.querySelectorAll('[data-layout]').forEach((i) => { i.value = d[i.dataset.layout]; }); dirty = true; drawCm(); };
    $cm.onsubmit = async (e) => {
      e.preventDefault();
      const v = cmVals();
      if (Object.values(v.limits).some((n) => !(n >= 5))) return toast('Ogni limite deve essere almeno 5 caratteri', true);
      if (v.layout.balloonBottom <= v.layout.balloonTop || v.layout.textBottom <= v.layout.textTop) return toast('La fine di balloon e testo deve stare sotto l’inizio', true);
      if (await act(e.submitter, () => api('PUT', 'settings', { cardMaker: v }), 'Impostazioni della carta salvate')) { dirty = false; route(); }
    };
    if (new URLSearchParams(location.hash.split('?')[1] || '').get('sezione') === 'carta') $cm.scrollIntoView();

    document.getElementById('pw').onsubmit = async (e) => {
      e.preventDefault(); if (ME.passwordFromEnv) return;
      const v = Object.fromEntries(new FormData(e.target));
      const r = await act(e.submitter, () => api('PUT', 'password', v), 'Accesso aggiornato');
      if (r) { ME.user = r.user || v.user; route(); }
    };
  }

  /* ---------------- Backup ---------------- */
  function viewBackup($m) {
    $m.innerHTML = `
      <div class="page-head"><div><h1>Backup</h1><p class="muted">Scarica una copia di tutti i contenuti o ripristinane una.</p></div></div>
      <div class="grid-2">
        <div class="panel form"><h2>Scarica un backup</h2>
          <p>Un file JSON con carte, modalità (anche quelle in attesa, con le email), voti, FAQ e testi. Le immagini e gli audio restano nella cartella <code>data/uploads</code> del server.</p>
          <div class="row"><a class="btn" href="/api/admin/export" download>${icon('download')}Scarica il backup</a></div></div>
        <form class="panel form" id="imp"><h2>Ripristina un backup</h2>
          <p class="notice warn">${icon('warning')}<span>Sostituisce <b>tutti</b> i contenuti attuali. Prima del ripristino il server salva comunque una copia dei dati correnti.</span></p>
          <input type="file" id="file" accept="application/json,.json" required>
          <div class="row"><button class="btn danger solid" type="submit">${icon('restore')}Ripristina</button></div></form>
      </div>`;
    document.getElementById('imp').onsubmit = async (e) => {
      e.preventDefault();
      const file = document.getElementById('file').files[0]; if (!file) return toast('Scegli un file di backup', true);
      let json; try { json = JSON.parse(await file.text()); } catch { return toast('Il file non è un backup valido', true); }
      if (!confirm('Sostituire tutti i contenuti con quelli del backup?')) return;
      if (await act(e.submitter, () => api('POST', 'import', json), 'Backup ripristinato')) go('#/');
    };
  }

  route();
})();
