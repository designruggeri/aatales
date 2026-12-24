'use strict';
// «Griglia condivisa»: un solo smartphone passato tra i giocatori per giochi di
// disegno e deduzione. I disegni si fanno sulle plance fisiche; qui gestiamo
// parole segrete, timer, griglia, turni e punteggio.
//
// Ogni passaggio di stato incrementa `step`: un'azione che arriva con uno step
// diverso da quello attuale (doppio tocco, richiesta ripetuta) viene ignorata,
// così nessuna scelta viene registrata o premiata due volte.

const DEFAULTS = { enabled: false, deckId: '', rounds: 4, seconds: 120 };
const POINTS = { decoy: 1, drawn: -2 };

function config(game) {
  const c = Object.assign({}, DEFAULTS, (game && game.sharedGrid) || {});
  c.rounds = Math.max(1, Math.min(20, parseInt(c.rounds, 10) || DEFAULTS.rounds));
  c.seconds = Math.max(10, Math.min(1800, parseInt(c.seconds, 10) || DEFAULTS.seconds));
  c.enabled = !!c.enabled;
  return c;
}

const norm = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('it');

module.exports = function makeGrid({ shuffle, uid, log, fail }) {
  function deckState(t, g) {
    const st = t.decks[g.deckKey];
    if (!st) fail('Il mazzo delle parole non è disponibile: controllalo nel CMS');
    return st;
  }

  // Pesca `n` carte con parole tutte diverse tra loro (e da `taken`).
  // Lavora su copie: se le parole non bastano il mazzo resta com'era.
  function drawDistinct(st, def, n, taken) {
    const byId = Object.fromEntries(def.cards.map((c) => [c.id, c]));
    const used = new Set(taken);
    let draw = st.draw.slice();
    let discard = st.discard.slice();
    const got = [];
    const pass = () => {
      const rest = [];
      for (const id of draw) {
        const c = byId[id];
        const w = c && norm(c.name);
        if (got.length < n && w && !used.has(w)) { used.add(w); got.push({ cardId: id, word: c.name.trim() }); } else rest.push(id);
      }
      draw = rest;
    };
    pass();
    if (got.length < n && discard.length) { draw = draw.concat(shuffle(discard)); discard = []; pass(); }
    if (got.length < n) {
      const distinct = new Set(def.cards.map((c) => norm(c.name)).filter(Boolean)).size;
      fail(`Il mazzo “${def.name}” non ha abbastanza parole diverse: ne servono ${n + taken.size} per round, ne contiene ${distinct}`);
    }
    st.draw = draw;
    st.discard = discard;
    return got;
  }

  function startRound(t, deckDef) {
    const g = t.grid;
    const st = deckState(t, g);
    const def = deckDef(st.deckId);
    // Ordine di passaggio: si alterna tra le squadre partendo da quella che inizia.
    const a = g.players.filter((p) => p.teamId === g.teams[g.startTeam]);
    const b = g.players.filter((p) => p.teamId === g.teams[1 - g.startTeam]);
    const order = [];
    for (let i = 0; i < Math.max(a.length, b.length); i++) { if (a[i]) order.push(a[i]); if (b[i]) order.push(b[i]); }
    const words = drawDistinct(st, def, order.length * 2, new Set());
    g.assign = order.map((p, i) => ({ playerId: p.id, name: p.name, teamId: p.teamId, cardId: words[i].cardId, word: words[i].word }));
    g.decoyCards = words.slice(order.length);
    g.decoys = g.decoyCards.length;
    g.reveal = 0;
    g.seen = {};
    g.tiles = [];
    g.elim = 0;
    g.last = null;
    g.endsAt = null;
    g.turnTeam = g.startTeam;
    g.status = 'reveal';
  }

  function endRound(t) {
    const g = t.grid;
    const st = t.decks[g.deckKey];
    if (st) {
      const ids = g.tiles.length ? g.tiles.map((x) => x.cardId) : g.assign.map((x) => x.cardId).concat((g.decoyCards || []).map((x) => x.cardId));
      const set = new Set(ids);
      st.draw = st.draw.filter((id) => !set.has(id));
      for (const id of ids) if (!st.discard.includes(id)) st.discard.unshift(id);
    }
  }

  function syncTurn(t) {
    const g = t.grid;
    const i = t.teams.findIndex((x) => x.id === g.teams[g.turnTeam]);
    if (i >= 0) t.turn.index = i;
  }

  const teamOf = (t, id) => t.teams.find((x) => x.id === id) || { name: '?', id };

  function act(t, actor, a, ctx) {
    const { decks, game } = ctx;
    const deckDef = (id) => decks.find((d) => d.id === id) || fail('Mazzo non trovato');
    const g = t.grid;
    const stale = () => g && a.step != null && Number(a.step) !== g.step;
    const room = t.type === 'room';
    const host = !room || !!actor.isHost;
    // In stanza: sceglie e passa il turno chi è nella squadra di turno (o il master)
    const inTurn = () => host || actor.teamId === g.teams[g.turnTeam];
    const inGame = () => host || g.teams.includes(actor.teamId);

    switch (a.type) {
      case 'gridStart': {
        if (room && !actor.isHost) fail('Solo il master può avviare la griglia');
        if (g && stale()) return { ignored: true };
        if (g && !['final'].includes(g.status) && !a.force) fail('C\'è già una partita in corso');
        const cfg = config(game);
        // Squadre create al volo dalla schermata di preparazione
        const chosen = [];
        if (!room && Array.isArray(a.setup)) {
          for (const s of a.setup.slice(0, 2)) {
            const name = String((s && s.name) || '').trim().slice(0, 40);
            if (!name) continue;
            let team = t.teams.find((x) => x.name.toLowerCase() === name.toLowerCase());
            if (!team) { team = { id: uid('tm_'), name, color: s.color || ctx.colors[t.teams.length % ctx.colors.length], score: 0 }; t.teams.push(team); }
            // Giocatori scelti dalla lista dell'app ({profileId, name}) o scritti a mano (nome)
            const list = (Array.isArray(s.players) ? s.players : []).map((x) => (typeof x === 'string' ? { name: x } : x || {}))
              .map((x) => ({ name: String(x.name || '').trim().slice(0, 40), profileId: x.profileId ? String(x.profileId) : null })).filter((x) => x.name).slice(0, 12);
            for (const x of list) {
              const same = t.players.find((p) => (x.profileId && p.profileId === x.profileId) || (!x.profileId && p.name.toLowerCase() === x.name.toLowerCase() && p.teamId === team.id));
              if (same) { same.teamId = team.id; continue; }
              const p = { id: uid('pl_'), name: x.name, teamId: team.id, score: 0, color: ctx.colors[(t.players.length + 3) % ctx.colors.length] };
              if (x.profileId) p.profileId = x.profileId;
              t.players.push(p);
            }
            // Chi non è più in nessuna delle due squadre esce dalla griglia (resta in partita senza squadra)
            team.gridKeep = list;
            chosen.push(team.id);
          }
          for (const tm of t.teams) {
            if (!tm.gridKeep) continue;
            const keep = tm.gridKeep;
            delete tm.gridKeep;
            for (const p of t.players) {
              if (p.teamId !== tm.id) continue;
              if (!keep.some((x) => (x.profileId && p.profileId === x.profileId) || (!x.profileId && p.name.toLowerCase() === x.name.toLowerCase()))) p.teamId = null;
            }
          }
          ctx.resync();
        }
        // In stanza ogni telefono entrato in una squadra è un giocatore
        const pool = room ? t.participants.filter((p) => p.teamId) : t.players;
        const withPeople = (tm) => pool.some((p) => p.teamId === tm.id);
        const teams = (chosen.length === 2 ? chosen.map((id) => t.teams.find((x) => x.id === id)) : t.teams).filter(withPeople).slice(0, 2);
        if (teams.length < 2) fail(room ? 'Servono due squadre, ciascuna con almeno un telefono: i giocatori entrano nella stanza scegliendo la squadra' : 'Servono due squadre, ciascuna con almeno un giocatore');
        const deckId = (cfg.deckId && decks.some((d) => d.id === cfg.deckId)) ? cfg.deckId : (decks[0] && decks[0].id);
        if (!deckId) fail('Questo gioco non ha un mazzo di parole: aggiungilo nel CMS');
        if (g) endRound(t);
        t.grid = {
          step: (g ? g.step : 0) + 1,
          rounds: cfg.rounds,
          seconds: cfg.seconds,
          deckKey: deckId,
          teams: teams.map((x) => x.id),
          mode: room ? 'room' : 'local',
          players: pool.filter((p) => teams.some((tm) => tm.id === p.teamId)).map((p) => ({ id: p.id, name: p.name, teamId: p.teamId })),
          scores: Object.fromEntries(teams.map((x) => [x.id, 0])),
          round: 1,
          startTeam: 0,
          history: [],
        };
        try { startRound(t, deckDef); } catch (e) { t.grid = g || null; throw e; }
        syncTurn(t);
        log(t, actor, { type: 'grid', text: `Griglia condivisa: nuova partita (${teams.map((x) => x.name).join(' contro ')}, ${cfg.rounds} round)` });
        return {};
      }
      case 'gridSeen': {
        if (!g || g.status !== 'reveal') return { ignored: true };
        if (room) {
          // Ognuno legge la sua parola sul proprio telefono, tutti insieme.
          // Il master può far partire il timer anche se manca qualcuno.
          if (a.all) {
            if (!actor.isHost) fail('Solo il master può avviare il timer');
            if (stale()) return { ignored: true };
            for (const x of g.assign) g.seen[x.playerId] = true;
          } else {
            const mine = g.assign.find((x) => x.playerId === actor.id);
            if (!mine || g.seen[mine.playerId]) return { ignored: true };
            g.seen[mine.playerId] = true;
          }
          g.reveal = g.assign.filter((x) => g.seen[x.playerId]).length;
        } else {
          if (stale()) return { ignored: true };
          g.reveal++;
        }
        g.step++;
        if (g.reveal >= g.assign.length) {
          g.status = 'drawing';
          g.endsAt = Date.now() + g.seconds * 1000;
          log(t, actor, { type: 'grid', text: `Griglia condivisa, round ${g.round}: tutti hanno la parola, si disegna` });
        }
        return {};
      }
      case 'gridOpen': {
        if (!g || stale() || g.status !== 'drawing') return { ignored: true };
        // In stanza solo il master può chiudere prima il tempo
        if (room && !actor.isHost && Date.now() < g.endsAt - 1500) fail('Il tempo per disegnare non è ancora finito');
        const tiles = g.assign.map((x) => ({ cardId: x.cardId, word: x.word, kind: 'drawn', playerId: x.playerId }))
          .concat(g.decoyCards.map((x) => ({ cardId: x.cardId, word: x.word, kind: 'decoy', playerId: null })));
        g.tiles = shuffle(tiles).map((x) => Object.assign({ id: uid('w_'), out: null }, x));
        g.status = 'grid';
        g.endsAt = null;
        g.turnTeam = g.startTeam;
        g.step++;
        syncTurn(t);
        return {};
      }
      case 'gridPick': {
        if (!g || stale() || g.status !== 'grid') return { ignored: true };
        if (!inTurn()) fail(`Tocca a “${teamOf(t, g.teams[g.turnTeam]).name}”`);
        const tile = g.tiles.find((x) => x.id === a.tileId);
        if (!tile || tile.out) return { ignored: true };
        const teamId = g.teams[g.turnTeam];
        const correct = tile.kind === 'decoy';
        const points = correct ? POINTS.decoy : POINTS.drawn;
        tile.out = { teamId, correct, points, at: new Date().toISOString() };
        g.scores[teamId] = (g.scores[teamId] || 0) + points;
        const team = t.teams.find((x) => x.id === teamId);
        if (team) team.score = (team.score || 0) + points;
        g.elim++;
        g.last = { tileId: tile.id, word: tile.word, correct, points, teamId };
        g.status = 'feedback';
        g.step++;
        log(t, actor, { type: 'score', text: `Griglia, round ${g.round}: “${teamOf(t, teamId).name}” elimina “${tile.word}” — ${correct ? 'era un\'esca, +1' : 'era una parola disegnata, −2'}` });
        return { result: g.last };
      }
      case 'gridPass': {
        if (!g || stale() || g.status !== 'feedback') return { ignored: true };
        if (!inTurn()) fail(`Il turno lo passa “${teamOf(t, g.teams[g.turnTeam]).name}”`);
        g.step++;
        g.last = null;
        if (g.elim >= g.decoys) {
          g.status = 'roundEnd';
          endRound(t);
          g.history.push({ round: g.round, scores: Object.assign({}, g.scores) });
          log(t, actor, { type: 'grid', text: `Griglia condivisa: fine del round ${g.round} (${g.teams.map((id) => `${teamOf(t, id).name} ${g.scores[id]}`).join(' · ')})` });
        } else {
          g.turnTeam = 1 - g.turnTeam;
          g.status = 'grid';
        }
        syncTurn(t);
        return {};
      }
      case 'gridNextRound': {
        if (!g || stale() || g.status !== 'roundEnd') return { ignored: true };
        if (!inGame()) fail('Solo i giocatori o il master possono proseguire');
        g.step++;
        if (g.round >= g.rounds) {
          g.status = 'final';
          // I punti della griglia vanno nei punteggi della partita
          if (!g.folded) { for (const tm of t.teams) if (g.scores[tm.id]) tm.score = (Number(tm.score) || 0) + g.scores[tm.id]; g.folded = true; }
          const [x, y] = g.teams;
          const res = g.scores[x] === g.scores[y] ? 'pareggio' : `vince “${teamOf(t, g.scores[x] > g.scores[y] ? x : y).name}”`;
          log(t, actor, { type: 'grid', text: `Griglia condivisa: partita finita, ${res}`, notify: false });
          return {};
        }
        g.round++;
        g.startTeam = 1 - g.startTeam;
        startRound(t, deckDef);
        syncTurn(t);
        return {};
      }
      case 'gridReset': {
        if (!g) return {};
        if (room && !actor.isHost) fail('Solo il master può interrompere la griglia');
        if (!['roundEnd', 'final'].includes(g.status)) endRound(t);
        t.grid = null;
        log(t, actor, { type: 'grid', text: 'Griglia condivisa: partita interrotta' });
        return {};
      }
      default:
        fail('Azione sconosciuta');
    }
    return {};
  }

  // Vista: le parole segrete escono solo quando servono.
  function view(t, viewer) {
    const g = t.grid;
    if (!g) return null;
    const open = g.status === 'roundEnd' || g.status === 'final';
    const room = g.mode === 'room';
    // Parola visibile: a fine round a tutti; in stanza al suo giocatore finché disegna;
    // sul telefono unico solo a chi lo tiene in mano durante il passaggio.
    const canSee = (x, i) => open || (room
      ? !!viewer && x.playerId === viewer.id && (g.status === 'reveal' || g.status === 'drawing')
      : g.status === 'reveal' && i === g.reveal);
    return {
      mode: g.mode || 'local',
      seen: room ? g.assign.filter((x) => g.seen && g.seen[x.playerId]).map((x) => x.playerId) : [],
      step: g.step,
      status: g.status,
      round: g.round,
      rounds: g.rounds,
      seconds: g.seconds,
      remaining: g.endsAt ? Math.max(0, g.endsAt - Date.now()) : null,
      teams: g.teams,
      scores: g.scores,
      startTeam: g.startTeam,
      turnTeam: g.turnTeam,
      decoys: g.decoys,
      elim: g.elim,
      reveal: g.reveal,
      history: g.history,
      assign: g.assign.map((x, i) => (canSee(x, i) ? { playerId: x.playerId, name: x.name, teamId: x.teamId, word: x.word, cardId: x.cardId } : { playerId: x.playerId, name: x.name, teamId: x.teamId, word: null })),
      tiles: g.tiles.map((x) => (x.out || open ? { id: x.id, word: x.word, cardId: x.cardId, kind: x.kind, playerId: x.playerId, out: x.out } : { id: x.id, word: x.word, cardId: x.cardId, out: null })),
      last: g.last,
    };
  }

  return { act, view, config, POINTS };
};

module.exports.config = config;
module.exports.DEFAULTS = DEFAULTS;
