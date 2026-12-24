'use strict';
// Motore di gioco: tavoli (partita locale o stanza), mazzi, dadi, punteggi,
// turni, cronologia e filtri di visibilità per ogni partecipante.
const crypto = require('crypto');

const COLORS = ['#FF71CE', '#86CCCA', '#FFCE5C', '#6A7BB4', '#F7A56B', '#B39DDB', '#9ED39A', '#F49AC1'];
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function uid(prefix = '') {
  return prefix + crypto.randomBytes(6).toString('base64url');
}

function roomCode(existing) {
  for (;;) {
    let c = '';
    for (let i = 0; i < 6; i++) c += CODE_CHARS[crypto.randomInt(CODE_CHARS.length)];
    if (!existing.has(c)) return c;
  }
}

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

class GameError extends Error {}
const fail = (msg) => { throw new GameError(msg); };
// La «Griglia condivisa» vive in un modulo a parte (vedi grid.js).
const grid = require('./grid')({ shuffle, uid, log: (...x) => log(...x), fail });

// ---------- Regole ----------

function defaultRules(game, decks, dice) {
  const r = Object.assign({
    playersCanRoll: true,
    playersCanEditScore: false,
    playersCanManageTeams: false,
    showManuals: true,
    turns: true,
    chat: true,
    showScores: true,
    decks: {},
    dice: {},
  }, game.roomRules || {});
  r.decks = Object.assign({}, r.decks);
  r.dice = Object.assign({}, r.dice);
  for (const d of decks) {
    r.decks[d.id] = Object.assign({ enabled: true, scope: 'shared', visibility: 'public' }, r.decks[d.id] || {});
  }
  for (const d of dice) {
    r.dice[d.id] = Object.assign({ enabled: true }, r.dice[d.id] || {});
  }
  return r;
}

// Regole di una partita locale: tutto condiviso e visibile.
function localRules(game, decks, dice) {
  const r = defaultRules({}, decks, dice);
  Object.assign(r, { playersCanRoll: true, playersCanEditScore: true, playersCanManageTeams: true, showManuals: true, turns: true, chat: false });
  for (const k of Object.keys(r.decks)) r.decks[k] = { enabled: true, scope: 'shared', visibility: 'public' };
  return r;
}

// ---------- Creazione e sincronizzazione ----------

function createTable({ game, decks, dice, type, hostName, existingCodes }) {
  const isRoom = type === 'room';
  const t = {
    id: uid('t_'),
    gameId: game.id,
    type,
    code: isRoom ? roomCode(existingCodes || new Set()) : null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    closed: false,
    rules: isRoom ? defaultRules(game, decks, dice) : localRules(game, decks, dice),
    teams: [],
    players: [],
    participants: [],
    decks: {},
    dice: {},
    turn: { index: 0, round: 1 },
    history: [],
    seq: 0,
  };
  if (isRoom) {
    t.participants.push({ id: uid('p_'), token: uid('k_') + uid(), name: hostName || 'Master', teamId: null, isHost: true, joinedAt: t.createdAt });
  }
  sync(t, decks, dice);
  log(t, null, { type: 'system', text: isRoom ? `Stanza ${t.code} creata` : 'Nuova partita iniziata' });
  return t;
}

function deckKey(deckId, teamId) {
  return teamId ? `${deckId}@${teamId}` : deckId;
}

function newDeckState(def, owner) {
  return { deckId: def.id, owner: owner || null, draw: shuffle(def.cards.map((c) => c.id)), discard: [], drawn: [] };
}

// ---------- Mazzi di gioco (composti al tavolo pescando da altri mazzi) ----------

