// GDT Pocket — CMS di gestione.
(function () {
  const { esc, api, toast, modal, confirmBox, lightbox, fmtTime, initials, colorFor, LOGO, icon, skeleton, themeToggle } = window.GDT;
  const $app = document.getElementById('app');
  document.getElementById('logo').innerHTML = LOGO;
  themeToggle(document.getElementById('themeBtn'));
  if (window.pdfjsLib) window.pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdf.worker.min.js';

  let me = null;
  let games = [];
  let dirty = false;
  window.addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

  // ---------- Utilità ----------
  const EXT_TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml', avif: 'image/avif', pdf: 'application/pdf' };
  const typeOf = (f) => f.type || EXT_TYPES[(f.name.split('.').pop() || '').toLowerCase()] || '';
  const nameOf = (f) => f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  const natural = (a, b) => a.name.localeCompare(b.name, 'it', { numeric: true, sensitivity: 'base' });

  async function upload(file) {
    const r = await fetch('/api/admin/upload', { method: 'POST', headers: { 'Content-Type': typeOf(file) }, body: file });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `Caricamento non riuscito (${r.status})`);
    return d.url;
  }

  // Caricamento di molti file con avanzamento (3 alla volta).
  // ---------- Rotazione delle immagini ----------
  // L'immagine viene davvero girata e ricaricata: resta orientata ovunque (app, lightbox, cronologia).
  function loadImage(src) {
    return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Immagine non leggibile')); i.src = src; });
  }
  async function imageSize(src) {
    const i = await loadImage(src);
    return { w: i.naturalWidth, h: i.naturalHeight };
  }
  async function rotateImage(src, deg) {
    const img = await loadImage(src);
    const w = img.naturalWidth || 1000;
    const h = img.naturalHeight || 1000;
    const quarter = ((deg % 360) + 360) % 360;
    const swap = quarter === 90 || quarter === 270;
    const c = document.createElement('canvas');
    c.width = swap ? h : w;
    c.height = swap ? w : h;
    const ctx = c.getContext('2d');
    ctx.translate(c.width / 2, c.height / 2);
    ctx.rotate((quarter * Math.PI) / 180);
    ctx.drawImage(img, -w / 2, -h / 2, w, h);
    const ext = (src.split('?')[0].split('.').pop() || '').toLowerCase();
    let type = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'webp' ? 'image/webp' : 'image/png';
    let blob = await new Promise((r) => c.toBlob(r, type, 0.92));
    if (!blob || (type === 'image/webp' && blob.type !== 'image/webp')) { type = 'image/png'; blob = await new Promise((r) => c.toBlob(r, type)); }
    if (!blob) throw new Error('Rotazione non riuscita');
    return upload(blob);
  }
  // Gira un'immagine mostrando lo stato sull'elemento che la contiene.
  async function rotateWithFeedback(holder, src, deg) {
    if (holder) holder.classList.add('rotating');
    try { return await rotateImage(src, deg); } catch (e) { toast(e.message, 'err'); return null; } finally { if (holder) holder.classList.remove('rotating'); }
  }
  const rotBtns = (attr = 'data-rot') => `<button type="button" class="btn" ${attr}="-90" title="Ruota a sinistra" aria-label="Ruota a sinistra">${icon('rotateCcw')}</button><button type="button" class="btn" ${attr}="90" title="Ruota a destra" aria-label="Ruota a destra">${icon('rotateCw')}</button>`;

  async function uploadMany(files, onProgress) {
    const out = new Array(files.length);
    let done = 0;
    let next = 0;
    const errors = [];
    async function worker() {
      while (next < files.length) {
        const i = next++;
        try { out[i] = await upload(files[i]); } catch (e) { errors.push(`${files[i].name}: ${e.message}`); }
        done++;
        onProgress && onProgress(done, files.length);
      }
    }
    await Promise.all([worker(), worker(), worker()]);
    if (errors.length) toast(`${errors.length} file non caricati: ${errors[0]}`, 'err', 6000);
    return out;
  }

  function dropZone(el, { accept, multiple = true, onFiles }) {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.hidden = true;
    el.appendChild(input);
    el.addEventListener('click', (e) => { if (e.target !== input) input.click(); });
    input.addEventListener('change', () => { if (input.files.length) onFiles([...input.files]); input.value = ''; });
    el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('over'); });
    el.addEventListener('dragleave', () => el.classList.remove('over'));
    el.addEventListener('drop', (e) => { e.preventDefault(); el.classList.remove('over'); const fs = [...e.dataTransfer.files]; if (fs.length) onFiles(fs); });
  }

  function progressModal(title) {
    const m = modal({ title, body: '<div id="pmText" class="small">Preparazione…</div><div class="progress"><div id="pmBar"></div></div><div id="pmLog" class="small muted"></div>' });
    m.el.querySelector('[data-close]').hidden = true;
    return {
      set(done, total, text) {
        m.el.querySelector('#pmBar').style.width = `${total ? Math.round((done / total) * 100) : 0}%`;
        m.el.querySelector('#pmText').textContent = text || `${done} di ${total}`;
      },
      log(t) { const l = m.el.querySelector('#pmLog'); l.style.whiteSpace = 'pre-line'; l.textContent += (l.textContent ? '\n' : '') + t; },
      close: m.close,
    };
  }

  // ---------- Router ----------
  async function router() {
    const parts = location.hash.replace(/^#\/?/, '').split('/');
    if (!me) {
      try { me = await api('/api/admin/me'); } catch { return loginScreen(); }
    }
    document.getElementById('userbox').innerHTML = `<a class="btn sm ghost" href="/" target="_blank">${icon('external')} Apri l'app</a><button class="btn sm" id="logout">${icon('door')} Esci</button>`;
    document.getElementById('logout').onclick = async () => { await api('/api/admin/logout', { method: 'POST' }); me = null; router(); };
    games = await api('/api/admin/games');
    const [a, id, section, sub] = parts;
    $app.innerHTML = `<div class="cms"><aside class="cms-nav panel" id="nav"></aside><div id="content"></div></div>`;
    renderNav(a === 'game' ? id : a || 'home');
    const c = document.getElementById('content');
    if (a === 'settings') return settingsScreen(c);
    if (a === 'game' && id) return gameScreen(c, id, section || 'details', sub);
    return homeScreen(c);
  }
  let lastHash = location.hash;
  let ignoreHash = false;
  window.addEventListener('hashchange', () => {
    if (ignoreHash) { ignoreHash = false; return; }
    if (dirty && !confirm('Ci sono modifiche non salvate. Uscire comunque?')) { ignoreHash = true; location.hash = lastHash; return; }
    dirty = false;
    lastHash = location.hash;
    router();
  });

  function renderNav(active) {
    document.getElementById('nav').innerHTML = `
      <div class="panel-h"><h3>Gestione</h3></div>
      <a href="#/" class="${active === 'home' ? 'active' : ''}"><span class="mini circle" style="background:var(--pink)">${icon('home')}</span> Tutti i giochi</a>
      ${games.map((g) => `<a href="#/game/${esc(g.id)}" class="${active === g.id ? 'active' : ''}"><span class="mini" style="${g.cover ? `background-image:url('${esc(g.cover)}')` : `background:${esc(g.color || colorFor(g.name))}`}">${g.cover ? '' : esc(initials(g.name))}</span><span class="grow">${esc(g.name)}</span></a>`).join('')}
      <a href="#/new" id="navNew"><span class="mini tri">${icon('plus')}</span> Nuovo gioco</a>
      <a href="#/settings" class="${active === 'settings' ? 'active' : ''}"><span class="mini" style="background:var(--yellow);transform:rotate(-8deg)">${icon('sliders')}</span> Impostazioni</a>`;
    document.getElementById('navNew').onclick = (e) => { e.preventDefault(); newGame(); };
  }

  // ---------- Accesso ----------
  function loginScreen() {
    document.getElementById('userbox').innerHTML = '';
    $app.innerHTML = `<div class="panel login"><div class="panel-h"><h2>Accesso al CMS</h2></div><div class="panel-b">
      <form id="lf"><div class="field"><label class="f">Utente</label><input class="input" name="user" value="admin" autocomplete="username"></div>
      <div class="field"><label class="f">Password</label><input class="input" type="password" name="password" autocomplete="current-password" autofocus></div>
      <button class="btn primary block lg">${icon('door')} Entra</button></form>
      <p class="muted small">La password iniziale è mostrata nel Terminale al primo avvio del server.</p></div></div>`;
    const f = document.getElementById('lf');
    f.onsubmit = async (e) => {
      e.preventDefault();
      try { await api('/api/admin/login', { method: 'POST', body: { user: f.user.value, password: f.password.value } }); me = null; router(); } catch (err) { toast(err.message, 'err'); }
    };
  }

  // ---------- Home ----------
  function homeScreen(c) {
    c.innerHTML = `
      <div class="panel"><div class="panel-h"><h2>Giochi</h2><span class="spacer"></span><button class="btn primary" id="ng">${icon('plus')} Nuovo gioco</button></div>
        <div class="panel-b tight">${games.length ? games.map((g) => `<div class="list-row">
          <div class="thumb" style="width:56px;height:56px;${g.cover ? `background-image:url('${esc(g.cover)}')` : `background:${esc(g.color || colorFor(g.name))}`}"></div>
          <div class="grow"><a href="#/game/${esc(g.id)}"><b style="font-size:1.05rem">${esc(g.name)}</b></a>
            <div class="row small muted" style="gap:6px;margin-top:3px"><span class="tag orange">${icon('cards')} ${g.counts.decks} mazzi</span><span class="tag navy">${icon('dice')} ${g.counts.dice} dadi</span><span class="tag green">${icon('book')} ${g.counts.manuals} manuali</span></div></div>
          <a class="btn sm" href="#/game/${esc(g.id)}">${icon('pencil')} Modifica</a>
          <a class="btn sm" href="/#/g/${esc(g.id)}" target="_blank">${icon('external')} Gioca</a>
        </div>`).join('') : `<div class="empty"><span class="big">${icon('dice')}</span>Crea il tuo primo gioco per iniziare.<br><button class="btn primary" onclick="document.getElementById('ng').click()">${icon('plus')} Nuovo gioco</button></div>`}</div></div>
      <div class="panel"><div class="panel-h"><h2>Come funziona</h2></div><div class="panel-b small">
        <ol class="steps">
          <li>Crea un <b>gioco</b> con nome e copertina.</li>
          <li>Aggiungi i <b>mazzi</b>: carica il retro e trascina tutte le immagini delle carte insieme.</li>
          <li>Aggiungi i <b>dadi</b>: carica un'immagine per ogni faccia (o crea un dado numerico).</li>
          <li>Carica i <b>manuali</b> (PDF, JPG, Word .docx o testo incollato): il testo viene indicizzato per la ricerca.</li>
          <li>Imposta le <b>regole delle stanze</b> multigiocatore: mazzi condivisi o per squadra, visibilità delle pescate, permessi.</li>
        </ol></div></div>`;
    document.getElementById('ng').onclick = newGame;
  }

  function newGame() {
    const m = modal({
      title: 'Nuovo gioco',
      body: '<div class="field"><label class="f">Nome del gioco</label><input class="input" id="ngName" maxlength="80"></div>',
      footer: '<button class="btn" data-close>Annulla</button><button class="btn primary" id="ngOk">Crea</button>',
    });
    const go = async () => {
      try {
        const g = await api('/api/admin/games', { method: 'POST', body: { name: m.el.querySelector('#ngName').value } });
        m.close();
        location.hash = `#/game/${g.id}`;
      } catch (e) { toast(e.message, 'err'); }
    };
    m.el.querySelector('#ngOk').onclick = go;
    m.el.querySelector('#ngName').onkeydown = (e) => { if (e.key === 'Enter') go(); };
  }

  // ---------- Impostazioni ----------
  async function settingsScreen(c) {
    const meta = await api('/api/meta');
    c.innerHTML = `
      <div class="panel"><div class="panel-h"><h2>Ricerca AI nei regolamenti</h2></div><div class="panel-b">
        <p>Stato: ${me.ai.enabled ? `<span class="status-ok">attiva</span> (modello ${esc(me.ai.model)})` : `<span class="status-ko">non attiva</span> — ${esc(me.ai.reason)}`}</p>
        <p class="small muted">Senza AI la ricerca trova comunque le pagine dei manuali che contengono le parole cercate e propone link per cercare online. Con l'AI attiva, l'app risponde alla domanda usando i manuali e, se non trova la risposta, cerca automaticamente sul web e riporta le fonti.
        Per attivarla, avvia il server con la variabile <code>ANTHROPIC_API_KEY</code> (vedi README) dopo aver eseguito <code>npm install</code>.</p>
      </div></div>
      <div class="panel"><div class="panel-h"><h2>Accesso dai telefoni</h2></div><div class="panel-b small">
        ${meta.publicUrl ? `<p>Indirizzo pubblico configurato: <b>${esc(meta.publicUrl)}</b></p>` : ''}
        <p>Indirizzi di rete del server: ${meta.lanUrls.length ? meta.lanUrls.map((u) => `<b>${esc(u)}</b>`).join(', ') : 'nessuno'}</p>
        <p class="muted">I QR code delle stanze usano l'indirizzo pubblico se configurato (variabile <code>PUBLIC_URL</code>), altrimenti l'indirizzo con cui è aperta l'app.</p>
      </div></div>
      <div class="panel"><div class="panel-h"><h2>Credenziali del CMS</h2></div><div class="panel-b">
        <form id="pw" style="max-width:420px">
          <div class="field"><label class="f">Utente</label><input class="input" name="user" value="${esc(me.user)}"></div>
          <div class="field"><label class="f">Password attuale</label><input class="input" type="password" name="current" autocomplete="current-password"></div>
          <div class="field"><label class="f">Nuova password (almeno 8 caratteri)</label><input class="input" type="password" name="next" autocomplete="new-password"></div>
          <button class="btn primary">Aggiorna credenziali</button>
        </form></div></div>
      <div class="panel"><div class="panel-h"><h2>Backup</h2></div><div class="panel-b">
        <p class="small muted">Scarica tutti i contenuti (giochi, mazzi, dadi, manuali). Le immagini e i PDF sono nella cartella <code>data/uploads</code> del server: salvala insieme a questo file.</p>
        <a class="btn" href="/api/admin/export">${icon('download')} Scarica contenuti (JSON)</a></div></div>`;
    const f = document.getElementById('pw');
    f.onsubmit = async (e) => {
      e.preventDefault();
      try { await api('/api/admin/password', { method: 'PUT', body: { user: f.user.value, current: f.current.value, next: f.next.value } }); toast('Credenziali aggiornate', 'ok'); f.current.value = ''; f.next.value = ''; } catch (err) { toast(err.message, 'err'); }
    };
  }

  // ---------- Gioco ----------
  async function gameScreen(c, id, section, sub) {
    if (section === 'grid') section = 'modules'; // vecchio indirizzo della griglia condivisa
    let g;
    try { g = await api(`/api/admin/games/${id}`); } catch (e) { c.innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
    const modsOn = MODULES.filter((m) => (g[m.id] || {}).enabled).length;
    const tabs = [['details', 'Dettagli'], ['materials', `Componenti (${(g.materials || []).length})`], ['decks', `Mazzi (${g.decks.length})`], ['dice', `Dadi (${g.dice.length})`], ['manuals', `Manuali (${g.manuals.length})`], ['modules', `Moduli${modsOn ? ` (${modsOn} ${modsOn === 1 ? 'attivo' : 'attivi'})` : ''}`], ['rules', 'Regole stanze'], ['rooms', `Stanze (${g.rooms.length})`]];
    c.innerHTML = `
      <section class="game-head">
        <div class="thumb" style="${g.cover ? `background-image:url('${esc(g.cover)}')` : `background:${esc(g.color || colorFor(g.name))}`}"></div>
        <div class="grow"><div class="kicker">Gioco</div><h1>${esc(g.name)}</h1></div>
        <div class="actions"><a class="btn primary" href="/#/g/${esc(g.id)}" target="_blank">${icon('external')} Apri nell'app</a></div>
      </section>
      <nav class="tabs" style="display:flex">${tabs.map(([k, l]) => `<button onclick="location.hash='#/game/${esc(g.id)}/${k}'" class="${section === k ? 'active' : ''}">${l}</button>`).join('')}</nav>
      <div id="sec"></div>`;
    const sec = document.getElementById('sec');
    if (section === 'details') return detailsSection(sec, g);
    if (section === 'materials') return materialsSection(sec, g);
    if (section === 'decks') return sub ? deckEditor(sec, g, sub) : decksSection(sec, g);
    if (section === 'dice') return sub ? diceEditor(sec, g, sub) : diceSection(sec, g);
    if (section === 'manuals') return manualsSection(sec, g);
    if (section === 'rules') return rulesSection(sec, g);
    if (section === 'modules' || section === 'grid') return modulesSection(sec, g);
    if (section === 'rooms') return roomsSection(sec, g);
  }

  function detailsSection(sec, g) {
    let cover = g.cover || '';
    sec.innerHTML = `<div class="panel"><div class="panel-h"><h2>Dettagli del gioco</h2></div><div class="panel-b">
      <form id="gf">
        <div class="cover-edit field">
          <div><div class="prev" id="coverPrev" style="${cover ? `background-image:url('${esc(cover)}')` : ''}">${cover ? '' : 'Nessuna copertina'}</div>
            <div class="row" style="margin-top:6px"><button type="button" class="btn sm" id="coverBtn">${icon('upload')} Carica copertina</button><span class="rot-group" id="coverRot" ${cover ? '' : 'hidden'}>${rotBtns()}</span>${cover ? '<button type="button" class="btn sm danger" id="coverDel">Rimuovi</button>' : ''}</div></div>
          <div class="grow" style="min-width:260px">
            <div class="field"><label class="f">Nome</label><input class="input" name="name" value="${esc(g.name)}" maxlength="80" required></div>
            <div class="field"><label class="f">Descrizione</label><textarea class="input" name="description" rows="4" maxlength="2000">${esc(g.description || '')}</textarea></div>
          </div>
        </div>
        <div class="form-grid">
          <div class="field"><label class="f">Giocatori min</label><input class="input" type="number" name="minPlayers" value="${esc(g.minPlayers ?? '')}"></div>
          <div class="field"><label class="f">Giocatori max</label><input class="input" type="number" name="maxPlayers" value="${esc(g.maxPlayers ?? '')}"></div>
          <div class="field"><label class="f">Durata</label><input class="input" name="duration" value="${esc(g.duration || '')}" placeholder="es. 30–60 min"></div>
          <div class="field"><label class="f">Età</label><input class="input" name="age" value="${esc(g.age || '')}" placeholder="es. 10+"></div>
          <div class="field"><label class="f">Anno</label><input class="input" type="number" name="year" value="${esc(g.year ?? '')}"></div>
          <div class="field"><label class="f">Editore</label><input class="input" name="publisher" value="${esc(g.publisher || '')}"></div>
          <div class="field"><label class="f">Colore (senza copertina)</label><input type="color" name="color" value="${esc(g.color || '#3f3a6e')}"></div>
          <div class="field"><label class="f">Ordine in home</label><input class="input" type="number" name="order" value="${esc(g.order ?? 0)}"></div>
        </div>
        <div class="row"><button class="btn primary">${icon('check')} Salva</button><span class="grow"></span>
          <button type="button" class="btn" id="dup">Duplica gioco</button><button type="button" class="btn danger" id="del">Elimina gioco</button></div>
      </form></div></div>`;
    const f = document.getElementById('gf');
    f.addEventListener('input', () => { dirty = true; });
    const coverInput = document.createElement('input');
    coverInput.type = 'file'; coverInput.accept = 'image/*'; coverInput.hidden = true;
    sec.appendChild(coverInput);
    document.getElementById('coverBtn').onclick = () => coverInput.click();
    coverInput.onchange = async () => {
      if (!coverInput.files[0]) return;
      try { cover = await upload(coverInput.files[0]); document.getElementById('coverPrev').style.backgroundImage = `url('${cover}')`; document.getElementById('coverPrev').textContent = ''; document.getElementById('coverRot').hidden = false; dirty = true; toast('Copertina caricata: ricordati di salvare', 'ok'); } catch (e) { toast(e.message, 'err'); }
    };
    document.getElementById('coverRot').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-rot]');
      if (!b || !cover) return;
      const prev = document.getElementById('coverPrev');
      const u = await rotateWithFeedback(prev, cover, Number(b.dataset.rot));
      if (u) { cover = u; prev.style.backgroundImage = `url('${cover}')`; dirty = true; }
    });
    const cd = document.getElementById('coverDel');
    if (cd) cd.onclick = () => { cover = ''; document.getElementById('coverPrev').style.backgroundImage = ''; dirty = true; };
    f.onsubmit = async (e) => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(f));
      body.cover = cover;
      try { await api(`/api/admin/games/${g.id}`, { method: 'PUT', body }); dirty = false; toast('Gioco salvato', 'ok'); router(); } catch (err) { toast(err.message, 'err'); }
    };
    document.getElementById('del').onclick = async () => {
      if (!(await confirmBox(`Eliminare “${g.name}” con tutti i suoi mazzi, dadi, manuali e stanze? L'operazione non si può annullare.`, 'Elimina'))) return;
      await api(`/api/admin/games/${g.id}`, { method: 'DELETE' });
      dirty = false;
      location.hash = '#/';
    };
    document.getElementById('dup').onclick = async () => {
      const ng = await api(`/api/admin/games/${g.id}/duplicate`, { method: 'POST' });
      toast('Gioco duplicato', 'ok');
      location.hash = `#/game/${ng.id}`;
    };
  }

  // ---------- Moduli ----------
  // Modalità di gioco aggiuntive, attivabili per singolo gioco. Ognuna ha un titolo con
  // la casella per attivarla e, dentro, le sue impostazioni. Per aggiungere un modulo:
  // una voce in MODULES (qui) e in server/modules.js, con le risorse che occupa (claims):
  // due moduli attivi non possono usare la stessa risorsa.
  const normWord = (x) => String(x || '').trim().replace(/\s+/g, ' ').toLowerCase();
  const distinctWords = (d) => new Set(d.cards.map((x) => normWord(x.name)).filter(Boolean)).size;
  const MODULES = [
    {
      id: 'sharedGrid',
      name: 'Griglia condivisa',
      icon: 'users',
      summary: 'Disegno e deduzione: parole segrete, timer, griglia con esche, due squadre',
      defaults: { enabled: false, deckId: '', rounds: 4, seconds: 120 },
      claims: (c) => [`deck:${c.deckId}`, 'tab:grid'],
      body: (c, g) => `
        <p class="muted" style="margin-top:0">Per giochi di disegno e deduzione. L'app pesca una parola segreta per ogni giocatore, avvia il timer di disegno (i disegni si fanno sulle plance fisiche), mescola le parole disegnate con altrettante esche dello stesso mazzo e gestisce turni ed eliminazioni: esca <b>+1</b>, parola disegnata <b>−2</b>. Le squadre sono due.</p>
        <p class="muted">Funziona con la <b>partita su questo dispositivo</b> (il telefono passa di mano) e nelle <b>stanze multigiocatore</b> (ognuno legge la sua parola sul proprio telefono; il master avvia la partita). Nell'app compare come scheda <b>Griglia</b>.</p>
        <div class="form-grid">
          <div class="field"><label class="f">Mazzo delle parole</label><select class="input" data-k="deckId">${g.decks.map((d) => `<option value="${esc(d.id)}" ${d.id === (c.deckId || (g.decks[0] && g.decks[0].id)) ? 'selected' : ''}>${esc(d.name)} (${distinctWords(d)} parole diverse)</option>`).join('') || '<option value="">Nessun mazzo</option>'}</select></div>
          <div class="field"><label class="f">Tempo per disegnare (secondi)</label><input class="input" type="number" data-k="seconds" min="10" max="1800" step="5" value="${esc(c.seconds)}"></div>
          <div class="field"><label class="f">Numero di round</label><input class="input" type="number" data-k="rounds" min="1" max="20" value="${esc(c.rounds)}"></div>
        </div>
        <div class="small muted" data-info></div>
        <p class="small muted">Se le carte del mazzo hanno un'immagine, i giocatori pescano e vedono la <b>carta</b> (anche nella griglia); le carte solo testo, create con <b>Aggiungi parole</b>, mostrano la parola. Due carte con lo stesso nome contano come una sola.</p>`,
      info: (c, g) => {
        const d = g.decks.find((x) => x.id === c.deckId);
        if (!d) return `${icon('alert')} Crea prima un mazzo con le parole nella scheda Mazzi.`;
        const n = distinctWords(d);
        const max = Math.floor(n / 2);
        return `Ogni round usa 2 parole per giocatore (una da disegnare e un'esca). Con ${n} parole diverse si gioca fino a <b>${max} giocatori</b>.${g.maxPlayers && g.maxPlayers > max ? ` <span class="tag yellow">${icon('alert')} per ${esc(g.maxPlayers)} giocatori servono almeno ${g.maxPlayers * 2} parole</span>` : ''}`;
      },
    },
  ];

  function modulesSection(sec, g) {
    const cfg = Object.fromEntries(MODULES.map((m) => [m.id, Object.assign({}, m.defaults, g[m.id] || {})]));
    const open = new Set(MODULES.filter((m) => cfg[m.id].enabled).map((m) => m.id));
    const deckName = (id) => (g.decks.find((d) => d.id === id) || {}).name || id;
    // Due moduli attivi non devono usare la stessa risorsa (lo stesso mazzo, la stessa scheda…).
    const clash = () => {
      const owner = {};
      for (const m of MODULES) {
        if (!cfg[m.id].enabled) continue;
        for (const k of m.claims(cfg[m.id])) {
          if (owner[k]) { const [kind, id] = k.split(':'); return `“${owner[k]}” e “${m.name}” usano entrambi ${kind === 'deck' ? `il mazzo “${deckName(id)}”` : `la scheda “${id}” dell'app`}`; }
          owner[k] = m.name;
        }
      }
      return '';
    };
    sec.innerHTML = `<div class="panel"><div class="panel-h"><h2>Moduli</h2><span class="tag" id="modCount"></span><span class="spacer"></span><button class="btn primary" id="modSave">${icon('check')} Salva moduli</button></div>
      <div class="panel-b">
        <p class="muted" style="margin-top:0">I moduli aggiungono modalità di gioco speciali. Attivali con la casella sul titolo e personalizzali per questo gioco. Puoi attivarne più di uno insieme, purché non usino le stesse risorse (per esempio lo stesso mazzo): in quel caso il CMS te lo segnala e non salva.</p>
        <div class="mods">${MODULES.map((m) => `<div class="mod" data-mod="${esc(m.id)}">
          <div class="mod-h">
            <label class="mod-on" title="Attiva il modulo"><input type="checkbox" data-on ${cfg[m.id].enabled ? 'checked' : ''}><span class="sw"></span></label>
            <button class="mod-title" type="button" data-toggle aria-expanded="false"><span class="mod-ic">${icon(m.icon)}</span><span class="grow"><b>${esc(m.name)}</b><small>${esc(m.summary)}</small></span><span class="tag mod-state"></span><span class="mod-chev">${icon('chevronRight')}</span></button>
          </div>
          <div class="mod-b" hidden>${m.body(cfg[m.id], g)}</div>
        </div>`).join('')}</div>
        <div class="mod-clash" id="modClash" hidden></div>
        <p class="small muted">Altri moduli arriveranno qui, ognuno con le sue impostazioni.</p>
      </div></div>`;
    const read = (m, box) => {
      box.querySelectorAll('[data-k]').forEach((x) => { cfg[m.id][x.dataset.k] = x.value; });
      cfg[m.id].enabled = box.querySelector('[data-on]').checked;
    };
    const paint = () => {
      let on = 0;
      for (const m of MODULES) {
        const box = sec.querySelector(`[data-mod="${m.id}"]`);
        read(m, box);
        if (cfg[m.id].enabled) on++;
        box.classList.toggle('on', cfg[m.id].enabled);
        box.classList.toggle('open', open.has(m.id));
        box.querySelector('.mod-b').hidden = !open.has(m.id);
        box.querySelector('[data-toggle]').setAttribute('aria-expanded', open.has(m.id));
        const stEl = box.querySelector('.mod-state');
        stEl.textContent = cfg[m.id].enabled ? 'Attivo' : 'Spento';
        stEl.className = `tag mod-state ${cfg[m.id].enabled ? 'green' : ''}`;
        const inf = box.querySelector('[data-info]');
        if (inf && m.info) inf.innerHTML = m.info(cfg[m.id], g);
      }
      document.getElementById('modCount').textContent = `${on} ${on === 1 ? 'attivo' : 'attivi'} su ${MODULES.length}`;
      const c = clash();
      const ce = document.getElementById('modClash');
      ce.hidden = !c;
      ce.innerHTML = c ? `${icon('alert')} ${esc(c)}: cambia la configurazione o disattivane uno.` : '';
    };
    sec.addEventListener('click', (e) => {
      const t = e.target.closest('[data-toggle]');
      if (!t) return;
      const id = t.closest('[data-mod]').dataset.mod;
      if (open.has(id)) open.delete(id); else open.add(id);
      paint();
    });
    sec.addEventListener('change', (e) => {
      const box = e.target.closest('[data-mod]');
      if (!box) return;
      if (e.target.matches('[data-on]') && e.target.checked) open.add(box.dataset.mod);
      dirty = true;
      paint();
    });
    sec.addEventListener('input', () => { dirty = true; });
    paint();
    document.getElementById('modSave').onclick = async () => {
      paint();
      const c = clash();
      if (c) return toast(`${c}: non posso salvare`, 'err', 6000);
      const body = Object.fromEntries(MODULES.map((m) => [m.id, cfg[m.id]]));
      try { await api(`/api/admin/games/${g.id}`, { method: 'PUT', body }); dirty = false; toast('Moduli salvati', 'ok'); router(); } catch (e) { toast(e.message, 'err', 6000); }
    };
  }

  // ---------- Componenti necessari per giocare ----------
  // Materiale fisico che serve oltre a quello digitalizzato (pedine, plancia, matite…).
  function materialsSection(sec, g) {
    const items = JSON.parse(JSON.stringify(g.materials || []));
    sec.innerHTML = `<div class="panel"><div class="panel-h"><h2>Componenti necessari per giocare</h2><span class="tag" id="matCount"></span><span class="spacer"></span><button class="btn primary" id="matSave">${icon('check')} Salva elenco</button></div>
      <div class="panel-b">
        <p class="muted" style="margin-top:0">Elenca tutto quello che serve sul tavolo oltre a carte e dadi già presenti nell'app: pedine, plancia, segnalini, matite, fogli… L'elenco compare ai giocatori quando avviano il gioco e resta consultabile nella sezione <b>Regole</b>.</p>
        <div class="field"><label class="f" for="matNote">Nota introduttiva (facoltativa)</label><input class="input" id="matNote" maxlength="600" value="${esc(g.materialsNote || '')}" placeholder="Es. Prima di iniziare prepara sul tavolo:"></div>
        <label class="check"><input type="checkbox" id="matShow" ${g.showMaterials !== false ? 'checked' : ''}> Mostra l'elenco quando si avvia il gioco</label>
        <div class="mat-head small muted"><span>Quantità</span><span>Componente</span><span>Dettaglio (facoltativo)</span><span></span></div>
        <div id="matList" class="mat-list"></div>
        <div class="row" style="margin-top:10px;gap:8px">
          <button class="btn" id="matAdd">${icon('plus')} Aggiungi voce</button>
          <button class="btn" id="matPaste">${icon('note')} Incolla un elenco</button>
        </div>
      </div></div>`;
    const mark = () => { dirty = true; };
    const listEl = document.getElementById('matList');
    const render = (focusLast) => {
      const pnp = items.filter((m) => m.pnp).length;
      document.getElementById('matCount').textContent = `${items.length} ${items.length === 1 ? 'voce' : 'voci'}${pnp ? ` · ${pnp} PnP pronti` : ''}`;
      document.querySelector('.mat-head').hidden = !items.length;
      listEl.innerHTML = items.length ? items.map((m, i) => `<div class="mat-row ${m.pnp ? 'is-pnp' : ''}" data-i="${i}">
          <input class="input sm" data-f="qty" value="${esc(m.qty || '')}" maxlength="30" placeholder="es. 4" aria-label="Quantità">
          <input class="input sm" data-f="text" value="${esc(m.text)}" maxlength="200" placeholder="Es. Pedine colorate" aria-label="Componente">
          <input class="input sm" data-f="note" value="${esc(m.note || '')}" maxlength="300" placeholder="Es. una per giocatore" aria-label="Dettaglio">
          <div class="ctl"><button class="btn sm pnp-btn ${m.pnp ? 'on' : ''}" data-pnp aria-pressed="${m.pnp ? 'true' : 'false'}" title="Print & Play: materiale già stampato e pronto">${m.pnp ? icon('check') : ''} PnP</button><button class="btn sm icon" data-m="-1" aria-label="Sposta su" title="Sposta su">${icon('chevronLeft')}</button><button class="btn sm icon" data-m="1" aria-label="Sposta giù" title="Sposta giù">${icon('chevronRight')}</button><button class="btn sm icon danger" data-del aria-label="Elimina" title="Elimina">${icon('trash')}</button></div>
        </div>`).join('') : `<div class="empty"><span class="big">${icon('box')}</span>Nessun componente. Aggiungi le voci una alla volta o incolla un elenco.</div>`;
      if (focusLast) { const r = listEl.querySelector('.mat-row:last-child [data-f="text"]'); if (r) r.focus(); }
    };
    render();
    listEl.addEventListener('input', (e) => {
      const r = e.target.closest('[data-i]');
      if (r && e.target.dataset.f) { items[r.dataset.i][e.target.dataset.f] = e.target.value; mark(); }
    });
    // Invio in una riga aggiunge subito la voce successiva.
    listEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.dataset.f) { e.preventDefault(); items.push({ qty: '', text: '', note: '' }); mark(); render(true); }
    });
    listEl.addEventListener('click', (e) => {
      const r = e.target.closest('[data-i]');
      if (!r) return;
      const i = Number(r.dataset.i);
      if (e.target.closest('[data-del]')) { items.splice(i, 1); mark(); render(); return; }
      if (e.target.closest('[data-pnp]')) { items[i].pnp = !items[i].pnp; mark(); render(); return; }
      const mv = e.target.closest('[data-m]');
      if (mv) { const j = i + Number(mv.dataset.m); if (j >= 0 && j < items.length) { [items[i], items[j]] = [items[j], items[i]]; mark(); render(); } }
    });
    ['matNote', 'matShow'].forEach((x) => document.getElementById(x).addEventListener('input', mark));
    document.getElementById('matAdd').onclick = () => { items.push({ qty: '', text: '', note: '' }); mark(); render(true); };
    document.getElementById('matPaste').onclick = () => {
      const m = modal({
        title: 'Incolla un elenco',
        body: `<p class="small muted" style="margin-top:0">Una voce per riga. Se la riga inizia con un numero diventa la quantità (es. <code>4 pedine</code>, <code>2x plancia</code>). Puoi aggiungere un dettaglio dopo un trattino o tra parentesi (es. <code>4 pedine - una per giocatore</code>).</p>
          <textarea class="input" id="matText" rows="10" placeholder="1 plancia di gioco&#10;4 pedine - una per giocatore&#10;20 segnalini oro&#10;Matite e fogli per i punti"></textarea>`,
        footer: '<button class="btn" data-close>Annulla</button><button class="btn primary" id="matOk">Aggiungi</button>',
      });
      m.el.querySelector('#matOk').onclick = () => {
        const lines = m.el.querySelector('#matText').value.split('\n').map((l) => l.replace(/^\s*(?:[-*•·]|\d+[.)])\s+/, '').trim()).filter(Boolean);
        for (const l of lines) {
          let qty = '';
          let text = l;
          let note = '';
          const q = text.match(/^(\d+(?:[.,]\d+)?)\s*(?:[x×]\s*)?(\D.*)$/i);
          if (q) { qty = q[1]; text = q[2]; }
          const n = text.match(/^(.*?)\s+[-–—:]\s+(.+)$/) || text.match(/^(.*?)\s*\((.+)\)\s*$/);
          if (n) { text = n[1]; note = n[2]; }
          items.push({ qty, text: text.trim(), note: note.trim() });
        }
        m.close();
        if (lines.length) { mark(); render(); toast(`${lines.length} ${lines.length === 1 ? 'voce aggiunta' : 'voci aggiunte'}: ricordati di salvare`, 'ok'); }
      };
      m.el.querySelector('#matText').focus();
    };
    document.getElementById('matSave').onclick = async () => {
      try {
        const clean = items.map((m) => ({ qty: (m.qty || '').trim(), text: (m.text || '').trim(), note: (m.note || '').trim(), pnp: !!m.pnp })).filter((m) => m.text);
        await api(`/api/admin/games/${g.id}`, { method: 'PUT', body: { materials: clean, materialsNote: document.getElementById('matNote').value, showMaterials: document.getElementById('matShow').checked } });
        dirty = false;
        toast('Elenco salvato', 'ok');
        router();
      } catch (e) { toast(e.message, 'err'); }
    };
  }

  // ---------- Mazzi ----------
  function decksSection(sec, g) {
    sec.innerHTML = `<div class="panel"><div class="panel-h"><h2>Mazzi di carte</h2><span class="spacer"></span><button class="btn primary" id="nd">${icon('plus')} Nuovo mazzo</button></div>
      ${g.decks.length ? `<div class="panel-b small muted" style="padding-bottom:0"><b>Faccia in su</b>: la carta pescata non si gira, compare subito ingrandita; toccandola (con conferma) si gira sul retro, poi si può rigirare o scartare. Per dare a ogni carta il suo retro carica nel mazzo <code>12.png</code> e <code>12b.png</code> insieme.</div>` : ''}
      <div class="panel-b tight">${g.decks.length ? g.decks.map((d) => `<div class="list-row">
        <div class="thumb" style="${d.back ? `background-image:url('${esc(d.back)}')` : 'background:var(--navy-2)'}"></div>
        <div class="grow"><a href="#/game/${esc(g.id)}/decks/${esc(d.id)}"><b>${esc(d.name)}</b></a><div class="small muted">${d.cards.length} carte diverse · ${d.cards.reduce((s, c) => s + (c.copies || 1), 0)} carte nel mazzo${d.cards.some((c) => c.backImage) ? ` · ${d.cards.filter((c) => c.backImage).length} con retro proprio` : ''}</div></div>
        <label class="check faceup-check" title="La carta pescata non si gira: compare ingrandita a faccia in su e si gira sul retro a comando"><input type="checkbox" data-faceup="${esc(d.id)}" ${d.faceUp ? 'checked' : ''}> Faccia in su</label>
        <a class="btn sm" href="#/game/${esc(g.id)}/decks/${esc(d.id)}">${icon('pencil')} Modifica</a></div>`).join('') : `<div class="empty"><span class="big">${icon('cards')}</span>Nessun mazzo. Creane uno e carica le immagini delle carte.</div>`}</div></div>`;
    // «Faccia in su» si salva subito, mazzo per mazzo.
    sec.querySelectorAll('[data-faceup]').forEach((cb) => {
      cb.onchange = async () => {
        try {
          await api(`/api/admin/decks/${cb.dataset.faceup}`, { method: 'PUT', body: { faceUp: cb.checked } });
          const d = g.decks.find((x) => x.id === cb.dataset.faceup);
          if (d) d.faceUp = cb.checked;
          toast(cb.checked ? `“${d.name}”: si pesca a faccia in su` : `“${d.name}”: si pesca girando la carta`, 'ok');
        } catch (e) { cb.checked = !cb.checked; toast(e.message, 'err'); }
      };
    });
    document.getElementById('nd').onclick = async () => {
      const d = await api('/api/admin/decks', { method: 'POST', body: { gameId: g.id, name: `Mazzo ${g.decks.length + 1}` } });
      location.hash = `#/game/${g.id}/decks/${d.id}`;
    };
  }

  function deckEditor(sec, g, deckId) {
    const orig = g.decks.find((d) => d.id === deckId);
    if (!orig) { sec.innerHTML = '<div class="empty">Mazzo non trovato</div>'; return; }
    const d = JSON.parse(JSON.stringify(orig));
    sec.innerHTML = `
      <div class="row" style="margin-bottom:10px"><a href="#/game/${esc(g.id)}/decks">${icon('chevronLeft')} Tutti i mazzi</a></div>
      <div class="panel"><div class="panel-h"><h2>Mazzo</h2><span class="spacer"></span><button class="btn danger sm" id="delDeck">${icon('trash')} Elimina mazzo</button><button class="btn primary" id="saveDeck">${icon('check')} Salva mazzo</button></div>
        <div class="panel-b"><div class="cover-edit">
          <div><label class="f">Retro delle carte</label><div class="prev back-prev" id="backPrev" style="${d.back ? `background-image:url('${esc(d.back)}')` : ''}">${d.back ? '' : 'Nessun retro<br>(verrà usato quello predefinito)'}</div>
            <div class="row" style="margin-top:6px"><button class="btn sm" id="backBtn">${icon('upload')} Carica retro</button><span class="rot-group" id="backRot" ${d.back ? '' : 'hidden'}>${rotBtns()}</span></div></div>
          <div class="grow" style="min-width:240px">
            <div class="field"><label class="f">Nome del mazzo</label><input class="input" id="dName" value="${esc(d.name)}" maxlength="80"></div>
            <div class="field"><label class="f">Descrizione (facoltativa)</label><input class="input" id="dDesc" value="${esc(d.description || '')}" maxlength="500"></div>
            <div class="field"><label class="f">Formato delle carte</label><input type="hidden" id="dRatio" value="${esc(d.ratio || 'portrait')}">
              <div class="ratio-info" id="ratioInfo"></div>
              <div class="small muted">Calcolato dalle immagini dei fronti: nell'app le carte hanno la stessa forma delle tue grafiche e si vedono sempre intere.</div></div>
          </div></div></div></div>
      <div class="panel"><div class="panel-h"><h2>Carte</h2><span class="tag" id="cardCount"></span><span class="spacer"></span><button class="btn sm" id="addWords">${icon('note')} Aggiungi parole</button><button class="btn sm" id="orientCards">${icon('orient')} Orienta le carte</button><button class="btn sm" id="sortCards">Ordina per nome</button><button class="btn sm danger" id="clearCards">Svuota</button></div>
        <div class="panel-b">
          <div class="drop" id="cardDrop"><span class="big">${icon('upload')}</span><b>Trascina qui le immagini delle carte</b> oppure clicca per sceglierle<div class="small muted">Puoi selezionarne tante insieme (JPG, PNG, WEBP). Il nome del file diventa il nome della carta; un file chiamato <code>nome x3.jpg</code> crea 3 copie. Per fronte e retro di ogni carta carica insieme <code>12.png</code> e <code>12b.png</code>: il retro viene abbinato in automatico alla carta «12».</div></div>
          <div class="items cards-grid" id="cards" style="margin-top:14px"></div>
        </div></div>`;
    const mark = () => { dirty = true; };
    ['dName', 'dDesc', 'dRatio'].forEach((x) => document.getElementById(x).addEventListener('input', mark));
    let renderCards = () => {
      document.getElementById('cardCount').textContent = `${d.cards.length} diverse · ${d.cards.reduce((s, c) => s + (Number(c.copies) || 1), 0)} totali`;
      document.getElementById('cards').innerHTML = d.cards.map((c, i) => `<div class="item" data-i="${i}">
        ${c.image ? `<img src="${esc(c.image)}" alt="" loading="lazy" data-zoom>` : `<div class="word-card" title="Carta solo testo"><span>${esc(c.name)}</span></div>`}
        <div class="back-row">${c.backImage ? `<img class="back-thumb" src="${esc(c.backImage)}" alt="Retro" data-zoomback title="Retro della carta"><span class="grow"></span><button class="btn sm" data-backset title="Sostituisci il retro" aria-label="Sostituisci il retro">${icon('image')}</button><button class="btn sm" data-backrot title="Ruota il retro" aria-label="Ruota il retro">${icon('rotateCw')}</button><button class="btn sm danger" data-backdel title="Togli il retro" aria-label="Togli il retro">${icon('x')}</button>` : `<button class="btn sm ghost" data-backset title="Carica il retro di questa carta">${icon('upload')} Retro</button>`}</div>
        <input class="input sm" data-f="name" value="${esc(c.name)}" title="Nome della carta">
        <div class="row nowrap" style="gap:4px"><span class="small muted">Copie</span><input class="input sm" type="number" min="1" max="50" data-f="copies" value="${esc(c.copies || 1)}"></div>
        <div class="ctl"><button class="btn" data-m="-1" title="Sposta indietro" aria-label="Sposta indietro">${icon('chevronLeft')}</button>${rotBtns()}<button class="btn" data-m="1" title="Sposta avanti" aria-label="Sposta avanti">${icon('chevronRight')}</button></div>
        <div class="ctl"><button class="btn" data-replace title="Sostituisci immagine" aria-label="Sostituisci immagine">${icon('image')}</button><button class="btn danger" data-del title="Elimina" aria-label="Elimina">${icon('trash')}</button></div>
      </div>`).join('') || '<div class="muted small">Nessuna carta ancora.</div>';
    };
    // Le anteprime seguono il formato scelto, così si vede subito se una carta è girata male.
    // Il formato del mazzo si ricava dalle immagini dei fronti (valore mediano).
    let measured = d.ar || null;
    const ratioName = (ar) => (ar > 1.05 ? 'landscape' : ar < 0.95 ? 'portrait' : 'square');
    const applyRatio = () => {
      const r = measured ? ratioName(measured) : document.getElementById('dRatio').value;
      document.getElementById('dRatio').value = r;
      const cardsEl2 = document.getElementById('cards');
      cardsEl2.style.setProperty('--ar', measured || (r === 'landscape' ? 7 / 5 : r === 'square' ? 1 : 5 / 7));
      ['portrait', 'landscape', 'square'].forEach((x) => { cardsEl2.classList.toggle(`r-${x}`, x === r); document.getElementById('backPrev').classList.toggle(`r-${x}`, x === r); });
      const info = document.getElementById('ratioInfo');
      if (!d.cards.length) { info.innerHTML = '<span class="muted">Carica le carte per calcolarlo</span>'; return; }
      if (!d.cards.some((c) => c.image)) { info.innerHTML = '<span class="muted">Carte solo testo: verticali</span>'; return; }
      if (!measured) { info.innerHTML = `${skeleton('line')}`; return; }
      const label = { portrait: 'Verticale', landscape: 'Orizzontale', square: 'Quadrato' }[r];
      info.innerHTML = `<span class="shape ${r}" style="aspect-ratio:${measured}"></span><b>${label}</b><span class="mono small muted">${measured >= 1 ? `${measured.toFixed(2)} : 1` : `1 : ${(1 / measured).toFixed(2)}`}</span>${mixed ? `<span class="tag yellow" title="Alcune carte hanno proporzioni diverse: nell'app si vedranno comunque intere">${icon('alert')} proporzioni diverse</span>` : ''}`;
    };
    let mixed = false;
    let measureRun = 0;
    const sizeCache = {};
    async function measureDeck() {
      const run = ++measureRun;
      const urls = [...new Set(d.cards.map((c) => c.image).filter(Boolean))];
      if (!urls.length) { measured = null; mixed = false; applyRatio(); return null; }
      const ars = [];
      for (const u of urls) {
        try { if (!sizeCache[u]) sizeCache[u] = await imageSize(u); ars.push(sizeCache[u].w / sizeCache[u].h); } catch { /* immagine non leggibile */ }
      }
      if (run !== measureRun) return measured;
      ars.sort((a, b) => a - b);
      measured = ars.length ? ars[Math.floor(ars.length / 2)] : null;
      mixed = ars.length > 1 && ars[ars.length - 1] / ars[0] > 1.06;
      applyRatio();
      return measured;
    }
    applyRatio();
    measureDeck();
    const renderCards0 = renderCards;
    renderCards = () => { renderCards0(); measureDeck(); };
    renderCards();
    const cardsEl = document.getElementById('cards');
    cardsEl.addEventListener('input', (e) => {
      const it = e.target.closest('[data-i]');
      if (!it || !e.target.dataset.f) return;
      d.cards[it.dataset.i][e.target.dataset.f] = e.target.dataset.f === 'copies' ? Math.max(1, parseInt(e.target.value, 10) || 1) : e.target.value;
      mark();
      if (e.target.dataset.f === 'copies') document.getElementById('cardCount').textContent = `${d.cards.length} diverse · ${d.cards.reduce((s, c) => s + (Number(c.copies) || 1), 0)} totali`;
    });
    cardsEl.addEventListener('click', async (e) => {
      const it = e.target.closest('[data-i]');
      if (!it) return;
      const i = Number(it.dataset.i);
      if (e.target.closest('[data-zoom]')) { const w = d.cards.filter((c) => c.image); return lightbox(w.map((c) => ({ src: c.image, caption: c.name })), w.indexOf(d.cards[i])); }
      if (e.target.closest('[data-del]')) { d.cards.splice(i, 1); mark(); renderCards(); return; }
      if (e.target.closest('[data-zoomback]')) return lightbox([{ src: d.cards[i].backImage, caption: `${d.cards[i].name} — retro` }]);
      if (e.target.closest('[data-backdel]')) { delete d.cards[i].backImage; mark(); renderCards(); return; }
      if (e.target.closest('[data-backrot]')) {
        const u = await rotateWithFeedback(it, d.cards[i].backImage, 90);
        if (u) { d.cards[i].backImage = u; mark(); renderCards(); }
        return;
      }
      if (e.target.closest('[data-backset]')) {
        const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*';
        inp.onchange = async () => { try { d.cards[i].backImage = await upload(inp.files[0]); mark(); renderCards(); toast('Retro caricato: ricordati di salvare', 'ok'); } catch (err) { toast(err.message, 'err'); } };
        inp.click();
        return;
      }
      const rot = e.target.closest('[data-rot]');
      if (rot) {
        const u = await rotateWithFeedback(it, d.cards[i].image, Number(rot.dataset.rot));
        if (u) { d.cards[i].image = u; mark(); renderCards(); }
        return;
      }
      const mv = e.target.closest('[data-m]');
      if (mv) { const j = i + Number(mv.dataset.m); if (j >= 0 && j < d.cards.length) { [d.cards[i], d.cards[j]] = [d.cards[j], d.cards[i]]; mark(); renderCards(); } return; }
      if (e.target.closest('[data-replace]')) {
        const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*';
        inp.onchange = async () => { try { d.cards[i].image = await upload(inp.files[0]); mark(); renderCards(); } catch (err) { toast(err.message, 'err'); } };
        inp.click();
      }
    });
    dropZone(document.getElementById('cardDrop'), {
      accept: 'image/*',
      onFiles: async (files) => {
        files = files.filter((f) => typeOf(f).startsWith('image/')).sort(natural);
        if (!files.length) return toast('Seleziona file immagine', 'err');
        const pm = progressModal(`Caricamento di ${files.length} carte`);
        const urls = await uploadMany(files, (n, t) => pm.set(n, t, `Caricate ${n} di ${t}`));
        pm.close();
        // Fronte e retro si abbinano dal nome: «12.png» è il fronte, «12b.png» (o «12 retro», «12_back») il retro.
        const items = files.map((f, i) => {
          let name = nameOf(f);
          let copies = 1;
          const m = name.match(/^(.*?)\s*[x×]\s*(\d{1,2})$/i);
          if (m) { name = m[1].trim(); copies = Math.min(50, parseInt(m[2], 10)); }
          return { name, copies, url: urls[i] };
        }).filter((x) => x.url);
        const key = (n) => n.trim().toLowerCase();
        const backRe = /^(.+?)\s*(?:b|back|retro)$/i;
        const names = new Set(d.cards.map((c) => key(c.name)).concat(items.map((x) => key(x.name))));
        const backs = [];
        for (const x of items) {
          const mb = x.name.match(backRe);
          if (mb && names.has(key(mb[1]))) backs.push({ name: mb[1], url: x.url });
          else d.cards.push({ name: x.name, image: x.url, copies: x.copies });
        }
        let paired = 0;
        for (const b of backs) {
          const list = d.cards.filter((c) => key(c.name) === key(b.name));
          list.forEach((c) => { c.backImage = b.url; });
          if (list.length) paired++;
        }
        mark();
        renderCards();
        const added = items.length - backs.length;
        toast(`${added} ${added === 1 ? 'carta aggiunta' : 'carte aggiunte'}${paired ? `, ${paired} ${paired === 1 ? 'retro abbinato' : 'retri abbinati'}` : ''}: ricordati di salvare`, 'ok', 5000);
      },
    });
    const backInput = document.createElement('input'); backInput.type = 'file'; backInput.accept = 'image/*'; backInput.hidden = true; sec.appendChild(backInput);
    document.getElementById('backBtn').onclick = () => backInput.click();
    backInput.onchange = async () => {
      try { d.back = await upload(backInput.files[0]); const p = document.getElementById('backPrev'); p.style.backgroundImage = `url('${d.back}')`; p.textContent = ''; document.getElementById('backRot').hidden = false; mark(); } catch (e) { toast(e.message, 'err'); }
    };
    document.getElementById('backRot').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-rot]');
      if (!b || !d.back) return;
      const p = document.getElementById('backPrev');
      const u = await rotateWithFeedback(p, d.back, Number(b.dataset.rot));
      if (u) { d.back = u; p.style.backgroundImage = `url('${u}')`; mark(); }
    });
    // Orienta tutto il mazzo: gira solo le immagini con l'orientamento sbagliato.
    document.getElementById('orientCards').onclick = () => {
      const cur = document.getElementById('dRatio').value === 'landscape' ? 'landscape' : 'portrait';
      const m = modal({
        title: 'Orienta le carte',
        body: `<p class="muted" style="margin-top:0">Le immagini con l'orientamento sbagliato vengono girate di 90°; quelle già giuste (e quelle quadrate) restano come sono. Per girare una sola carta usa i pulsanti ${icon('rotateCcw')} ${icon('rotateCw')} sotto la carta.</p>
          <div class="field"><label class="f">Come devono stare le carte</label>
            <div class="seg-choice">
              <label><input type="radio" name="or" value="portrait" ${cur === 'portrait' ? 'checked' : ''}><span><span class="shape v"></span>Verticali</span></label>
              <label><input type="radio" name="or" value="landscape" ${cur === 'landscape' ? 'checked' : ''}><span><span class="shape h"></span>Orizzontali</span></label>
            </div></div>
          <div class="field"><label class="f">Senso di rotazione</label>
            <div class="seg-choice">
              <label><input type="radio" name="dir" value="90" checked><span>${icon('rotateCw')} Orario</span></label>
              <label><input type="radio" name="dir" value="-90"><span>${icon('rotateCcw')} Antiorario</span></label>
            </div></div>
          <label class="check"><input type="checkbox" id="orBack" ${d.back || d.cards.some((c) => c.backImage) ? 'checked' : 'disabled'}> Anche i retri</label>
`,
        footer: '<button class="btn" data-close>Annulla</button><button class="btn primary" id="orGo">Orienta</button>',
      });
      m.el.querySelector('#orGo').onclick = async () => {
        const want = m.el.querySelector('[name=or]:checked').value;
        const deg = Number(m.el.querySelector('[name=dir]:checked').value);
        const withBack = m.el.querySelector('#orBack').checked;
        m.close();
        const wrong = (sz) => (want === 'portrait' ? sz.w > sz.h * 1.02 : sz.h > sz.w * 1.02);
        const urls = [...new Set(d.cards.map((c) => c.image).concat(withBack ? d.cards.map((c) => c.backImage) : []).filter(Boolean).concat(withBack && d.back ? [d.back] : []))];
        const pm = progressModal('Orientamento delle carte');
        const done = {};
        let turned = 0;
        for (let i = 0; i < urls.length; i++) {
          pm.set(i, urls.length, `Controllo ${i + 1} di ${urls.length}`);
          try {
            if (wrong(await imageSize(urls[i]))) { done[urls[i]] = await rotateImage(urls[i], deg); turned++; }
          } catch (err) { pm.log(err.message); }
        }
        pm.close();
        d.cards.forEach((c) => { if (done[c.image]) c.image = done[c.image]; if (withBack && done[c.backImage]) c.backImage = done[c.backImage]; });
        if (withBack && done[d.back]) { d.back = done[d.back]; document.getElementById('backPrev').style.backgroundImage = `url('${d.back}')`; }
        if (turned) mark();
        renderCards();
        toast(turned ? `${turned} ${turned === 1 ? 'immagine girata' : 'immagini girate'}: ricordati di salvare` : 'Tutte le immagini erano già orientate bene', turned ? 'ok' : '', 5000);
      };
    };
    // Carte solo testo: un elenco di parole incollato, una per riga
    document.getElementById('addWords').onclick = () => {
      const m = modal({
        title: 'Aggiungi parole',
        body: `<p class="muted" style="margin-top:0">Una parola (o frase) per riga: ogni riga diventa una carta solo testo, utile per i giochi con parole segrete. Scrivi <code>parola x3</code> per 3 copie. Le parole già presenti vengono saltate.</p>
          <textarea class="input" id="wordsIn" rows="10" placeholder="Mela&#10;Treno&#10;Faro&#10;Gatto"></textarea><div class="small muted" id="wordsCount" style="margin-top:6px"></div>`,
        footer: '<button class="btn" data-close>Annulla</button><button class="btn primary" id="wordsGo">Aggiungi</button>',
      });
      const ta = m.el.querySelector('#wordsIn');
      const parse = () => {
        const have = new Set(d.cards.map((c) => c.name.trim().toLowerCase()));
        const out = [];
        for (let line of ta.value.split(/\r?\n/)) {
          line = line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim();
          if (!line) continue;
          let copies = 1;
          const mm = line.match(/^(.*?)\s*[x×]\s*(\d{1,2})$/i);
          if (mm) { line = mm[1].trim(); copies = Math.min(50, parseInt(mm[2], 10)); }
          const k = line.toLowerCase();
          if (!line || have.has(k)) continue;
          have.add(k);
          out.push({ name: line.slice(0, 100), image: '', copies });
        }
        return out;
      };
      ta.addEventListener('input', () => { m.el.querySelector('#wordsCount').textContent = `${parse().length} parole nuove`; });
      setTimeout(() => ta.focus(), 50);
      m.el.querySelector('#wordsGo').onclick = () => {
        const list = parse();
        if (!list.length) return toast('Nessuna parola nuova da aggiungere', 'err');
        d.cards.push(...list);
        m.close();
        mark();
        renderCards();
        toast(`${list.length} parole aggiunte: ricordati di salvare`, 'ok');
      };
    };
    document.getElementById('sortCards').onclick = () => { d.cards.sort((a, b) => a.name.localeCompare(b.name, 'it', { numeric: true })); mark(); renderCards(); };
    document.getElementById('clearCards').onclick = async () => { if (await confirmBox('Togliere tutte le carte dal mazzo?', 'Svuota')) { d.cards = []; mark(); renderCards(); } };
    document.getElementById('saveDeck').onclick = async () => {
      try {
        await measureDeck();
        await api(`/api/admin/decks/${d.id}`, { method: 'PUT', body: { name: document.getElementById('dName').value, description: document.getElementById('dDesc').value, ratio: document.getElementById('dRatio').value, ar: measured, back: d.back || '', cards: d.cards } });
        dirty = false;
        toast('Mazzo salvato', 'ok');
        router();
      } catch (e) { toast(e.message, 'err'); }
    };
    document.getElementById('delDeck').onclick = async () => {
      if (!(await confirmBox(`Eliminare il mazzo “${d.name}”?`, 'Elimina'))) return;
      await api(`/api/admin/decks/${d.id}`, { method: 'DELETE' });
      dirty = false;
      location.hash = `#/game/${g.id}/decks`;
    };
  }

  // ---------- Dadi ----------
  function diceSection(sec, g) {
    sec.innerHTML = `<div class="panel"><div class="panel-h"><h2>Dadi</h2><span class="spacer"></span><button class="btn" id="numDie">${icon('plus')} Dado numerico</button><button class="btn primary" id="nd">${icon('plus')} Nuovo dado con immagini</button></div>
      <div class="panel-b tight">${g.dice.length ? g.dice.map((d) => `<div class="list-row">
        <div class="thumb" style="width:52px;height:52px;${d.faces[0] && d.faces[0].image ? `background:var(--surface) url('${esc(d.faces[0].image)}') center/contain no-repeat;border:2px solid var(--ink);box-shadow:3px 3px 0 var(--pink)` : 'background:var(--blue)'}"></div>
        <div class="grow"><a href="#/game/${esc(g.id)}/dice/${esc(d.id)}"><b>${esc(d.name)}</b></a><div class="small muted">${d.faces.length} facce: ${d.faces.map((f) => esc(f.label)).join(', ')}</div></div>
        <a class="btn sm" href="#/game/${esc(g.id)}/dice/${esc(d.id)}">${icon('pencil')} Modifica</a></div>`).join('') : `<div class="empty"><span class="big">${icon('dice')}</span>Nessun dado. Crea un dado caricando un'immagine per ogni faccia, oppure un dado numerico.</div>`}</div></div>`;
    document.getElementById('nd').onclick = async () => {
      const d = await api('/api/admin/dice', { method: 'POST', body: { gameId: g.id, name: `Dado ${g.dice.length + 1}` } });
      location.hash = `#/game/${g.id}/dice/${d.id}`;
    };
    document.getElementById('numDie').onclick = () => {
      const m = modal({ title: 'Dado numerico', body: '<div class="field"><label class="f">Numero di facce</label><input class="input" type="number" id="nf" value="6" min="2" max="100"></div>', footer: '<button class="btn" data-close>Annulla</button><button class="btn primary" id="nfOk">Crea</button>' });
      m.el.querySelector('#nfOk').onclick = async () => {
        const n = Math.max(2, Math.min(100, parseInt(m.el.querySelector('#nf').value, 10) || 6));
        await api('/api/admin/dice', { method: 'POST', body: { gameId: g.id, name: `D${n}`, faces: Array.from({ length: n }, (_, i) => ({ label: String(i + 1) })) } });
        m.close();
        router();
      };
    };
  }

  function diceEditor(sec, g, dieId) {
    const orig = g.dice.find((d) => d.id === dieId);
    if (!orig) { sec.innerHTML = '<div class="empty">Dado non trovato</div>'; return; }
    const d = JSON.parse(JSON.stringify(orig));
    sec.innerHTML = `
      <div class="row" style="margin-bottom:10px"><a href="#/game/${esc(g.id)}/dice">${icon('chevronLeft')} Tutti i dadi</a></div>
      <div class="panel"><div class="panel-h"><h2>Dado</h2><span class="spacer"></span><button class="btn danger sm" id="delDie">${icon('trash')} Elimina dado</button><button class="btn primary" id="saveDie">${icon('check')} Salva dado</button></div>
        <div class="panel-b form-grid">
          <div class="field"><label class="f">Nome</label><input class="input" id="xName" value="${esc(d.name)}" maxlength="80"></div>
          <div class="field"><label class="f">Colore del bordo</label><input type="color" id="xColor" value="${esc(d.color || '#3f3a6e')}"></div>
        </div></div>
      <div class="panel"><div class="panel-h"><h2>Facce</h2><span class="tag" id="faceCount"></span><span class="spacer"></span><button class="btn sm" id="addText">${icon('plus')} Faccia senza immagine</button></div>
        <div class="panel-b">
          <div class="drop" id="faceDrop"><span class="big">${icon('upload')}</span><b>Trascina qui le immagini delle facce</b> oppure clicca per sceglierle<div class="small muted">Una immagine per ogni faccia. Il nome del file diventa l'etichetta (es. <code>spada.png</code> → “spada”). Per facce ripetute carica più volte la stessa immagine.</div></div>
          <div class="items" id="faces" style="margin-top:14px"></div>
        </div></div>`;
    const mark = () => { dirty = true; };
    ['xName', 'xColor'].forEach((x) => document.getElementById(x).addEventListener('input', mark));
    const render = () => {
      document.getElementById('faceCount').textContent = `${d.faces.length} facce`;
      document.getElementById('faces').innerHTML = d.faces.map((f, i) => `<div class="item face" data-i="${i}">
        ${f.image ? `<img src="${esc(f.image)}" alt="">` : `<div class="face-ph">${esc(f.label)}</div>`}
        <input class="input sm" data-f="label" value="${esc(f.label)}" title="Etichetta mostrata dopo il lancio">
        <div class="ctl"><button class="btn" data-m="-1" aria-label="Sposta indietro">${icon('chevronLeft')}</button>${f.image ? rotBtns() : ''}<button class="btn" data-m="1" aria-label="Sposta avanti">${icon('chevronRight')}</button></div>
        <div class="ctl"><button class="btn" data-replace title="Immagine" aria-label="Immagine">${icon('image')}</button><button class="btn danger" data-del aria-label="Elimina">${icon('trash')}</button></div>
      </div>`).join('') || '<div class="muted small">Nessuna faccia ancora.</div>';
    };
    render();
    const facesEl = document.getElementById('faces');
    facesEl.addEventListener('input', (e) => { const it = e.target.closest('[data-i]'); if (it && e.target.dataset.f) { d.faces[it.dataset.i].label = e.target.value; mark(); } });
    facesEl.addEventListener('click', async (e) => {
      const it = e.target.closest('[data-i]');
      if (!it) return;
      const i = Number(it.dataset.i);
      if (e.target.closest('[data-del]')) { d.faces.splice(i, 1); mark(); render(); return; }
      const rot = e.target.closest('[data-rot]');
      if (rot && d.faces[i].image) {
        const u = await rotateWithFeedback(it, d.faces[i].image, Number(rot.dataset.rot));
        if (u) { d.faces[i].image = u; mark(); render(); }
        return;
      }
      const mv = e.target.closest('[data-m]');
      if (mv) { const j = i + Number(mv.dataset.m); if (j >= 0 && j < d.faces.length) { [d.faces[i], d.faces[j]] = [d.faces[j], d.faces[i]]; mark(); render(); } return; }
      if (e.target.closest('[data-replace]')) {
        const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*';
        inp.onchange = async () => { try { d.faces[i].image = await upload(inp.files[0]); mark(); render(); } catch (err) { toast(err.message, 'err'); } };
        inp.click();
      }
    });
    dropZone(document.getElementById('faceDrop'), {
      accept: 'image/*',
      onFiles: async (files) => {
        files = files.filter((f) => typeOf(f).startsWith('image/')).sort(natural);
        const pm = progressModal(`Caricamento di ${files.length} facce`);
        const urls = await uploadMany(files, (n, t) => pm.set(n, t));
        pm.close();
        files.forEach((f, i) => { if (urls[i]) d.faces.push({ label: nameOf(f), image: urls[i] }); });
        mark(); render();
      },
    });
    document.getElementById('addText').onclick = () => { d.faces.push({ label: String(d.faces.length + 1), image: '' }); mark(); render(); };
    document.getElementById('saveDie').onclick = async () => {
      try {
        await api(`/api/admin/dice/${d.id}`, { method: 'PUT', body: { name: document.getElementById('xName').value, color: document.getElementById('xColor').value, faces: d.faces } });
        dirty = false; toast('Dado salvato', 'ok'); router();
      } catch (e) { toast(e.message, 'err'); }
    };
    document.getElementById('delDie').onclick = async () => {
      if (!(await confirmBox(`Eliminare il dado “${d.name}”?`, 'Elimina'))) return;
      await api(`/api/admin/dice/${d.id}`, { method: 'DELETE' });
      dirty = false;
      location.hash = `#/game/${g.id}/dice`;
    };
  }

  // ---------- Manuali ----------
  async function imageToJpeg(source, maxSide = 2000) {
    const img = source instanceof HTMLCanvasElement ? source : await new Promise((res, rej) => {
      const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(source);
    });
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    const s = Math.min(1, maxSide / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.round(w * s); c.height = Math.round(h * s);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return new Promise((res) => c.toBlob(res, 'image/jpeg', 0.85));
  }
  async function ocr(blob) {
    const r = await fetch('/api/admin/ocr', { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob });
    const d = await r.json().catch(() => ({}));
    return (r.ok && d.text) || '';
  }
  async function pdfPages(file, useOcr, onPage) {
    const buf = await file.arrayBuffer();
    const pdf = await window.pdfjsLib.getDocument({ data: buf }).promise;
    const out = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const tc = await page.getTextContent();
      let text = tc.items.map((it) => it.str + (it.hasEOL ? '\n' : ' ')).join('').replace(/[ \t]+/g, ' ').trim();
      if (text.length < 40 && useOcr) {
        const vp = page.getViewport({ scale: 1.7 });
        const c = document.createElement('canvas');
        c.width = vp.width; c.height = vp.height;
        await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
        text = (await ocr(await imageToJpeg(c))) || text;
      }
      out.push(text);
      onPage && onPage(i, pdf.numPages);
    }
    return out;
  }

  function manualsSection(sec, g) {
    const aiOn = me.ai.enabled;
    sec.innerHTML = `
      <div class="panel"><div class="panel-h"><h2>Carica manuali e regolamenti</h2></div><div class="panel-b">
        <div class="drop" id="manDrop"><span class="big">${icon('book')}</span><b>Trascina qui PDF, immagini o documenti di testo</b> oppure clicca per sceglierli<div class="small muted">PDF, JPG, PNG, Word (.docx), OpenDocument (.odt), .txt, .md, .rtf, .html. Puoi caricarne tanti insieme. Il testo viene indicizzato per la ricerca.</div></div>
        <div class="row" style="margin-top:10px;gap:8px"><button class="btn navy" id="pasteMan">${icon('note')} Incolla un testo</button><span class="small muted">Copia il regolamento da un sito o da un documento e incollalo: diventa un manuale consultabile e cercabile.</span></div>
        <label class="check" style="margin-top:10px"><input type="checkbox" id="mergeImgs" checked> Unisci le immagini caricate insieme in un unico manuale (una immagine = una pagina, in ordine di nome file)</label>
        <label class="check"><input type="checkbox" id="useOcr" ${aiOn ? 'checked' : 'disabled'}> Trascrivi con l'AI il testo di immagini e PDF scansionati, così la ricerca li trova ${aiOn ? '' : '<span class="tag">richiede la chiave AI</span>'}</label>
      </div></div>
      <div class="panel"><div class="panel-h"><h2>Manuali del gioco</h2></div><div class="panel-b tight" id="manList"></div></div>`;
    const list = document.getElementById('manList');
    list.innerHTML = g.manuals.length ? g.manuals.map((m) => `<div class="list-row" data-m="${esc(m.id)}">
      <div class="doc ${m.kind === 'text' ? 'txt' : m.files[0] && m.files[0].type === 'image' ? 'img' : ''}">${icon(m.kind === 'text' ? 'note' : m.files[0] && m.files[0].type === 'image' ? 'image' : 'file')}</div>
      <div class="grow"><b>${esc(m.title)}</b><div class="small muted">${m.kind === 'text' ? `<span class="tag">testo</span> ${m.pageCount} ${m.pageCount === 1 ? 'sezione' : 'sezioni'}` : `${m.files.length} file · ${m.pageCount} pagine`} · ${m.indexed ? '<span class="status-ok">indicizzato</span>' : '<span class="status-ko">testo non indicizzato</span>'}</div></div>
      <button class="btn sm" data-act="text">Testo</button>
      <button class="btn sm" data-act="rename">Rinomina</button>
      ${m.files.length ? `<a class="btn sm" href="${esc(m.files[0].url)}" target="_blank">Apri</a>` : ''}
      <button class="btn sm danger" data-act="del">Elimina</button></div>`).join('') : `<div class="empty"><span class="big">${icon('book')}</span>Nessun manuale caricato.</div>`;
    list.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const id = b.closest('[data-m]').dataset.m;
      const m = g.manuals.find((x) => x.id === id);
      if (b.dataset.act === 'del') {
        if (!(await confirmBox(`Eliminare “${m.title}”?`, 'Elimina'))) return;
        await api(`/api/admin/manuals/${id}`, { method: 'DELETE' });
        router();
      }
      if (b.dataset.act === 'rename') {
        const mm = modal({ title: 'Rinomina manuale', body: `<input class="input" id="mt" value="${esc(m.title)}" maxlength="150">`, footer: '<button class="btn" data-close>Annulla</button><button class="btn primary" id="mtOk">Salva</button>' });
        mm.el.querySelector('#mtOk').onclick = async () => { await api(`/api/admin/manuals/${id}`, { method: 'PUT', body: { title: mm.el.querySelector('#mt').value } }); mm.close(); router(); };
      }
      if (b.dataset.act === 'text') (m.kind === 'text' ? textManualEditor(g, id) : textEditor(id));
    });
    document.getElementById('pasteMan').onclick = () => textManualEditor(g, null);
    dropZone(document.getElementById('manDrop'), {
      accept: `application/pdf,image/*,${GDTText.TEXT_EXT.map((e) => `.${e}`).join(',')}`,
      onFiles: async (all) => {
        all = all.slice().sort(natural);
        const docs = all.filter((f) => GDTText.isTextDoc(f));
        const files = all.filter((f) => !GDTText.isTextDoc(f) && (typeOf(f) === 'application/pdf' || typeOf(f).startsWith('image/')));
        if (!files.length && !docs.length) return toast('Seleziona PDF, immagini o documenti di testo (.docx, .odt, .txt, .md)', 'err');
        if (docs.length) {
          const pm = progressModal('Importazione documenti di testo');
          let okN = 0;
          for (let i = 0; i < docs.length; i++) {
            const f = docs[i];
            pm.set(i, docs.length, `Leggo ${f.name}`);
            try {
              const pages = GDTText.splitText(await GDTText.fileToText(f));
              if (!pages.length) { pm.log(`${f.name}: nessun testo trovato`); continue; }
              await api('/api/admin/manuals', { method: 'POST', body: { gameId: g.id, title: nameOf(f), kind: 'text', source: f.name, files: [], pages: pages.map((t, j) => ({ n: j + 1, file: 0, filePage: j + 1, text: t })) } });
              okN++;
            } catch (err) { pm.log(`${f.name}: ${err.message}`); }
          }
          pm.set(docs.length, docs.length, okN ? `${okN} di ${docs.length} documenti importati` : 'Nessun documento importato');
          if (okN < docs.length) {
            // Lascia leggere gli errori prima di chiudere.
            await new Promise((r) => setTimeout(r, okN ? 2500 : 4000));
          }
          pm.close();
          if (okN) toast(`${okN} ${okN === 1 ? 'manuale di testo importato' : 'manuali di testo importati'}`, 'ok');
          else toast('Nessun documento importato: controlla il formato del file', 'err', 6000);
          if (!files.length) return router();
        }
        if (!files.length) return;
        const merge = document.getElementById('mergeImgs').checked;
        const useOcr = document.getElementById('useOcr').checked;
        const pdfs = files.filter((f) => typeOf(f) === 'application/pdf');
        const imgs = files.filter((f) => typeOf(f).startsWith('image/'));
        const groups = pdfs.map((f) => ({ title: nameOf(f), files: [f] }));
        if (imgs.length) {
          if (merge) groups.push({ title: imgs.length > 1 ? `${g.name} — regolamento` : nameOf(imgs[0]), files: imgs });
          else imgs.forEach((f) => groups.push({ title: nameOf(f), files: [f] }));
        }
        const pm = progressModal('Caricamento manuali');
        let gi = 0;
        try {
          for (const grp of groups) {
            gi++;
            const filesOut = [];
            const pages = [];
            for (let fi = 0; fi < grp.files.length; fi++) {
              const f = grp.files[fi];
              pm.set(fi, grp.files.length, `Manuale ${gi} di ${groups.length}: “${grp.title}” — carico ${f.name}`);
              const url = await upload(f);
              if (typeOf(f) === 'application/pdf') {
                let texts = [];
                try {
                  texts = await pdfPages(f, useOcr, (p, t) => pm.set(p, t, `“${grp.title}”: ${useOcr ? 'lettura/trascrizione' : 'lettura'} pagina ${p} di ${t}`));
                } catch (err) { pm.log(`Testo non estratto da ${f.name}: ${err.message}`); }
                filesOut.push({ url, name: f.name, type: 'pdf', pages: Math.max(1, texts.length) });
                texts.forEach((t, i) => pages.push({ n: pages.length + 1, file: fi, filePage: i + 1, text: t }));
                if (!texts.length) pages.push({ n: pages.length + 1, file: fi, filePage: 1, text: '' });
              } else {
                let text = '';
                if (useOcr) { pm.set(fi, grp.files.length, `“${grp.title}”: trascrizione di ${f.name}`); text = await ocr(await imageToJpeg(f)); }
                filesOut.push({ url, name: f.name, type: 'image', pages: 1 });
                pages.push({ n: pages.length + 1, file: fi, filePage: 1, text });
              }
            }
            await api('/api/admin/manuals', { method: 'POST', body: { gameId: g.id, title: grp.title, files: filesOut, pages } });
          }
          toast(`${groups.length} ${groups.length === 1 ? 'manuale caricato' : 'manuali caricati'}`, 'ok');
        } catch (err) {
          toast(err.message, 'err', 6000);
        }
        pm.close();
        router();
      },
    });
  }

  // Manuale di testo: un unico campo con tutto il testo, diviso in sezioni al salvataggio.
  async function textManualEditor(g, id) {
    const m = id ? await api(`/api/admin/manuals/${id}`) : { title: '', pages: [] };
    const full = m.pages.map((p) => p.text).join('\n\n');
    const md = modal({
      title: id ? `Modifica testo — ${m.title}` : 'Nuovo manuale da testo',
      wide: true,
      body: `<div class="field"><label class="f" for="tmTitle">Titolo</label><input class="input" id="tmTitle" maxlength="150" value="${esc(m.title)}" placeholder="Es. Regolamento completo"></div>
        <div class="field"><label class="f" for="tmText">Testo del manuale</label><textarea class="input mono-text" id="tmText" rows="16" placeholder="Incolla qui il testo del regolamento…">${esc(full)}</textarea>
        <div class="small muted" style="margin-top:4px">Lascia una riga vuota tra i paragrafi. Per creare un titolo di sezione inizia la riga con <code>#</code> (es. <code># Preparazione</code>, <code>## Turno di gioco</code>). <span id="tmCount" class="mono"></span></div></div>
        <div class="field"><label class="f">Oppure importa da un file</label><input type="file" id="tmFile" accept="${GDTText.TEXT_EXT.map((e) => `.${e}`).join(',')}"></div>`,
      footer: '<button class="btn" data-close>Annulla</button><button class="btn primary" id="tmOk">Salva manuale</button>',
    });
    const ta = md.el.querySelector('#tmText');
    const title = md.el.querySelector('#tmTitle');
    const count = () => {
      const n = GDTText.splitText(ta.value).length;
      md.el.querySelector('#tmCount').textContent = ta.value.trim() ? `· ${ta.value.length.toLocaleString('it-IT')} caratteri, ${n} ${n === 1 ? 'sezione' : 'sezioni'}` : '';
    };
    ta.addEventListener('input', count);
    count();
    md.el.querySelector('#tmFile').onchange = async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try {
        ta.value = await GDTText.fileToText(f);
        if (!title.value.trim()) title.value = nameOf(f);
        count();
      } catch (err) { toast(err.message, 'err', 6000); }
    };
    (id ? ta : title).focus();
    md.el.querySelector('#tmOk').onclick = async () => {
      const pages = GDTText.splitText(ta.value);
      if (!pages.length) return toast('Il testo è vuoto', 'err');
      const body = { title: title.value.trim() || 'Regolamento', kind: 'text', pages: pages.map((t, j) => ({ n: j + 1, file: 0, filePage: j + 1, text: t })) };
      if (id) await api(`/api/admin/manuals/${id}`, { method: 'PUT', body });
      else await api('/api/admin/manuals', { method: 'POST', body: Object.assign(body, { gameId: g.id, files: [] }) });
      md.close();
      toast(id ? 'Testo aggiornato' : 'Manuale creato', 'ok');
      router();
    };
  }

  async function textEditor(id) {
    const m = await api(`/api/admin/manuals/${id}`);
    const md = modal({
      title: `Testo indicizzato — ${m.title}`,
      wide: true,
      body: `<p class="small muted" style="margin-top:0">Questo è il testo usato dalla ricerca. Puoi correggerlo o incollarlo a mano per le pagine scansionate.</p>
        ${m.pages.map((p, i) => `<div class="field"><label class="f">Pagina ${p.n}${m.files.length > 1 ? ` (file ${p.file + 1}, pag. ${p.filePage})` : ''}</label><textarea class="input" data-p="${i}" rows="5">${esc(p.text)}</textarea></div>`).join('')}`,
      footer: '<button class="btn" data-close>Annulla</button><button class="btn primary" id="txOk">Salva testo</button>',
    });
    md.el.querySelector('#txOk').onclick = async () => {
      md.el.querySelectorAll('[data-p]').forEach((t) => { m.pages[t.dataset.p].text = t.value; });
      await api(`/api/admin/manuals/${id}`, { method: 'PUT', body: { pages: m.pages } });
      md.close();
      toast('Testo salvato', 'ok');
      router();
    };
  }

  // ---------- Regole delle stanze ----------
  function rulesSection(sec, g) {
    const r = g.roomRules;
    const toggles = [
      ['playersCanRoll', 'I giocatori possono lanciare i dadi', 'Se disattivato, solo il master lancia.'],
      ['playersCanEditScore', 'I giocatori possono aggiornare il punteggio della propria squadra', 'Il master può sempre modificare tutti i punteggi.'],
      ['playersCanManageTeams', 'I giocatori possono creare, rinominare ed eliminare tutte le squadre', 'Se disattivato, ognuno può aggiungere giocatori solo alla propria squadra.'],
      ['showScores', 'I giocatori vedono la classifica', ''],
      ['showManuals', 'I giocatori vedono manuali e ricerca regole', ''],
      ['turns', 'Gestione dei turni', 'Mostra di chi è il turno e invia una notifica a ogni cambio. Chi è di turno può passarlo con “Fine turno”.'],
      ['chat', 'I giocatori possono inviare messaggi a tutti', 'Il master può sempre inviare notifiche, anche a una sola squadra.'],
    ];
    sec.innerHTML = `<div class="panel"><div class="panel-h"><h2>Regole predefinite delle stanze multigiocatore</h2><span class="spacer"></span><button class="btn primary" id="saveRules">${icon('check')} Salva regole</button></div>
      <div class="panel-b">
        <p class="small muted" style="margin-top:0">Ogni nuova stanza di questo gioco parte con queste regole. Il master può cambiarle durante la partita solo per la sua stanza.</p>
        ${toggles.map(([k, l, h]) => `<label class="check"><input type="checkbox" data-r="${k}" ${r[k] ? 'checked' : ''}><span><b>${esc(l)}</b>${h ? `<br><span class="small muted">${esc(h)}</span>` : ''}</span></label>`).join('')}
      </div></div>
      <div class="panel"><div class="panel-h"><h2>Mazzi nelle stanze</h2></div><div class="panel-b tight">
        ${g.decks.length ? g.decks.map((d) => { const x = r.decks[d.id] || {}; return `<div class="list-row" data-rd="${esc(d.id)}" style="flex-wrap:wrap">
          <label class="check grow" style="min-width:180px"><input type="checkbox" data-k="enabled" ${x.enabled !== false ? 'checked' : ''}> <b>${esc(d.name)}</b></label>
          <div><label class="f">Chi lo usa</label><select class="input sm" data-k="scope">
            <option value="shared" ${x.scope === 'shared' ? 'selected' : ''}>Un mazzo condiviso da tutti</option>
            <option value="team" ${x.scope === 'team' ? 'selected' : ''}>Un mazzo separato per ogni squadra</option>
            <option value="host" ${x.scope === 'host' ? 'selected' : ''}>Solo il master</option></select></div>
          <div><label class="f">Carte pescate</label><select class="input sm" data-k="visibility">
            <option value="public" ${x.visibility !== 'owner' ? 'selected' : ''}>Visibili a tutti</option>
            <option value="owner" ${x.visibility === 'owner' ? 'selected' : ''}>Visibili solo a chi le pesca (e al master)</option></select></div>
        </div>`; }).join('') : '<div class="empty">Nessun mazzo.</div>'}
      </div></div>
      <div class="panel"><div class="panel-h"><h2>Dadi nelle stanze</h2></div><div class="panel-b">
        ${g.dice.length ? g.dice.map((d) => `<label class="check"><input type="checkbox" data-rx="${esc(d.id)}" ${(r.dice[d.id] || {}).enabled !== false ? 'checked' : ''}> ${esc(d.name)}</label>`).join('') : '<div class="muted">Nessun dado.</div>'}
      </div></div>`;
    sec.addEventListener('input', () => { dirty = true; });
    document.getElementById('saveRules').onclick = async () => {
      const rules = { decks: {}, dice: {} };
      sec.querySelectorAll('[data-r]').forEach((i) => { rules[i.dataset.r] = i.checked; });
      sec.querySelectorAll('[data-rd]').forEach((row) => { rules.decks[row.dataset.rd] = { enabled: row.querySelector('[data-k=enabled]').checked, scope: row.querySelector('[data-k=scope]').value, visibility: row.querySelector('[data-k=visibility]').value }; });
      sec.querySelectorAll('[data-rx]').forEach((i) => { rules.dice[i.dataset.rx] = { enabled: i.checked }; });
      try { await api(`/api/admin/games/${g.id}`, { method: 'PUT', body: { roomRules: rules } }); dirty = false; toast('Regole salvate: valgono per le nuove stanze', 'ok'); } catch (e) { toast(e.message, 'err'); }
    };
  }

  // ---------- Stanze attive ----------
  function roomsSection(sec, g) {
    sec.innerHTML = `<div class="panel"><div class="panel-h"><h2>Stanze multigiocatore</h2></div><div class="panel-b tight">
      ${g.rooms.length ? g.rooms.slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map((r) => `<div class="list-row" data-room="${esc(r.id)}">
        <span class="roomcode">${esc(r.code)}</span>
        <div class="grow small mono">${r.participants} dispositivi · ${r.teams} squadre · creata ${fmtTime(r.createdAt, true)} · ultima attività ${fmtTime(r.updatedAt, true)}</div>
        ${r.closed ? '<span class="tag red">Chiusa</span>' : '<span class="tag green">Aperta</span>'}
        <button class="btn sm danger" data-del>Elimina</button></div>`).join('') : `<div class="empty"><span class="big">${icon('users')}</span>Nessuna stanza. Le stanze si creano dall'app con “Crea stanza multigiocatore”.</div>`}
      </div></div><p class="small muted">Le stanze inattive da più di 30 giorni vengono eliminate automaticamente.</p>`;
    sec.addEventListener('click', async (e) => {
      if (!e.target.closest('[data-del]')) return;
      const id = e.target.closest('[data-room]').dataset.room;
      if (!(await confirmBox('Eliminare la stanza? I giocatori collegati verranno disconnessi.', 'Elimina'))) return;
      await api(`/api/admin/tables/${id}`, { method: 'DELETE' });
      router();
    });
  }

  router();
})();
