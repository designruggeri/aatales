'use strict';
// Giocatori dell'app (anagrafica condivisa) e archivio delle partite con i punteggi.
// Il punteggio di un giocatore appartiene sempre a una partita di un gioco: non esiste un totale unico.

const norm = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('it');

function create(db, { uid, colors }) {
  if (!Array.isArray(db.players)) db.players = [];
  if (!Array.isArray(db.matches)) db.matches = [];

  // ---------- Giocatori ----------
  function findProfile(id) {
    return db.players.find((p) => p.id === id) || null;
  }
  function byName(name) {
    const n = norm(name);
    return n ? db.players.find((p) => norm(p.name) === n) || null : null;
  }
  function addProfile(name, color) {
    const clean = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    if (!clean) throw Object.assign(new Error('Inserisci il nome del giocatore'), { status: 400 });
    const dup = byName(clean);
    if (dup) return dup;
    const p = { id: uid('pf_'), name: clean, color: /^#[0-9a-f]{6}$/i.test(color || '') ? color : colors[db.players.length % colors.length], createdAt: new Date().toISOString() };
    db.players.push(p);
    return p;
  }
  // Un giocatore scelto dalla lista (profileId) o scritto a mano (nome): se il nome è nuovo nasce il giocatore.
  function profileFor(x) {
    if (!x) return null;
    if (typeof x === 'string') return addProfile(x);
    if (x.profileId) { const p = findProfile(x.profileId); if (p) return p; }
    return x.name ? addProfile(x.name, x.color) : null;
  }
  function renameProfile(id, { name, color }) {
    const p = findProfile(id);
    if (!p) return null;
    if (name !== undefined) {
      const clean = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 40);
      if (!clean) throw Object.assign(new Error('Il nome non può essere vuoto'), { status: 400 });
      const dup = byName(clean);
      if (dup && dup.id !== id) throw Object.assign(new Error(`Esiste già un giocatore “${dup.name}”`), { status: 400 });
      p.name = clean;
      // Il nome nuovo compare anche nelle partite archiviate
      for (const m of db.matches) for (const e of m.players) if (e.profileId === id) e.name = clean;
    }
    if (color && /^#[0-9a-f]{6}$/i.test(color)) p.color = color;
    return p;
  }
  function removeProfile(id) {
    const before = db.players.length;
    db.players = db.players.filter((p) => p.id !== id);
    // Le partite restano, con il nome com'era
    for (const m of db.matches) for (const e of m.players) if (e.profileId === id) e.profileId = null;
    return db.players.length !== before;
  }

  // Ogni giocatore del tavolo viene collegato a un giocatore dell'app (lo crea se serve).
  function linkTable(t) {
    for (const p of t.players) {
      if (p.profileId && findProfile(p.profileId)) continue;
      const prof = profileFor(p.name);
      if (prof) p.profileId = prof.id;
    }
    for (const p of t.participants || []) {
      if (p.isHost && !p.teamId) continue;
      if (p.profileId && findProfile(p.profileId)) continue;
      const prof = profileFor(p.name);
      if (prof) p.profileId = prof.id;
    }
  }

  // ---------- Risultati di una partita ----------
  // Classifica a pari merito (1, 1, 3…)
  function ranks(list) {
    const sorted = list.slice().sort((a, b) => b.score - a.score);
    const out = new Map();
    sorted.forEach((x, i) => out.set(x, i && sorted[i - 1].score === x.score ? out.get(sorted[i - 1]) : i + 1));
    return out;
  }

  function results(t) {
    // Punti della Griglia condivisa non ancora sommati alle squadre (partita interrotta a metà)
    const extra = t.grid && !t.grid.folded ? t.grid.scores || {} : {};
    const teams = t.teams.map((x) => ({ id: x.id, name: x.name, color: x.color, score: (Number(x.score) || 0) + (extra[x.id] || 0) }));
    const players = t.players.map((p) => ({ id: p.id, profileId: p.profileId || null, name: p.name, teamId: p.teamId && teams.some((x) => x.id === p.teamId) ? p.teamId : null, score: Number(p.score) || 0 }));
    // In stanza anche i telefoni entrati in una squadra sono giocatori
    for (const p of t.participants || []) {
      if (!p.teamId || players.some((x) => (p.profileId && x.profileId === p.profileId) || norm(x.name) === norm(p.name))) continue;
      players.push({ id: p.id, profileId: p.profileId || null, name: p.name, teamId: p.teamId, score: 0 });
    }
    const usedTeams = teams.filter((x) => players.some((p) => p.teamId === x.id) || x.score);
    // Squadre e giocatori senza squadra sono in un'unica classifica
    const solo = players.filter((p) => !p.teamId);
    const rank = ranks([...usedTeams, ...solo]);
    const contenders = usedTeams.length + solo.length;
    const outTeams = usedTeams.map((x) => ({ name: x.name, color: x.color, score: x.score, rank: rank.get(x) }));
    const outPlayers = players.map((p) => {
      const tm = p.teamId ? usedTeams.find((x) => x.id === p.teamId) : null;
      const r = tm ? rank.get(tm) : rank.get(p);
      return { profileId: p.profileId, name: p.name, team: tm ? tm.name : null, score: tm ? tm.score : p.score, ownScore: p.score, rank: r, won: contenders > 1 && r === 1 };
    });
    return { teams: outTeams, players: outPlayers };
  }

  function record(t, game, status) {
    linkTable(t);
    const r = results(t);
    let m = db.matches.find((x) => x.id === t.id);
    if (!m) { m = { id: t.id, startedAt: t.createdAt || new Date().toISOString() }; db.matches.push(m); }
    Object.assign(m, {
      gameId: t.gameId,
      gameName: game ? game.name : m.gameName || '',
      type: t.type,
      code: t.code || null,
      status,
      updatedAt: new Date().toISOString(),
      teams: r.teams,
      players: r.players,
    });
    if (status === 'done') m.endedAt = m.updatedAt;
    return m;
  }
  // Una partita in corso viene archiviata solo se ha qualcuno che gioca.
  const worthSaving = (t) => t.players.length || t.teams.length || (t.participants || []).some((p) => p.teamId);
  function snapshot(t, game) {
    if (t.finished) return null;
    if (!worthSaving(t)) return null;
    return record(t, game, 'live');
  }
  function finish(t, game) {
    const m = record(t, game, 'done');
    t.finished = true;
    return m;
  }
  function discard(tableId) {
    db.matches = db.matches.filter((m) => m.id !== tableId);
  }
  // Le partite «in corso» il cui tavolo non esiste più vengono tolte
  function prune(tables) {
    const ids = new Set(tables.map((t) => t.id));
    db.matches = db.matches.filter((m) => m.status === 'done' || ids.has(m.id));
  }

  // ---------- Statistiche di un giocatore, per gioco ----------
  function history(profileId) {
    const games = new Map();
    const list = db.matches.filter((m) => m.players.some((e) => e.profileId === profileId)).sort((a, b) => (b.endedAt || b.updatedAt).localeCompare(a.endedAt || a.updatedAt));
    for (const m of list) {
      const e = m.players.find((x) => x.profileId === profileId);
      if (!games.has(m.gameId)) games.set(m.gameId, { gameId: m.gameId, gameName: m.gameName, matches: [] });
      games.get(m.gameId).matches.push({
        id: m.id,
        status: m.status,
        date: m.endedAt || m.updatedAt,
        type: m.type,
        team: e.team,
        score: e.score,
        ownScore: e.ownScore,
        rank: e.rank,
        won: !!e.won,
        of: m.teams.length ? m.teams.length + m.players.filter((x) => !x.team).length : m.players.length,
        opponents: m.players.filter((x) => x !== e).map((x) => ({ name: x.name, team: x.team, score: x.score, profileId: x.profileId })),
        teams: m.teams,
      });
    }
    const out = [...games.values()].map((g) => {
      const done = g.matches.filter((x) => x.status === 'done');
      const scores = done.map((x) => x.score);
      return Object.assign(g, {
        played: done.length,
        wins: done.filter((x) => x.won).length,
        best: scores.length ? Math.max(...scores) : null,
        avg: scores.length ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10 : null,
        live: g.matches.length - done.length,
      });
    });
    return out;
  }
  function summary(p) {
    const done = db.matches.filter((m) => m.status === 'done');
    const mine = done.filter((m) => m.players.some((e) => e.profileId === p.id));
    return Object.assign({}, p, {
      played: mine.length,
      wins: mine.filter((m) => m.players.find((e) => e.profileId === p.id).won).length,
      games: new Set(mine.map((m) => m.gameId)).size,
      lastAt: mine.reduce((a, m) => ((m.endedAt || '') > a ? m.endedAt : a), '') || null,
    });
  }

  return { findProfile, byName, addProfile, profileFor, renameProfile, removeProfile, linkTable, results, snapshot, finish, discard, prune, history, summary };
}

module.exports = { create, norm };