// Le carte finite in un mazzo di gioco non devono ricomparire nel mazzo d'origine.
function heldBy(t, key) {
  const out = new Set();
  for (const cx of Object.values(t.custom || {})) for (const [c, from] of Object.entries(cx.origin)) if (from === key) out.add(c);
  return out;
}
function dropHeld(t, key) {
  const held = heldBy(t, key);
  if (held.size) t.decks[key].draw = t.decks[key].draw.filter((c) => !held.has(c));
}
// Rimette le carte di un mazzo di gioco nei mazzi da cui erano state pescate.
function dissolve(t, id) {
  const cx = (t.custom || {})[id];
  const st = t.decks[id];
  const touched = new Set();
  if (cx) {
    delete t.custom[id];
    for (const [c, from] of Object.entries(cx.origin)) {
      const key = t.decks[from] ? from : t.decks[from.split('@')[0]] ? from.split('@')[0] : null;
      if (!key || key === id) continue;
      const o = t.decks[key];
      if (o.draw.includes(c) || o.discard.includes(c) || o.drawn.some((d) => d.cardId === c)) continue;
      o.draw.push(c);
      touched.add(key);
    }
  }
  for (const key of touched) shuffle(t.decks[key].draw);
  delete t.decks[id];
  delete t.rules.decks[id];
  return { cx, st, touched };
}

// Allinea il tavolo alle definizioni attuali (mazzi/dadi aggiunti o tolti dal CMS).
function sync(t, decks, dice) {
  const rules = t.rules;
  for (const d of decks) {
    if (!rules.decks[d.id]) {
      rules.decks[d.id] = t.type === 'room'
        ? { enabled: true, scope: 'shared', visibility: 'public' }
        : { enabled: true, scope: 'shared', visibility: 'public' };
    }
  }
  for (const d of dice) if (!rules.dice[d.id]) rules.dice[d.id] = { enabled: true };
  const wanted = new Set();
  for (const d of decks) {
    const r = rules.decks[d.id];
    if (!r.enabled) continue;
    if (r.scope === 'team') {
      for (const team of t.teams) wanted.add(deckKey(d.id, team.id));
    } else {
      wanted.add(d.id);
    }
  }
  for (const key of wanted) {
    if (!t.decks[key]) {
      const [deckId, teamId] = key.split('@');
      const def = decks.find((d) => d.id === deckId);
      t.decks[key] = newDeckState(def, teamId);
      dropHeld(t, key);
    }
  }
  const custom = t.custom || {};
  for (const id of Object.keys(custom)) if (t.decks[id]) wanted.add(id); else delete custom[id];
  for (const key of Object.keys(t.decks)) if (!wanted.has(key)) delete t.decks[key];
  // Carte cancellate dal CMS: toglile dalle pile.
  const all = new Set(decks.flatMap((d) => d.cards.map((c) => c.id)));
  for (const cx of Object.values(custom)) {
    for (const c of Object.keys(cx.origin)) if (!all.has(c)) delete cx.origin[c];
  }
  for (const st of Object.values(t.decks)) {
    const def = custom[st.deckId] ? null : decks.find((d) => d.id === st.deckId);
    const ids = def ? new Set(def.cards.map((c) => c.id)) : new Set(Object.keys(custom[st.deckId].origin));
    st.draw = st.draw.filter((c) => ids.has(c));
    st.discard = st.discard.filter((c) => ids.has(c));
    st.drawn = st.drawn.filter((c) => ids.has(c.cardId));
  }
}

// ---------- Cronologia ----------

function log(t, actor, entry) {
  const e = Object.assign({
    id: ++t.seq,
    at: new Date().toISOString(),
    actor: actor ? actor.name : 'Sistema',
    actorTeam: actor ? actor.teamId || null : null,
    visibleTo: null, // null = tutti; altrimenti id della squadra che può vederla
  }, entry);
  t.history.push(e);
  if (t.history.length > 5000) t.history.splice(0, t.history.length - 5000);
  t.updatedAt = e.at;
  return e;
}

// ---------- Permessi ----------

function teamName(t, teamId) {
  const team = t.teams.find((x) => x.id === teamId);
  return team ? team.name : '';
}

function canUseDeck(t, actor, key) {
  const st = t.decks[key];
  if (!st) fail('Mazzo non disponibile');
  if (t.type === 'local' || actor.isHost) return st;
  const r = t.rules.decks[st.deckId];
  if (!r || !r.enabled) fail('Mazzo non disponibile');
  if (r.scope === 'host') fail('Solo il master può usare questo mazzo');
  if (r.scope === 'team' && st.owner !== actor.teamId) fail('Questo mazzo appartiene a un\'altra squadra');
  return st;
}

