'use strict';
const test = require('node:test');
const assert = require('node:assert');
const engine = require('../server/engine');
const ai = require('../server/ai');

const game = { id: 'g1', name: 'Test' };
const deck = { id: 'd1', name: 'Mazzo', cards: Array.from({ length: 10 }, (_, i) => ({ id: `c${i}`, name: `Carta ${i}`, image: `/x/${i}.png` })) };
const die = { id: 'x1', name: 'D6', faces: Array.from({ length: 6 }, (_, i) => ({ id: `f${i}`, label: String(i + 1) })) };
const ctx = { decks: [deck], dice: [die] };
const host = { id: 'h', name: 'Tavolo', isHost: true, teamId: null };

function local() {
  return engine.createTable({ game, decks: ctx.decks, dice: ctx.dice, type: 'local' });
}

test('pesca, scarta, rimescola gli scarti e ricomincia', () => {
  const t = local();
  engine.act(t, host, { type: 'draw', deck: 'd1', count: 3 }, ctx);
  assert.strictEqual(t.decks.d1.draw.length, 7);
  assert.strictEqual(t.decks.d1.drawn.length, 3);
  const first = t.decks.d1.drawn[0];
  engine.act(t, host, { type: 'discard', deck: 'd1', uid: first.uid }, ctx);
  assert.deepStrictEqual(t.decks.d1.discard, [first.cardId]);
  engine.act(t, host, { type: 'reshuffleDiscard', deck: 'd1' }, ctx);
  assert.strictEqual(t.decks.d1.draw.length, 8);
  assert.strictEqual(t.decks.d1.discard.length, 0);
  engine.act(t, host, { type: 'resetDeck', deck: 'd1' }, ctx);
  assert.strictEqual(t.decks.d1.draw.length, 10);
  assert.strictEqual(t.decks.d1.drawn.length, 0);
  // Nessuna carta persa o duplicata
  assert.deepStrictEqual([...t.decks.d1.draw].sort(), deck.cards.map((c) => c.id).sort());
});

test('la cronologia registra le carte nell\'ordine di pesca', () => {
  const t = local();
  for (let i = 0; i < 4; i++) engine.act(t, host, { type: 'draw', deck: 'd1', count: 1 }, ctx);
  const draws = t.history.filter((e) => e.type === 'draw');
  assert.strictEqual(draws.length, 4);
  assert.strictEqual(draws[0].cards[0], t.decks.d1.drawn[0].cardId);
  assert.ok(draws[0].at && draws[0].text.includes('pescato'));
});

test('mazzo vuoto: errore chiaro', () => {
  const t = local();
  engine.act(t, host, { type: 'draw', deck: 'd1', count: 10 }, ctx);
  assert.throws(() => engine.act(t, host, { type: 'draw', deck: 'd1', count: 1 }, ctx), /vuoto/);
});

test('dado: il risultato è una delle facce', () => {
  const t = local();
  const r = engine.act(t, host, { type: 'roll', dice: ['x1'] }, ctx);
  assert.ok(die.faces.some((f) => f.id === r.results[0].faceId));
  assert.strictEqual(t.dice.x1.faceId, r.results[0].faceId);
});

test('squadre, punteggi e turni', () => {
  const t = local();
  engine.act(t, host, { type: 'addTeam', name: 'Rossi' }, ctx);
  engine.act(t, host, { type: 'addTeam', name: 'Blu' }, ctx);
  const [a, b] = t.teams;
  engine.act(t, host, { type: 'score', target: 'team', id: a.id, delta: 5 }, ctx);
  engine.act(t, host, { type: 'score', target: 'team', id: b.id, set: 12 }, ctx);
  assert.strictEqual(a.score, 5);
  assert.strictEqual(b.score, 12);
  engine.act(t, host, { type: 'nextTurn' }, ctx);
  engine.act(t, host, { type: 'nextTurn' }, ctx);
  const v = engine.view(t, host);
  assert.strictEqual(v.turn.current.id, a.id);
  assert.strictEqual(v.turn.round, 2);
});

