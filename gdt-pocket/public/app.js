// GDT Pocket — app per i giocatori.
(function () {
  const { esc, api, toast, modal, confirmBox, lightbox, fmtTime, fmtDay, initials, colorFor, LOGO, icon, skeleton, themeToggle } = window.GDT;
  const $app = document.getElementById('app');
  const $bottom = document.getElementById('bottomnav');
  document.getElementById('logo').innerHTML = LOGO;
  themeToggle(document.getElementById('themeBtn'));

  let meta = { ai: { enabled: false }, lanUrls: [] };
  let cleanup = null;
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* privato */ } },
    del(k) { try { localStorage.removeItem(k); } catch { /* privato */ } },
  };

  // Partite su questo dispositivo, salvate per riprenderle dalla home
  const saved = {
    list() { try { return JSON.parse(store.get('gdt.saved') || '[]'); } catch { return []; } },
    add(id) { const l = saved.list().filter((x) => x !== id); l.unshift(id); store.set('gdt.saved', JSON.stringify(l.slice(0, 30))); },
    del(id) { store.set('gdt.saved', JSON.stringify(saved.list().filter((x) => x !== id))); },
  };
  function forgetTable(tableId, gameId) {
    saved.del(tableId);
    if (gameId && store.get(`gdt.local.${gameId}`) === tableId) store.del(`gdt.local.${gameId}`);
    store.del(`gdt.room.${tableId}`);
    store.set('gdt.rooms', JSON.stringify(JSON.parse(store.get('gdt.rooms') || '[]').filter((r) => r.tableId !== tableId)));
  }

  api('/api/meta').then((m) => { meta = m; if (m.appTitle) document.title = m.appTitle; }).catch(() => {});

  // ---------- Router ----------
  function router() {
    if (cleanup) { cleanup(); cleanup = null; }
    $bottom.hidden = true;
    $bottom.innerHTML = '';
    const h = location.hash.replace(/^#\/?/, '');
    const [a, b] = h.split('/');
    document.querySelectorAll('[data-nav]').forEach((x) => x.classList.toggle('active', (x.dataset.nav === 'home' && !a) || x.dataset.nav === a));
    window.scrollTo(0, 0);
    if (!a) return homeScreen();
    if (a === 'g' && b) return gameScreen(b);
    if (a === 'r' && b) return roomScreen(b);
    if (a === 'p' && b) return localScreen(b);
    if (a === 'players' && b) return window.GDTPlayers.detailScreen($app, b);
    if (a === 'players') return window.GDTPlayers.listScreen($app);
    if (a === 'join') return joinScreen(b || '');
    $app.innerHTML = `<div class="empty"><span class="big">${icon('compass')}</span>Pagina non trovata.<br><a class="btn primary" href="#/">Torna ai giochi</a></div>`;
  }
  window.addEventListener('hashchange', router);

  const topsearch = document.getElementById('topsearch');
  topsearch.addEventListener('input', () => {
    if (location.hash.replace(/^#\/?/, '') !== '') location.hash = '#/';
    const f = document.getElementById('gamefilter');
    if (f) { f.value = topsearch.value; f.dispatchEvent(new Event('input')); }
  });

  // ---------- Home ----------
  async function homeScreen() {
    $app.innerHTML = `
      <section class="hero">
        <div>
          <div class="kicker">Companion app per giochi da tavolo</div>
          <h1 style="margin-top:.5rem">I tuoi giochi, <em>in tasca</em></h1>
          <p>Mazzi, dadi, punteggi e regolamenti sempre a portata di mano. Scegli un gioco, oppure entra nella stanza di chi ti ha invitato con il codice.</p>
          <form class="join" id="joinform">
            <input class="input" id="joincode" maxlength="6" placeholder="CODICE" autocomplete="off" aria-label="Codice stanza">
            <button class="btn primary">${icon('door')} Entra</button>
          </form>
        </div>
        <div class="hero-art" aria-hidden="true"><span class="s s1"></span><span class="s s2"></span><span class="s s3"></span><span class="s s4"></span></div>
      </section>
      <div id="recent"></div>
      <a class="players-strip" href="#/players">${icon('users')}<span class="grow"><b>Giocatori</b><small>Crea i giocatori e guarda i loro punteggi, partita per partita e gioco per gioco</small></span>${icon('chevronRight')}</a>
      <div class="section-title"><h2>Giochi</h2><span class="squig" aria-hidden="true"></span><span class="spacer"></span><input class="input sm" id="gamefilter" type="search" placeholder="Filtra…" style="max-width:220px" aria-label="Filtra i giochi"></div>
      <div id="games">${skeleton('cards', 5)}</div>`;
    document.getElementById('joinform').addEventListener('submit', (e) => {
      e.preventDefault();
      const c = document.getElementById('joincode').value.trim().toUpperCase();
      if (c.length >= 4) location.hash = `#/join/${c}`;
    });
    let games = [];
    try { games = await api('/api/games'); } catch (e) { document.getElementById('games').innerHTML = `<div class="empty"><span class="big">${icon('alert')}</span>${esc(e.message)}</div>`; return; }
    const draw = (q = '') => {
      const list = games.filter((g) => g.name.toLowerCase().includes(q.toLowerCase()));
      document.getElementById('games').innerHTML = list.length ? `<div class="games">${list.map(gameCard).join('')}</div>`
        : games.length ? `<div class="panel"><div class="empty"><span class="big">${icon('search')}</span>Nessun gioco corrisponde alla ricerca.</div></div>`
          : `<div class="panel"><div class="empty"><span class="big">${icon('dice')}</span>Non ci sono ancora giochi. Creali dal CMS: copertina, mazzi, dadi e manuali.<br><a class="btn primary" href="/admin/">Apri il CMS</a></div></div>`;
    };
    const f = document.getElementById('gamefilter');
    f.value = topsearch.value;
    f.addEventListener('input', () => draw(f.value));
    draw(f.value);
    inProgress();
  }

  // ---------- Partite in corso (salvate su questo dispositivo) ----------
  async function inProgress() {
    const box = document.getElementById('recent');
    const rooms = JSON.parse(store.get('gdt.rooms') || '[]');
    // Partite di prima dell'aggiornamento: erano ricordate una per gioco
    try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith('gdt.local.') && !k.startsWith('gdt.local.v')) { const id = localStorage.getItem(k); if (id && !saved.list().includes(id)) saved.add(id); } } } catch { /* privato */ }
    const asked = saved.list().map((id) => ({ id })).concat(rooms.map((r) => ({ id: r.tableId, token: store.get(`gdt.room.${r.tableId}`) })).filter((x) => x.token));
    if (!asked.length || !box) return;
    let list;
    try { list = await api('/api/tables/lookup', { method: 'POST', body: { tables: asked } }); } catch { return; }
    // Partite che non esistono più (terminate, cancellate, scadute): via dall'elenco
    const alive = new Set(list.map((x) => x.tableId));
    for (const x of asked) if (!alive.has(x.id)) forgetTable(x.id);
    const shown = list.filter((x) => x.type === 'room' || x.events || x.players.length || x.teams.length)
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    if (!shown.length || !document.body.contains(box)) return;
    const P = window.GDTPlayers;
    const who = (x) => (x.teams.length
      ? x.teams.map((t) => `<span class="mc-score" style="--c:${esc(t.color || '#888')}"><i></i>${esc(t.name)} <b>${esc(t.score)}</b></span>`).join('')
      : x.players.map((p) => `<span class="mc-score"><i></i>${esc(p.name)} <b>${esc(p.score)}</b></span>`).join('')) || '<span class="muted small">Nessun giocatore ancora</span>';
    box.innerHTML = `<div class="section-title"><h2>Partite in corso</h2><span class="squig" aria-hidden="true"></span></div>
      <div class="mc-list">${shown.map((x) => `<div class="mc" data-table="${esc(x.tableId)}" data-type="${esc(x.type)}" data-game="${esc(x.gameId)}">
        <a class="mc-cover" href="${x.type === 'room' ? `#/r/${esc(x.tableId)}` : `#/p/${esc(x.tableId)}`}" style="${x.cover ? `background-image:url('${esc(x.cover)}')` : `background:${esc(x.color || colorFor(x.gameName))}`}" aria-label="Riprendi ${esc(x.gameName)}">${x.cover ? '' : `<span>${esc(initials(x.gameName))}</span>`}</a>
        <div class="mc-body"><b class="mc-title">${esc(x.gameName)}</b>
          <small class="muted">${x.type === 'room' ? `Stanza <span class="mono">${esc(x.code)}</span>` : 'Su questo dispositivo'} · salvata ${esc(P.rel(x.updatedAt))}${x.grid && x.grid.status !== 'final' ? ` · griglia, round ${x.grid.round} di ${x.grid.rounds}` : ''}</small>
          <div class="mc-scores">${who(x)}</div></div>
        <div class="mc-acts"><a class="btn primary sm" href="${x.type === 'room' ? `#/r/${esc(x.tableId)}` : `#/p/${esc(x.tableId)}`}">${icon('chevronRight')} Riprendi</a>
          ${x.isHost ? `<button class="btn ghost sm" data-mc="discard" title="Cancella la partita senza salvare niente">${icon('trash')}<span class="hide-sm"> Elimina</span></button>` : ''}</div>
      </div>`).join('')}</div>`;
    box.onclick = async (e) => {
      const b = e.target.closest('[data-mc=discard]');
      if (!b) return;
      const card = b.closest('[data-table]');
      const id = card.dataset.table;
      const token = store.get(`gdt.room.${id}`);
      if (!(await confirmBox('Eliminare questa partita? Punteggi, giocatori della partita e cronologia vengono cancellati e non finiscono nelle statistiche dei giocatori.', 'Elimina partita'))) return;
      try {
        await api(`/api/tables/${id}/discard${token ? `?token=${encodeURIComponent(token)}` : ''}`, { method: 'POST' });
      } catch (err) { if (!/non trovata/i.test(err.message)) { toast(err.message, 'err'); return; } }
      forgetTable(id, card.dataset.game);
      card.remove();
      if (!box.querySelector('.mc')) box.innerHTML = '';
      toast('Partita eliminata', 'ok');
    };
  }

  function gameCard(g) {
    const players = g.minPlayers || g.maxPlayers ? `${icon('users')} ${g.minPlayers || '?'}${g.maxPlayers && g.maxPlayers !== g.minPlayers ? '–' + g.maxPlayers : ''}` : '';
    return `<a class="game-card" href="#/g/${esc(g.id)}">
      <div class="cover" style="${g.cover ? `background-image:url('${esc(g.cover)}')` : `background:${esc(g.color || colorFor(g.name))}`}">${g.cover ? '' : `<span class="ph">${esc(initials(g.name))}</span>`}</div>
      <div class="info">
        <h3>${esc(g.name)}</h3>
        <div class="meta">${players ? `<span>${players}</span>` : ''}${g.duration ? `<span>${icon('clock')} ${esc(g.duration)}</span>` : ''}${g.year ? `<span>${esc(g.year)}</span>` : ''}</div>
        <div class="tags">
          ${g.counts.decks ? `<span class="tag orange">${icon('cards')} ${g.counts.decks}</span>` : ''}
          ${g.counts.dice ? `<span class="tag navy">${icon('dice')} ${g.counts.dice}</span>` : ''}
          ${g.counts.manuals ? `<span class="tag green">${icon('book')} ${g.counts.manuals}</span>` : ''}
        </div>
      </div>
    </a>`;
  }

  // ---------- Ingresso in una stanza ----------
  async function joinScreen(code) {
    $app.innerHTML = `<div class="panel" style="max-width:520px;margin:10px auto">
      <div class="panel-h"><h2>Entra in una stanza</h2></div>
      <div class="panel-b" id="joinbody">
        <form id="codeform" class="row nowrap">
          <input class="input" id="code" maxlength="6" placeholder="Codice della stanza" value="${esc(code)}" style="text-transform:uppercase;letter-spacing:.3em;font-weight:700;font-family:var(--mono)" autocomplete="off">
          <button class="btn primary">Avanti</button>
        </form>
        <p class="muted small">Il codice è mostrato sullo schermo di chi ha creato la stanza. Puoi anche inquadrare il QR code con la fotocamera del telefono.</p>
        <div id="joinstep"></div>
      </div></div>`;
    const codeform = document.getElementById('codeform');
    codeform.addEventListener('submit', (e) => { e.preventDefault(); const c = document.getElementById('code').value.trim().toUpperCase(); if (c) location.hash = `#/join/${c}`; });
    if (!code) return;
    const step = document.getElementById('joinstep');
    step.innerHTML = skeleton();
    let room;
    try { room = await api(`/api/rooms/${encodeURIComponent(code)}`); } catch (e) { step.innerHTML = `<div class="empty"><span class="big">${icon('alert')}</span>${esc(e.message)}</div>`; return; }
    if (room.closed) { step.innerHTML = `<div class="empty"><span class="big">${icon('ban')}</span>Questa stanza è stata chiusa.</div>`; return; }
    const existing = store.get(`gdt.room.${room.tableId}`);
    step.innerHTML = `
      <div class="row" style="margin:14px 0">
        <div class="thumb" style="width:64px;height:64px;border-radius:8px;box-shadow:4px 4px 0 var(--pink);background:${room.game && room.game.cover ? `url('${esc(room.game.cover)}') center/cover` : 'var(--navy-2)'}"></div>
        <div><div class="muted small">Stanza <b class="roomcode" style="font-size:.95rem">${esc(room.code)}</b></div><h2 style="font-size:1.4rem">${esc(room.game ? room.game.name : '')}</h2></div>
      </div>
      ${existing ? `<div class="answer" style="margin-bottom:12px">Sei già entrato in questa stanza da questo dispositivo. <a class="btn sm primary" href="#/r/${esc(room.tableId)}">Torna alla stanza</a></div>` : ''}
      <form id="jf">
        <div class="field"><label class="f">Il tuo nome</label><input class="input" name="name" required maxlength="40" list="gdtPlayerNames" autocomplete="off" value="${esc(store.get('gdt.name') || '')}">
          <div class="hint">Se sei già tra i giocatori dell'app, scegli il tuo nome: i punteggi finiranno nella tua scheda.</div></div>
        <div class="field"><label class="f">Squadra</label>
          <select class="input" name="teamId">
            ${room.teams.map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('')}
            <option value="">+ Crea una nuova squadra</option>
            <option value="__none">Nessuna squadra (spettatore)</option>
          </select></div>
        <div class="field" id="newteam"><label class="f">Nome della nuova squadra</label><input class="input" name="teamName" maxlength="40"></div>
        <div class="field"><label class="f">Giocatori della squadra (facoltativo)</label><textarea class="input" name="players" placeholder="Un nome per riga"></textarea>
          <div class="hint">Verranno aggiunti alla classifica della tua squadra.</div></div>
        <button class="btn primary lg block">${icon('door')} Entra nella stanza</button>
      </form>`;
    const jf = document.getElementById('jf');
    window.GDTPlayers.all();
    const sel = jf.teamId;
    const toggle = () => { document.getElementById('newteam').hidden = sel.value !== ''; };
    if (room.teams.length) sel.value = room.teams[0].id; else sel.value = '';
    sel.addEventListener('change', toggle); toggle();
    jf.addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = { name: jf.name.value, players: jf.players.value.split('\n') };
      const prof = window.GDTPlayers.byName(jf.name.value);
      if (prof) body.profileId = prof.id;
      if (sel.value === '') {
        if (!jf.teamName.value.trim()) { toast('Scrivi il nome della squadra', 'err'); return; }
        body.teamName = jf.teamName.value;
      } else if (sel.value !== '__none') body.teamId = sel.value;
      try {
        const r = await api(`/api/rooms/${encodeURIComponent(room.code)}/join`, { method: 'POST', body });
        store.set('gdt.name', jf.name.value.trim());
        rememberRoom(r.tableId, r.token, room.code, room.game && room.game.name);
        location.hash = `#/r/${r.tableId}`;
      } catch (err) { toast(err.message, 'err'); }
    });
  }

  function rememberRoom(tableId, token, code, game) {
    store.set(`gdt.room.${tableId}`, token);
    const list = JSON.parse(store.get('gdt.rooms') || '[]').filter((r) => r.tableId !== tableId);
    list.unshift({ tableId, code, game });
    store.set('gdt.rooms', JSON.stringify(list.slice(0, 10)));
  }

  // ---------- Schermata di gioco (locale) ----------
  async function gameScreen(gameId) {
    $app.innerHTML = skeleton('block', 5);
    try {
      const current = store.get(`gdt.local.${gameId}`);
      const r = await api(`/api/games/${gameId}/local`, { method: 'POST', body: { tableId: current } });
      store.set(`gdt.local.${gameId}`, r.tableId);
      saved.add(r.tableId);
      tableScreen({ gameId, tableId: r.tableId, token: null });
    } catch (e) {
      $app.innerHTML = `<div class="empty"><span class="big">${icon('alert')}</span>${esc(e.message)}<br><a class="btn primary" href="#/">Torna ai giochi</a></div>`;
    }
  }

  // Riprendi una partita salvata su questo dispositivo
  async function localScreen(tableId) {
    $app.innerHTML = skeleton('block', 5);
    try {
      const st = await api(`/api/tables/${tableId}`);
      if (st.type !== 'local') { location.hash = `#/r/${tableId}`; return; }
      store.set(`gdt.local.${st.gameId}`, tableId);
      saved.add(tableId);
      tableScreen({ gameId: st.gameId, tableId, token: null, initial: st });
    } catch (e) {
      forgetTable(tableId);
      $app.innerHTML = `<div class="empty"><span class="big">${icon('alert')}</span>Questa partita non esiste più: è stata terminata o cancellata.<br><a class="btn primary" href="#/">Torna ai giochi</a></div>`;
    }
  }

  async function roomScreen(tableId) {
    const token = store.get(`gdt.room.${tableId}`);
    if (!token) { $app.innerHTML = `<div class="empty"><span class="big">${icon('key')}</span>Da questo dispositivo non sei ancora nella stanza.<br><a class="btn primary" href="#/join">Entra con il codice</a></div>`; return; }
    $app.innerHTML = skeleton('block', 5);
    try {
      const st = await api(`/api/tables/${tableId}?token=${encodeURIComponent(token)}`);
      tableScreen({ gameId: st.gameId, tableId, token, initial: st });
    } catch (e) {
      $app.innerHTML = `<div class="empty"><span class="big">${icon('alert')}</span>${esc(e.message)}<br><a class="btn primary" href="#/join">Entra con il codice</a></div>`;
    }
  }

  // ---------- Il tavolo: componente unico per partita locale e stanza ----------
  async function tableScreen({ gameId, tableId, token, initial }) {
    const game = await api(`/api/games/${gameId}`);
    const cards = {};
    const deckDefs = {};
    for (const d of game.decks) { deckDefs[d.id] = d; for (const c of d.cards) cards[c.id] = Object.assign({ deckId: d.id }, c); }
    const diceDefs = Object.fromEntries(game.dice.map((d) => [d.id, d]));
    // Forma delle carte: quella delle grafiche dei fronti. Se il mazzo non è stato
    // risalvato dal CMS dopo l'aggiornamento, la misuriamo qui su alcune carte.
    const deckAr = (deckId) => { const d = deckDefs[deckId]; return (d && d.ar) || (d && d.ratio === 'landscape' ? 7 / 5 : d && d.ratio === 'square' ? 1 : 5 / 7); };
    const measureDecks = () => Promise.all(game.decks.filter((d) => !d.ar && d.cards.length).map(async (d) => {
      const urls = [...new Set(d.cards.map((c) => c.image).filter(Boolean))].slice(0, 7);
      const ars = (await Promise.all(urls.map((u) => new Promise((res) => { const im = new Image(); im.onload = () => res(im.naturalWidth / im.naturalHeight); im.onerror = () => res(null); im.src = u; })))).filter(Boolean).sort((a, b) => a - b);
      if (ars.length) deckDefs[d.id].ar = ars[Math.floor(ars.length / 2)];
      return ars.length;
    }));
    const manualsById = Object.fromEntries(game.manuals.map((m) => [m.id, m]));

    let st = initial || null;
    // «Griglia condivisa»: modalità attivabile dal CMS per singolo gioco (solo partite su questo dispositivo)
    const gridCfg = game.sharedGrid || {};
    let tab = gridCfg.enabled ? 'grid' : 'table';
    let gridUi = null;
    let lastSeen = null;
    let unread = 0;
    let histFilter = 'all';
    let histQuery = '';
    let actingAs = '';
    const rolling = new Set();
    let stage = null;
    const isRoom = () => st && st.type === 'room';
    const me = () => (st && st.me) || { isHost: true };
    const tq = token ? `?token=${encodeURIComponent(token)}` : '';

    document.title = `${game.name} · GDT Pocket`;
    const root = document.createElement('div');
    $app.innerHTML = '';
    $app.appendChild(root);
    root.innerHTML = `
      <section class="game-head">
        <div class="thumb" style="${game.cover ? `background-image:url('${esc(game.cover)}')` : `background:${esc(game.color || colorFor(game.name))}`}"></div>
        <div class="grow">
          <div class="kicker" id="modeLabel"></div>
          <h1>${esc(game.name)}</h1>
          <div class="meta">
            ${game.minPlayers || game.maxPlayers ? `<span>Giocatori <b>${esc(game.minPlayers || '?')}${game.maxPlayers && game.maxPlayers !== game.minPlayers ? '–' + esc(game.maxPlayers) : ''}</b></span>` : ''}
            ${game.duration ? `<span>Durata <b>${esc(game.duration)}</b></span>` : ''}
            ${game.age ? `<span>Età <b>${esc(game.age)}</b></span>` : ''}
            ${game.publisher ? `<span>Editore <b>${esc(game.publisher)}</b></span>` : ''}
          </div>
        </div>
        <div class="actions" id="headActions"></div>
      </section>
      <div id="roomstrip"></div>
      <div id="turnbar"></div>
      <nav class="tabs" id="tabs"></nav>
      <div class="layout">
        <div id="main">
          <div data-tab="grid"><div id="gridView"></div></div>
          <div data-tab="table">
            <button class="btn primary stage-back" id="stageBack" hidden>${icon('compass')} Torna all'inquadratura del tavolo</button>
            <div class="panel" id="decksPanel"><div class="panel-h"><h2>Mazzi di carte</h2><span class="grow"></span><button class="btn sm" id="buildDeckBtn" hidden>${icon('plus')} Crea mazzo di gioco</button></div><div class="panel-b tight" id="decks"></div></div>
            <div class="panel" id="dicePanel"><div class="panel-h"><h2>Dadi</h2><span class="spacer"></span><button class="btn sm navy" id="rollAll">${icon('dice')} Lancia tutti</button></div><div id="dice"></div></div>
          </div>
          <div data-tab="scores">
            <div class="panel"><div class="panel-h"><h2>Squadre, giocatori e punteggi</h2><span class="spacer"></span><span id="scoreActions"></span></div>
              <div id="podium"></div>
              <div class="panel-b tight" id="scores"></div>
              <div class="panel-b" id="scoreForms" style="border-top:1px solid var(--line-2)"></div>
            </div>
          </div>
          <div data-tab="manuals">
            <div class="panel"><div class="panel-h"><h2>Chiedi alle regole</h2><span class="spacer"></span><span id="aiBadge"></span></div>
              <div class="panel-b">
                <form class="ask" id="askForm"><input class="input" id="askInput" placeholder="Es. Cosa succede se il mazzo finisce?" maxlength="1000" autocomplete="off"><button class="btn primary">${icon('search')} Cerca</button></form>
                <div id="askOut"></div>
              </div>
            </div>
            <div class="panel"><div class="panel-h"><h2>Manuali e regolamenti</h2></div><div class="panel-b" id="manuals"></div></div>
          </div>
          <div data-tab="room">
            <div class="panel"><div class="panel-h"><h2>Messaggi</h2></div>
              <div class="panel-b">
                <form class="ask" id="chatForm"><input class="input" id="chatInput" maxlength="300" placeholder="Scrivi un messaggio a tutti…" autocomplete="off"><button class="btn navy">${icon('message')} Invia</button></form>
                <form class="ask" id="notifyForm" style="margin-top:8px" hidden>
                  <select class="input" id="notifyTarget" style="max-width:170px"></select>
                  <input class="input" id="notifyInput" maxlength="300" placeholder="Notifica del master (es. Fase di raccolta!)" autocomplete="off"><button class="btn primary">${icon('megaphone')} Notifica</button>
                </form>
              </div>
              <ul class="hist" id="chatList"></ul>
            </div>
            <div class="panel"><div class="panel-h"><h2>Partecipanti</h2></div><div class="panel-b tight" id="participants"></div></div>
            <div class="panel" id="hostPanel" hidden><div class="panel-h"><h2>Strumenti del master</h2></div>
              <div class="panel-b row">
                <button class="btn" id="rulesBtn">${icon('sliders')} Regole della stanza</button>
                <button class="btn" id="invite2">${icon('qr')} Invita (QR)</button>
                <button class="btn danger" id="resetAllBtn">${icon('reset')} Azzera partita</button>
                <button class="btn danger" id="closeRoomBtn">${icon('ban')} Chiudi stanza</button>
              </div>
            </div>
          </div>
          <div data-tab="history">
            <div class="panel"><div class="panel-h"><h2>Cronologia</h2><span class="spacer"></span><button class="btn sm" id="noteBtn">${icon('note')} Nota</button></div>
              <div id="histFilters"></div>
              <div class="panel-b tight" id="historyMain"></div>
            </div>
          </div>
        </div>
        <aside class="side" id="side">
          <div class="panel"><div class="panel-h"><h3>Ultime azioni</h3><span class="spacer"></span><button class="btn sm ghost" data-goto="history">Tutte ${icon('chevronRight')}</button></div>
            <div class="panel-b tight" id="historySide"></div></div>
        </aside>
      </div>`;

    const $ = (id) => document.getElementById(id);

    // ---- Azioni ----
    async function act(a) {
      if (!isRoom() && !a.as) {
        const as = actingAs || (st.turn.current && st.rules.turns ? st.turn.current.name : '');
        if (as) a.as = as;
      }
      try {
        const r = await api(`/api/tables/${tableId}/action${tq}`, { method: 'POST', body: a });
        if (r.state) apply(r.state);
        return r;
      } catch (e) {
        toast(e.message, 'err');
        return null;
      }
    }

    // ---- Tabs ----
    function tabsList() {
      const t = [];
      if (gridCfg.enabled) t.push({ id: 'grid', label: 'Griglia', icon: 'checklist' });
      t.push(
        { id: 'table', label: 'Tavolo', icon: 'cards' },
        { id: 'scores', label: 'Punteggi', icon: 'trophy' },
      );
      if (!isRoom() || me().isHost || st.rules.showManuals) t.push({ id: 'manuals', label: 'Regole', icon: 'book' });
      if (isRoom()) t.push({ id: 'room', label: 'Stanza', icon: 'message', badge: unread });
      t.push({ id: 'history', label: 'Cronologia', icon: 'history' });
      return t;
    }
    function renderTabs() {
      const list = tabsList();
      if (!list.some((x) => x.id === tab)) tab = 'table';
      $('tabs').innerHTML = list.map((x) => `<button data-t="${x.id}" class="${x.id === tab ? 'active' : ''}">${icon(x.icon)}${x.label}${x.badge ? `<span class="count">${x.badge}</span>` : ''}</button>`).join('');
      $bottom.hidden = false;
      $bottom.innerHTML = list.map((x) => `<button data-t="${x.id}" class="${x.id === tab ? 'active' : ''}"><span class="i">${icon(x.icon)}</span>${x.label}${x.badge ? `<span class="badge">${x.badge}</span>` : ''}</button>`).join('');
      document.querySelectorAll('#main > [data-tab]').forEach((el) => { el.hidden = el.dataset.tab !== tab; });
      $('side').hidden = tab === 'history' || tab === 'grid';
      document.body.classList.toggle('grid-on', tab === 'grid');
      if (gridUi && tab === 'grid') gridUi.render();
      if (stage) stage.sync();
    }
    function setTab(t) {
      tab = t;
      if (t === 'room') unread = 0;
      renderTabs();
      if (t === 'history') renderHistory();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    $('tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-t]'); if (b) setTab(b.dataset.t); });
    $bottom.onclick = (e) => { const b = e.target.closest('[data-t]'); if (b) setTab(b.dataset.t); };
    root.addEventListener('click', (e) => { const g = e.target.closest('[data-goto]'); if (g) setTab(g.dataset.goto); });

    // ---- Intestazione ----
    function renderHead() {
      $('modeLabel').textContent = isRoom() ? (me().isHost ? 'Stanza multigiocatore · sei il master' : `Stanza multigiocatore · ${me().name}`) : 'Partita su questo dispositivo';
      if (isRoom()) {
        $('headActions').innerHTML = me().isHost
          ? `<button class="btn primary" data-invite>${icon('qr')} Invita giocatori</button><button class="btn" data-match="finish">${icon('trophy')} Termina partita</button><a class="btn" href="#/">${icon('home')} Salva ed esci</a><button class="btn ghost danger" data-match="discard">${icon('trash')} Esci senza salvare</button>`
          : `<a class="btn" href="#/">${icon('door')} Esci dalla stanza</a>`;
      } else {
        $('headActions').innerHTML = `<button class="btn primary" id="mkRoom">${icon('users')} Crea stanza multigiocatore</button><button class="btn" id="newGame">${icon('reset')} Nuova partita</button>
          <button class="btn" data-match="finish">${icon('trophy')} Termina partita</button><a class="btn" href="#/">${icon('home')} Salva ed esci</a><button class="btn ghost danger" data-match="discard">${icon('trash')} Esci senza salvare</button>`;
        $('mkRoom').onclick = createRoom;
        $('newGame').onclick = newLocalGame;
      }
      if (isRoom()) {
        $('roomstrip').innerHTML = `<div class="roomstrip">
          <span class="kicker" style="color:var(--yellow-ink)">Codice stanza</span><span class="roomcode">${esc(st.code)}</span>
          <span class="tag">${icon('phone')} ${st.participants.length} ${st.participants.length === 1 ? 'dispositivo' : 'dispositivi'}</span>
          ${me().teamId ? `<span class="tag navy"><span class="dot" style="background:${esc((st.teams.find((x) => x.id === me().teamId) || {}).color)}"></span> ${esc((st.teams.find((x) => x.id === me().teamId) || {}).name || '')}</span>` : ''}
          ${st.closed ? '<span class="tag red">Stanza chiusa</span>' : ''}
          <span class="grow"></span>
          <button class="btn sm" data-invite>${icon('qr')} Mostra QR</button>
        </div>`;
      } else $('roomstrip').innerHTML = '';
    }
    root.addEventListener('click', (e) => {
      if (e.target.closest('[data-invite]')) showInvite();
      const mb = e.target.closest('[data-match]');
      if (mb) { if (mb.dataset.match === 'finish') finishMatch(); else discardMatch(); }
    });

    // ---- Partita: salva, termina, esci senza salvare ----
    let ending = false;
    const hasPlay = () => st && (st.players.length || st.teams.length || st.history.some((e) => e.type !== 'system' && e.type !== 'join'));
    function saveNow(beacon) {
      if (ending || !st) return;
      const url = `/api/tables/${tableId}/save${tq}`;
      try {
        if (beacon && navigator.sendBeacon) navigator.sendBeacon(url, '');
        else fetch(url, { method: 'POST', keepalive: true }).catch(() => {});
      } catch { /* offline */ }
    }
    function rankPreview() {
      const gridPending = st.grid && st.grid.status !== 'final' && Object.values(st.grid.scores || {}).some(Boolean);
      const pts = (x) => x.score + (gridPending ? (st.grid.scores[x.id] || 0) : 0);
      const ranked = [...st.teams, ...st.players.filter((p) => !p.teamId || !st.teams.some((t) => t.id === p.teamId))].sort((a, b) => pts(b) - pts(a));
      if (!ranked.length) return '<p class="muted">Non ci sono giocatori: la partita verrà chiusa senza registrare punteggi.</p>';
      return `<ol class="res-list">${ranked.map((x, i) => `<li class="${i === 0 ? 'win' : ''}" style="--c:${esc(x.color || '#888')}"><span class="res-rank">${i && pts(ranked[i - 1]) === pts(x) ? '=' : `${i + 1}°`}</span><span class="grow"><b>${esc(x.name)}</b>${st.teams.includes(x) ? `<small>${st.players.filter((p) => p.teamId === x.id).map((p) => esc(p.name)).join(', ')}</small>` : ''}</span><b class="res-pts">${esc(pts(x))}</b></li>`).join('')}</ol>
        ${gridPending ? '<p class="small muted">Comprende i punti della Griglia condivisa in corso.</p>' : ''}`;
    }
    function finishMatch() {
      const m = modal({
        title: 'Termina la partita',
        body: `${rankPreview()}<p class="small muted">I punteggi vengono salvati nella scheda di ogni giocatore, per <b>${esc(game.name)}</b>. Dopo non si potrà più giocare questa partita.</p>`,
        footer: `<button class="btn" data-close>Annulla</button><button class="btn primary" id="doFinish">${icon('trophy')} Termina e salva i punteggi</button>`,
      });
      m.el.querySelector('#doFinish').onclick = async () => {
        try {
          const res = await api(`/api/tables/${tableId}/finish${tq}`, { method: 'POST' });
          ending = true;
          m.close();
          forgetTable(tableId, game.id);
          location.hash = '#/';
          setTimeout(() => window.GDTPlayers.showResults(res), 150);
        } catch (e) { toast(e.message, 'err'); }
      };
    }
    async function discardMatch() {
      const msg = isRoom()
        ? 'Uscire senza salvare? La stanza viene chiusa per tutti e punteggi, giocatori della partita e cronologia vengono cancellati: non finiscono nelle statistiche dei giocatori.'
        : 'Uscire senza salvare? Punteggi, giocatori della partita, squadre e cronologia vengono cancellati: non finiscono nelle statistiche dei giocatori.';
      if (!(await confirmBox(msg, 'Esci senza salvare'))) return;
      try {
        await api(`/api/tables/${tableId}/discard${tq}`, { method: 'POST' });
      } catch (e) { if (!/non trovata/i.test(e.message)) { toast(e.message, 'err'); return; } }
      ending = true;
      forgetTable(tableId, game.id);
      location.hash = '#/';
      setTimeout(() => toast('Partita cancellata: non è stato salvato niente', 'ok'), 150);
    }
    // In stanza: il master ha terminato o cancellato la partita
    function onEnded() {
      if (ending) return;
      ending = true;
      forgetTable(tableId, game.id);
      if (es) es.close();
      closed = true;
      const done = st.ended === 'finished';
      const m = modal({
        title: done ? 'Partita terminata' : 'Partita chiusa',
        body: `<p style="margin-top:0">${done ? 'Il master ha terminato la partita: i punteggi sono stati salvati nelle schede dei giocatori.' : 'Il master ha chiuso la partita senza salvare.'}</p>`,
        footer: `${done ? `<button class="btn" id="seeRes">${icon('trophy')} Vedi risultati</button>` : ''}<a class="btn primary" href="#/" data-close>Torna ai giochi</a>`,
      });
      const b = m.el.querySelector('#seeRes');
      if (b) b.onclick = async () => { m.close(); location.hash = '#/'; try { window.GDTPlayers.showResults(await api(`/api/matches/${tableId}`)); } catch (e) { toast(e.message, 'err'); } };
    }
    $('invite2').onclick = showInvite;

    function joinUrl() {
      let base = location.origin;
      if (meta.publicUrl) base = meta.publicUrl.replace(/\/$/, '');
      else if (/^(localhost|127\.|\[::1\])/.test(location.hostname) && meta.lanUrls && meta.lanUrls[0]) base = meta.lanUrls[0];
      return `${base}/#/join/${st.code}`;
    }
    function showInvite() {
      const u = joinUrl();
      let svg = '';
      try { const q = window.qrcode(0, 'M'); q.addData(u); q.make(); svg = q.createSvgTag({ cellSize: 6, margin: 2, scalable: true }); } catch { svg = ''; }
      modal({
        title: 'Invita giocatori',
        body: `<div class="center">
          <p class="muted" style="margin-top:0">Inquadra il QR code con la fotocamera oppure apri l'app e inserisci il codice.</p>
          <div class="qr">${svg}</div>
          <div class="roomcode" style="font-size:2rem;margin-top:.8rem">${esc(st.code)}</div>
          <p class="small"><a href="${esc(u)}" target="_blank" rel="noopener">${esc(u)}</a></p>
          ${/localhost|127\./.test(u) ? '<p class="small" style="color:var(--red)">Attenzione: questo indirizzo funziona solo su questo computer. Imposta PUBLIC_URL sul server o apri l\'app con l\'indirizzo di rete.</p>' : ''}
          <button class="btn" id="copyLink">${icon('copy')} Copia link</button>
        </div>`,
      }).el.querySelector('#copyLink').onclick = () => { navigator.clipboard && navigator.clipboard.writeText(u).then(() => toast('Link copiato', 'ok')); };
    }

    function createRoom() {
      const m = modal({
        title: 'Crea una stanza multigiocatore',
        body: `<p class="muted" style="margin-top:0">Gli altri giocatori potranno entrare dal loro smartphone con un codice o un QR code. Tu sarai il <b>master</b>: gestisci turni, notifiche e regole (quelle predefinite sono impostate nel CMS).</p>
          <div class="field"><label class="f">Il tuo nome</label><input class="input" id="hostName" value="${esc(store.get('gdt.name') || 'Master')}" maxlength="40"></div>`,
        footer: '<button class="btn" data-close>Annulla</button><button class="btn primary" id="goRoom">Crea stanza</button>',
      });
      m.el.querySelector('#goRoom').onclick = async () => {
        try {
          const name = m.el.querySelector('#hostName').value;
          const r = await api(`/api/games/${game.id}/rooms`, { method: 'POST', body: { hostName: name } });
          store.set('gdt.name', name);
          rememberRoom(r.tableId, r.token, r.code, game.name);
          m.close();
          location.hash = `#/r/${r.tableId}`;
          setTimeout(() => toast('Stanza creata: premi “Invita giocatori” per mostrare il QR code', 'ok', 5000), 400);
        } catch (e) { toast(e.message, 'err'); }
      };
    }

    async function newLocalGame() {
      const msg = hasPlay() ? 'Iniziare una nuova partita? Questa resta salvata: la ritrovi nella home, in «Partite in corso».' : 'Iniziare una nuova partita? Mazzi, dadi, squadre, punteggi e cronologia ripartono da zero.';
      if (!(await confirmBox(msg, 'Nuova partita', false))) return;
      saveNow();
      if (!hasPlay()) { ending = true; api(`/api/tables/${tableId}/discard`, { method: 'POST' }).catch(() => {}); saved.del(tableId); }
      const r = await api(`/api/games/${game.id}/local`, { method: 'POST', body: { fresh: true } });
      store.set(`gdt.local.${game.id}`, r.tableId);
      saved.add(r.tableId);
      router();
    }

    // ---- Turno ----
    function renderTurn() {
      if (!st.rules.turns || !st.turn.order.length) { $('turnbar').innerHTML = ''; return; }
      const cur = st.turn.current;
      const mine = isRoom() && cur && cur.kind === 'team' && cur.id === me().teamId;
      const canPass = !isRoom() || me().isHost || mine;
      const asOptions = !isRoom() ? `<select class="input sm" id="actingAs" title="A nome di chi vengono registrate le azioni">
          <option value="">Azioni: di turno (${esc(cur.name)})</option>
          ${[...st.teams, ...st.players].map((x) => `<option value="${esc(x.name)}" ${actingAs === x.name ? 'selected' : ''}>Azioni: ${esc(x.name)}</option>`).join('')}
          <option value="Tavolo" ${actingAs === 'Tavolo' ? 'selected' : ''}>Azioni: Tavolo</option>
        </select>` : '';
      $('turnbar').innerHTML = `<div class="turnbar ${mine ? 'mine' : ''}">
        <span class="lbl">Round ${st.turn.round}</span>
        <span>Tocca a</span><span class="who">${esc(cur.name)}</span>
        ${mine ? `<span class="tag yellow">${icon('bell')} È il tuo turno!</span>` : ''}
        <span class="grow"></span>
        ${asOptions}
        ${!isRoom() || me().isHost ? `<button class="btn sm icon" data-turn="prevTurn" title="Turno precedente" aria-label="Turno precedente">${icon('chevronLeft')}</button>` : ''}
        ${canPass ? `<button class="btn sm ${mine ? '' : 'primary'}" data-turn="nextTurn">${mine ? 'Fine turno' : 'Turno successivo'} ${icon('skip')}</button>` : ''}
      </div>`;
      const sel = $('actingAs');
      if (sel) sel.onchange = () => { actingAs = sel.value; };
    }
    $('turnbar').addEventListener('click', (e) => { const b = e.target.closest('[data-turn]'); if (b) act({ type: b.dataset.turn }); });

    // ---- Mazzi ----
    function cardImg(cardId, extra = '') {
      const c = cards[cardId];
      if (c && !c.image) return `<div class="card-img word-face" ${extra}><span>${esc(c.name)}</span></div>`;
      return c ? `<img class="card-img" src="${esc(c.image)}" alt="${esc(c.name)}" loading="lazy" ${extra}>` : '<div class="card-img empty-slot"></div>';
    }
    function backImg(deckId, extra = '') {
      const d = deckDefs[deckId];
      return d && d.back ? `<img class="card-img" src="${esc(d.back)}" alt="Retro" ${extra}>` : `<div class="card-img card-back-default" ${extra}></div>`;
    }
    // Mazzi di gioco composti al tavolo: definizione «virtuale» costruita dalla vista.
    // Il retro è quello comune ai mazzi d'origine (se diversi, quello neutro: non si
    // deve capire da dove viene la prossima carta).
    function syncCustomDefs() {
      for (const id of Object.keys(deckDefs)) if (deckDefs[id].custom && !Object.values(st.decks).some((s) => s.deckId === id)) delete deckDefs[id];
      for (const s of Object.values(st.decks)) {
        if (!s.custom) continue;
        const src = s.custom.parts.map((p) => deckDefs[p.deckId]).filter(Boolean);
        const backs = [...new Set(src.map((d) => d.back || ''))];
        const first = src[0] || {};
        deckDefs[s.deckId] = {
          id: s.deckId, custom: true, name: s.custom.name, total: s.custom.size,
          back: backs.length === 1 ? backs[0] : '', faceUp: src.length > 0 && src.every((d) => d.faceUp), ratio: first.ratio, ar: first.ar || deckAr(first.id),
          description: `Mazzo di gioco: ${s.custom.parts.map((p) => `${p.count} da “${(deckDefs[p.deckId] || {}).name || '?'}”`).join(', ')}`,
          cards: [],
        };
      }
    }
    const canBuildDeck = () => !isRoom() || me().isHost;
    function buildDeckDialog() {
      const src = visibleDeckKeys().filter((k) => !st.decks[k].custom && st.decks[k].usable);
      if (!src.length) return toast('Non ci sono mazzi da cui pescare', 'err');
      const m = modal({
        title: 'Crea mazzo di gioco',
        body: `<p class="muted small" style="margin-top:0">Scegli quante carte pescare <b>coperte</b> da ogni mazzo: formeranno un nuovo mazzo, mescolato, con cui giocare. Le carte escono dai mazzi d'origine e ci tornano quando sciogli il mazzo di gioco.</p>
          <div class="field"><label class="f">Nome del mazzo</label><input class="input" data-name maxlength="40" value="Mazzo di gioco"></div>
          <div class="bd-list">${src.map((k) => { const s = st.decks[k]; const d = deckDefs[s.deckId]; return `<div class="bd-row" data-k="${esc(k)}">
            <div class="bd-thumb" style="--ar:${deckAr(s.deckId)}">${backImg(s.deckId)}</div>
            <div class="grow"><b>${esc(d.name)}</b>${s.ownerName ? ` <span class="tag navy">${esc(s.ownerName)}</span>` : ''}<div class="muted small">${s.drawCount} carte nel mazzo</div></div>
            <div class="bd-step"><button class="btn icon sm" data-d="-1" aria-label="Meno">−</button><input class="input sm" type="number" min="0" max="${s.drawCount}" value="0" inputmode="numeric"><button class="btn icon sm" data-d="1" aria-label="Più">+</button></div>
          </div>`; }).join('')}</div>
          <div class="row" style="gap:6px;margin-top:.6rem;align-items:center"><span class="muted small">Stesso numero da tutti:</span><input class="input sm" type="number" min="0" value="5" style="width:64px" data-all><button class="btn sm" data-setall>Applica</button><span class="grow"></span><b data-tot>0 carte</b></div>`,
        footer: '<button class="btn" data-close>Annulla</button><button class="btn primary" data-ok>Crea e mescola</button>',
      });
      const rows = [...m.el.querySelectorAll('.bd-row')];
      const clamp = (inp) => { const max = +inp.max; inp.value = Math.max(0, Math.min(max, parseInt(inp.value, 10) || 0)); };
      const total = () => { const n = rows.reduce((a, r) => a + (parseInt(r.querySelector('input').value, 10) || 0), 0); m.el.querySelector('[data-tot]').textContent = `${n} ${n === 1 ? 'carta' : 'carte'}`; return n; };
      m.el.addEventListener('click', (e) => {
        const b = e.target.closest('[data-d]');
        if (b) { const inp = b.parentNode.querySelector('input'); inp.value = (parseInt(inp.value, 10) || 0) + +b.dataset.d; clamp(inp); total(); }
        if (e.target.closest('[data-setall]')) { for (const r of rows) { const inp = r.querySelector('input'); inp.value = m.el.querySelector('[data-all]').value; clamp(inp); } total(); }
      });
      m.el.addEventListener('input', (e) => { if (e.target.closest('.bd-row')) total(); });
      m.el.addEventListener('change', (e) => { const inp = e.target.closest('.bd-row input'); if (inp) { clamp(inp); total(); } });
      m.el.querySelector('[data-ok]').addEventListener('click', async () => {
        rows.forEach((r) => clamp(r.querySelector('input')));
        if (!total()) return toast('Scegli quante carte pescare da almeno un mazzo', 'err');
        const sources = rows.map((r) => ({ deck: r.dataset.k, count: parseInt(r.querySelector('input').value, 10) || 0 })).filter((x) => x.count);
        const res = await act({ type: 'buildDeck', name: m.el.querySelector('[data-name]').value, sources });
        if (res) { m.close(); toast('Mazzo di gioco pronto e mescolato', 'ok', 2000); if (stage) stage.showDeck(res.deck); }
      });
    }
    async function dissolveDeck(key) {
      const s = st.decks[key];
      if (!s || !s.custom) return;
      if (await confirmBox(`Sciogliere “${s.custom.name}”? Tutte le sue carte (anche quelle pescate e scartate) tornano nei mazzi d'origine, che vengono rimescolati.`, 'Sciogli')) act({ type: 'dissolveDeck', deck: key });
    }
    $('buildDeckBtn').onclick = buildDeckDialog;

    // Lato visibile di una carta pescata: fronte, oppure retro se è stata girata.
    function drawnImg(c, deckId, extra = '') {
      if (!c.flipped) return cardImg(c.cardId, extra);
      const x = cards[c.cardId];
      return x && x.backImage ? `<img class="card-img" src="${esc(x.backImage)}" alt="Retro di ${esc(x.name)}" ${extra}>` : backImg(deckId, extra);
    }
    const canFlip = (c, deckId) => !!(deckDefs[deckId] || {}).faceUp || !!(cards[c.cardId] && cards[c.cardId].backImage);
    function drawnSlide(c, deckId) {
      const x = cards[c.cardId];
      const b = x.backImage || (deckDefs[deckId] || {}).back;
      return c.flipped && b ? { src: b, caption: `${x.name} (retro) — pescata da ${c.by} alle ${fmtTime(c.at)}` } : { src: x.image, text: x.name, caption: `${x.name} — pescata da ${c.by} alle ${fmtTime(c.at)}` };
    }
    async function flipDrawn(key, c) {
      if (!c.flipped && !(await confirmBox('Girare la carta per vederne il retro?', 'Gira', false))) return;
      act({ type: 'flipCard', deck: key, uid: c.uid, flipped: !c.flipped });
    }

    function visibleDeckKeys() {
      const keys = Object.keys(st.decks).filter((k) => deckDefs[st.decks[k].deckId]);
      const visible = keys.filter((k) => !isRoom() || me().isHost || st.decks[k].usable || st.decks[k].drawn.length || st.decks[k].scope === 'team');
      return visible.sort((a, b) => {
        const A = st.decks[a]; const B = st.decks[b];
        return (B.owner === me().teamId) - (A.owner === me().teamId) || game.decks.findIndex((d) => d.id === A.deckId) - game.decks.findIndex((d) => d.id === B.deckId);
      });
    }
    function renderDecks() {
      const visible = visibleDeckKeys();
      $('decksPanel').hidden = !visible.length && !game.decks.length;
      $('buildDeckBtn').hidden = !canBuildDeck() || !visible.some((k) => !st.decks[k].custom && st.decks[k].usable);
      if (!visible.length) { $('decks').innerHTML = `<div class="empty"><span class="big">${icon('cards')}</span>Nessun mazzo per questo gioco.</div>`; return; }
      $('decks').innerHTML = visible.map((k) => {
        const s = st.decks[k];
        const d = deckDefs[s.deckId];
        const can = s.usable;
        const top = s.discard[s.discard.length - 1];
        const tags = [];
        if (s.custom) tags.push(`<span class="tag green">${icon('shuffle')} Mazzo di gioco</span>`);
        if (s.ownerName) tags.push(`<span class="tag navy">${icon('users')} ${esc(s.ownerName)}</span>`);
        if (isRoom() && s.scope === 'host') tags.push(`<span class="tag yellow">${icon('crown')} Solo master</span>`);
        if (isRoom() && s.visibility === 'owner') tags.push(`<span class="tag orange">${icon('eyeOff')} Pescate private</span>`);
        if (!can) tags.push(`<span class="tag red">${icon('ban')} Non puoi usarlo</span>`);
        return `<div class="deck ratio-${esc(d.ratio || 'portrait')}" style="--ar:${deckAr(s.deckId)}" data-deck="${esc(k)}">
          <div class="deck-top">
            <div class="pile ${s.drawCount > 1 ? 'stacked' : ''}">
              ${s.drawCount ? backImg(s.deckId, can ? 'data-a="draw1" title="Pesca una carta"' : '') : '<div class="card-img empty-slot"></div>'}
              <span class="cnt">${s.drawCount}</span><div class="lbl">Mazzo</div>
            </div>
            <div class="pile">
              ${top ? cardImg(top, 'data-a="viewDiscard" title="Vedi gli scarti"') : '<div class="card-img empty-slot"></div>'}
              ${s.discard.length ? `<span class="cnt alt">${s.discard.length}</span>` : ''}<div class="lbl">Scarti</div>
            </div>
            <div class="deck-ctrl">
              <h3>${esc(d.name)} ${tags.join(' ')}</h3>
              ${d.description ? `<div class="muted small">${esc(d.description)}</div>` : ''}
              <div class="stat">${d.custom ? d.total : d.cards.length} carte in totale · ${s.drawCount} nel mazzo · ${s.drawn.length} pescate · ${s.discard.length} scartate</div>
              ${can ? `<div class="btns">
                <button class="btn primary" data-a="draw1">${icon('cards')} Pesca 1</button>
                <span class="row nowrap" style="gap:4px"><input class="input sm" type="number" min="1" max="100" value="3" style="width:60px" data-n><button class="btn" data-a="drawN">Pesca</button></span>
                <button class="btn" data-a="shuffle" title="Mescola le carte rimaste nel mazzo">${icon('shuffle')} Mescola</button>
                <button class="btn" data-a="reshuffleDiscard" ${s.discard.length ? '' : 'disabled'} title="Rimetti gli scarti nel mazzo e mescola">${icon('recycle')} Rimescola scarti</button>
                <button class="btn danger" data-a="resetDeck" title="Tutte le carte tornano nel mazzo, mescolate">${icon('reset')} Ricomincia</button>
                ${s.custom && canBuildDeck() ? `<button class="btn" data-a="dissolve" title="Le carte tornano nei mazzi d'origine">${icon('recycle')} Sciogli</button>` : ''}
              </div>` : ''}
            </div>
          </div>
          ${s.drawn.length ? `<div class="drawn">
            <div class="drawn-h">Carte pescate (${s.drawn.length})<span class="grow"></span>${can && s.drawn.some((x) => !x.hidden) ? `<button class="btn sm" data-a="discardAll">${icon('trash')} Scarta tutte</button>` : ''}</div>
            <div class="drawn-list">${s.drawn.map((c) => `<div class="drawn-card">
              ${c.hidden ? backImg(s.deckId) : drawnImg(c, s.deckId, `data-zoom="${esc(c.uid)}"`)}
              <div class="who" title="${esc(c.by)} · ${fmtTime(c.at)}">${esc(c.by)} · ${fmtTime(c.at).slice(0, 5)}</div>
              ${can && !c.hidden ? `<div class="acts"><button class="btn" data-a="discard" data-uid="${esc(c.uid)}" title="Scarta">Scarta</button>${canFlip(c, s.deckId) ? `<button class="btn" data-a="flip" data-uid="${esc(c.uid)}" title="${c.flipped ? 'Rigira sul fronte' : 'Gira sul retro'}">${c.flipped ? 'Rigira' : 'Gira'}</button>` : ''}<button class="btn" data-a="returnTop" data-uid="${esc(c.uid)}" title="Rimetti in cima al mazzo" aria-label="Rimetti in cima al mazzo">${icon('toTop')}</button></div>` : ''}
            </div>`).join('')}</div>
          </div>` : ''}
        </div>`;
      }).join('');
    }
    $('decks').addEventListener('click', async (e) => {
      const el = e.target.closest('[data-a], [data-zoom]');
      if (!el) return;
      const deckEl = el.closest('[data-deck]');
      const key = deckEl.dataset.deck;
      const s = st.decks[key];
      if (el.dataset.zoom) {
        const vis = s.drawn.filter((x) => !x.hidden);
        lightbox(vis.map((x) => drawnSlide(x, s.deckId)), vis.findIndex((x) => x.uid === el.dataset.zoom));
        return;
      }
      const a = el.dataset.a;
      if (a === 'viewDiscard') {
        const list = s.discard.slice().reverse();
        lightbox(list.map((id, i) => ({ src: cards[id].image, text: cards[id].name, caption: `${cards[id].name} — scarto ${i === 0 ? 'più recente' : `n. ${list.length - i}`}` })));
        return;
      }
      if (a === 'draw1') return act({ type: 'draw', deck: key, count: 1 });
      if (a === 'drawN') return act({ type: 'draw', deck: key, count: parseInt(deckEl.querySelector('[data-n]').value, 10) || 1 });
      if (a === 'shuffle') { await act({ type: 'shuffle', deck: key }); toast('Mazzo mescolato', 'ok', 1500); return; }
      if (a === 'reshuffleDiscard') return act({ type: 'reshuffleDiscard', deck: key });
      if (a === 'resetDeck') { if (await confirmBox('Ricominciare il mazzo da capo? Tutte le carte (pescate e scartate) tornano nel mazzo e vengono mescolate.', 'Ricomincia')) act({ type: 'resetDeck', deck: key }); return; }
      if (a === 'discard') return act({ type: 'discard', deck: key, uid: el.dataset.uid });
      if (a === 'discardAll') return act({ type: 'discard', deck: key, all: true });
      if (a === 'dissolve') return dissolveDeck(key);
      if (a === 'flip') { const c = s.drawn.find((x) => x.uid === el.dataset.uid); if (c) flipDrawn(key, c); return; }
      if (a === 'returnTop') return act({ type: 'returnToDeck', deck: key, uid: el.dataset.uid, position: 'top' });
    });

    // ---- Dadi ----
    function faceHtml(die, faceId) {
      const f = die.faces.find((x) => x.id === faceId);
      if (!f) return '<span style="opacity:.3">?</span>';
      return f.image ? `<img src="${esc(f.image)}" alt="${esc(f.label)}">` : esc(f.label);
    }
    function usableDice() {
      return game.dice.filter((d) => !isRoom() || me().isHost || (st.rules.dice[d.id] || {}).enabled);
    }
    function renderDice() {
      const list = usableDice();
      $('dicePanel').hidden = !list.length;
      const canRoll = !isRoom() || me().isHost || st.rules.playersCanRoll;
      $('rollAll').hidden = list.length < 2 || !canRoll;
      $('dice').innerHTML = `<div class="dice-grid">${list.map((d) => {
        const r = st.dice[d.id];
        const f = r && d.faces.find((x) => x.id === r.faceId);
        return `<div class="die" data-die="${esc(d.id)}">
          <h4>${esc(d.name)} <span class="muted small">(${d.faces.length} facce)</span></h4>
          <div class="die-face ${rolling.has(d.id) ? 'rolling' : ''}" style="${d.color ? `border-color:${esc(d.color)};box-shadow:0 3px 0 ${esc(d.color)}` : ''}">${r ? faceHtml(d, r.faceId) : '<span style="opacity:.3">?</span>'}</div>
          <div class="res">${f ? esc(f.label) : '&nbsp;'}</div>
          <div class="by">${r ? `${esc(r.by)} · ${fmtTime(r.at)}` : ''}</div>
          ${canRoll ? `<button class="btn primary sm" data-roll="${esc(d.id)}" style="margin-top:.4rem">${icon('dice')} Lancia</button>` : ''}
        </div>`;
      }).join('')}</div>`;
    }
    async function roll(ids) {
      ids.forEach((id) => rolling.add(id));
      renderDice();
      const timers = ids.map((id) => {
        const die = diceDefs[id];
        const el = $('dice').querySelector(`[data-die="${CSS.escape(id)}"] .die-face`);
        return setInterval(() => { if (el && die.faces.length) el.innerHTML = faceHtml(die, die.faces[Math.floor(Math.random() * die.faces.length)].id); }, 90);
      });
      const [res] = await Promise.all([act({ type: 'roll', dice: ids }), new Promise((r) => setTimeout(r, 750))]);
      timers.forEach(clearInterval);
      ids.forEach((id) => rolling.delete(id));
      renderDice();
      if (res && res.results && navigator.vibrate) navigator.vibrate(40);
    }
    $('dice').addEventListener('click', (e) => { const b = e.target.closest('[data-roll]'); if (b) roll([b.dataset.roll]); });
    $('rollAll').onclick = () => roll(usableDice().map((d) => d.id));

    // ---- Punteggi ----
    function canScore(kind, item) {
      if (!isRoom() || me().isHost) return true;
      if (!st.rules.playersCanEditScore) return false;
      return kind === 'team' ? item.id === me().teamId : item.teamId === me().teamId;
    }
    function scoreRow(kind, item, rank) {
      const cur = st.turn.current;
      const isCur = st.rules.turns && cur && cur.id === item.id;
      const members = kind === 'team' ? st.players.filter((p) => p.teamId === item.id) : [];
      const edit = canScore(kind, item);
      const manage = !isRoom() || me().isHost || st.rules.playersCanManageTeams;
      return `<div class="score-row ${kind === 'player' && item.teamId ? 'player' : ''} ${isCur ? 'current' : ''}" data-kind="${kind}" data-id="${esc(item.id)}">
        ${rank ? `<span class="rank">${rank}</span>` : ''}
        <div class="hex ${kind === 'player' && item.teamId ? 'sm' : ''}" style="--c:${esc(item.color || colorFor(item.name))}">${esc(item.score)}</div>
        <div class="grow">
          <div class="name">${esc(item.name)} ${isCur ? `<span class="tag orange">${icon('skip')} di turno</span>` : ''}</div>
          ${members.length ? `<div class="players">${members.map((p) => esc(p.name)).join(', ')}</div>` : ''}
        </div>
        ${edit ? `<div class="score-ctrl">
          <button class="btn" data-s="-5">−5</button><button class="btn" data-s="-1">−1</button>
          <input class="input sm" type="number" value="${esc(item.score)}" data-set title="Scrivi il punteggio e premi Invio">
          <button class="btn" data-s="1">+1</button><button class="btn" data-s="5">+5</button>
          ${manage ? `<button class="btn ghost icon" data-edit title="Modifica" aria-label="Modifica">${icon('pencil')}</button>` : ''}
        </div>` : ''}
      </div>`;
    }
    function renderScores() {
      if (isRoom() && !me().isHost && !st.rules.showScores) {
        $('scores').innerHTML = `<div class="empty"><span class="big">${icon('eyeOff')}</span>Il master ha nascosto i punteggi.</div>`;
        $('podium').innerHTML = '';
        return;
      }
      const teams = st.teams;
      const loose = st.players.filter((p) => !p.teamId || !teams.some((t) => t.id === p.teamId));
      if (!teams.length && !st.players.length) {
        $('scores').innerHTML = `<div class="empty"><span class="big">${icon('trophy')}</span>Aggiungi squadre o giocatori qui sotto per tenere il punteggio e gestire i turni.</div>`;
      } else {
        $('scores').innerHTML = teams.map((t) => `<div class="team-block">${scoreRow('team', t)}${st.players.filter((p) => p.teamId === t.id).map((p) => scoreRow('player', p)).join('')}</div>`).join('')
          + loose.map((p) => scoreRow('player', p)).join('');
      }
      const ranked = (teams.length ? teams : st.players).slice().sort((a, b) => b.score - a.score);
      $('podium').innerHTML = ranked.length > 1 ? `<div class="panel-b row" style="border-bottom:1px solid var(--line-2);gap:6px">
        <span class="kicker">Classifica</span>
        ${ranked.map((x, i) => `<span class="tag ${i === 0 ? 'orange' : ''}">${i < 3 ? icon('medal') : ''}<span class="mono">${i + 1}°</span> ${esc(x.name)} · <b>${esc(x.score)}</b></span>`).join('')}</div>` : '';
      const manage = !isRoom() || me().isHost || st.rules.playersCanManageTeams;
      const canAddPlayer = manage || (isRoom() && me().teamId);
      $('scoreForms').hidden = !canAddPlayer;
      if (!$('scoreForms').dataset.built || $('scoreForms').dataset.teams !== teams.map((t) => t.id + t.name).join()) {
        $('scoreForms').dataset.built = '1';
        $('scoreForms').dataset.teams = teams.map((t) => t.id + t.name).join();
        $('scoreForms').innerHTML = `<div class="row" style="align-items:center;margin-bottom:.6rem">
          <button class="btn primary" id="pickPl" type="button">${icon('users')} Aggiungi giocatori</button>
          <span class="small muted grow">Scegli dalla lista dei giocatori dell'app o creane di nuovi: i punteggi finiranno nelle loro schede.</span></div>
          <div class="row" style="align-items:flex-start">
          ${manage ? `<form class="ask grow" id="addTeam" style="min-width:220px"><input class="input" name="name" placeholder="Nuova squadra" maxlength="40"><button class="btn navy">${icon('plus')} Squadra</button></form>` : ''}
          <form class="ask grow" id="addPlayer" style="min-width:300px">
            <input class="input" name="name" placeholder="Nuovo giocatore" maxlength="40" list="gdtPlayerNames" autocomplete="off">
            ${teams.length ? `<select class="input" name="teamId" style="max-width:150px">${manage ? '<option value="">Senza squadra</option>' : ''}${teams.filter((t) => manage || t.id === me().teamId).map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('')}</select>` : ''}
            <button class="btn navy">${icon('plus')} Giocatore</button></form>
        </div>`;
        const at = $('addTeam');
        if (at) at.onsubmit = async (e) => { e.preventDefault(); if (await act({ type: 'addTeam', name: at.name.value })) at.name.value = ''; };
        const ap = $('addPlayer');
        // Un nome scritto a mano diventa un giocatore dell'app (o si collega a quello con lo stesso nome)
        ap.onsubmit = async (e) => { e.preventDefault(); if (await act({ type: 'addPlayer', name: ap.name.value, teamId: ap.teamId ? ap.teamId.value : (me().teamId || null) })) { ap.name.value = ''; window.GDTPlayers.all(true); } };
        window.GDTPlayers.all();
        $('pickPl').onclick = async () => {
          const myTeams = teams.filter((t) => manage || t.id === me().teamId);
          const r = await window.GDTPlayers.pick({
            title: 'Aggiungi giocatori alla partita',
            exclude: st.players.map((x) => x.profileId),
            teams: myTeams.length ? myTeams : null,
            teamId: ap.teamId ? ap.teamId.value : (me().teamId || ''),
            allowNoTeam: manage,
          });
          if (!r) return;
          for (const p of r.players) await act({ type: 'addPlayer', profileId: p.profileId, name: p.name, teamId: r.teamId || (manage ? null : me().teamId) || null });
        };
      }
      $('scoreActions').innerHTML = !isRoom() ? `<button class="btn sm danger" id="zeroScores">${icon('reset')} Azzera punteggi</button>` : '';
      if ($('zeroScores')) $('zeroScores').onclick = async () => {
        if (!(await confirmBox('Azzerare tutti i punteggi?', 'Azzera'))) return;
        for (const t of st.teams) if (t.score) await act({ type: 'score', target: 'team', id: t.id, set: 0 });
        for (const p of st.players) if (p.score) await act({ type: 'score', target: 'player', id: p.id, set: 0 });
      };
    }
    $('scores').addEventListener('click', (e) => {
      const row = e.target.closest('[data-kind]');
      if (!row) return;
      const kind = row.dataset.kind;
      const b = e.target.closest('[data-s]');
      if (b) return act({ type: 'score', target: kind, id: row.dataset.id, delta: Number(b.dataset.s) });
      if (e.target.closest('[data-edit]')) editEntity(kind, row.dataset.id);
    });
    $('scores').addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || !e.target.matches('[data-set]')) return;
      const row = e.target.closest('[data-kind]');
      act({ type: 'score', target: row.dataset.kind, id: row.dataset.id, set: e.target.value });
    });
    $('scores').addEventListener('change', (e) => {
      if (!e.target.matches('[data-set]')) return;
      const row = e.target.closest('[data-kind]');
      const item = (row.dataset.kind === 'team' ? st.teams : st.players).find((x) => x.id === row.dataset.id);
      if (item && String(item.score) !== e.target.value) act({ type: 'score', target: row.dataset.kind, id: row.dataset.id, set: e.target.value });
    });
    function editEntity(kind, id) {
      const item = (kind === 'team' ? st.teams : st.players).find((x) => x.id === id);
      if (!item) return;
      const m = modal({
        title: kind === 'team' ? 'Modifica squadra' : 'Modifica giocatore',
        body: `<div class="field"><label class="f">Nome</label><input class="input" id="eName" value="${esc(item.name)}" maxlength="40"></div>
          <div class="field"><label class="f">Colore</label><input type="color" id="eColor" value="${esc(item.color && item.color.startsWith('#') ? item.color : '#3f3a6e')}"></div>
          ${kind === 'player' && st.teams.length ? `<div class="field"><label class="f">Squadra</label><select class="input" id="eTeam"><option value="">Senza squadra</option>${st.teams.map((t) => `<option value="${esc(t.id)}" ${t.id === item.teamId ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></div>` : ''}`,
        footer: '<button class="btn danger" id="eDel">Elimina</button><span class="grow"></span><button class="btn" data-close>Annulla</button><button class="btn primary" id="eSave">Salva</button>',
      });
      m.el.querySelector('#eSave').onclick = async () => {
        const a = { type: kind === 'team' ? 'updateTeam' : 'updatePlayer', id, name: m.el.querySelector('#eName').value, color: m.el.querySelector('#eColor').value };
        const t = m.el.querySelector('#eTeam');
        if (t) a.teamId = t.value;
        if (await act(a)) m.close();
      };
      m.el.querySelector('#eDel').onclick = async () => {
        m.close();
        if (await confirmBox(`Eliminare “${item.name}”?`, 'Elimina')) act({ type: kind === 'team' ? 'removeTeam' : 'removePlayer', id });
      };
    }

    // ---- Cronologia ----
    const ICONS = { draw: 'cards', discard: 'trash', return: 'toTop', shuffle: 'shuffle', reset: 'reset', roll: 'dice', score: 'trophy', team: 'users', player: 'user', edit: 'pencil', turn: 'skip', notify: 'megaphone', chat: 'message', join: 'door', note: 'note', system: 'info' };
    const FILTERS = [['all', 'Tutto'], ['cards', 'Carte'], ['dice', 'Dadi'], ['score', 'Punteggi'], ['msg', 'Turni e messaggi']];
    const inFilter = (e) => histFilter === 'all'
      || (histFilter === 'cards' && ['draw', 'discard', 'return', 'shuffle', 'reset'].includes(e.type))
      || (histFilter === 'dice' && e.type === 'roll')
      || (histFilter === 'score' && ['score', 'team', 'player', 'edit'].includes(e.type))
      || (histFilter === 'msg' && ['turn', 'notify', 'chat', 'join', 'note', 'system'].includes(e.type));
    function histItem(e, isNew, withDay) {
      const thumbs = e.cards && e.cards.length ? `<div class="thumbs">${e.cards.map((c, i) => `${cards[c] && cards[c].image ? `<img src="${esc(cards[c].image)}" alt="${esc(cards[c].name)}" title="${i + 1}ª: ${esc(cards[c].name)}" data-hcards="${e.id}" data-i="${i}" loading="lazy">` : ''}`).join('')}</div>` : '';
      const dice = e.results ? `<div class="thumbs">${e.results.map((r) => { const d = diceDefs[r.dieId]; const f = d && d.faces.find((x) => x.id === r.faceId); return f && f.image ? `<img src="${esc(f.image)}" alt="${esc(f.label)}" style="aspect-ratio:1">` : ''; }).join('')}</div>` : '';
      return `<li class="${isNew ? 'new' : ''}"><span class="ic ${esc(e.type)}">${icon(ICONS[e.type] || 'dot')}</span>
        <div class="tx">${e.important ? `<b>${icon('megaphone')} ` : ''}${esc(e.text)}${e.important ? '</b>' : ''}${thumbs}${dice}</div>
        <span class="tm" title="${fmtTime(e.at, true)}">${withDay ? fmtTime(e.at, true).slice(0, 5) + ' ' : ''}${fmtTime(e.at)}</span></li>`;
    }
    function renderHistory(newIds = new Set()) {
      // Pannello laterale: ultime 30 azioni
      const recent = st.history.slice(-30).reverse();
      $('historySide').innerHTML = recent.length ? `<ul class="hist">${recent.map((e) => histItem(e, newIds.has(e.id))).join('')}</ul>` : `<div class="empty"><span class="big">${icon('history')}</span>Nessuna azione</div>`;
      if (tab !== 'history') return;
      $('histFilters').innerHTML = `<div class="hist-filter">${FILTERS.map(([k, l]) => `<button class="chip ${histFilter === k ? 'on' : ''}" data-hf="${k}">${l}</button>`).join('')}
        <input class="input sm" id="histSearch" placeholder="Cerca nella cronologia…" value="${esc(histQuery)}" style="max-width:220px;margin-left:auto"></div>`;
      const q = histQuery.toLowerCase();
      const list = st.history.filter((e) => inFilter(e) && (!q || e.text.toLowerCase().includes(q))).reverse();
      let day = '';
      let html = '';
      for (const e of list) {
        const d = fmtDay(e.at);
        if (d !== day) { day = d; html += `<li class="day">${esc(d)}</li>`; }
        html += histItem(e, newIds.has(e.id));
      }
      $('historyMain').innerHTML = list.length ? `<ul class="hist">${html}</ul>` : `<div class="empty"><span class="big">${icon('search')}</span>Nessuna azione corrisponde ai filtri.</div>`;
      const hs = $('histSearch');
      hs.oninput = () => { histQuery = hs.value; const pos = hs.selectionStart; renderHistory(); const n = $('histSearch'); n.focus(); n.setSelectionRange(pos, pos); };
    }
    root.addEventListener('click', (e) => {
      const f = e.target.closest('[data-hf]');
      if (f) { histFilter = f.dataset.hf; renderHistory(); return; }
      const img = e.target.closest('[data-hcards]');
      if (img) {
        const entry = st.history.find((x) => String(x.id) === img.dataset.hcards);
        if (entry) lightbox(entry.cards.filter((c) => cards[c]).map((c, i) => ({ src: cards[c].image, text: cards[c].name, caption: `${i + 1}ª carta: ${cards[c].name} — ${entry.actor}, ${fmtTime(entry.at, true)}` })), Number(img.dataset.i));
      }
    });
    $('noteBtn').onclick = () => {
      const m = modal({ title: 'Aggiungi una nota alla cronologia', body: '<input class="input" id="noteText" maxlength="300" placeholder="Es. Fine primo capitolo">', footer: '<button class="btn" data-close>Annulla</button><button class="btn primary" id="noteOk">Aggiungi</button>' });
      const go = async () => { if (await act({ type: 'note', text: m.el.querySelector('#noteText').value })) m.close(); };
      m.el.querySelector('#noteOk').onclick = go;
      m.el.querySelector('#noteText').onkeydown = (e) => { if (e.key === 'Enter') go(); };
    };

    // ---- Stanza: messaggi, partecipanti, master ----
    function renderRoom() {
      if (!isRoom()) return;
      const msgs = st.history.filter((e) => ['chat', 'notify', 'turn', 'join'].includes(e.type)).slice(-80).reverse();
      $('chatList').innerHTML = msgs.map((e) => histItem(e)).join('') || '<li class="muted small">Nessun messaggio</li>';
      $('chatForm').hidden = !me().isHost && !st.rules.chat;
      $('notifyForm').hidden = !me().isHost;
      $('hostPanel').hidden = !me().isHost;
      const tgt = $('notifyTarget');
      const v = tgt.value;
      tgt.innerHTML = '<option value="">A tutti</option>' + st.teams.map((t) => `<option value="${esc(t.id)}">Solo ${esc(t.name)}</option>`).join('');
      tgt.value = v;
      $('participants').innerHTML = st.participants.map((p) => {
        const team = st.teams.find((t) => t.id === p.teamId);
        return `<div class="score-row"><div class="hex sm" style="--c:${esc(team ? team.color : 'var(--navy-2)')}">${esc(initials(p.name))}</div>
          <div class="grow"><div class="name">${esc(p.name)} ${p.isHost ? `<span class="tag yellow">${icon('crown')} Master</span>` : ''} ${p.id === me().id ? '<span class="tag">Tu</span>' : ''}</div>
          <div class="players">${team ? `Squadra ${esc(team.name)}` : p.isHost ? 'Gestisce la partita' : 'Spettatore'} · entrato alle ${fmtTime(p.joinedAt).slice(0, 5)}</div></div></div>`;
      }).join('');
    }
    $('chatForm').onsubmit = async (e) => { e.preventDefault(); const i = $('chatInput'); if (i.value.trim() && await act({ type: 'chat', text: i.value })) i.value = ''; };
    $('notifyForm').onsubmit = async (e) => { e.preventDefault(); const i = $('notifyInput'); if (i.value.trim() && await act({ type: 'notify', text: i.value, teamId: $('notifyTarget').value || null })) { i.value = ''; toast('Notifica inviata', 'ok', 1500); } };
    $('resetAllBtn').onclick = async () => { if (await confirmBox('Azzerare la partita? Mazzi rimescolati, dadi e punteggi a zero, turni dall\'inizio. Squadre e cronologia restano.', 'Azzera')) act({ type: 'resetAll' }); };
    $('closeRoomBtn').onclick = async () => { if (await confirmBox('Chiudere la stanza? Nessuno potrà più fare azioni.', 'Chiudi stanza')) act({ type: 'close' }); };
    $('rulesBtn').onclick = rulesModal;

    function rulesModal() {
      const r = st.rules;
      const toggles = [
        ['playersCanRoll', 'I giocatori possono lanciare i dadi'],
        ['playersCanEditScore', 'I giocatori possono modificare il punteggio della propria squadra'],
        ['playersCanManageTeams', 'I giocatori possono creare e modificare squadre di altri'],
        ['showScores', 'I giocatori vedono i punteggi'],
        ['showManuals', 'I giocatori vedono manuali e ricerca regole'],
        ['turns', 'Gestione dei turni'],
        ['chat', 'I giocatori possono inviare messaggi'],
      ];
      const m = modal({
        title: 'Regole della stanza',
        wide: true,
        body: `<p class="muted" style="margin-top:0">Valgono solo per questa stanza. I valori predefiniti si impostano nel CMS.</p>
          ${toggles.map(([k, l]) => `<label class="check"><input type="checkbox" data-r="${k}" ${r[k] ? 'checked' : ''}> ${esc(l)}</label>`).join('')}
          ${game.decks.length ? `<h3 class="kicker" style="margin:1rem 0 .4rem">Mazzi</h3>${game.decks.map((d) => { const x = r.decks[d.id] || {}; return `<div class="row" style="padding:6px 0;border-bottom:1px solid var(--line-2)" data-rd="${esc(d.id)}">
            <label class="check grow" style="padding:0"><input type="checkbox" data-k="enabled" ${x.enabled !== false ? 'checked' : ''}> <b>${esc(d.name)}</b></label>
            <select class="input sm" data-k="scope" style="max-width:200px"><option value="shared" ${x.scope === 'shared' ? 'selected' : ''}>Condiviso da tutti</option><option value="team" ${x.scope === 'team' ? 'selected' : ''}>Un mazzo per squadra</option><option value="host" ${x.scope === 'host' ? 'selected' : ''}>Solo il master</option></select>
            <select class="input sm" data-k="visibility" style="max-width:220px"><option value="public" ${x.visibility !== 'owner' ? 'selected' : ''}>Pescate visibili a tutti</option><option value="owner" ${x.visibility === 'owner' ? 'selected' : ''}>Pescate visibili solo alla squadra</option></select>
          </div>`; }).join('')}` : ''}
          ${game.dice.length ? `<h3 class="kicker" style="margin:1rem 0 .4rem">Dadi</h3>${game.dice.map((d) => `<label class="check"><input type="checkbox" data-rx="${esc(d.id)}" ${(r.dice[d.id] || {}).enabled !== false ? 'checked' : ''}> ${esc(d.name)}</label>`).join('')}` : ''}`,
        footer: '<button class="btn" data-close>Annulla</button><button class="btn primary" id="rSave">Applica</button>',
      });
      m.el.querySelector('#rSave').onclick = async () => {
        const rules = { decks: {}, dice: {} };
        m.el.querySelectorAll('[data-r]').forEach((i) => { rules[i.dataset.r] = i.checked; });
        m.el.querySelectorAll('[data-rd]').forEach((row) => {
          rules.decks[row.dataset.rd] = { enabled: row.querySelector('[data-k=enabled]').checked, scope: row.querySelector('[data-k=scope]').value, visibility: row.querySelector('[data-k=visibility]').value };
        });
        m.el.querySelectorAll('[data-rx]').forEach((i) => { rules.dice[i.dataset.rx] = { enabled: i.checked }; });
        if (await act({ type: 'rules', rules })) { m.close(); toast('Regole aggiornate', 'ok'); }
      };
    }

    // ---- Componenti necessari per giocare ----
    // Elenco del materiale fisico (dal CMS): compare all'avvio e resta tra le Regole.
    const materials = game.materials || [];
    const matKey = `gdt.mat.${tableId}`;
    const matId = (m, i) => `${i}:${m.text}`;
    const matChecked = () => { try { return new Set(JSON.parse(store.get(matKey) || '[]')); } catch { return new Set(); } };
    function showMaterials(startup) {
      if (!materials.length) return;
      const checked = matChecked();
      const m = modal({
        title: 'Componenti necessari per giocare',
        body: `${game.materialsNote ? `<p class="mat-note">${esc(game.materialsNote)}</p>` : `<p class="mat-note">Oltre a quello che trovi nell'app, per giocare a <b>${esc(game.name)}</b> ti serve:</p>`}
          <ul class="mat-check">${materials.map((x, i) => `<li><label><input type="checkbox" data-mat="${esc(matId(x, i))}" ${checked.has(matId(x, i)) ? 'checked' : ''}><span class="box">${icon('check')}</span>
            ${x.qty ? `<span class="qty">${esc(x.qty)}</span>` : ''}<span class="txt"><b>${esc(x.text)}</b>${x.note ? `<small>${esc(x.note)}</small>` : ''}</span>${x.pnp ? `<span class="pnp-tag" title="Print & Play: già stampato e pronto">${icon('check')} PnP</span>` : ''}</label></li>`).join('')}</ul>
          <div class="mat-progress"><div class="bar"><i></i></div><span></span></div>`,
        footer: `${startup ? `<label class="check small" style="margin-right:auto"><input type="checkbox" id="matHide"> Non mostrare più all'avvio di questa partita</label>` : '<button class="btn ghost sm" id="matReset" style="margin-right:auto">Togli tutte le spunte</button>'}<button class="btn primary" data-close>${startup ? `${icon('check')} Pronti, si gioca!` : 'Chiudi'}</button>`,
        onClose: () => { const h = m.el.querySelector('#matHide'); if (h && h.checked) store.set(`gdt.mat.hide.${tableId}`, '1'); renderManuals(); },
      });
      m.el.classList.add('materials-modal');
      const upd = () => {
        const boxes = [...m.el.querySelectorAll('[data-mat]')];
        const n = boxes.filter((b) => b.checked).length;
        m.el.querySelector('.mat-progress i').style.width = `${Math.round((n / boxes.length) * 100)}%`;
        m.el.querySelector('.mat-progress span').textContent = n === boxes.length ? 'Tutto pronto!' : `${n} di ${boxes.length} pronti`;
        m.el.querySelector('.mat-progress').classList.toggle('done', n === boxes.length);
        store.set(matKey, JSON.stringify(boxes.filter((b) => b.checked).map((b) => b.dataset.mat)));
      };
      m.el.addEventListener('change', (e) => { if (e.target.dataset.mat !== undefined) upd(); });
      const rs = m.el.querySelector('#matReset');
      if (rs) rs.onclick = () => { m.el.querySelectorAll('[data-mat]').forEach((b) => { b.checked = false; }); upd(); };
      upd();
    }

    // ---- Manuali e ricerca ----
    function renderManuals() {
      $('aiBadge').innerHTML = meta.ai && meta.ai.enabled ? `<span class="tag green">${icon('sparkles')} AI + ricerca online</span>` : `<span class="tag" title="Configura ANTHROPIC_API_KEY sul server per attivare le risposte AI">${icon('search')} Ricerca per parole chiave</span>`;
      const matDone = matChecked().size;
      const matEntry = materials.length ? `<div class="manual materials-entry" data-materials>
        <div class="ic mat">${icon('checklist')}</div>
        <div class="grow"><b>Componenti necessari per giocare</b><div class="muted small mono">${materials.length} ${materials.length === 1 ? 'voce' : 'voci'}${matDone ? ` · ${Math.min(matDone, materials.length)} pronti` : ''}</div></div></div>` : '';
      $('manuals').innerHTML = game.manuals.length || materials.length ? `<div class="manual-list">${matEntry}${game.manuals.map((m) => `<div class="manual" data-manual="${esc(m.id)}">
        <div class="ic ${m.kind === 'text' ? 'txt' : m.files[0] && m.files[0].type === 'image' ? 'img' : ''}">${icon(m.kind === 'text' ? 'note' : m.files[0] && m.files[0].type === 'image' ? 'image' : 'file')}</div>
        <div class="grow"><b>${esc(m.title)}</b><div class="muted small mono">${m.kind === 'text' ? `testo · ${m.pageCount} ${m.pageCount === 1 ? 'sezione' : 'sezioni'}` : `${m.pageCount || m.files.length} pagine`} ${m.indexed ? '' : '· <span title="Testo non indicizzato: la ricerca non lo trova">non indicizzato</span>'}</div></div></div>`).join('')}</div>`
        : `<div class="empty"><span class="big">${icon('book')}</span>Nessun manuale caricato per questo gioco.</div>`;
    }
    $('manuals').addEventListener('click', (e) => {
      if (e.target.closest('[data-materials]')) { showMaterials(false); return; }
      const m = e.target.closest('[data-manual]');
      if (m) openManual(manualsById[m.dataset.manual], 0, 1);
    });
    $('askForm').onsubmit = async (e) => {
      e.preventDefault();
      const q = $('askInput').value.trim();
      if (q.length < 3) return;
      const out = $('askOut');
      out.innerHTML = `<div class="answer"><div class="small muted">${meta.ai && meta.ai.enabled ? 'Cerco nei manuali e, se serve, online…' : 'Cerco nei manuali…'}</div>${skeleton('block', 3).replace('skel-wrap', 'skel-wrap" style="padding:.2rem 0')}</div>`;
      try {
        const r = await api(`/api/games/${game.id}/ask`, { method: 'POST', body: { question: q } });
        out.innerHTML = renderAnswer(r, q);
      } catch (err) { out.innerHTML = `<div class="answer">${icon('alert')} ${esc(err.message)}</div>`; }
    };
    function linkCitations(html) {
      return html.replace(/\[([^\]]+?),\s*p(?:ag)?\.?\s*(\d+)\]/g, (all, title, page) => {
        const t = title.replace(/&[^;]+;/g, (x) => x).trim().toLowerCase();
        const m = game.manuals.find((x) => esc(x.title).toLowerCase() === t) || game.manuals.find((x) => t.includes(esc(x.title).toLowerCase()) || esc(x.title).toLowerCase().includes(t));
        return m ? `<a href="#" data-openpage="${esc(m.id)}" data-page="${page}">${all}</a>` : all;
      });
    }
    function highlight(text, q) {
      const words = q.toLowerCase().split(/\W+/).filter((w) => w.length > 3).map((w) => w.slice(0, Math.max(4, w.length - 2)));
      let h = esc(text);
      for (const w of words) h = h.replace(new RegExp(`(${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\w*)`, 'gi'), '<mark>$1</mark>');
      return h;
    }
    function renderAnswer(r, q) {
      const searchQ = encodeURIComponent(`${game.name} ${q}`);
      const srcLabel = { manual: `<span class="tag green">${icon('book')} Risposta dai manuali</span>`, web: `<span class="tag navy">${icon('globe')} Risposta trovata online</span>`, none: '<span class="tag">Nessuna fonte trovata</span>' }[r.source] || '';
      let html = '';
      if (r.answer) {
        html += `<div class="answer ${r.source === 'web' ? 'web' : r.source === 'manual' ? 'manual-src' : ''}">${srcLabel}<div class="body">${linkCitations(esc(r.answer))}</div></div>`;
      } else if (r.error) {
        html += `<div class="answer">${icon('alert')} ${esc(r.error)}. Ecco i risultati della ricerca per parole chiave.</div>`;
      }
      if (r.webResults && r.webResults.length) {
        html += `<div class="answer web"><b>Fonti online</b><div class="web-res">${r.webResults.map((w) => `<a href="${esc(w.url)}" target="_blank" rel="noopener">${icon('link')}<span>${esc(w.title || w.url)}<span class="muted small mono" style="display:block">${esc(new URL(w.url).hostname)}</span></span></a>`).join('')}</div></div>`;
      }
      if (r.hits && r.hits.length) {
        html += `<div class="answer manual-src"><b>Pagine dei manuali pertinenti</b>${r.hits.map((h) => `<div class="hit"><div class="row"><b>${esc(h.manualTitle)}</b><span class="tag mono">${h.kind === 'text' ? 'sez.' : 'pag.'} ${h.page}</span><span class="grow"></span><button class="btn sm" data-openpage="${esc(h.manualId)}" data-file="${h.fileIndex}" data-fpage="${h.filePage}">${icon('book')} ${h.kind === 'text' ? 'Apri sezione' : 'Apri pagina'}</button></div><div class="small muted" style="margin-top:4px">${highlight(h.snippet.replace(/(^|\s)#{1,3}\s/g, '$1'), q)}</div></div>`).join('')}</div>`;
      } else if (!r.answer) {
        html += '<div class="answer">Nessun risultato nei manuali caricati.</div>';
      }
      if (!r.aiEnabled || (!r.answer && !r.webResults.length)) {
        html += `<div class="answer web"><b>Cerca online</b><div class="row" style="margin-top:8px">
          <a class="btn sm" target="_blank" rel="noopener" href="https://www.google.com/search?q=${searchQ}+regole">Google</a>
          <a class="btn sm" target="_blank" rel="noopener" href="https://boardgamegeek.com/geeksearch.php?action=search&objecttype=boardgame&q=${encodeURIComponent(game.name)}">BoardGameGeek</a>
          <a class="btn sm" target="_blank" rel="noopener" href="https://www.google.com/search?q=${searchQ}+site%3Aboardgamegeek.com">Forum BGG</a></div>
          ${!r.aiEnabled ? '<div class="muted small" style="margin-top:6px">Le risposte AI con ricerca online automatica si attivano configurando una chiave API sul server.</div>' : ''}</div>`;
      }
      return html;
    }
    $('askOut').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-openpage]');
      if (!b) return;
      e.preventDefault();
      if (b.dataset.file !== undefined) return openManual(manualsById[b.dataset.openpage], Number(b.dataset.file), Number(b.dataset.fpage));
      // Citazione con numero di pagina globale: risali al file
      const id = b.dataset.openpage;
      const n = Number(b.dataset.page);
      try {
        const r = await api(`/api/manuals/${id}/pages`);
        const p = r.pages.find((x) => x.n === n);
        openManual(manualsById[id], p ? p.file : 0, p ? p.filePage : n);
      } catch { openManual(manualsById[id], 0, n); }
    });

    // ---- Notifiche e aggiornamenti ----
    function notifyNew(newEntries) {
      for (const e of newEntries) {
        if (!isRoom()) continue;
        const own = e.actor === me().name && e.type !== 'turn';
        if (e.type === 'turn' && e.turnOf && e.turnOf.kind === 'team' && e.turnOf.id === me().teamId) {
          toast(`È il tuo turno! (${e.turnOf.name})`, 'big', 6000, 'bell');
          if (navigator.vibrate) navigator.vibrate([120, 60, 120]);
          continue;
        }
        if (own || !e.notify || !['draw', 'roll', 'chat', 'notify', 'score'].includes(e.type)) continue;
        if (e.type === 'notify') { toast(e.text, 'big', 7000, 'megaphone'); if (navigator.vibrate) navigator.vibrate(80); } else toast(e.text, '', 4000, ICONS[e.type]);
        if (['chat', 'notify'].includes(e.type) && tab !== 'room') unread++;
      }
    }

    function apply(next) {
      const prev = st;
      st = next;
      if (st.ended) { onEnded(); return; }
      syncCustomDefs();
      const lastId = prev ? (prev.history[prev.history.length - 1] || {}).id || 0 : null;
      const fresh = lastSeen === null ? [] : st.history.filter((e) => e.id > lastSeen);
      lastSeen = (st.history[st.history.length - 1] || {}).id || 0;
      if (prev && fresh.length) notifyNew(fresh);
      const newIds = new Set(lastId === null ? [] : fresh.map((e) => e.id));
      renderAll(newIds);
    }

    function renderAll(newIds) {
      if (stage) stage.render();
      if (gridUi && tab === 'grid') gridUi.render();
      renderHead();
      renderTabs();
      renderTurn();
      renderDecks();
      if (!rolling.size) renderDice();
      renderScores();
      renderHistory(newIds);
      renderRoom();
    }

    renderManuals();

    // Inquadratura a tutto schermo per smartphone (vedi stage.js)
    stage = window.GDTStage({
      game, cards, deckDefs, diceDefs,
      st: () => st,
      act, isRoom, me,
      tab: () => tab,
      setTab,
      deckKeys: visibleDeckKeys,
      deckAr,
      canBuildDeck, buildDeckDialog, dissolveDeck,
      usableDice,
      canRoll: () => !isRoom() || me().isHost || st.rules.playersCanRoll,
      showInvite, createRoom, newLocalGame, finishMatch, discardMatch,
      actingAs: () => actingAs,
      setActingAs: (v) => { actingAs = v; renderTurn(); },
      bottom: $bottom,
      materials: () => materials.length,
      showMaterials: () => showMaterials(false),
    });
    $('stageBack').onclick = () => stage.backToStage();
    gridUi = window.GDTGrid({ el: $('gridView'), st: () => st, act, setTab, config: () => gridCfg, isRoom, me, showInvite, cards, deckDefs, pickPlayers: window.GDTPlayers.pick });

    // Stato iniziale e aggiornamenti in tempo reale
    let es = null;
    let closed = false;
    if (!st) st = await api(`/api/tables/${tableId}${tq}`);
    apply(st);
    measureDecks().then((n) => { if (n.some(Boolean) && !closed) { renderDecks(); renderHistory(); stage.render(); } });
    if (materials.length && game.showMaterials !== false && !store.get(`gdt.mat.hide.${tableId}`)) showMaterials(true);
    function connect() {
      if (closed) return;
      es = new EventSource(`/api/tables/${tableId}/events${tq}`);
      es.addEventListener('state', (ev) => { try { apply(JSON.parse(ev.data)); } catch { /* ignora */ } });
      es.onerror = () => {
        if (es.readyState === EventSource.CLOSED) { setTimeout(connect, 3000); }
      };
    }
    connect();
    const onVis = () => { if (!document.hidden && es && es.readyState === EventSource.CLOSED) connect(); };
    document.addEventListener('visibilitychange', onVis);
    const onHide = () => saveNow(true);
    window.addEventListener('pagehide', onHide);
    cleanup = () => {
      window.removeEventListener('pagehide', onHide);
      // Uscendo dalla partita (anche tornando alla home) si salva
      if (!ending && hasPlay()) {
        saveNow();
        if (location.hash.replace(/^#\/?/, '') === '') setTimeout(() => toast('Partita salvata: la ritrovi in «Partite in corso»', 'ok', 3500), 120);
      }
      closed = true; document.body.classList.remove('grid-on'); if (gridUi) gridUi.destroy(); if (stage) stage.destroy(); if (es) es.close(); document.removeEventListener('visibilitychange', onVis); document.title = meta.appTitle || 'GDT Pocket'; };
  }

  // ---------- Visualizzatore manuali (PDF con pdf.js, immagini) ----------
  let pdfjsPromise = null;
  function loadPdfJs() {
    if (!pdfjsPromise) {
      pdfjsPromise = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = '/vendor/pdf.min.js';
        s.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdf.worker.min.js'; resolve(window.pdfjsLib); };
        s.onerror = reject;
        document.head.appendChild(s);
      });
    }
    return pdfjsPromise;
  }

  // Testo semplice con titoli "# ", elenchi "- " e righe di tabella "a | b".
  function textToHtml(t) {
    return String(t || '').split(/\n\s*\n/).map(function blockHtml(block) {
      const h = block.match(/^(#{1,3})\s+([^\n]*)\n?([\s\S]*)$/);
      if (h) return `<h${h[1].length + 1}>${esc(h[2])}</h${h[1].length + 1}>${h[3].trim() ? blockHtml(h[3]) : ''}`;
      const lines = block.split('\n');
      if (lines.every((l) => /^\s*[-*•]\s+/.test(l))) return `<ul>${lines.map((l) => `<li>${esc(l.replace(/^\s*[-*•]\s+/, ''))}</li>`).join('')}</ul>`;
      if (lines.length > 1 && lines.every((l) => l.includes(' | '))) return `<table>${lines.map((l) => `<tr>${l.split(' | ').map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table>`;
      return `<p>${lines.map(esc).join('<br>')}</p>`;
    }).join('');
  }

  async function openTextManual(m, section) {
    const v = document.createElement('div');
    v.className = 'viewer';
    v.innerHTML = `<div class="viewer-h"><span class="grow">${icon('book')} ${esc(m.title)}</span>
      <select class="input sm" id="vSec" title="Vai alla sezione" style="max-width:40vw"></select>
      <button class="btn sm primary" id="vClose">${icon('x')} Chiudi</button></div>
      <div class="viewer-b"><div class="pages" id="vPages"><div class="text-page">${skeleton('lines', 8)}</div></div></div>`;
    document.body.appendChild(v);
    const close = () => { v.remove(); document.removeEventListener('keydown', key); };
    const key = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', key);
    v.querySelector('#vClose').onclick = close;
    let pages = [];
    try { pages = (await api(`/api/manuals/${m.id}/pages`)).pages || []; } catch (e) { toast(e.message, 'err'); }
    const box = v.querySelector('#vPages');
    box.innerHTML = pages.length ? pages.map((p) => `<article class="text-page" id="pg-0-${p.filePage || p.n}"><div class="text-page-n mono">sezione ${p.n} / ${pages.length}</div>${textToHtml(p.text)}</article>`).join('') : `<div class="text-page"><div class="empty">Questo manuale non contiene testo.</div></div>`;
    // Menu "vai a": una voce per ogni titolo; le sezioni senza titoli usano l'inizio del testo.
    const sel = v.querySelector('#vSec');
    const opts = [];
    box.querySelectorAll('.text-page').forEach((art) => {
      const hs = art.querySelectorAll('h2, h3, h4');
      if (!hs.length && art.id) opts.push({ id: art.id, label: `${art.id.split('-').pop()}. ${art.textContent.replace(/^\s*sezione [\d /]+/i, '').replace(/\s+/g, ' ').trim().slice(0, 50)}`, page: art.id });
      hs.forEach((h, i) => { h.id = `${art.id}-h${i}`; opts.push({ id: h.id, label: `${h.tagName === 'H2' ? '' : h.tagName === 'H3' ? '\u00a0\u00a0' : '\u00a0\u00a0\u00a0\u00a0'}${h.textContent.slice(0, 60)}`, page: art.id }); });
    });
    sel.innerHTML = opts.map((o) => `<option value="${esc(o.id)}" data-page="${esc(o.page)}">${esc(o.label)}</option>`).join('');
    sel.hidden = opts.length < 2;
    const startOpt = opts.find((o) => o.page === `pg-0-${section}`);
    if (startOpt) sel.value = startOpt.id;
    sel.onchange = () => { const el = document.getElementById(sel.value); if (el) el.scrollIntoView({ block: 'start' }); };
    if (section > 1) setTimeout(() => { const el = document.getElementById(`pg-0-${section}`); if (el) { el.scrollIntoView({ block: 'start' }); el.classList.add('flash'); } }, 30);
  }

  function openManual(m, fileIndex = 0, filePage = 1) {
    if (!m) { toast('Manuale non trovato', 'err'); return; }
    if (m.kind === 'text') return openTextManual(m, filePage || 1);
    const v = document.createElement('div');
    v.className = 'viewer';
    v.innerHTML = `<div class="viewer-h"><span class="grow">${icon('book')} ${esc(m.title)}</span>
      <input class="input sm" id="vPage" type="number" min="1" style="width:70px" title="Vai alla pagina"><span class="small mono" id="vTot"></span>
      <a class="btn sm" id="vOrig" target="_blank" rel="noopener">${icon('external')} Originale</a>
      <button class="btn sm primary" id="vClose">${icon('x')} Chiudi</button></div>
      <div class="viewer-b"><div class="pages" id="vPages"></div></div>`;
    document.body.appendChild(v);
    const close = () => { v.remove(); document.removeEventListener('keydown', key); };
    const key = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', key);
    v.querySelector('#vClose').onclick = close;
    const pages = v.querySelector('#vPages');
    const f0 = m.files[fileIndex] || m.files[0];
    v.querySelector('#vOrig').href = f0 ? f0.url + (f0.type === 'pdf' ? `#page=${filePage}` : '') : '#';
    const slots = [];
    let html = '';
    m.files.forEach((f, fi) => {
      const n = f.type === 'pdf' ? f.pages : 1;
      for (let p = 1; p <= n; p++) {
        const idx = slots.length;
        slots.push({ f, fi, p });
        html += f.type === 'pdf'
          ? `<div data-slot="${idx}" id="pg-${fi}-${p}" style="width:min(100%,1000px);aspect-ratio:1/1.414;background:#FFFDF8;display:grid;place-items:center;color:#8a8499;font-family:var(--mono)">pag. ${idx + 1}</div>`
          : `<img data-slot="${idx}" id="pg-${fi}-${p}" src="${esc(f.url)}" alt="Pagina ${idx + 1}" loading="lazy">`;
      }
    });
    pages.innerHTML = html;
    v.querySelector('#vTot').textContent = `/ ${slots.length}`;
    const docs = {};
    const getDoc = async (f) => {
      if (!docs[f.url]) docs[f.url] = loadPdfJs().then((lib) => lib.getDocument(f.url).promise);
      return docs[f.url];
    };
    const rendered = new Set();
    const io = new IntersectionObserver((entries) => {
      for (const en of entries) {
        if (!en.isIntersecting) continue;
        const idx = Number(en.target.dataset.slot);
        const s = slots[idx];
        if (s.f.type !== 'pdf' || rendered.has(idx)) continue;
        rendered.add(idx);
        getDoc(s.f).then((doc) => doc.getPage(s.p)).then((page) => {
          const vp1 = page.getViewport({ scale: 1 });
          const scale = Math.min(2.5, (Math.min(1000, pages.clientWidth - 28) / vp1.width) * (window.devicePixelRatio || 1));
          const vp = page.getViewport({ scale });
          const c = document.createElement('canvas');
          c.width = vp.width; c.height = vp.height;
          c.dataset.slot = idx;
          c.id = en.target.id;
          c.style.width = `${Math.min(1000, pages.clientWidth - 28)}px`;
          return page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise.then(() => { en.target.replaceWith(c); io.observe(c); });
        }).catch(() => { en.target.textContent = 'Impossibile mostrare questa pagina'; });
      }
    }, { root: pages, rootMargin: '600px 0px' });
    pages.querySelectorAll('[data-slot]').forEach((el) => io.observe(el));
    const goto = (fi, p) => { const el = document.getElementById(`pg-${fi}-${p}`); if (el) el.scrollIntoView({ block: 'start' }); };
    setTimeout(() => goto(fileIndex, filePage), 50);
    const pageInput = v.querySelector('#vPage');
    pageInput.value = slots.findIndex((s) => s.fi === fileIndex && s.p === filePage) + 1 || 1;
    pageInput.onchange = () => { const s = slots[Math.max(0, Math.min(slots.length - 1, Number(pageInput.value) - 1))]; if (s) goto(s.fi, s.p); };
  }
  router();
})();
