'use strict';
const test = require('node:test');
const assert = require('node:assert');
const engine = require('../server/engine');

// 30 parole, con alcuni doppioni di testo (carte diverse, stessa parola)
const WORDS = ['Mela', 'Treno', 'Gatto', 'Faro', 'Nuvola', 'Chiave', 'Ponte', 'Razzo', 'Ombrello', 'Vulcano',
  'Pinguino', 'Chitarra', 'Castello', 'Ancora', 'Cactus', 'Drago', 'Bussola', 'Lampada', 'Balena', 'Corona'];
const cards = WORDS.map((w, i) => ({ id: `c${i}`, name: w, image: '' }))
  .concat([{ id: 'dup1', name: 'mela', image: '' }, { id: 'dup2', name: ' Treno ', image: '' }, { id: 'dup3', name: 'GATTO', image: '' }]);
const deck = { id: 'words', name: 'Parole', cards };
const game = { id: 'g1', name: 'Linee', sharedGrid: { enabled: true, deckId: 'words', rounds: 4, seconds: 120 } };
const ctx = { decks: [deck], dice: [], game };
const host = { id: 'local', name: 'Tavolo', isHost: true, teamId: null };

function setup() {
  const t = engine.createTable({ game, decks: ctx.decks, dice: [], type: 'local' });
  engine.act(t, host, { type: 'gridStart', setup: [
    { name: 'Rossi', players: ['Anna', 'Bruno', 'Carla'] },
    { name: 'Blu', players: ['Dario', 'Elena', 'Fabio'] },
  ] }, ctx);
  return t;
}
const v = (t) => engine.view(t, host).grid;
const step = (t, type, extra = {}) => engine.act(t, host, Object.assign({ type, step: t.grid.step }, extra), ctx);

function toGrid(t) {
  for (let i = 0; i < 6; i++) {
    const g = v(t);
    assert.strictEqual(g.status, 'reveal');
    // Solo la parola di chi ha il telefono è visibile
    assert.strictEqual(g.assign.filter((x) => x.word).length, 1);
    assert.ok(g.assign[i].word);
    step(t, 'gridSeen');
  }
  assert.strictEqual(v(t).status, 'drawing');
  assert.ok(v(t).remaining > 119000);
  assert.ok(v(t).assign.every((x) => !x.word), 'durante il disegno le parole restano nascoste');
  step(t, 'gridOpen');
}

