'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { create } = require('../server/matches');

let n = 0;
const mk = () => { const db = { players: [], matches: [] }; return { db, m: create(db, { uid: (p) => p + (++n), colors: ['#111111', '#222222'] }) }; };
const table = (over) => Object.assign({ id: 't' + (++n), gameId: 'g1', type: 'local', createdAt: new Date().toISOString(), teams: [], players: [], participants: [] }, over);

test('i giocatori scritti a mano diventano giocatori dell\'app, senza doppioni', () => {
  const { db, m } = mk();
  const a = m.profileFor('Anna');
  assert.strictEqual(m.profileFor(' anna ').id, a.id);
  assert.strictEqual(m.profileFor({ profileId: a.id }).id, a.id);
  assert.strictEqual(db.players.length, 1);
});

test('punteggi per partita e per gioco, con vittorie e classifica', () => {
  const { m } = mk();
  const t1 = table({ players: [{ id: 'p1', name: 'Anna', score: 12 }, { id: 'p2', name: 'Bruno', score: 7 }] });
  m.finish(t1, { name: 'Gioco 1' });
  const t2 = table({ gameId: 'g2', teams: [{ id: 'A', name: 'Rosa', score: 3 }, { id: 'B', name: 'Blu', score: 5 }], players: [{ id: 'p1', name: 'Anna', teamId: 'A', score: 0 }, { id: 'p2', name: 'Bruno', teamId: 'B', score: 0 }] });
  m.finish(t2, { name: 'Gioco 2' });
  const anna = m.byName('Anna');
  const h = m.history(anna.id);
  assert.strictEqual(h.length, 2, 'due giochi separati');
  const g1 = h.find((x) => x.gameId === 'g1');
  const g2 = h.find((x) => x.gameId === 'g2');
  assert.deepStrictEqual([g1.played, g1.wins, g1.best], [1, 1, 12]);
  assert.deepStrictEqual([g2.played, g2.wins, g2.matches[0].score, g2.matches[0].team, g2.matches[0].rank], [1, 0, 3, 'Rosa', 2]);
  assert.deepStrictEqual([m.summary(anna).played, m.summary(anna).wins], [2, 1]);
});

test('uscire senza salvare cancella la partita dall\'archivio', () => {
  const { db, m } = mk();
  const t = table({ players: [{ id: 'p1', name: 'Carla', score: 4 }] });
  m.snapshot(t, { name: 'X' });
  assert.strictEqual(db.matches.length, 1);
  assert.strictEqual(db.matches[0].status, 'live');
  m.discard(t.id);
  assert.strictEqual(db.matches.length, 0);
  assert.strictEqual(m.history(m.byName('Carla').id).length, 0);
});

test('pareggio: stesso posto, entrambi vincono', () => {
  const { m } = mk();
  const t = table({ players: [{ id: 'a', name: 'A', score: 5 }, { id: 'b', name: 'B', score: 5 }, { id: 'c', name: 'C', score: 1 }] });
  const r = m.finish(t, { name: 'X' });
  assert.deepStrictEqual(r.players.map((p) => [p.rank, p.won]), [[1, true], [1, true], [3, false]]);
});
