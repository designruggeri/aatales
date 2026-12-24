'use strict';
const test = require('node:test');
const assert = require('node:assert');
const modules = require('../server/modules');

test('i moduli attivi non possono usare la stessa risorsa', () => {
  modules.MODULES.push({ id: 'fake', name: 'Finto', claims: (c) => [`deck:${c.deckId}`] });
  try {
    const decks = [{ id: 'd1', name: 'Parole' }, { id: 'd2', name: 'Altro' }];
    const g = { sharedGrid: { enabled: true, deckId: 'd1' }, fake: { enabled: true, deckId: 'd1' } };
    assert.match(modules.conflicts(g, decks), /Griglia condivisa.*Finto.*“Parole”/);
    g.fake.deckId = 'd2';
    assert.strictEqual(modules.conflicts(g, decks), null);
    g.fake.deckId = 'd1'; g.fake.enabled = false;
    assert.strictEqual(modules.conflicts(g, decks), null);
  } finally { modules.MODULES.pop(); }
});