function requireHost(t, actor) {
  if (t.type === 'room' && !actor.isHost) fail('Solo il master può farlo');
}

// ---------- Turni ----------

function turnOrder(t) {
  if (t.teams.length) return t.teams.map((x) => ({ kind: 'team', id: x.id, name: x.name }));
  return t.players.map((x) => ({ kind: 'player', id: x.id, name: x.name }));
}

function currentTurn(t) {
  const order = turnOrder(t);
  if (!order.length) return null;
  return order[t.turn.index % order.length];
}

// ---------- Azioni ----------

function act(t, actor, a, ctx) {
  const { decks, dice } = ctx;
  const deckDef = (id) => {
    const cx = (t.custom || {})[id];
    if (!cx) return decks.find((d) => d.id === id) || fail('Mazzo non trovato');
    const names = {};
    for (const d of decks) for (const c of d.cards) names[c.id] = c.name;
    return { id, name: cx.name, custom: true, cards: Object.keys(cx.origin).map((c) => ({ id: c, name: names[c] })) };
  };
  const who = actor.name + (actor.teamId && t.type === 'room' ? ` (${teamName(t, actor.teamId)})` : '');
  if (t.closed) fail('La stanza è chiusa');
  if (/^grid[A-Z]/.test(a.type)) return grid.act(t, actor, a, Object.assign({ colors: COLORS, resync: () => sync(t, decks, dice) }, ctx));

  switch (a.type) {
    // --- Mazzi ---
    case 'draw': {
      const st = canUseDeck(t, actor, a.deck);
      const def = deckDef(st.deckId);
      const n = Math.max(1, Math.min(100, parseInt(a.count, 10) || 1));
      if (!st.draw.length) fail('Il mazzo è vuoto: rimescola gli scarti o ricomincia');
      const got = st.draw.splice(0, n);
      const now = new Date().toISOString();
      for (const cardId of got) st.drawn.push({ uid: uid('d_'), cardId, by: actor.name, teamId: actor.teamId || null, at: now });
      const r = t.rules.decks[st.deckId] || {};
      const priv = t.type === 'room' && r.visibility === 'owner';
      const names = got.map((c) => (def.cards.find((x) => x.id === c) || {}).name).filter(Boolean);
      const text = `${who} ha pescato ${got.length} ${got.length === 1 ? 'carta' : 'carte'} da “${def.name}”` + (names.length ? `: ${names.join(', ')}` : '');
      log(t, actor, {
        type: 'draw', deck: a.deck, deckId: st.deckId, cards: got,
        text,
        publicText: priv ? `${who} ha pescato ${got.length} ${got.length === 1 ? 'carta' : 'carte'} da “${def.name}”` : null,
        visibleTo: priv ? (actor.teamId || '__host') : null,
        notify: t.type === 'room',
      });
      if (got.length < n) log(t, null, { type: 'system', text: `“${def.name}” è finito: pescate solo ${got.length} carte` });
      return { drawn: got };
    }
    case 'discard': {
      const st = canUseDeck(t, actor, a.deck);
      const def = deckDef(st.deckId);
      const uids = a.all ? st.drawn.filter((d) => canSeeDrawn(t, actor, st, d)).map((d) => d.uid) : [a.uid];
      const moved = [];
      for (const u of uids) {
        const i = st.drawn.findIndex((d) => d.uid === u);
        if (i < 0) continue;
        moved.push(st.drawn[i].cardId);
        st.discard.push(st.drawn[i].cardId);
        st.drawn.splice(i, 1);
      }
      if (!moved.length) fail('Nessuna carta da scartare');
      const names = moved.map((c) => (def.cards.find((x) => x.id === c) || {}).name).filter(Boolean);
      log(t, actor, { type: 'discard', deck: a.deck, deckId: st.deckId, cards: moved, text: `${who} ha scartato ${moved.length} ${moved.length === 1 ? 'carta' : 'carte'} di “${def.name}”` + (names.length ? `: ${names.join(', ')}` : '') });
      return {};
    }
    case 'returnToDeck': {
      const st = canUseDeck(t, actor, a.deck);
      const def = deckDef(st.deckId);
      const i = st.drawn.findIndex((d) => d.uid === a.uid);
      if (i < 0) fail('Carta non trovata');
      const [c] = st.drawn.splice(i, 1);
      if (a.position === 'bottom') st.draw.push(c.cardId);
      else st.draw.unshift(c.cardId);
      log(t, actor, { type: 'return', deck: a.deck, deckId: st.deckId, text: `${who} ha rimesso una carta ${a.position === 'bottom' ? 'in fondo' : 'in cima'} a “${def.name}”` });
      return {};
    }
    case 'flipCard': {
      // Gira una carta pescata per vederne il retro (e la rigira).
      const st = canUseDeck(t, actor, a.deck);
      const c = st.drawn.find((d) => d.uid === a.uid) || fail('Carta non trovata');
      if (!canSeeDrawn(t, actor, st, c)) fail('Non puoi girare questa carta');
      c.flipped = a.flipped === undefined ? !c.flipped : !!a.flipped;
      const def = deckDef(st.deckId);
      const name = (def.cards.find((x) => x.id === c.cardId) || {}).name;
      const r = t.rules.decks[st.deckId] || {};
      log(t, actor, { type: 'flip', deck: a.deck, deckId: st.deckId, text: `${who} ha girato ${c.flipped ? 'sul retro' : 'sul fronte'} ${name ? `“${name}”` : 'una carta'}`, publicText: t.type === 'room' && r.visibility === 'owner' ? `${who} ha girato una carta` : null, visibleTo: t.type === 'room' && r.visibility === 'owner' ? (actor.teamId || '__host') : null });
      return { flipped: c.flipped };
    }
    case 'shuffle': {
      const st = canUseDeck(t, actor, a.deck);
      shuffle(st.draw);
      log(t, actor, { type: 'shuffle', deck: a.deck, deckId: st.deckId, text: `${who} ha mescolato “${deckDef(st.deckId).name}”` });
      return {};
    }
    case 'reshuffleDiscard': {
      const st = canUseDeck(t, actor, a.deck);
      if (!st.discard.length) fail('Non ci sono carte scartate');
      const n = st.discard.length;
      st.draw.push(...st.discard);
      st.discard = [];
      shuffle(st.draw);
      log(t, actor, { type: 'shuffle', deck: a.deck, deckId: st.deckId, text: `${who} ha rimescolato ${n} carte scartate in “${deckDef(st.deckId).name}”` });
      return {};
    }
    case 'resetDeck': {
      const st = canUseDeck(t, actor, a.deck);
      const def = deckDef(st.deckId);
      Object.assign(st, newDeckState(def, st.owner));
      if (!def.custom) dropHeld(t, a.deck);
      log(t, actor, { type: 'reset', deck: a.deck, deckId: st.deckId, text: `${who} ha ricominciato “${def.name}” da capo (tutte le carte rimescolate)` });
      return {};
    }

    case 'buildDeck': {
      if (t.type === 'room' && !actor.isHost) fail('Solo il master può creare un mazzo di gioco');
      const req = (Array.isArray(a.sources) ? a.sources : [])
        .map((x) => ({ key: String(x.deck || ''), count: Math.max(0, Math.min(500, parseInt(x.count, 10) || 0)) }))
        .filter((x) => x.count > 0);
      if (!req.length) fail('Scegli quante carte pescare da almeno un mazzo');
      const seen = new Set();
      for (const x of req) {
        const st = canUseDeck(t, actor, x.key);
        if ((t.custom || {})[st.deckId]) fail('Non puoi pescare da un mazzo di gioco: scioglilo prima');
        if (seen.has(st.deckId)) fail('Hai scelto due volte lo stesso mazzo');
        seen.add(st.deckId);
        if (st.draw.length < x.count) fail(`“${deckDef(st.deckId).name}” ha solo ${st.draw.length} carte nel mazzo (ne hai chieste ${x.count})`);
      }
      const name = String(a.name || '').trim().slice(0, 40) || 'Mazzo di gioco';
      const id = uid('cx_');
      const origin = {};
      const parts = [];
      for (const x of req) {
        const st = t.decks[x.key];
        // Carte prese coperte dalla cima del mazzo (già mescolato): nessuno le vede.
        for (const c of st.draw.splice(0, x.count)) origin[c] = x.key;
        parts.push(`${x.count} da “${deckDef(st.deckId).name}”${st.owner ? ` (${teamName(t, st.owner)})` : ''}`);
      }
      t.custom = t.custom || {};
      t.custom[id] = { id, name, origin, parts: req.map((x) => ({ deckId: t.decks[x.key].deckId, count: x.count })), by: actor.name, at: new Date().toISOString() };
      const firstRule = t.rules.decks[t.decks[req[0].key].deckId] || {};
      t.rules.decks[id] = { enabled: true, scope: 'shared', visibility: req.some((x) => (t.rules.decks[t.decks[x.key].deckId] || {}).visibility === 'owner') ? 'owner' : (firstRule.visibility || 'public') };
      t.decks[id] = { deckId: id, owner: null, draw: shuffle(Object.keys(origin)), discard: [], drawn: [] };
      const n = Object.keys(origin).length;
      log(t, actor, { type: 'build', deck: id, deckId: id, text: `${who} ha creato il mazzo di gioco “${name}”: ${n} carte coperte (${parts.join(', ')}), mescolate`, notify: t.type === 'room' });
      return { deck: id };
    }
    case 'dissolveDeck': {
      if (t.type === 'room' && !actor.isHost) fail('Solo il master può sciogliere un mazzo di gioco');
      if (!(t.custom || {})[a.deck]) fail('Mazzo di gioco non trovato');
      const { cx } = dissolve(t, a.deck);
      log(t, actor, { type: 'reset', deck: a.deck, text: `${who} ha sciolto il mazzo di gioco “${cx.name}”: le carte sono tornate nei mazzi d'origine, rimescolate`, notify: t.type === 'room' });
      return {};
    }

    // --- Dadi ---
    case 'roll': {
      if (t.type === 'room' && !actor.isHost && !t.rules.playersCanRoll) fail('Il master non permette di lanciare i dadi');
      const ids = Array.isArray(a.dice) ? a.dice : [a.die];
      const results = [];
      for (const dieId of ids) {
        const die = dice.find((d) => d.id === dieId) || fail('Dado non trovato');
        if (t.type === 'room' && !(t.rules.dice[dieId] || {}).enabled) fail('Dado non disponibile');
        if (!die.faces.length) fail(`Il dado “${die.name}” non ha facce`);
        const face = die.faces[crypto.randomInt(die.faces.length)];
        t.dice[dieId] = { faceId: face.id, by: actor.name, at: new Date().toISOString(), n: ((t.dice[dieId] || {}).n || 0) + 1 };
        results.push({ dieId, faceId: face.id, label: face.label || `faccia ${die.faces.indexOf(face) + 1}`, dieName: die.name });
      }
      log(t, actor, {
        type: 'roll', results,
        text: `${who} ha lanciato ${results.map((r) => `“${r.dieName}” → ${r.label}`).join(', ')}`,
        notify: t.type === 'room',
      });
      return { results };
    }

    // --- Squadre e giocatori ---
    case 'addTeam': {
      if (t.type === 'room' && !actor.isHost && !t.rules.playersCanManageTeams) fail('Solo il master può creare squadre');
      const name = String(a.name || '').trim().slice(0, 40) || fail('Inserisci il nome della squadra');
      const team = { id: uid('tm_'), name, color: a.color || COLORS[t.teams.length % COLORS.length], score: 0 };
      t.teams.push(team);
      sync(t, decks, dice);
      log(t, actor, { type: 'team', text: `${who} ha creato la squadra “${name}”` });
      return { team };
    }
    case 'addPlayer': {
      if (t.type === 'room' && !actor.isHost && !t.rules.playersCanManageTeams && a.teamId !== actor.teamId) fail('Non puoi aggiungere giocatori ad altre squadre');
      const name = String(a.name || '').trim().slice(0, 40) || fail('Inserisci il nome del giocatore');
      if (a.teamId && !t.teams.some((x) => x.id === a.teamId)) fail('Squadra non trovata');
      const same = t.players.find((x) => (a.profileId && x.profileId === a.profileId) || (!a.profileId && x.name.toLowerCase() === name.toLowerCase()));
      if (same) fail(`“${same.name}” è già in questa partita`);
      const p = { id: uid('pl_'), name, teamId: a.teamId || null, score: 0, color: a.color || COLORS[(t.players.length + 3) % COLORS.length] };
      if (a.profileId) p.profileId = String(a.profileId);
      t.players.push(p);
      log(t, actor, { type: 'player', text: `${who} ha aggiunto il giocatore “${name}”` + (p.teamId ? ` alla squadra “${teamName(t, p.teamId)}”` : '') });
      return { player: p };
    }
    case 'updateTeam':
    case 'updatePlayer': {
      const list = a.type === 'updateTeam' ? t.teams : t.players;
      const item = list.find((x) => x.id === a.id) || fail('Elemento non trovato');
      const ownTeam = a.type === 'updateTeam' ? item.id === actor.teamId : item.teamId === actor.teamId;
      if (t.type === 'room' && !actor.isHost && !(t.rules.playersCanManageTeams || ownTeam)) fail('Non puoi modificare questo elemento');
      const old = item.name;
      if (a.name) item.name = String(a.name).trim().slice(0, 40);
      if (a.color) item.color = a.color;
      if (a.type === 'updatePlayer' && 'teamId' in a) item.teamId = a.teamId || null;
      log(t, actor, { type: 'edit', text: `${who} ha modificato “${old}”` + (old !== item.name ? ` → “${item.name}”` : '') });
      return {};
    }
    case 'removeTeam':
    case 'removePlayer': {
      if (t.type === 'room' && !actor.isHost && !t.rules.playersCanManageTeams) fail('Solo il master può eliminare');
      const list = a.type === 'removeTeam' ? t.teams : t.players;
      const i = list.findIndex((x) => x.id === a.id);
      if (i < 0) fail('Elemento non trovato');
      const [item] = list.splice(i, 1);
      if (a.type === 'removeTeam') {
        for (const p of t.players) if (p.teamId === item.id) p.teamId = null;
        sync(t, decks, dice);
      }
      log(t, actor, { type: 'edit', text: `${who} ha eliminato “${item.name}”` });
      return {};
    }
    case 'score': {
      const isTeam = a.target === 'team';
      const item = (isTeam ? t.teams : t.players).find((x) => x.id === a.id) || fail('Elemento non trovato');
      if (t.type === 'room' && !actor.isHost) {
        if (!t.rules.playersCanEditScore) fail('Solo il master può modificare i punteggi');
        const own = isTeam ? item.id === actor.teamId : item.teamId === actor.teamId;
        if (!own) fail('Puoi modificare solo i punteggi della tua squadra');
      }
      const before = item.score;
      if (a.set !== undefined && a.set !== null && a.set !== '') item.score = Number(a.set) || 0;
      else item.score = before + (Number(a.delta) || 0);
      const diff = item.score - before;
      log(t, actor, {
        type: 'score',
        text: `${who}: punteggio di “${item.name}” ${diff >= 0 ? '+' : ''}${diff} (${before} → ${item.score})`,
        notify: t.type === 'room',
      });
      return {};
    }

    // --- Turni e messaggi ---
    case 'nextTurn':
    case 'prevTurn': {
      const order = turnOrder(t);
      if (!order.length) fail('Aggiungi squadre o giocatori per gestire i turni');
      const cur = currentTurn(t);
      const isCurrent = cur && ((cur.kind === 'team' && cur.id === actor.teamId));
      if (t.type === 'room' && !actor.isHost && !(a.type === 'nextTurn' && isCurrent)) fail('Solo il master o chi è di turno può passare il turno');
      if (a.type === 'nextTurn') {
        t.turn.index++;
        if (t.turn.index % order.length === 0) t.turn.round++;
      } else if (t.turn.index > 0) {
        if (t.turn.index % order.length === 0) t.turn.round = Math.max(1, t.turn.round - 1);
        t.turn.index--;
      }
      const now = currentTurn(t);
      log(t, actor, { type: 'turn', text: `Round ${t.turn.round}: tocca a ${now.name}`, notify: true, turnOf: now });
      return {};
    }
    case 'setTurn': {
      requireHost(t, actor);
      const order = turnOrder(t);
      const i = order.findIndex((o) => o.id === a.id);
      if (i < 0) fail('Non trovato');
      const len = order.length;
      t.turn.index = (t.turn.round - 1) * len + i;
      log(t, actor, { type: 'turn', text: `Round ${t.turn.round}: tocca a ${order[i].name}`, notify: true, turnOf: order[i] });
      return {};
    }
    case 'notify': {
      requireHost(t, actor);
      const text = String(a.text || '').trim().slice(0, 300) || fail('Scrivi un messaggio');
      log(t, actor, { type: 'notify', text, notify: true, visibleTo: a.teamId || null, important: true });
      return {};
    }
    case 'chat': {
      if (t.type === 'room' && !actor.isHost && !t.rules.chat) fail('I messaggi sono disattivati');
      const text = String(a.text || '').trim().slice(0, 300) || fail('Scrivi un messaggio');
      log(t, actor, { type: 'chat', text: `${who}: ${text}`, notify: true });
      return {};
    }
    case 'note': {
      const text = String(a.text || '').trim().slice(0, 300) || fail('Scrivi una nota');
      log(t, actor, { type: 'note', text: `${who} — nota: ${text}` });
      return {};
    }
    case 'rules': {
      requireHost(t, actor);
      const r = a.rules || {};
      for (const k of ['playersCanRoll', 'playersCanEditScore', 'playersCanManageTeams', 'showManuals', 'turns', 'chat', 'showScores']) {
        if (k in r) t.rules[k] = !!r[k];
      }
      if (r.decks) for (const [k, v] of Object.entries(r.decks)) if (t.rules.decks[k]) Object.assign(t.rules.decks[k], pickDeckRule(v));
      if (r.dice) for (const [k, v] of Object.entries(r.dice)) if (t.rules.dice[k]) t.rules.dice[k].enabled = !!v.enabled;
      sync(t, decks, dice);
      log(t, actor, { type: 'system', text: 'Il master ha aggiornato le regole della stanza', notify: true });
      return {};
    }
    case 'resetAll': {
      requireHost(t, actor);
      for (const id of Object.keys(t.custom || {})) dissolve(t, id);
      for (const [k, st] of Object.entries(t.decks)) t.decks[k] = newDeckState(deckDef(st.deckId), st.owner);
      t.dice = {};
      for (const x of [...t.teams, ...t.players]) x.score = 0;
      t.turn = { index: 0, round: 1 };
      t.grid = null;
      log(t, actor, { type: 'reset', text: `${who} ha azzerato la partita (mazzi, dadi, punteggi e turni)`, notify: true });
      return {};
    }
    case 'close': {
      requireHost(t, actor);
      log(t, actor, { type: 'system', text: 'Il master ha chiuso la stanza', notify: true });
      t.closed = true;
      return {};
    }
    default:
      fail('Azione sconosciuta');
  }
}

