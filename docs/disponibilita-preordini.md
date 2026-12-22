# MÖVAT! — Disponibilità e preordini

Aggiornamento di dicembre 2026: MÖVAT! è quasi esaurito e sono previste nuove copie.

**Nessuna data di uscita della ristampa va pubblicata** (banner, FAQ, avviso sul rifornimento nel CMS): scelta del 22/12/2026.

## Dove si gestiscono i dati: una sola fonte

Disponibilità e preordini si gestiscono **solo nel CMS della web-app**, sezione **Rivenditori**
(`https://movat.busalogistica.it/admin/#/rivenditori`). Da lì li leggono:

- la web-app, nella voce **Dove trovarlo** (`https://movat.busalogistica.it/#/dove-trovarlo`);
- il sito, nella pagina MÖVAT! (`https://www.busalogistica.it/movat/`): le etichette nelle schede dei negozi.

Per ogni negozio si indicano:

- le **copie disponibili**, se le conosci. Il numero resta interno: 0 diventa “Esaurito”, fino alla soglia diventa “Ultime copie”, oltre diventa “Copie disponibili”;
- oppure lo **stato** scelto a mano. “Da verificare” non mostra nessuna etichetta: usalo finché il negozio non ha confermato;
- **Accetta preordini**: il cliente paga in negozio e ritira il gioco quando torna disponibile.

Finché non spunti **Pubblica disponibilità e preordini**, nessuno vede i dati, tranne chi è collegato al CMS: nell'app compaiono come anteprima.

## Cosa c'è sul sito (pagina MÖVAT!)

Tutti gli elementi nuovi hanno un'etichetta che inizia con **“Disponibilità ·”** nel Visual Builder:

| Elemento | Dove |
|---|---|
| Disponibilità · Banner “MÖVAT! sta andando a ruba!” | sezione subito sotto il menu |
| Disponibilità · Come funziona il preordine | riga in “Dove trovare MÖVAT”, sopra i negozi: **nascosta** dal 22/12/2026 (si riattiva da Visibilità) |
| Disponibilità · Pulsante web-app | nella riga precedente; compare solo quando i dati sono pubblicati |
| Disponibilità · Script etichette dai Rivenditori della web-app | nella colonna “Proposta negozi” (sotto i negozi), non visibile: non va nascosto né eliminato finché servono le etichette |
| Disponibilità · FAQ Posso preordinare MÖVAT!? | nelle FAQ, prima di “Hai una domanda su MÖVAT?” |

Ogni scheda negozio ha la classe `busa-negozio--<codice>`. Il codice è quello indicato nel CMS, nella pagina del negozio, alla voce “Codice per il sito”. Un negozio nuovo va aggiunto **sia** nel CMS **sia** nella pagina del sito, copiando una scheda esistente e cambiando il codice nella classe.

Se la web-app non risponde, le etichette e il pulsante verso la web-app semplicemente non compaiono: il resto della pagina funziona normalmente.

## Quando il gioco torna disponibile

1. **CMS della web-app → Rivenditori:** svuota l'avviso sul rifornimento e aggiorna gli stati. Se vuoi, togli “Accetta preordini” e il segno di spunta da **Pubblica**.
2. **Sito, nel Visual Builder:** disattiva gli elementi **“Disponibilità ·”** (Impostazioni → Avanzate → Visibilità → disattiva su tutti i dispositivi). In alternativa puoi eliminarli. Il banner e il riquadro del preordine sono indipendenti: puoi tenere l'uno e spegnere l'altro.
3. Non c'è altro da ripristinare: le schede dei negozi, i testi e le altre FAQ non sono stati modificati.