test('stanza: mazzo per squadra e pescate private', () => {
  const g = { id: 'g1', name: 'Test', roomRules: { playersCanEditScore: false, decks: { d1: { enabled: true, scope: 'team', visibility: 'owner' } } } };
  const t = engine.createTable({ game: g, decks: ctx.decks, dice: ctx.dice, type: 'room', hostName: 'Master' });
  assert.match(t.code, /^[A-Z2-9]{6}$/);
  const p1 = engine.join(t, { name: 'Anna', teamName: 'Rossi' }, ctx);
  const p2 = engine.join(t, { name: 'Bruno', teamName: 'Blu', players: ['Bruno', 'Carla'] }, ctx);
  const keys = Object.keys(t.decks);
  assert.strictEqual(keys.length, 2, 'un mazzo per ogni squadra');
  const k1 = keys.find((k) => t.decks[k].owner === p1.teamId);
  const k2 = keys.find((k) => t.decks[k].owner === p2.teamId);
  engine.act(t, p1, { type: 'draw', deck: k1, count: 2 }, ctx);
  assert.throws(() => engine.act(t, p2, { type: 'draw', deck: k1, count: 1 }, ctx), /altra squadra/);
  engine.act(t, p2, { type: 'draw', deck: k2, count: 1 }, ctx);

  const v2 = engine.view(t, p2);
  assert.ok(v2.decks[k1].drawn.every((d) => d.hidden && !d.cardId), 'Bruno non vede le carte di Anna');
  const hist2 = v2.history.find((e) => e.type === 'draw' && e.actor === 'Anna');
  assert.strictEqual(hist2.cards, null);
  assert.ok(!hist2.text.includes('Carta'), 'testo pubblico senza nomi delle carte');
  const v1 = engine.view(t, p1);
  assert.ok(v1.decks[k1].drawn.every((d) => d.cardId));
  const vh = engine.view(t, t.participants[0]);
  assert.ok(vh.decks[k1].drawn.every((d) => d.cardId), 'il master vede tutto');
  assert.ok(!JSON.stringify(v2).includes(t.participants[0].token), 'i token non vengono mai esposti');
  assert.strictEqual(v2.decks[k2].drawCount, 9);
  assert.ok(!('draw' in v2.decks[k2]), 'il mazzo coperto non viene rivelato');

  assert.throws(() => engine.act(t, p1, { type: 'score', target: 'team', id: p1.teamId, delta: 1 }, ctx), /master/);
  assert.throws(() => engine.act(t, p1, { type: 'notify', text: 'ciao' }, ctx), /master/);
  engine.act(t, t.participants[0], { type: 'notify', text: 'Attenzione!' }, ctx);
  assert.strictEqual(t.players.filter((p) => p.teamId === p2.teamId).length, 2);
});

test('stanza: chi è di turno può passarlo, gli altri no', () => {
  const t = engine.createTable({ game, decks: ctx.decks, dice: ctx.dice, type: 'room' });
  const a = engine.join(t, { name: 'A', teamName: 'Uno' }, ctx);
  const b = engine.join(t, { name: 'B', teamName: 'Due' }, ctx);
  assert.throws(() => engine.act(t, b, { type: 'nextTurn' }, ctx));
  engine.act(t, a, { type: 'nextTurn' }, ctx);
  assert.strictEqual(engine.view(t, b).turn.current.name, 'Due');
});

test('ricerca nei manuali per parole chiave', () => {
  const manuals = [{ id: 'm1', title: 'Regolamento', pages: [
    { n: 1, text: 'Preparazione: ogni giocatore riceve cinque carte.' },
    { n: 2, text: 'Quando il mazzo finisce, rimescolate gli scarti per formare un nuovo mazzo.' },
  ] }];
  const hits = ai.searchPages(manuals, 'cosa succede quando finisce il mazzo?');
  assert.strictEqual(hits[0].page, 2);
  assert.ok(hits[0].snippet.length > 0);
});