function pickDeckRule(v) {
  const out = {};
  if ('enabled' in v) out.enabled = !!v.enabled;
  if (['shared', 'team', 'host'].includes(v.scope)) out.scope = v.scope;
  if (['public', 'owner'].includes(v.visibility)) out.visibility = v.visibility;
  return out;
}

// ---------- Ingresso nella stanza ----------

function join(t, { name, teamId, teamName: newTeam, players, profileId }, ctx) {
  if (t.closed) fail('La stanza è chiusa');
  const pname = String(name || '').trim().slice(0, 40) || fail('Inserisci il tuo nome');
  let team = teamId ? t.teams.find((x) => x.id === teamId) : null;
  if (!team && newTeam && String(newTeam).trim()) {
    const exists = t.teams.find((x) => x.name.toLowerCase() === String(newTeam).trim().toLowerCase());
    team = exists || { id: uid('tm_'), name: String(newTeam).trim().slice(0, 40), color: COLORS[t.teams.length % COLORS.length], score: 0 };
    if (!exists) {
      t.teams.push(team);
      sync(t, ctx.decks, ctx.dice);
      log(t, null, { type: 'team', text: `Nuova squadra: “${team.name}”`, notify: true });
    }
  }
  const p = { id: uid('p_'), token: uid('k_') + uid(), name: pname, teamId: team ? team.id : null, isHost: false, joinedAt: new Date().toISOString() };
  if (profileId) p.profileId = String(profileId);
  t.participants.push(p);
  const list = (Array.isArray(players) ? players : []).map((s) => String(s || '').trim()).filter(Boolean).slice(0, 12);
  for (const n of list) {
    if (!t.players.some((x) => x.name === n && x.teamId === p.teamId)) {
      t.players.push({ id: uid('pl_'), name: n.slice(0, 40), teamId: p.teamId, score: 0, color: COLORS[(t.players.length + 3) % COLORS.length] });
    }
  }
  log(t, null, { type: 'join', text: `Nuovo partecipante: ${pname}` + (team ? ` (squadra “${team.name}”)` : ' (spettatore)'), notify: true });
  return p;
}

