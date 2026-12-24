# GDT Pocket — companion app per giochi da tavolo

App web per giocare con mazzi di carte, dadi, punteggi e regolamenti dal computer o dallo smartphone, con un **CMS** per preparare i contenuti di ogni gioco e **stanze multigiocatore** in cui ognuno partecipa dal proprio telefono.

| Cartella | Cosa contiene |
|---|---|
| `public/` | L'app per i giocatori (`/`) e il CMS (`/admin/`) |
| `server/` | Il server: salva i dati, gestisce le partite e le stanze in tempo reale |
| `tests/` | Test automatici del motore di gioco |
| `data/` | Creata al primo avvio: contenuti (`db.json`) e file caricati (`uploads/`). **Non è nel repository**: va salvata con i backup |

## Avviare l'app

Serve **Node.js** 18 o successivo (https://nodejs.org, versione “LTS”).

1. Apri il Terminale nella cartella `gdt-pocket`.
2. Solo la prima volta, se vuoi la ricerca AI: `npm install`
3. Avvia: `node server/server.js` (oppure `npm start`)
4. Al primo avvio il Terminale mostra utente e password del CMS: **annotala**, non verrà più mostrata (puoi cambiarla dal CMS in *Impostazioni*).
5. Apri nel browser:
   - app: **http://localhost:8080/**
   - CMS: **http://localhost:8080/admin/**

**Dal telefono:** stessa rete Wi-Fi del computer, poi apri l'indirizzo mostrato alla riga *Dal telefono* (es. `http://192.168.1.23:8080/`).

Opzioni (variabili d'ambiente, tutte facoltative):

| Variabile | A cosa serve |
|---|---|
| `PORT` | Porta del server (predefinita `8080`) |
| `ANTHROPIC_API_KEY` | Attiva le risposte AI con ricerca online (vedi sotto) |
| `PUBLIC_URL` | Indirizzo pubblico usato nei QR code delle stanze, es. `https://gdt.miosito.it` |
| `GDT_ADMIN_PASSWORD` | Password del CMS da usare al primo avvio invece di quella casuale |
| `GDT_DATA_DIR` | Cartella dei dati (predefinita `data/`) |

Esempio: `ANTHROPIC_API_KEY=sk-ant-... PUBLIC_URL=https://gdt.miosito.it node server/server.js`

## Cosa si fa nel CMS

- **Giochi:** nome, copertina, descrizione, giocatori, durata, età, editore, ordine in home. Si possono creare più giochi e duplicarli.
- **Mazzi:** carichi il retro e **trascini tutte le immagini delle carte insieme**. Il nome del file diventa il nome della carta; `goblin x3.png` crea 3 copie. Puoi riordinare, rinominare, sostituire immagini e scegliere il formato (verticale, orizzontale, quadrato).
- **Dadi:** carichi un'immagine per ogni faccia (anche tutte insieme) con un'etichetta; oppure crei al volo un dado numerico (D6, D20…).
- **Manuali:** trascini PDF o JPG anche in blocco. Il testo dei PDF viene indicizzato per la ricerca; più immagini possono diventare un unico manuale (una immagine per pagina). Con la chiave AI attiva, anche le immagini e i PDF scansionati vengono trascritti. Il testo indicizzato si può correggere a mano.
- **Forma delle carte:** il formato di ogni mazzo si calcola dalle immagini dei fronti, così nell'app le carte hanno la stessa forma delle grafiche e si vedono sempre intere (anche formati insoliti come tarocchi o carte panoramiche). Mentre giochi puoi **ruotare** una carta pescata, in mano o negli scarti con il pulsante ↻, e ruotare qualsiasi carta ingrandita.
- **Componenti necessari per giocare:** nella scheda *Componenti* del gioco elenchi il materiale fisico che serve oltre a quello digitalizzato (quantità, componente, dettaglio), una voce alla volta o incollando un elenco. Quando si avvia il gioco l'elenco compare in sovrimpressione come lista da spuntare; si chiude con la X e resta tra le *Regole* come prima voce. Si può disattivare la comparsa all'avvio.
- **Moduli:** la scheda *Moduli* del gioco raccoglie le modalità speciali, ognuna in un riquadro apribile con l’interruttore sul titolo; se ne possono attivare più insieme purché non usino le stesse risorse (es. lo stesso mazzo), altrimenti il CMS non salva. Per aggiungere un modulo: una voce in `MODULES` in `public/admin/admin.js` e in `server/modules.js`.
- **Griglia condivisa** (modulo): attivi la modalità per i giochi di disegno e deduzione con un solo smartphone passato di mano; scegli il mazzo delle parole, il tempo per disegnare (predefinito 2 minuti) e il numero di round (predefinito 4). La parola di ogni carta è il suo nome: nel mazzo puoi caricare immagini oppure usare *Aggiungi parole* per incollare un elenco (carte solo testo, una per riga, `parola x3` per più copie).
- **Orientamento delle immagini:** sotto ogni carta, faccia di dado, retro e copertina ci sono i pulsanti per ruotare di 90° a sinistra o a destra. *Orienta le carte* raddrizza tutto il mazzo in un colpo: gira solo le immagini con l'orientamento sbagliato (verticali o orizzontali) e imposta il formato del mazzo. L'immagine viene davvero girata e salvata, quindi resta orientata ovunque. Ricordati di salvare il mazzo o il dado.
- **Manuali di testo:** con *Incolla un testo* copi e incolli un regolamento (da un sito, una mail, un documento); in alternativa trascini file Word (`.docx`), OpenDocument (`.odt`), `.txt`, `.md`, `.rtf` o `.html`. Il testo viene diviso in sezioni, è subito cercabile e si legge nell'app come una pagina impaginata. Le righe che iniziano con `#` diventano titoli (`#`, `##`, `###`); i titoli dei documenti Word vengono riconosciuti da soli. I vecchi file `.doc` vanno prima salvati come `.docx`.
- **Regole stanze:** le regole con cui parte ogni stanza multigiocatore:
  - per ogni mazzo: condiviso da tutti, **uno per squadra** o solo del master; carte pescate visibili a tutti o **solo a chi le pesca**;
  - dadi attivi e chi può lanciarli;
  - chi può modificare i punteggi, creare squadre, inviare messaggi; gestione dei turni; visibilità di classifica e manuali.
- **Stanze:** elenco delle stanze create, con la possibilità di eliminarle (quelle inattive da 30 giorni si cancellano da sole).
- **Impostazioni:** stato della ricerca AI, credenziali, backup dei contenuti.

## Cosa si fa nell'app

- **Home:** scegli il gioco oppure inserisci il codice di una stanza.
- **Tavolo:** per ogni mazzo *Pesca 1* o *Pesca N*, *Mescola*, *Rimescola scarti* (gli scarti tornano nel mazzo), *Ricomincia* (tutte le carte tornano nel mazzo, mescolate). Le carte pescate si ingrandiscono, si scartano o si rimettono in cima. Tocca la pila degli scarti per sfogliarli. Ogni dado si lancia con un'animazione e mostra la faccia uscita; *Lancia tutti* li lancia insieme.
- **Punteggi:** squadre e giocatori, punteggi con −5/−1/+1/+5 o scrivendo il valore, classifica, turni con round. Nella partita locale puoi scegliere a nome di chi vengono registrate le azioni.
- **Sul telefono, l'inquadratura del tavolo:** lo strumento che usi occupa lo schermo. Tocca il mazzo per pescare (la carta si gira in primo piano) e tocca la carta per scartarla; con *Tieni in mano* la metti da parte. Con la barra in basso, o scorrendo di lato, la vista si sposta sulle carte in mano e sugli scarti, che puoi sfogliare. Tocca il dado per lanciarlo: rotola sullo schermo e mostra la faccia uscita; di fianco trovi i lanci precedenti. *Tutti i dadi* li lancia insieme. Dal menu in alto puoi passare alla vista elenco.
- **Regole:** apri i manuali (anche sul telefono, pagina per pagina) e fai una domanda. La ricerca trova le pagine pertinenti; con la chiave AI risponde citando il manuale e, se nei manuali non c'è la risposta, **cerca online** e riporta le fonti. Senza chiave propone link per cercare su Google e BoardGameGeek.
- **Cronologia:** tutte le azioni con data e ora (pescate con le miniature delle carte nell'ordine di pesca, lanci, punteggi, turni, messaggi), con filtri e ricerca. Puoi aggiungere note.

### Griglia condivisa

Due modi di giocare: con la **partita su questo dispositivo** un solo telefono passa di mano; in una **stanza multigiocatore** ogni giocatore usa il proprio telefono.

#### Un solo telefono

Se il gioco ha la griglia condivisa attiva, la partita su questo dispositivo si apre sulla scheda *Griglia*:

1. Si preparano due squadre con i loro giocatori. Per ogni giocatore l'app pesca una parola dal mazzo; il telefono passa di mano («Passa il telefono a…», «Mostra la parola», «Nascondi e passa il telefono»): la parola sparisce prima del passaggio.
2. Quando tutti l'hanno vista parte il timer di disegno; i disegni si fanno sulle plance fisiche.
3. Allo scadere le parole disegnate vengono mescolate con altrettante esche dello stesso mazzo (parole sempre diverse, anche se nel mazzo ci sono doppioni) in una griglia di carte tutte uguali.
4. A turno ogni squadra elimina una parola: esca **+1**, parola disegnata **−2** (anche se l'aveva disegnata l'altra squadra). Il riscontro resta visibile finché si tocca *Passa il turno*; un doppio tocco non conta mai due volte.
5. Il round finisce quando le eliminazioni sono tante quante le esche: si rivelano le parole disegnate e chi le aveva. Nel round successivo inizia l'altra squadra; alla fine si vede la squadra vincitrice o il pareggio. I punti finiscono anche nei punteggi delle squadre e nella cronologia.

#### Più telefoni nella stessa stanza (server Node.js)

1. Il master crea la stanza dal gioco; i giocatori entrano con il codice o il QR e scelgono la squadra. Ogni telefono entrato in una squadra è un giocatore; chi entra senza squadra guarda come spettatore.
2. Il master tocca *Inizia la partita* nella scheda *Griglia*. Ognuno legge la sua parola sul proprio telefono (il master e gli altri non la vedono) e conferma con *Ho memorizzato*; il master vede chi ha già letto e può far partire il timer anche senza aspettare tutti.
3. Il timer parte insieme su tutti i telefoni; mentre si disegna ognuno può rivedere la propria parola. Solo il master può aprire la griglia prima dello scadere.
4. La griglia è identica su tutti i telefoni. Possono eliminare (e passare il turno) solo i telefoni della squadra di turno, oppure il master; se due compagni toccano insieme vale solo la prima scelta. Punteggi, riscontro e riepilogo si aggiornano in tempo reale per tutti.

### Stanze multigiocatore

1. Dalla schermata del gioco premi **Crea stanza multigiocatore**: diventi il **master**.
2. Premi **Invita giocatori**: compaiono codice e **QR code**.
3. Ognuno, dal proprio smartphone, inquadra il QR o inserisce il codice, scrive il proprio nome, sceglie o crea la squadra e i suoi giocatori.
4. Tutto si aggiorna in tempo reale su tutti i dispositivi. Le notifiche avvisano di pescate, lanci, punteggi e di chi è il turno (con vibrazione per chi deve giocare).
5. Il master ha gli strumenti per: passare il turno, inviare **notifiche** a tutti o a una squadra, cambiare le regole della stanza, azzerare la partita, chiudere la stanza. Il master vede sempre tutte le carte.

### Inquadratura del tavolo

Durante la partita il tavolo si vede in primo piano su ogni dispositivo. Sullo smartphone una posizione alla volta (in mano · mazzo · scarti, si scorre); su tablet e computer tutte insieme: in orizzontale su tre colonne, in verticale il mazzo grande sopra e mano/scarti sotto. Dal menu della partita si passa alla «Vista elenco» classica.

### Mazzi di gioco e carte a faccia in su

- **Crea mazzo di gioco** (riquadro «Mazzi di carte», o menu del mazzo su smartphone): scegli quante carte pescare coperte da ogni mazzo; formano un nuovo mazzo mescolato. «Sciogli» rimette le carte nei mazzi d'origine. Nelle stanze lo fa solo il master.
- **Pesca a faccia in su** (CMS → Mazzi, spunta «Faccia in su» per ogni mazzo): la carta pescata compare subito ingrandita, senza girarsi. Toccandola, dopo una conferma, si gira sul retro; si può rigirare o scartare.
- **PnP** (CMS → Componenti): il pulsante «PnP» segna un componente già stampato e pronto; nell'app compare l'etichetta «PnP».
- **Retro di ogni carta**: nel mazzo carica insieme `12.png` e `12b.png` (anche `12 retro`, `12_back`): il CMS abbina il retro alla carta «12». Si può anche caricare o togliere il retro di una singola carta.

### Partite e giocatori

- **Salvataggio automatico**: ogni mossa viene salvata sul server. Uscendo dalla partita (anche solo tornando alla home) compare l'avviso «Partita salvata» e la partita si ritrova nella home, in **Partite in corso**, con i punteggi attuali e il pulsante **Riprendi**. Si possono avere più partite in corso, anche dello stesso gioco: «Nuova partita» lascia salvata quella precedente.
- **Termina partita**: mostra la classifica e salva i punteggi nelle schede dei giocatori. La partita non si può più riprendere.
- **Esci senza salvare**: cancella la partita, con punteggi, giocatori della partita, squadre e cronologia; non lascia traccia nelle statistiche. In una stanza può farlo solo il master, e la stanza si chiude per tutti.
- **Giocatori** (menu in alto, o il riquadro in home): l'elenco dei giocatori dell'app. Si creano qui oppure al volo mentre si preparano le squadre o si aggiungono giocatori a una partita; chi entra in una stanza può scegliere il proprio nome dalla lista. Un nome scritto a mano diventa automaticamente un giocatore (o si collega a quello con lo stesso nome).
- **Punteggi per partita e per gioco**: nella scheda di un giocatore le partite sono divise per gioco, con data, squadra, punti e posizione; per ogni gioco ci sono partite giocate, vittorie, record e media. Non esiste un punteggio totale unico.
- I punti della Griglia condivisa, a fine griglia, vanno nel punteggio delle squadre della partita.

## Ricerca AI

Usa le API di Claude (modello `claude-opus-5-5`, impostabile con `GDT_AI_MODEL`):

1. nella cartella `gdt-pocket` esegui `npm install`;
2. crea una chiave su https://platform.claude.com e avvia il server con `ANTHROPIC_API_KEY=...`.

Ogni domanda invia al servizio gli estratti dei manuali pertinenti; la ricerca online è fatta dal servizio stesso (al massimo 4 ricerche per domanda) e ha un costo per uso. Per limitare gli abusi, ogni dispositivo può fare al massimo 10 domande al minuto.

## Test

```
npm test
```

## Pubblicare online su Render

Nella radice del repository c'è `render.yaml`: su Render scegli **New → Blueprint**, collega il repository e il branch, inserisci la password del CMS (`GDT_ADMIN_PASSWORD`) e, se vuoi la ricerca AI, `ANTHROPIC_API_KEY`. Render crea un servizio web (piano Starter) con un disco permanente montato in `/var/data`, dove restano database e file caricati. L'indirizzo pubblico (`https://…onrender.com`) viene usato da solo per i link e i QR delle stanze.

Il piano gratuito di Render non ha disco permanente: a ogni riavvio i contenuti caricati andrebbero persi.

## Pubblicare su un hosting cPanel (es. Keliweb KeliPRO)

1. In cPanel crea un sottodominio (es. `giochi.tuodominio.it`) e attiva l'https (AutoSSL / Let's Encrypt).
2. Carica la cartella `gdt-pocket` fuori da `public_html` (senza `node_modules` e `data`).
3. *Software → Setup Node.js App → Create Application*: Node 18 o più recente, modalità *Production*, Application root la cartella caricata, Application URL il sottodominio, startup file **`app.js`**. Variabili: `GDT_DATA_DIR` (cartella fuori da `public_html`, es. `/home/UTENTE/gdt-data`), `GDT_ADMIN_PASSWORD`, `PUBLIC_URL` (es. `https://giochi.tuodominio.it`).
4. *Run NPM Install*, poi *Start*. Per portare i contenuti dal computer: ferma l'app, copia `db.json` e `uploads/` dentro `GDT_DATA_DIR`, riavvia.
5. Password del CMS dimenticata: aggiungi la variabile `GDT_RESET_ADMIN` = `1` (con `GDT_ADMIN_PASSWORD` impostata), riavvia, entra con `admin` e quella password, poi togli `GDT_RESET_ADMIN` e riavvia. All'avvio il registro indica anche la cartella dati in uso (`Cartella dati: …`).
6. Prova le stanze con due telefoni: una carta pescata su uno deve comparire sull'altro entro un secondo.

## Backup

Copia la cartella `data/` (contiene `db.json` con tutti i contenuti e le partite, e `uploads/` con immagini e PDF). Dal CMS puoi anche scaricare i contenuti in JSON.