test('griglia condivisa: 6 giocatori in due squadre da 3, quattro round', () => {
  const t = setup();
  const [A, B] = t.grid.teams;
  assert.strictEqual(t.teams.length, 2);
  assert.strictEqual(t.players.length, 6);
  // Ordine di passaggio alternato tra le squadre
  assert.deepStrictEqual(t.grid.assign.map((x) => x.name), ['Anna', 'Dario', 'Bruno', 'Elena', 'Carla', 'Fabio']);
  toGrid(t);

  let g = v(t);
  assert.strictEqual(g.status, 'grid');
  assert.strictEqual(g.tiles.length, 12);
  assert.strictEqual(t.grid.tiles.filter((x) => x.kind === 'drawn').length, 6);
  assert.strictEqual(t.grid.tiles.filter((x) => x.kind === 'decoy').length, 6);
  // Parole tutte distinte anche con doppioni nel mazzo
  assert.strictEqual(new Set(t.grid.tiles.map((x) => x.word.trim().toLowerCase())).size, 12);
  // All'apertura tutte le carte hanno la stessa forma: nessun indizio nella vista
  assert.ok(g.tiles.every((x) => Object.keys(x).sort().join() === 'cardId,id,out,word'));
  assert.strictEqual(g.turnTeam, 0);

  // Prima squadra elimina un'esca: +1
  const decoy = t.grid.tiles.find((x) => x.kind === 'decoy');
  const s1 = t.grid.step;
  step(t, 'gridPick', { tileId: decoy.id });
  assert.strictEqual(t.grid.scores[A], 1);
  assert.strictEqual(t.teams.find((x) => x.id === A).score, 1);
  assert.strictEqual(v(t).last.correct, true);
  // Doppio tocco: stessa richiesta ripetuta, nessun punto in più
  const r = engine.act(t, host, { type: 'gridPick', step: s1, tileId: decoy.id }, ctx);
  assert.strictEqual(r.ignored, true);
  const other = t.grid.tiles.find((x) => !x.out);
  assert.strictEqual(engine.act(t, host, { type: 'gridPick', step: t.grid.step, tileId: other.id }, ctx).ignored, true, 'durante il riscontro non si elimina');
  assert.strictEqual(t.grid.scores[A], 1);
  assert.strictEqual(t.grid.elim, 1);
  // La carta eliminata non è più selezionabile
  step(t, 'gridPass');
  assert.strictEqual(step(t, 'gridPick', { tileId: decoy.id }).ignored, true);
  assert.strictEqual(t.grid.scores[A], 1);

  // Seconda squadra elimina una parola disegnata (anche dell'altra squadra): −2
  assert.strictEqual(v(t).turnTeam, 1);
  const drawnA = t.grid.tiles.find((x) => x.kind === 'drawn' && t.grid.players.find((p) => p.id === x.playerId).teamId === A);
  step(t, 'gridPick', { tileId: drawnA.id });
  assert.strictEqual(t.grid.scores[B], -2);
  assert.strictEqual(t.grid.scores[A], 1);
  assert.strictEqual(v(t).last.points, -2);
  step(t, 'gridPass');

  // Altre 4 eliminazioni (anche sbagliate): dopo la sesta, riepilogo del round
  for (let i = 0; i < 4; i++) {
    assert.strictEqual(v(t).status, 'grid');
    const tile = t.grid.tiles.find((x) => !x.out && (i % 2 ? x.kind === 'drawn' : x.kind === 'decoy'));
    step(t, 'gridPick', { tileId: tile.id });
    step(t, 'gridPass');
  }
  g = v(t);
  assert.strictEqual(g.status, 'roundEnd');
  assert.strictEqual(g.elim, 6);
  assert.ok(g.assign.every((x) => x.word && x.name), 'a fine round si rivelano parole e giocatori');
  assert.ok(g.tiles.every((x) => x.kind));
  // Le 12 carte del round sono finite negli scarti
  assert.strictEqual(t.decks.words.discard.length, 12);

  // Round 2: inizia la seconda squadra
  step(t, 'gridNextRound');
  assert.strictEqual(t.grid.round, 2);
  assert.strictEqual(t.grid.startTeam, 1);
  assert.strictEqual(t.grid.assign[0].teamId, B);
  toGrid(t);
  assert.strictEqual(v(t).turnTeam, 1);
  const used2 = t.grid.tiles.map((x) => x.word.toLowerCase());
  assert.strictEqual(new Set(used2).size, 12);

  // Chiudi i round restanti
  for (let round = 2; round <= 4; round++) {
    if (round > 2) toGrid(t);
    while (t.grid.status === 'grid') {
      step(t, 'gridPick', { tileId: t.grid.tiles.find((x) => !x.out && x.kind === 'decoy').id });
      step(t, 'gridPass');
    }
    assert.strictEqual(t.grid.status, 'roundEnd');
    step(t, 'gridNextRound');
  }
  assert.strictEqual(t.grid.status, 'final');
  assert.strictEqual(t.grid.history.length, 4);
});

test('griglia condivisa: mazzo con poche parole diverse', () => {
  const small = { id: 'words', name: 'Parole', cards: [{ id: 'a', name: 'Uno' }, { id: 'b', name: 'uno' }, { id: 'c', name: 'Due' }] };
  const t = engine.createTable({ game, decks: [small], dice: [], type: 'local' });
  assert.throws(() => engine.act(t, host, { type: 'gridStart', setup: [{ name: 'A', players: ['x'] }, { name: 'B', players: ['y'] }] }, { decks: [small], dice: [], game }), /abbastanza parole diverse/);
  assert.ok(!t.grid);
  assert.strictEqual(t.decks.words.draw.length, 3);
});