// ---------- Vista filtrata ----------

function canSeeDrawn(t, viewer, st, d) {
  if (t.type === 'local' || viewer.isHost) return true;
  const r = t.rules.decks[st.deckId] || {};
  if (r.visibility !== 'owner') return true;
  return d.teamId ? d.teamId === viewer.teamId : d.by === viewer.name;
}

function view(t, viewer) {
  const decks = {};
  for (const [key, st] of Object.entries(t.decks)) {
    const r = t.rules.decks[st.deckId] || {};
    const usable = t.type === 'local' || viewer.isHost || (r.enabled && (r.scope === 'shared' || (r.scope === 'team' && st.owner === viewer.teamId)));
    decks[key] = {
      key,
      deckId: st.deckId,
      owner: st.owner,
      ownerName: st.owner ? teamName(t, st.owner) : null,
      usable,
      scope: r.scope,
      visibility: r.visibility,
      drawCount: st.draw.length,
      custom: (t.custom || {})[st.deckId] ? (({ name, parts, by, at, origin }) => ({ name, parts, by, at, size: Object.keys(origin).length }))(t.custom[st.deckId]) : null,
      discard: st.discard.slice(),
      drawn: st.drawn.map((d) => (canSeeDrawn(t, viewer, st, d) ? d : { uid: d.uid, hidden: true, by: d.by, teamId: d.teamId, at: d.at })),
    };
  }
  const history = t.history.map((e) => {
    if (!e.visibleTo || t.type === 'local' || viewer.isHost) return e;
    if (e.visibleTo === viewer.teamId) return e;
    if (e.type === 'draw' && !viewer.teamId && e.actor === viewer.name) return e;
    if (e.publicText) return Object.assign({}, e, { text: e.publicText, cards: null, hidden: true });
    return null;
  }).filter(Boolean);
  return {
    id: t.id,
    gameId: t.gameId,
    type: t.type,
    code: t.code,
    closed: t.closed,
    ended: t.ended || null,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    rules: t.rules,
    teams: t.teams,
    players: t.players,
    participants: t.participants.map(({ token, ...p }) => p),
    decks,
    dice: t.dice,
    turn: Object.assign({}, t.turn, { current: currentTurn(t), order: turnOrder(t) }),
    history,
    grid: grid.view(t, viewer),
    me: viewer.isHost !== undefined ? { id: viewer.id, name: viewer.name, teamId: viewer.teamId, isHost: !!viewer.isHost } : null,
  };
}

module.exports = { gridConfig: grid.config, createTable, sync, act, join, view, defaultRules, GameError, shuffle, COLORS };
