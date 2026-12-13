const test = require('node:test');
const assert = require('node:assert');
const { splitText, isTextDoc } = require('../public/admin/textdocs.js');

test('testo vuoto non crea sezioni', () => {
  assert.deepStrictEqual(splitText('  \n\n '), []);
});

test('testo breve resta in una sola sezione', () => {
  assert.deepStrictEqual(splitText('# Regole\r\n\r\nOgni giocatore pesca 2 carte.'), ['# Regole\n\nOgni giocatore pesca 2 carte.']);
});

test('testo lungo diviso in sezioni, preferendo i titoli, senza perdere testo', () => {
  const para = 'Il giocatore di turno lancia il dado e muove la pedina. '.repeat(12).trim();
  const text = ['# Preparazione', para, para, '# Turno di gioco', para, para, para, '## Fine partita', para].join('\n\n');
  const pages = splitText(text, 1500);
  assert.ok(pages.length >= 3);
  assert.ok(pages.every((p) => p.length <= 1500 + 10));
  assert.ok(pages.some((p) => p.startsWith('# Turno di gioco')));
  assert.strictEqual(pages.join('\n\n').replace(/\s+/g, ' '), text.replace(/\s+/g, ' '));
});

test('paragrafo enorme spezzato per frasi', () => {
  const pages = splitText('Frase di prova numero uno. '.repeat(400), 1000);
  assert.ok(pages.length > 5 && pages.every((p) => p.length <= 1000));
});

test('riconosce i formati di testo', () => {
  assert.ok(isTextDoc({ name: 'Regole.DOCX' }));
  assert.ok(isTextDoc({ name: 'note.md' }));
  assert.ok(!isTextDoc({ name: 'manuale.pdf' }));
});