test('mazzo di gioco composto pescando coperte da più mazzi', () => {
  const mk = (id) => ({ id, name: `Mazzo ${id}`, cards: Array.from({ length: 8 }, (_, i) => ({ id: `${id}c${i}`, name: `${id}-${i}` })) });
  const decks = [mk('A'), mk('B'), mk('C')];
  const c3 = { decks, dice: [] };
  const t = engine.createTable({ game, decks, dice: [], type: 'local' });
  const { deck: cx } = engine.act(t, host, { type: 'buildDeck', name: 'Partita', sources: [{ deck: 'A', count: 5 }, { deck: 'B', count: 5 }, { deck: 'C', count: 5 }] }, c3);
  assert.strictEqual(t.decks[cx].draw.length, 15);
  for (const k of ['A', 'B', 'C']) assert.strictEqual(t.decks[k].draw.length, 3);
  const v = engine.view(t, host);
  assert.strictEqual(v.decks[cx].custom.size, 15);
  assert.ok(!('origin' in v.decks[cx].custom));
  // Si gioca come un mazzo normale
  engine.act(t, host, { type: 'draw', deck: cx, count: 4 }, c3);
  engine.act(t, host, { type: 'discard', deck: cx, all: true }, c3);
  engine.act(t, host, { type: 'resetDeck', deck: cx }, c3);
  assert.strictEqual(t.decks[cx].draw.length, 15);
  // Ricominciare un mazzo d'origine non duplica le carte del mazzo di gioco
  engine.act(t, host, { type: 'resetDeck', deck: 'A' }, c3);
  assert.strictEqual(t.decks.A.draw.length, 3);
  // Sopravvive alla sincronizzazione con il CMS
  engine.sync(t, decks, []);
  assert.ok(t.decks[cx]);
  assert.throws(() => engine.act(t, host, { type: 'buildDeck', sources: [{ deck: 'A', count: 9 }] }, c3), /solo 3 carte/);
  engine.act(t, host, { type: 'draw', deck: cx, count: 2 }, c3);
  engine.act(t, host, { type: 'dissolveDeck', deck: cx }, c3);
  assert.ok(!t.decks[cx]);
  for (const d of decks) assert.deepStrictEqual([...t.decks[d.id].draw].sort(), d.cards.map((c) => c.id).sort());
});

test('nelle stanze solo il master crea i mazzi di gioco', () => {
  const t = engine.createTable({ game, decks: ctx.decks, dice: ctx.dice, type: 'room', hostName: 'M' });
  const p = engine.join(t, { name: 'Ada', teamName: 'Rossi' }, ctx);
  assert.throws(() => engine.act(t, p, { type: 'buildDeck', sources: [{ deck: 'd1', count: 2 }] }, ctx), /Solo il master/);
  const h = t.participants[0];
  const { deck } = engine.act(t, h, { type: 'buildDeck', sources: [{ deck: 'd1', count: 4 }] }, ctx);
  engine.act(t, p, { type: 'draw', deck, count: 1 }, ctx);
  engine.act(t, h, { type: 'resetAll' }, ctx);
  assert.ok(!t.decks[deck]);
  assert.strictEqual(t.decks.d1.draw.length, 10);
});

test('una carta pescata si gira sul retro e si rigira', () => {
  const t = local();
  engine.act(t, host, { type: 'draw', deck: 'd1', count: 1 }, ctx);
  const c = t.decks.d1.drawn[0];
  engine.act(t, host, { type: 'flipCard', deck: 'd1', uid: c.uid, flipped: true }, ctx);
  assert.strictEqual(engine.view(t, host).decks.d1.drawn[0].flipped, true);
  engine.act(t, host, { type: 'flipCard', deck: 'd1', uid: c.uid }, ctx);
  assert.strictEqual(t.decks.d1.drawn[0].flipped, false);
  engine.act(t, host, { type: 'flipCard', deck: 'd1', uid: c.uid }, ctx);
  engine.act(t, host, { type: 'discard', deck: 'd1', uid: c.uid }, ctx);
  assert.deepStrictEqual(t.decks.d1.discard, [c.cardId]);
});
