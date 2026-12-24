// GDT Pocket — giocatori dell'app: scelta dalla lista, schede con i punteggi per gioco e per partita.
(function () {
  const { esc, api, toast, modal, confirmBox, initials, colorFor, icon, skeleton } = window.GDT;

  // ---------- Elenco in memoria (si aggiorna da solo) ----------
  let cache = null;
  let loading = null;
  function all(force) {
    if (cache && !force) return Promise.resolve(cache);
    if (!loading || force) loading = api('/api/players').then((l) => { cache = l; fillDatalist(); return l; }).catch(() => cache || []).finally(() => { loading = null; });
    return loading;
  }
  function byName(name) {
    const n = String(name || '').trim().toLowerCase();
    return (cache || []).find((p) => p.name.toLowerCase() === n) || null;
  }
  async function create(name, color) {
    const p = await api('/api/players', { method: 'POST', body: { name, color } });
    if (cache) cache.push(p);
    fillDatalist();
    return p;
  }
  // Suggerimenti per i campi «nome»: <input list="gdtPlayerNames">
  function fillDatalist() {
    let dl = document.getElementById('gdtPlayerNames');
    if (!dl) { dl = document.createElement('datalist'); dl.id = 'gdtPlayerNames'; document.body.appendChild(dl); }
    dl.innerHTML = (cache || []).map((p) => `<option value="${esc(p.name)}"></option>`).join('');
  }

  const avatar = (p, cls = '') => `<span class="pp-av ${cls}" style="--c:${esc(p.color || colorFor(p.name))}">${esc(initials(p.name))}</span>`;
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  function rel(iso) {
    if (!iso) return '';
    const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
    if (s < 60) return 'adesso';
    if (s < 3600) return `${Math.round(s / 60)} min fa`;
    if (s < 86400) return `${Math.round(s / 3600)} ore fa`;
    const d = Math.round(s / 86400);
    if (d < 7) return d === 1 ? 'ieri' : `${d} giorni fa`;
    return new Date(iso).toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: 'numeric' });
  }
  const day = (iso) => new Date(iso).toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: 'numeric' });

  // ---------- Scelta dei giocatori ----------
  // Risolve con { players: [{profileId, name}], teamId } oppure null.
  function pick({ title = 'Scegli i giocatori', exclude = [], teams = null, teamId = '', okLabel = 'Aggiungi', allowNoTeam = true } = {}) {
    return new Promise((resolve) => {
      const chosen = new Map();
      let done = false;
      const m = modal({
        title,
        body: `<div class="pp">
            <form class="pp-new" id="ppNew"><input class="input" name="name" placeholder="Nuovo giocatore: scrivi il nome" maxlength="40" autocomplete="off"><button class="btn navy">${icon('plus')} Crea</button></form>
            <input class="input sm pp-search" id="ppSearch" type="search" placeholder="Cerca tra i giocatori…" aria-label="Cerca tra i giocatori">
            <div class="pp-list" id="ppList">${skeleton('block', 2)}</div>
            ${teams && teams.length ? `<div class="field" style="margin:.8rem 0 0"><label class="f">Squadra</label><select class="input" id="ppTeam">${allowNoTeam ? '<option value="">Senza squadra</option>' : ''}${teams.map((t) => `<option value="${esc(t.id)}" ${t.id === teamId ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></div>` : ''}
          </div>`,
        footer: `<button class="btn" data-close>Annulla</button><button class="btn primary" id="ppOk" disabled>${esc(okLabel)}</button>`,
        onClose: () => { if (!done) resolve(null); },
      });
      const $ = (s) => m.el.querySelector(s);
      const ex = new Set(exclude.filter(Boolean));
      const okBtn = $('#ppOk');
      const update = () => { okBtn.disabled = !chosen.size; okBtn.textContent = chosen.size ? `${okLabel} (${chosen.size})` : okLabel; };
      const draw = () => {
        const q = $('#ppSearch').value.trim().toLowerCase();
        const list = (cache || []).filter((p) => !q || p.name.toLowerCase().includes(q));
        $('#ppList').innerHTML = list.length ? list.map((p) => {
          const off = ex.has(p.id);
          return `<button type="button" class="pp-chip ${chosen.has(p.id) ? 'on' : ''}" data-id="${esc(p.id)}" ${off ? 'disabled' : ''} aria-pressed="${chosen.has(p.id)}">
            ${avatar(p)}<span class="pp-n"><b>${esc(p.name)}</b><small>${off ? 'già in partita' : p.played ? plural(p.played, 'partita', 'partite') : 'nuovo'}</small></span>${chosen.has(p.id) ? icon('check') : ''}</button>`;
        }).join('') : `<div class="pp-empty">${(cache || []).length ? 'Nessun giocatore con questo nome: crealo qui sopra.' : 'Non ci sono ancora giocatori: crea il primo qui sopra.'}</div>`;
      };
      all(true).then(draw);
      $('#ppSearch').addEventListener('input', draw);
      $('#ppList').addEventListener('click', (e) => {
        const b = e.target.closest('[data-id]');
        if (!b || b.disabled) return;
        const p = cache.find((x) => x.id === b.dataset.id);
        if (chosen.has(p.id)) chosen.delete(p.id); else chosen.set(p.id, p);
        draw(); update();
      });
      $('#ppNew').addEventListener('submit', async (e) => {
        e.preventDefault();
        const inp = e.target.name;
        const name = inp.value.trim();
        if (!name) return;
        let p = byName(name);
        if (p && ex.has(p.id)) { toast(`“${p.name}” è già in partita`, 'err'); return; }
        if (!p) { try { p = await create(name); } catch (err) { toast(err.message, 'err'); return; } }
        chosen.set(p.id, p);
        inp.value = '';
        $('#ppSearch').value = '';
        draw(); update();
      });
      okBtn.addEventListener('click', () => {
        done = true;
        const team = $('#ppTeam');
        m.close();
        resolve({ players: [...chosen.values()].map((p) => ({ profileId: p.id, name: p.name })), teamId: team ? team.value : '' });
      });
    });
  }

  // ---------- Risultati di una partita terminata ----------
  function resultsHtml(m) {
    const byRank = (a, b) => (a.rank || 99) - (b.rank || 99);
    const medal = (r) => (r === 1 ? `<span class="res-medal">${icon('crown')}</span>` : `<span class="res-rank">${r}°</span>`);
    if (m.teams && m.teams.length) {
      const rows = [...m.teams.map((t) => ({ t })), ...m.players.filter((p) => !p.team).map((p) => ({ p }))].sort((a, b) => byRank(a.t || a.p, b.t || b.p));
      return `<ol class="res-list">${rows.map(({ t, p }) => (t
        ? `<li class="${t.rank === 1 ? 'win' : ''}" style="--c:${esc(t.color || '#888')}">${medal(t.rank)}<span class="grow"><b>${esc(t.name)}</b><small>${m.players.filter((x) => x.team === t.name).map((x) => esc(x.name)).join(', ') || '—'}</small></span><b class="res-pts">${esc(t.score)}</b></li>`
        : `<li class="${p.won ? 'win' : ''}">${medal(p.rank)}<span class="grow"><b>${esc(p.name)}</b></span><b class="res-pts">${esc(p.score)}</b></li>`)).join('')}</ol>`;
    }
    return `<ol class="res-list">${m.players.slice().sort(byRank).map((p) => `<li class="${p.won ? 'win' : ''}">${medal(p.rank)}<span class="grow"><b>${esc(p.name)}</b></span><b class="res-pts">${esc(p.score)}</b></li>`).join('')}</ol>`;
  }
  function showResults(m) {
    const winners = m.players.filter((p) => p.won);
    const head = !m.players.length ? 'Partita chiusa: non c’erano giocatori, quindi nessun punteggio è stato registrato.'
      : winners.length ? `${winners.length > 1 && !m.teams.length ? 'Pareggio! Vincono' : 'Vince'} <b>${esc(m.teams.length && winners[0].team ? winners[0].team : winners.map((w) => w.name).join(', '))}</b>` : 'Partita registrata.';
    const r = modal({
      title: `Partita terminata · ${m.gameName || ''}`,
      body: `<p style="margin-top:0">${head}</p>${m.players.length ? resultsHtml(m) : ''}<p class="small muted">I punteggi sono salvati nella scheda di ogni giocatore, sotto ${esc(m.gameName || 'questo gioco')}.</p>`,
      footer: `<a class="btn" href="#/players" data-close>${icon('users')} Giocatori</a><button class="btn primary" data-close>Ok</button>`,
    });
    all(true);
    return r;
  }

  // ---------- Pagina «Giocatori» ----------
  async function listScreen($app) {
    $app.innerHTML = `<div class="section-title"><h2>Giocatori</h2><span class="squig" aria-hidden="true"></span></div>
      <div class="panel" style="margin-bottom:1.2rem"><div class="panel-b">
        <form class="ask" id="newPlayer"><input class="input" name="name" placeholder="Nome del nuovo giocatore" maxlength="40" autocomplete="off" required><button class="btn primary">${icon('plus')} Crea giocatore</button></form>
        <p class="small muted" style="margin:.6rem 0 0">I giocatori si possono anche creare mentre prepari una partita o le squadre. Ogni punteggio resta legato alla partita e al gioco in cui è stato fatto.</p>
      </div></div>
      <input class="input sm" id="pfFilter" type="search" placeholder="Cerca un giocatore…" style="max-width:280px;margin-bottom:1rem" aria-label="Cerca un giocatore">
      <div id="pfList">${skeleton('cards', 4)}</div>`;
    const list = await all(true);
    const draw = () => {
      const q = document.getElementById('pfFilter').value.trim().toLowerCase();
      const l = list.filter((p) => !q || p.name.toLowerCase().includes(q));
      document.getElementById('pfList').innerHTML = l.length ? `<div class="pf-grid">${l.map((p) => `<a class="pf-card" href="#/players/${esc(p.id)}">
          ${avatar(p, 'lg')}<span class="pf-info"><b>${esc(p.name)}</b>
          <small>${p.played ? `${plural(p.played, 'partita', 'partite')} · ${plural(p.wins, 'vittoria', 'vittorie')} · ${plural(p.games, 'gioco', 'giochi')}` : 'Nessuna partita terminata'}</small></span>${icon('chevronRight')}</a>`).join('')}</div>`
        : `<div class="panel"><div class="empty"><span class="big">${icon('users')}</span>${list.length ? 'Nessun giocatore con questo nome.' : 'Non ci sono ancora giocatori.'}</div></div>`;
    };
    document.getElementById('pfFilter').addEventListener('input', draw);
    draw();
    document.getElementById('newPlayer').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const p = await create(e.target.name.value);
        toast(`Giocatore “${p.name}” creato`, 'ok');
        listScreen($app);
      } catch (err) { toast(err.message, 'err'); }
    });
  }

  async function detailScreen($app, id) {
    $app.innerHTML = skeleton('block', 4);
    let d;
    try { d = await api(`/api/players/${encodeURIComponent(id)}`); } catch (e) {
      $app.innerHTML = `<div class="empty"><span class="big">${icon('alert')}</span>${esc(e.message)}<br><a class="btn primary" href="#/players">Tutti i giocatori</a></div>`;
      return;
    }
    const p = d.player;
    const games = d.games;
    const rankTxt = (x) => (x.status !== 'done' ? '<span class="tag orange">in corso</span>' : x.won ? `<span class="tag green">${icon('crown')} 1° su ${x.of}</span>` : `<span class="tag">${x.rank}° su ${x.of}</span>`);
    $app.innerHTML = `<a class="btn ghost sm" href="#/players">${icon('chevronLeft')} Tutti i giocatori</a>
      <div class="pf-head">${avatar(p, 'xl')}<div class="grow"><h1>${esc(p.name)}</h1>
        <div class="pf-stats"><span><b>${p.played}</b> ${p.played === 1 ? 'partita' : 'partite'}</span><span><b>${p.wins}</b> ${p.wins === 1 ? 'vittoria' : 'vittorie'}</span><span><b>${p.games}</b> ${p.games === 1 ? 'gioco' : 'giochi'}</span></div></div>
        <div class="row"><button class="btn" id="pfEdit">${icon('pencil')} Modifica</button><button class="btn ghost danger" id="pfDel">${icon('trash')} Elimina</button></div></div>
      ${games.length ? games.map((g) => `<div class="panel pf-game">
          <div class="panel-h"><h2>${esc(g.gameName || 'Gioco')}</h2><span class="spacer"></span>
            <span class="pf-gstats"><span><b>${g.played}</b> ${g.played === 1 ? 'partita' : 'partite'}</span><span><b>${g.wins}</b> ${g.wins === 1 ? 'vittoria' : 'vittorie'}</span>${g.best != null ? `<span>record <b>${esc(g.best)}</b></span><span>media <b>${esc(g.avg)}</b></span>` : ''}</span></div>
          <div class="panel-b tight"><table class="pf-table"><thead><tr><th>Data</th><th>Squadra</th><th>Punti</th><th>Risultato</th><th class="hide-sm">Con</th></tr></thead><tbody>
            ${g.matches.map((x) => `<tr><td>${esc(day(x.date))}</td><td>${x.team ? esc(x.team) : '<span class="muted">—</span>'}</td><td class="mono"><b>${esc(x.score)}</b>${x.team && x.ownScore ? `<small class="muted"> (suoi ${esc(x.ownScore)})</small>` : ''}</td><td>${rankTxt(x)}</td>
              <td class="hide-sm small">${x.opponents.map((o) => (o.profileId ? `<a href="#/players/${esc(o.profileId)}">${esc(o.name)}</a>` : esc(o.name))).join(', ') || '—'}</td></tr>`).join('')}
          </tbody></table></div></div>`).join('')
        : `<div class="panel"><div class="empty"><span class="big">${icon('trophy')}</span>${esc(p.name)} non ha ancora partite. Quando una partita viene <b>terminata</b>, i punteggi compaiono qui, divisi per gioco.</div></div>`}`;
    document.getElementById('pfEdit').onclick = () => {
      const m = modal({
        title: 'Modifica giocatore',
        body: `<div class="field"><label class="f">Nome</label><input class="input" id="pfName" value="${esc(p.name)}" maxlength="40"></div>
          <div class="field"><label class="f">Colore</label><input type="color" id="pfColor" value="${esc(p.color && p.color.startsWith('#') ? p.color : '#6A7BB4')}"></div>`,
        footer: '<button class="btn" data-close>Annulla</button><button class="btn primary" id="pfSave">Salva</button>',
      });
      m.el.querySelector('#pfSave').onclick = async () => {
        try {
          await api(`/api/players/${encodeURIComponent(p.id)}`, { method: 'PUT', body: { name: m.el.querySelector('#pfName').value, color: m.el.querySelector('#pfColor').value } });
          m.close(); all(true); detailScreen($app, id);
        } catch (e) { toast(e.message, 'err'); }
      };
    };
    document.getElementById('pfDel').onclick = async () => {
      if (!(await confirmBox(`Eliminare “${p.name}” dai giocatori? Le partite già giocate restano, con il suo nome.`, 'Elimina'))) return;
      await api(`/api/players/${encodeURIComponent(p.id)}`, { method: 'DELETE' });
      all(true);
      location.hash = '#/players';
    };
  }

  window.GDTPlayers = { all, byName, create, pick, avatar, showResults, resultsHtml, listScreen, detailScreen, rel };
})();
