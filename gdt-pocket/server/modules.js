'use strict';
// Moduli di gioco: modalità aggiuntive attivabili per singolo gioco dal CMS.
// Ogni modulo salva la sua configurazione in un campo del gioco (es. g.sharedGrid)
// e dichiara le risorse che occupa quando è attivo: due moduli attivi non possono
// usare la stessa risorsa (lo stesso mazzo, la stessa scheda dell'app…), così non
// si sovrappongono nel funzionamento del gioco.

const MODULES = [
  {
    id: 'sharedGrid',
    name: 'Griglia condivisa',
    claims: (c) => [`deck:${c.deckId}`, 'tab:grid'],
  },
  // Aggiungi qui i prossimi moduli: { id, name, claims(config) => [...] }
];

// Restituisce un messaggio d'errore se due moduli attivi si sovrappongono, altrimenti null.
function conflicts(game, decks = []) {
  const owner = {};
  for (const m of MODULES) {
    const c = game[m.id];
    if (!c || !c.enabled) continue;
    for (const k of m.claims(c)) {
      if (owner[k]) {
        const [kind, id] = k.split(':');
        const what = kind === 'deck' ? `il mazzo “${(decks.find((d) => d.id === id) || {}).name || id}”` : `la scheda “${id}” dell'app`;
        return `I moduli “${owner[k]}” e “${m.name}” usano entrambi ${what}: cambia la configurazione o disattivane uno`;
      }
      owner[k] = m.name;
    }
  }
  return null;
}

module.exports = { MODULES, conflicts };
