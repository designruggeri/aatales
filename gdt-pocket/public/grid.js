// GDT Pocket — «Griglia condivisa» per giochi di disegno e deduzione.
// Due modi: un solo smartphone passato tra i giocatori (partita su questo
// dispositivo) oppure un telefono per giocatore nella stessa stanza.
// I disegni si fanno sulle plance fisiche; qui ci sono carte segrete, timer,
// griglia, turni e punteggio.
(function () {
  const { esc, icon, confirmBox } = window.GDT;

  window.GDTGrid = function GDTGrid(ctx) {
    const { el, st, act, setTab } = ctx;
    let shown = null; // step in cui la carta è scoperta
    let hiding = null; // step la cui carta è appena stata nascosta
    let draft = null; // squadre in preparazione: [{ name, players: [{profileId, name}] }]
    let editing = false; // si stanno modificando squadre già pronte
    let busy = false; // un'azione è in volo: ignora altri tocchi
    let timer = null;
    let deadline = { step: null, at: 0 };
    let opened = null; // step per cui la griglia è già stata richiesta
    let peek = null; // in stanza: round in cui si sta rivedendo la propria carta mentre si disegna

    // Stanza: ogni telefono è un giocatore; il master conduce
    const room = () => !!(ctx.isRoom && ctx.isRoom());
    const me = () => (ctx.me ? ctx.me() : { isHost: true }) || { isHost: true };
    const isHost = () => !room() || !!me().isHost;
    const canTurn = (g) => isHost() || me().teamId === g.teams[g.turnTeam];
    const inGame = (g) => isHost() || g.teams.includes(me().teamId);
    const key = (g) => (room() ? `r${g.round}` : g.step); // le conferme degli altri non coprono la mia carta

    const G = () => st().grid;
    // Le carte si mostrano con la loro immagine; il nome compare solo per le carte solo testo.
    const cardOf = (id) => (ctx.cards && id && ctx.cards[id.split('~')[0]]) || (ctx.cards && ctx.cards[id]) || null;
    // Se il server non manda il riferimento alla carta, la si cerca per nome nel mazzo della griglia.
    const normName = (w) => String(w || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const byName = (w) => {
      if (!w) return null;
      const n = normName(w);
      const d = ctx.deckDefs && ctx.config && ctx.deckDefs[(ctx.config() || {}).deckId];
      const pool = d && d.cards ? d.cards : Object.values(ctx.cards || {});
      return pool.find((c) => c.image && normName(c.name) === n) || null;
    };
    const imgOf = (x) => { if (!x) return ''; const c = cardOf(x.cardId); if (c && c.image) return c.image; const f = byName(x.word); return f ? f.image : ''; };
    const deckBack = () => { const d = ctx.deckDefs && ctx.config && ctx.deckDefs[(ctx.config() || {}).deckId]; return d && d.back ? d.back : ''; };
    const backHtml = () => (deckBack() ? `<img src="${esc(deckBack())}" alt="" draggable="false">` : '<span class="sg-backart"></span>');
    // Il mazzo coperto da toccare per pescare la propria carta
    const pile = (label) => `<button class="sg-pile" data-g="show" aria-label="${esc(label)}"><span class="sg-pilecard b3"></span><span class="sg-pilecard b2"></span><span class="sg-pilecard top">${backHtml()}</span></button>
      <div class="sg-pilehint">${icon('cards')} ${esc(label)}</div>`;
    // La carta pescata, girata: immagine grande (o la carta, per le carte solo testo)
    const shownCard = (x, small) => {
      const src = imgOf(x);
      if (!src) return `<div class="sg-word ${small ? 'sm' : ''}" aria-live="polite">${esc(x.word)}</div>`;
      return `<div class="sg-cardbox ${small ? 'sm' : ''}" aria-live="polite"><img src="${esc(src)}" alt="${esc(x.word)}" draggable="false"></div>`;
    };
    const anyImages = (g) => g.tiles.some((x) => imgOf(x));
    const team = (id) => st().teams.find((x) => x.id === id) || { id, name: '?', color: 'var(--line)' };
    const duration = (sec) => {
      const m = Math.floor(sec / 60); const r = sec % 60;
      const mm = m ? `${m} ${m === 1 ? 'minuto' : 'minuti'}` : '';
      const ss = r ? `${r} ${r === 1 ? 'secondo' : 'secondi'}` : '';
      return [mm, ss].filter(Boolean).join(' e ');
    };
    const signed = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : '0');

    async function send(a) {
      if (busy) return null;
      busy = true;
      try { return await act(Object.assign({ step: G() ? G().step : undefined }, a)); } finally { busy = false; }
    }

    function scoreBar(g, { turn = false } = {}) {
      return `<div class="sg-scores">${g.teams.map((id, i) => {
        const tm = team(id);
        const on = turn && g.turnTeam === i;
        return `<div class="sg-team ${on ? 'on' : ''}" style="--tc:${esc(tm.color)}">
          ${on ? '<span class="sg-turn-tag">Tocca a</span>' : ''}
          <span class="sg-tname"><i></i>${esc(tm.name)}</span>
          ${room() && me().teamId === id ? '<span class="sg-you">voi</span>' : ''}
          <b class="sg-pts" data-team="${esc(id)}">${signed(g.scores[id] || 0)}</b></div>`;
      }).join('')}</div>`;
    }

    function top(g, extra = '') {
      return `<div class="sg-top"><span class="sg-round">Round <b>${g.round}</b> di ${g.rounds}</span>${extra}<span class="spacer"></span>
        ${isHost() ? `<button class="btn sm ghost" data-g="stop">${icon('x')} Interrompi</button>` : ''}</div>`;
    }

    // ---------- Preparazione ----------
    function roomSetupView() {
      const s = st();
      const cfg = ctx.config();
      const phones = s.participants.filter((p) => p.teamId);
      const teams = s.teams.filter((tm) => phones.some((p) => p.teamId === tm.id));
      const ready = teams.length >= 2;
      const how = `<ol class="sg-how">
        <li>Ognuno legge la sua carta segreta sul proprio telefono.</li>
        <li>Parte per tutti il timer di ${duration(cfg.seconds)}: si disegna sulle plance.</li>
        <li>Le carte disegnate finiscono in una griglia insieme ad altrettante esche, uguale su tutti i telefoni.</li>
        <li>A turno le squadre eliminano una carta dai loro telefoni: esca <b>+1</b>, carta disegnata <b>−2</b>.</li>
      </ol><p class="small muted">${cfg.rounds} round; nel round successivo inizia l'altra squadra. Ogni telefono entrato in una squadra è un giocatore.</p>`;
      const list = `<div class="sg-teams">${(teams.length ? teams : s.teams).slice(0, 2).map((tm) => `<div class="sg-tcard" style="--tc:${esc(tm.color)}"><b><i></i>${esc(tm.name)}</b><span>${phones.filter((p) => p.teamId === tm.id).map((p) => esc(p.name) + (p.id === me().id ? ' (tu)' : '')).join(', ') || 'Nessun telefono'}</span></div>`).join('')}</div>`;
      const mine = me().teamId ? '' : (isHost() ? '' : '<p class="small muted">Sei entrato come spettatore: vedrai la griglia ma non avrai una carta.</p>');
      if (!isHost()) {
        return `<div class="sg-card sg-setup"><div class="sg-kicker">${icon('users')} Griglia condivisa</div><h2>In attesa del master</h2>${how}${list}${mine}
          <div class="sg-wait">${icon('clock')} La partita parte quando il master la avvia.</div></div>`;
      }
      return `<div class="sg-card sg-setup"><div class="sg-kicker">${icon('users')} Griglia condivisa · stanza ${esc(s.code || '')}</div><h2>${ready ? 'Pronti a giocare?' : 'Aspettiamo le squadre'}</h2>${how}${list}
        ${ready ? `<button class="btn primary lg block" data-g="start">${icon('check')} Inizia la partita</button>`
        : `<div class="sg-wait">${icon('info')} Servono due squadre con almeno un telefono ciascuna: i giocatori entrano nella stanza con il codice o il QR e scelgono la squadra.</div>`}
        <button class="btn ghost block" data-g="invite">${icon('qr')} Invita giocatori</button></div>`;
    }

    function setupView() {
      if (room()) return roomSetupView();
      const s = st();
      const teams = s.teams.filter((tm) => s.players.some((p) => p.teamId === tm.id)).slice(0, 2);
      const ready = teams.length === 2;
      const cfg = ctx.config();
      const how = `<ol class="sg-how">
        <li>Il telefono passa di mano: ognuno legge di nascosto la sua carta segreta.</li>
        <li>Parte il timer di ${duration(cfg.seconds)}: si disegna sulle plance.</li>
        <li>Le carte disegnate finiscono in una griglia insieme ad altrettante esche.</li>
        <li>A turno le squadre eliminano una carta: esca <b>+1</b>, carta disegnata <b>−2</b>.</li>
      </ol><p class="small muted">${cfg.rounds} round; nel round successivo inizia l'altra squadra.</p>`;
      if (ready && !editing) {
        return `<div class="sg-card sg-setup"><div class="sg-kicker">${icon('users')} Griglia condivisa</div><h2>Pronti a giocare?</h2>${how}
          <div class="sg-teams">${teams.map((tm) => `<div class="sg-tcard" style="--tc:${esc(tm.color)}"><b><i></i>${esc(tm.name)}</b><span>${s.players.filter((p) => p.teamId === tm.id).map((p) => esc(p.name)).join(', ')}</span></div>`).join('')}</div>
          <button class="btn primary lg block" data-g="start">${icon('check')} Inizia la partita</button>
          <button class="btn ghost block" data-g="teams">${icon('pencil')} Modifica squadre e giocatori</button></div>`;
      }
      if (!draft) {
        const base = teams.length === 2 ? teams : s.teams;
        draft = [0, 1].map((i) => {
          const tm = base[i];
          return { name: tm ? tm.name : `Squadra ${i ? 'Blu' : 'Rosa'}`, players: tm ? s.players.filter((p) => p.teamId === tm.id).map((p) => ({ profileId: p.profileId || null, name: p.name })) : [] };
        });
      }
      return `<div class="sg-card sg-setup"><div class="sg-kicker">${icon('users')} Griglia condivisa</div><h2>Preparate le squadre</h2>${how}
        <form id="sgSetup">${draft.map((d, i) => `<div class="sg-field" style="--tc:${['var(--pink)', 'var(--teal)'][i]}">
          <label class="f">Squadra ${i + 1}</label><input class="input" name="t${i}" data-tname="${i}" value="${esc(d.name)}" maxlength="40" required>
          <label class="f">Giocatori</label>
          <div class="sg-roster">${d.players.map((p, j) => `<span class="sg-pchip">${window.GDTPlayers ? window.GDTPlayers.avatar(p, 'sm') : ''}${esc(p.name)}<button type="button" data-g="rm" data-t="${i}" data-j="${j}" aria-label="Togli ${esc(p.name)}">${icon('x')}</button></span>`).join('')}
            <button type="button" class="btn sm sg-addp" data-g="pick" data-t="${i}">${icon('plus')} ${d.players.length ? 'Altri giocatori' : 'Aggiungi giocatori'}</button></div>
          ${d.players.length ? '' : '<div class="hint">Scegli dalla lista dei giocatori dell\'app oppure creane di nuovi.</div>'}</div>`).join('')}
          <button class="btn primary lg block">${icon('check')} Inizia la partita</button>
          ${editing ? `<button type="button" class="btn ghost block" data-g="cancelEdit">Annulla le modifiche</button>` : ''}</form></div>`;
    }

    // ---------- 1. Carte segrete ----------
    function roomRevealView(g) {
      const mine = g.assign.find((x) => x.playerId === me().id);
      const done = g.seen.length;
      const waiting = `<div class="sg-progress"><b>${done}</b> di ${g.assign.length} hanno letto la carta</div>
        <ul class="sg-seen">${g.assign.map((x) => `<li class="${g.seen.includes(x.playerId) ? 'ok' : ''}" style="--tc:${esc(team(x.teamId).color)}"><i></i>${esc(x.name)}${g.seen.includes(x.playerId) ? icon('check') : '<span class="dots">…</span>'}</li>`).join('')}</ul>`;
      if (mine && !g.seen.includes(mine.playerId) && hiding !== key(g)) {
        const tm = team(mine.teamId);
        const open = shown === key(g) && mine.word;
        return `${top(g)}
          <div class="sg-card sg-reveal" style="--tc:${esc(tm.color)}">
            <div class="sg-kicker">La tua carta segreta</div>
            ${open ? `${shownCard(mine)}
              <p class="small muted">Memorizzala e non farla vedere agli altri. Potrai rivederla mentre disegni.</p>
              <button class="btn navy lg block" data-g="hide">${icon('eyeOff')} Ho memorizzato: nascondi</button>`
            : `<div class="sg-name">${esc(mine.name)}</div><div class="sg-chip"><i></i>${esc(tm.name)}</div>
              ${pile('Tocca il mazzo per pescare la tua carta')}
              <p class="small muted">Copri lo schermo: la carta è solo tua.</p>`}
          </div>`;
      }
      return `${top(g)}
        <div class="sg-card sg-reveal">
          <div class="sg-kicker">${mine ? 'Carta memorizzata' : 'Carte segrete'}</div>
          <div class="sg-secret" aria-hidden="true">${icon(mine ? 'check' : 'eyeOff')}</div>
          <div class="sg-pass">${mine ? 'Aspettiamo gli altri giocatori' : 'I giocatori stanno leggendo la loro carta'}</div>
          ${waiting}
          ${isHost() ? `<button class="btn block" data-g="force">${icon('skip')} Avvia il timer comunque</button>` : ''}
        </div>`;
    }

    function revealView(g) {
      if (room()) return roomRevealView(g);
      const cur = g.assign[g.reveal];
      const tm = team(cur.teamId);
      const open = shown === g.step && cur.word;
      if (hiding === g.step) {
        return `${top(g)}<div class="sg-card sg-reveal"><div class="sg-kicker">Carta ${g.reveal + 1} di ${g.assign.length}</div>
          <div class="sg-secret" aria-hidden="true">${icon('eyeOff')}</div><div class="sg-pass">Carta nascosta</div></div>`;
      }
      return `${top(g)}
        <div class="sg-card sg-reveal" style="--tc:${esc(tm.color)}">
          <div class="sg-kicker">Carta ${g.reveal + 1} di ${g.assign.length}</div>
          ${open ? `<div class="sg-pass">La carta di <b>${esc(cur.name)}</b></div>
            ${shownCard(cur)}
            <p class="small muted">Memorizzala, poi nascondila prima di passare il telefono.</p>
            <button class="btn navy lg block" data-g="hide">${icon('eyeOff')} Nascondi e passa il telefono</button>`
          : `<div class="sg-pass">${icon('phone')} Passa il telefono a</div>
            <div class="sg-name">${esc(cur.name)}</div><div class="sg-chip"><i></i>${esc(tm.name)}</div>
            ${pile(`${cur.name}, tocca il mazzo per pescare`)}
            <p class="small muted">Solo ${esc(cur.name)} deve guardare lo schermo.</p>`}
          <div class="sg-dots">${g.assign.map((x, i) => `<span class="${i < g.reveal ? 'done' : i === g.reveal ? 'cur' : ''}" style="--tc:${esc(team(x.teamId).color)}"></span>`).join('')}</div>
        </div>`;
    }

    // ---------- 2. Timer di disegno ----------
    function drawingView(g) {
      return `${top(g)}
        <div class="sg-card sg-timer">
          <div class="sg-kicker">${icon('pencil')} Si disegna sulle plance</div>
          <div class="sg-clock" id="sgClock" style="--p:1"><svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="52"/><circle class="arc" cx="60" cy="60" r="52" pathLength="100"/></svg><span id="sgTime">--:--</span></div>
          <p class="muted">Quando il tempo finisce si apre la griglia con le carte disegnate e le esche.</p>
          ${myWord(g)}
          ${isHost() ? `<button class="btn block" data-g="open">${icon('skip')} Abbiamo finito: apri la griglia</button>` : ''}
        </div>`;
    }
    // In stanza ognuno può rivedere la sua carta mentre disegna
    function myWord(g) {
      if (!room()) return '';
      const mine = g.assign.find((x) => x.playerId === me().id && x.word);
      if (!mine) return '';
      return peek === key(g)
        ? `${shownCard(mine, true)}<button class="btn block" data-g="unpeek">${icon('eyeOff')} Nascondi la mia carta</button>`
        : `<button class="btn block" data-g="peek">${icon('search')} Rivedi la mia carta</button>`;
    }
    function tick() {
      const g = G();
      if (!g || g.status !== 'drawing') return stopTimer();
      const left = Math.max(0, deadline.at - Date.now());
      const s = Math.ceil(left / 1000);
      const t = document.getElementById('sgTime');
      const c = document.getElementById('sgClock');
      if (t) t.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
      if (c) { c.style.setProperty('--p', left / (g.seconds * 1000)); c.classList.toggle('hurry', s <= 10); }
      if (left <= 0 && opened !== g.step) {
        opened = g.step;
        stopTimer();
        beep();
        send({ type: 'gridOpen' });
      }
    }
    function stopTimer() { if (timer) { clearInterval(timer); timer = null; } }
    function beep() {
      try { navigator.vibrate && navigator.vibrate([200, 80, 200]); } catch { /* niente vibrazione */ }
      try {
        const A = window.AudioContext || window.webkitAudioContext;
        const ac = new A();
        [0, 0.22].forEach((d) => {
          const o = ac.createOscillator(); const v = ac.createGain();
          o.frequency.value = 880; v.gain.value = 0.15;
          o.connect(v); v.connect(ac.destination);
          o.start(ac.currentTime + d); o.stop(ac.currentTime + d + 0.15);
        });
        setTimeout(() => ac.close(), 800);
      } catch { /* niente audio */ }
    }

    // ---------- 3–5. Griglia, eliminazioni e riscontro ----------
    function gridView(g) {
      const tm = team(g.teams[g.turnTeam]);
      const fb = g.status === 'feedback' && g.last;
      return `${top(g, `<span class="sg-elim">Eliminate <b>${g.elim}</b> di ${g.decoys}</span>`)}
        <div class="sg-sticky">${scoreBar(g, { turn: true })}
          <div class="sg-banner" style="--tc:${esc(tm.color)}">${fb ? 'Riscontro' : canTurn(g) ? `Tocca a <b>${esc(tm.name)}</b>: eliminate una carta che nessuno ha disegnato` : `Tocca a <b>${esc(tm.name)}</b>: aspettate la loro scelta`}</div></div>
        <div class="sg-grid ${anyImages(g) ? 'imgs' : ''} ${fb ? 'locked' : ''} ${!fb && !canTurn(g) ? 'waiting' : ''}" role="list">${g.tiles.map((x) => {
          const out = x.out;
          const cls = out ? `out ${out.correct ? 'ok' : 'bad'}` : '';
          return `<button class="sg-tile ${cls} ${fb && g.last.tileId === x.id ? 'last' : ''}" data-tile="${esc(x.id)}" role="listitem" ${out || fb || !canTurn(g) ? 'disabled' : ''} aria-label="${esc(x.word)}${out ? (out.correct ? ': esca eliminata' : ': carta disegnata') : ''}">
            ${imgOf(x) ? `<img class="sg-timg" src="${esc(imgOf(x))}" alt="" loading="lazy" draggable="false">` : `<span class="w">${esc(x.word)}</span>`}${out ? `<span class="res">${out.correct ? `${icon('check')} esca` : `${icon('x')} disegnata`}</span>` : ''}</button>`;
        }).join('')}</div>
        ${fb ? `<div class="sg-feedback-pad"></div>${feedbackSheet(g)}` : ''}`;
    }
    function feedbackSheet(g) {
      const l = g.last;
      return `<div class="sg-feedback ${l.correct ? 'ok' : 'bad'}" role="status">
        <div class="sg-fb-icon">${icon(l.correct ? 'check' : 'x')}</div>
        ${(() => { const tl = g.tiles.find((y) => y.id === l.tileId); return tl && imgOf(tl) ? `<div class="sg-fb-img"><img src="${esc(imgOf(tl))}" alt="${esc(l.word)}"></div>` : `<div class="sg-fb-word">“${esc(l.word)}”</div>`; })()}
        <div class="sg-fb-msg">${l.correct ? 'Esatto! Era un’esca. +1 punto.' : 'Era una carta disegnata. −2 punti.'}</div>
        ${scoreBar(g)}
        ${canTurn(g) ? `<button class="btn primary lg block" data-g="pass">${icon('chevronRight')} Passa il turno</button>`
          : `<div class="sg-wait">${icon('clock')} In attesa che ${esc(team(l.teamId).name)} passi il turno</div>`}
        ${g.elim >= g.decoys ? '<div class="small muted">Era l\'ultima eliminazione del round.</div>' : `<div class="small muted">Poi tocca a ${esc(team(g.teams[1 - g.turnTeam]).name)}.</div>`}
      </div>`;
    }

    // ---------- 6. Fine round e fine partita ----------
    function roundEndView(g) {
      const last = g.round >= g.rounds;
      const next = team(g.teams[1 - g.startTeam]);
      const decoys = g.tiles.filter((x) => x.kind === 'decoy');
      return `${top(g)}
        <div class="sg-card sg-summary">
          <div class="sg-kicker">${icon('check')} Fine del round ${g.round}</div>
          ${scoreBar(g)}
          <h3>Le carte disegnate</h3>
          <ul class="sg-reveal-list">${g.assign.map((x) => {
            const tile = g.tiles.find((y) => y.playerId === x.playerId);
            const out = tile && tile.out;
            return `<li style="--tc:${esc(team(x.teamId).color)}" class="${imgOf(x) ? 'has-img' : ''}">${imgOf(x) ? `<img src="${esc(imgOf(x))}" alt="${esc(x.word)}">` : `<b>${esc(x.word)}</b>`}<span><i></i>${esc(x.name)} · ${esc(team(x.teamId).name)}</span>${out ? `<em class="bad">eliminata da ${esc(team(out.teamId).name)}</em>` : ''}</li>`;
          }).join('')}</ul>
          <h3>Le esche</h3>
          <div class="sg-decoys">${decoys.map((x) => (imgOf(x) ? `<span class="img ${x.out ? 'gone' : ''}"><img src="${esc(imgOf(x))}" alt="${esc(x.word)}"></span>` : `<span class="${x.out ? 'gone' : ''}">${esc(x.word)}</span>`)).join('')}</div>
          ${inGame(g) ? `<button class="btn primary lg block" data-g="next">${last ? `${icon('trophy')} Vedi il risultato finale` : `${icon('chevronRight')} Round ${g.round + 1}: inizia ${esc(next.name)}`}</button>`
          : `<div class="sg-wait">${icon('clock')} In attesa dei giocatori</div>`}
        </div>`;
    }
    function finalView(g) {
      const [a, b] = g.teams;
      const tie = g.scores[a] === g.scores[b];
      const win = tie ? null : team(g.scores[a] > g.scores[b] ? a : b);
      return `<div class="sg-card sg-final" style="--tc:${esc(win ? win.color : 'var(--yellow)')}">
          <div class="sg-trophy">${icon(tie ? 'users' : 'trophy')}</div>
          <div class="sg-kicker">Partita finita dopo ${g.rounds} round</div>
          <h2>${tie ? 'Pareggio!' : `Vince ${esc(win.name)}!`}</h2>
          ${scoreBar(g)}
          <table class="sg-table"><thead><tr><th>Round</th>${g.teams.map((id) => `<th>${esc(team(id).name)}</th>`).join('')}</tr></thead>
            <tbody>${g.history.map((h, i) => `<tr><td>${h.round}</td>${g.teams.map((id) => { const prev = i ? g.history[i - 1].scores[id] : 0; return `<td>${signed(h.scores[id] - prev)}</td>`; }).join('')}</tr>`).join('')}</tbody></table>
          ${isHost() ? `<button class="btn primary lg block" data-g="again">${icon('reset')} Nuova partita</button>
          <button class="btn ghost block" data-g="close">Torna alla preparazione</button>` : '<div class="sg-wait">Il master può avviare una nuova partita.</div>'}
        </div>`;
    }

    // ---------- Disegno della schermata ----------
    let lastScreen = null;
    let lastHtml = '';
    function render() {
      const g = G();
      let html;
      if (g) { draft = null; editing = false; }
      if (!g) html = setupView();
      else if (g.status === 'reveal') html = revealView(g);
      else if (g.status === 'drawing') html = drawingView(g);
      else if (g.status === 'grid' || g.status === 'feedback') html = gridView(g);
      else if (g.status === 'roundEnd') html = roundEndView(g);
      else html = finalView(g);
      html = `<div class="sg sg--${g ? g.status : 'setup'}">${html}</div>`;
      // Stessa schermata: non ridisegnare (non perde ciò che si sta scrivendo e non ferma il timer)
      if (html === lastHtml && el.firstChild) return;
      lastHtml = html;
      stopTimer();
      // Cambio di schermata (nuovo giocatore, griglia, fine round): si riparte dall'alto.
      const screen = g ? `${g.status}:${g.status === 'reveal' ? `${g.reveal}:${shown === key(g)}` : g.status === 'feedback' || g.status === 'grid' ? 'grid' : g.round}` : 'setup';
      const moved = screen !== lastScreen;
      lastScreen = screen;
      el.innerHTML = html;
      if (moved && el.offsetParent) window.scrollTo(0, Math.max(0, el.getBoundingClientRect().top + window.scrollY - 70));
      if (g && g.status === 'drawing') {
        if (deadline.step !== g.step) deadline = { step: g.step, at: Date.now() + (g.remaining == null ? g.seconds * 1000 : g.remaining) };
        tick();
        timer = setInterval(tick, 250);
      }
    }

    el.addEventListener('submit', async (e) => {
      if (e.target.id !== 'sgSetup') return;
      e.preventDefault();
      const f = new FormData(e.target);
      const setup = [0, 1].map((i) => ({ name: String(f.get(`t${i}`) || '').trim(), players: draft[i].players.map((p) => ({ profileId: p.profileId, name: p.name })) }));
      if (setup.some((x) => !x.players.length)) { window.GDT.toast('Ogni squadra ha bisogno di almeno un giocatore', 'err'); return; }
      if (setup[0].name.toLowerCase() === setup[1].name.toLowerCase()) { window.GDT.toast('Date due nomi diversi alle squadre', 'err'); return; }
      const r = await send({ type: 'gridStart', setup });
      if (r) { draft = null; editing = false; if (window.GDTPlayers) window.GDTPlayers.all(true); }
    });
    el.addEventListener('input', (e) => {
      const i = e.target.dataset && e.target.dataset.tname;
      if (i != null && draft) draft[Number(i)].name = e.target.value;
    });

    el.addEventListener('click', async (e) => {
      const tile = e.target.closest('[data-tile]');
      if (tile) {
        const g = G();
        if (!g || g.status !== 'grid' || busy || tile.disabled) return;
        // Blocca subito tutta la griglia: un doppio tocco non arriva mai al server due volte
        el.querySelectorAll('.sg-tile').forEach((b) => { b.disabled = true; });
        tile.classList.add('picking');
        const r = await send({ type: 'gridPick', tileId: tile.dataset.tile });
        if (!r) { lastHtml = ''; render(); }
        return;
      }
      const b = e.target.closest('[data-g]');
      if (!b || b.disabled) return;
      const g = G();
      switch (b.dataset.g) {
        case 'start': return send({ type: 'gridStart' });
        case 'teams': editing = true; draft = null; lastHtml = ''; return render();
        case 'cancelEdit': editing = false; draft = null; lastHtml = ''; return render();
        case 'rm': { if (!draft) return; draft[Number(b.dataset.t)].players.splice(Number(b.dataset.j), 1); return render(); }
        case 'pick': {
          if (!draft || !ctx.pickPlayers) return;
          const i = Number(b.dataset.t);
          const r = await ctx.pickPlayers({ title: `Giocatori di “${draft[i].name || `Squadra ${i + 1}`}”`, exclude: draft.flatMap((d) => d.players.map((p) => p.profileId)), okLabel: 'Aggiungi alla squadra' });
          if (!r || !draft) return;
          const taken = new Set(draft.flatMap((d) => d.players.map((p) => p.name.toLowerCase())));
          for (const p of r.players) if (!taken.has(p.name.toLowerCase())) draft[i].players.push(p);
          return render();
        }
        case 'show': shown = key(g); return render();
        case 'peek': peek = key(g); return render();
        case 'unpeek': peek = null; return render();
        case 'invite': return ctx.showInvite && ctx.showInvite();
        case 'force':
          if (await confirmBox(`Far partire il timer per tutti? ${g.assign.length - g.seen.length} giocatori non hanno ancora confermato la carta.`, 'Avvia il timer', false)) send({ type: 'gridSeen', all: true });
          return;
        case 'hide':
          // Prima si copre la carta, poi si avvisa il server: durante il passaggio non resta visibile
          shown = null;
          hiding = key(g);
          render();
          if (!(await send({ type: 'gridSeen' }))) { hiding = null; lastHtml = ''; render(); }
          return;
        case 'open':
          if (await confirmBox('Aprire la griglia adesso? Il tempo per disegnare finisce per tutti.', 'Apri la griglia', false)) { opened = g.step; send({ type: 'gridOpen' }); }
          return;
        case 'pass': b.disabled = true; return send({ type: 'gridPass' });
        case 'next': b.disabled = true; return send({ type: 'gridNextRound' });
        case 'again': b.disabled = true; return send({ type: 'gridStart', force: true });
        case 'close': return send({ type: 'gridReset' });
        case 'stop':
          if (await confirmBox('Interrompere la partita della griglia? I punti già fatti restano nei punteggi delle squadre.', 'Interrompi')) send({ type: 'gridReset' });
          return;
        default:
      }
    });

    return { render, destroy: stopTimer };
  };
})();
