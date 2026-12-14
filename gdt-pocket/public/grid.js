// GDT Pocket — «Griglia condivisa»: un solo smartphone passato tra i giocatori
// per giochi di disegno e deduzione. I disegni si fanno sulle plance fisiche;
// qui ci sono parole segrete, timer, griglia, turni e punteggio.
(function () {
  const { esc, icon, confirmBox } = window.GDT;

  window.GDTGrid = function GDTGrid(ctx) {
    const { el, st, act, setTab } = ctx;
    let shown = null; // step in cui la parola è scoperta
    let hiding = null; // step la cui parola è appena stata nascosta
    let busy = false; // un'azione è in volo: ignora altri tocchi
    let timer = null;
    let deadline = { step: null, at: 0 };
    let opened = null; // step per cui la griglia è già stata richiesta

    const G = () => st().grid;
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
          <b class="sg-pts" data-team="${esc(id)}">${signed(g.scores[id] || 0)}</b></div>`;
      }).join('')}</div>`;
    }

    function top(g, extra = '') {
      return `<div class="sg-top"><span class="sg-round">Round <b>${g.round}</b> di ${g.rounds}</span>${extra}<span class="spacer"></span>
        <button class="btn sm ghost" data-g="stop">${icon('x')} Interrompi</button></div>`;
    }

    // ---------- Preparazione ----------
    function setupView() {
      const s = st();
      const teams = s.teams.filter((tm) => s.players.some((p) => p.teamId === tm.id)).slice(0, 2);
      const ready = teams.length === 2;
      const cfg = ctx.config();
      const how = `<ol class="sg-how">
        <li>Il telefono passa di mano: ognuno legge di nascosto la sua parola segreta.</li>
        <li>Parte il timer di ${duration(cfg.seconds)}: si disegna sulle plance.</li>
        <li>Le parole disegnate finiscono in una griglia insieme ad altrettante esche.</li>
        <li>A turno le squadre eliminano una parola: esca <b>+1</b>, parola disegnata <b>−2</b>.</li>
      </ol><p class="small muted">${cfg.rounds} round; nel round successivo inizia l'altra squadra.</p>`;
      if (ready) {
        return `<div class="sg-card sg-setup"><div class="sg-kicker">${icon('users')} Griglia condivisa</div><h2>Pronti a giocare?</h2>${how}
          <div class="sg-teams">${teams.map((tm) => `<div class="sg-tcard" style="--tc:${esc(tm.color)}"><b><i></i>${esc(tm.name)}</b><span>${s.players.filter((p) => p.teamId === tm.id).map((p) => esc(p.name)).join(', ')}</span></div>`).join('')}</div>
          <button class="btn primary lg block" data-g="start">${icon('check')} Inizia la partita</button>
          <button class="btn ghost block" data-g="teams">${icon('pencil')} Modifica squadre e giocatori</button></div>`;
      }
      const pre = [0, 1].map((i) => {
        const tm = s.teams[i];
        return { name: tm ? tm.name : `Squadra ${i ? 'Blu' : 'Rosa'}`, players: tm ? s.players.filter((p) => p.teamId === tm.id).map((p) => p.name) : [] };
      });
      return `<div class="sg-card sg-setup"><div class="sg-kicker">${icon('users')} Griglia condivisa</div><h2>Preparate le squadre</h2>${how}
        <form id="sgSetup">${pre.map((p, i) => `<div class="sg-field" style="--tc:${['var(--pink)', 'var(--teal)'][i]}">
          <label class="f">Squadra ${i + 1}</label><input class="input" name="t${i}" value="${esc(p.name)}" maxlength="40" required>
          <label class="f">Giocatori, uno per riga</label><textarea class="input" name="p${i}" rows="3" placeholder="Anna&#10;Bruno&#10;Carla">${esc(p.players.join('\n'))}</textarea></div>`).join('')}
          <button class="btn primary lg block">${icon('check')} Inizia la partita</button></form></div>`;
    }

    // ---------- 1. Parole segrete ----------
    function revealView(g) {
      const cur = g.assign[g.reveal];
      const tm = team(cur.teamId);
      const open = shown === g.step && cur.word;
      if (hiding === g.step) {
        return `${top(g)}<div class="sg-card sg-reveal"><div class="sg-kicker">Parola ${g.reveal + 1} di ${g.assign.length}</div>
          <div class="sg-secret" aria-hidden="true">${icon('eyeOff')}</div><div class="sg-pass">Parola nascosta</div></div>`;
      }
      return `${top(g)}
        <div class="sg-card sg-reveal" style="--tc:${esc(tm.color)}">
          <div class="sg-kicker">Parola ${g.reveal + 1} di ${g.assign.length}</div>
          ${open ? `<div class="sg-pass">La parola di <b>${esc(cur.name)}</b></div>
            <div class="sg-word" aria-live="polite">${esc(cur.word)}</div>
            <p class="small muted">Memorizzala, poi nascondila prima di passare il telefono.</p>
            <button class="btn navy lg block" data-g="hide">${icon('eyeOff')} Nascondi e passa il telefono</button>`
          : `<div class="sg-pass">${icon('phone')} Passa il telefono a</div>
            <div class="sg-name">${esc(cur.name)}</div><div class="sg-chip"><i></i>${esc(tm.name)}</div>
            <div class="sg-secret" aria-hidden="true">?</div>
            <button class="btn primary lg block" data-g="show">Mostra la parola</button>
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
          <p class="muted">Quando il tempo finisce si apre la griglia con le parole disegnate e le esche.</p>
          <button class="btn block" data-g="open">${icon('skip')} Abbiamo finito: apri la griglia</button>
        </div>`;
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
          <div class="sg-banner" style="--tc:${esc(tm.color)}">${fb ? 'Riscontro' : `Tocca a <b>${esc(tm.name)}</b>: eliminate una parola che nessuno ha disegnato`}</div></div>
        <div class="sg-grid ${fb ? 'locked' : ''}" role="list">${g.tiles.map((x) => {
          const out = x.out;
          const cls = out ? `out ${out.correct ? 'ok' : 'bad'}` : '';
          return `<button class="sg-tile ${cls} ${fb && g.last.tileId === x.id ? 'last' : ''}" data-tile="${esc(x.id)}" role="listitem" ${out || fb ? 'disabled' : ''} aria-label="${esc(x.word)}${out ? (out.correct ? ': esca eliminata' : ': parola disegnata') : ''}">
            <span class="w">${esc(x.word)}</span>${out ? `<span class="res">${out.correct ? `${icon('check')} esca` : `${icon('x')} disegnata`}</span>` : ''}</button>`;
        }).join('')}</div>
        ${fb ? `<div class="sg-feedback-pad"></div>${feedbackSheet(g)}` : ''}`;
    }
    function feedbackSheet(g) {
      const l = g.last;
      return `<div class="sg-feedback ${l.correct ? 'ok' : 'bad'}" role="status">
        <div class="sg-fb-icon">${icon(l.correct ? 'check' : 'x')}</div>
        <div class="sg-fb-word">“${esc(l.word)}”</div>
        <div class="sg-fb-msg">${l.correct ? 'Esatto! Era un’esca. +1 punto.' : 'Era una parola disegnata. −2 punti.'}</div>
        ${scoreBar(g)}
        <button class="btn primary lg block" data-g="pass">${icon('chevronRight')} Passa il turno</button>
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
          <h3>Le parole disegnate</h3>
          <ul class="sg-reveal-list">${g.assign.map((x) => {
            const tile = g.tiles.find((y) => y.playerId === x.playerId);
            const out = tile && tile.out;
            return `<li style="--tc:${esc(team(x.teamId).color)}"><b>${esc(x.word)}</b><span><i></i>${esc(x.name)} · ${esc(team(x.teamId).name)}</span>${out ? `<em class="bad">eliminata da ${esc(team(out.teamId).name)}</em>` : ''}</li>`;
          }).join('')}</ul>
          <h3>Le esche</h3>
          <div class="sg-decoys">${decoys.map((x) => `<span class="${x.out ? 'gone' : ''}">${esc(x.word)}</span>`).join('')}</div>
          <button class="btn primary lg block" data-g="next">${last ? `${icon('trophy')} Vedi il risultato finale` : `${icon('chevronRight')} Round ${g.round + 1}: inizia ${esc(next.name)}`}</button>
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
          <button class="btn primary lg block" data-g="again">${icon('reset')} Nuova partita</button>
          <button class="btn ghost block" data-g="close">Torna alla preparazione</button>
        </div>`;
    }

    // ---------- Disegno della schermata ----------
    let lastHtml = '';
    function render() {
      const g = G();
      let html;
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
      el.innerHTML = html;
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
      const setup = [0, 1].map((i) => ({ name: String(f.get(`t${i}`) || '').trim(), players: String(f.get(`p${i}`) || '').split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean) }));
      if (setup.some((x) => !x.players.length)) { window.GDT.toast('Ogni squadra ha bisogno di almeno un giocatore', 'err'); return; }
      if (setup[0].name.toLowerCase() === setup[1].name.toLowerCase()) { window.GDT.toast('Date due nomi diversi alle squadre', 'err'); return; }
      await send({ type: 'gridStart', setup });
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
        case 'teams': return setTab('scores');
        case 'show': shown = g.step; return render();
        case 'hide':
          // Prima si copre la parola, poi si avvisa il server: durante il passaggio non resta visibile
          shown = null;
          hiding = g.step;
          render();
          if (!(await send({ type: 'gridSeen' }))) { hiding = null; lastHtml = ''; render(); }
          return;
        case 'open':
          if (await confirmBox('Aprire la griglia adesso? Il tempo per disegnare finisce per tutti.', 'Apri la griglia')) { opened = g.step; send({ type: 'gridOpen' }); }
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