test('griglia condivisa in stanza: un telefono per giocatore', () => {
  const t = engine.createTable({ game, decks: ctx.decks, dice: [], type: 'room', hostName: 'Master', existingCodes: new Set() });
  const master = t.participants[0];
  const ph = {};
  for (const [n, tm] of [['Anna', 'Rosa'], ['Dario', 'Blu'], ['Bruno', 'Rosa'], ['Elena', 'Blu'], ['Carla', 'Rosa'], ['Fabio', 'Blu']]) ph[n] = engine.join(t, { name: n, teamName: tm }, ctx);
  const spectator = engine.join(t, { name: 'Zoe' }, ctx);
  assert.throws(() => engine.act(t, ph.Anna, { type: 'gridStart' }, ctx), /master/);
  engine.act(t, master, { type: 'gridStart' }, ctx);
  const g = t.grid;
  const [A, B] = g.teams;
  assert.strictEqual(g.mode, 'room');
  assert.strictEqual(g.assign.length, 6);
  // Ognuno vede solo la propria parola; master e spettatori nessuna
  for (const n of Object.keys(ph)) {
    const vg = engine.view(t, ph[n]).grid;
    assert.deepStrictEqual(vg.assign.filter((x) => x.word).map((x) => x.name), [n]);
  }
  assert.strictEqual(engine.view(t, master).grid.assign.filter((x) => x.word).length, 0);
  assert.strictEqual(engine.view(t, spectator).grid.assign.filter((x) => x.word).length, 0);
  // Tutti leggono insieme, in qualsiasi ordine; una conferma ripetuta non conta
  for (const n of ['Fabio', 'Anna', 'Elena', 'Bruno', 'Carla']) engine.act(t, ph[n], { type: 'gridSeen' }, ctx);
  assert.strictEqual(engine.act(t, ph.Anna, { type: 'gridSeen' }, ctx).ignored, true);
  assert.strictEqual(engine.act(t, spectator, { type: 'gridSeen' }, ctx).ignored, true);
  assert.strictEqual(t.grid.status, 'reveal');
  assert.strictEqual(engine.view(t, master).grid.seen.length, 5);
  engine.act(t, ph.Dario, { type: 'gridSeen' }, ctx);
  assert.strictEqual(t.grid.status, 'drawing');
  // Durante il disegno ognuno può rivedere la sua parola
  assert.ok(engine.view(t, ph.Dario).grid.assign.find((x) => x.name === 'Dario').word);
  assert.throws(() => engine.act(t, ph.Anna, { type: 'gridOpen', step: t.grid.step }, ctx), /non è ancora finito/);
  engine.act(t, master, { type: 'gridOpen', step: t.grid.step }, ctx);
  assert.strictEqual(t.grid.status, 'grid');
  assert.ok(engine.view(t, ph.Anna).grid.assign.every((x) => !x.word), 'in griglia le parole restano segrete');
  // Sceglie solo la squadra di turno; due telefoni della stessa squadra insieme: vale il primo
  const decoy = t.grid.tiles.find((x) => x.kind === 'decoy');
  const other = t.grid.tiles.find((x) => x.kind === 'decoy' && x !== decoy);
  assert.throws(() => engine.act(t, ph.Dario, { type: 'gridPick', step: t.grid.step, tileId: decoy.id }, ctx), /Tocca a/);
  const s0 = t.grid.step;
  engine.act(t, ph.Anna, { type: 'gridPick', step: s0, tileId: decoy.id }, ctx);
  assert.strictEqual(engine.act(t, ph.Bruno, { type: 'gridPick', step: s0, tileId: other.id }, ctx).ignored, true);
  assert.strictEqual(t.grid.scores[A], 1);
  assert.strictEqual(t.teams.find((x) => x.id === A).score, 1);
  assert.throws(() => engine.act(t, ph.Elena, { type: 'gridPass', step: t.grid.step }, ctx), /turno/);
  engine.act(t, ph.Carla, { type: 'gridPass', step: t.grid.step }, ctx);
  // Blu elimina una parola disegnata: −2
  const drawn = t.grid.tiles.find((x) => x.kind === 'drawn');
  engine.act(t, ph.Elena, { type: 'gridPick', step: t.grid.step, tileId: drawn.id }, ctx);
  assert.strictEqual(t.grid.scores[B], -2);
  engine.act(t, ph.Elena, { type: 'gridPass', step: t.grid.step }, ctx);
  while (t.grid.status === 'grid') {
    const who = t.grid.turnTeam === 0 ? ph.Anna : ph.Dario;
    engine.act(t, who, { type: 'gridPick', step: t.grid.step, tileId: t.grid.tiles.find((x) => !x.out).id }, ctx);
    engine.act(t, who, { type: 'gridPass', step: t.grid.step }, ctx);
  }
  assert.strictEqual(t.grid.status, 'roundEnd');
  assert.strictEqual(t.grid.elim, 6);
  assert.ok(engine.view(t, spectator).grid.assign.every((x) => x.word));
  assert.throws(() => engine.act(t, spectator, { type: 'gridNextRound', step: t.grid.step }, ctx), /giocatori o il master/);
  engine.act(t, ph.Fabio, { type: 'gridNextRound', step: t.grid.step }, ctx);
  assert.strictEqual(t.grid.startTeam, 1);
  assert.strictEqual(t.grid.assign[0].teamId, B);
  // Il master può far partire il timer anche se qualcuno non conferma
  engine.act(t, ph.Anna, { type: 'gridSeen' }, ctx);
  assert.throws(() => engine.act(t, ph.Anna, { type: 'gridSeen', all: true }, ctx), /master/);
  engine.act(t, master, { type: 'gridSeen', all: true, step: t.grid.step }, ctx);
  assert.strictEqual(t.grid.status, 'drawing');
  assert.throws(() => engine.act(t, ph.Anna, { type: 'gridReset' }, ctx), /master/);
});
