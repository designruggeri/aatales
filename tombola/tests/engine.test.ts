import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setup } from './helpers.js';
import { openDb, SCHEMA_VERSION } from '../server/src/db.js';
import { AUTO_REVEAL_MS, Engine } from '../server/src/engine.js';
import { columnRange, generateBatch, listCards, validateMatrix, normalizeCode, setKey } from '../server/src/cards.js';

describe('generatore di cartelle', () => {
  it('1.000 cartelle rispettano tutte le regole italiane, con codici e combinazioni univoci', () => {
    const db = openDb(':memory:');
    const b = generateBatch(db, { count: 1000, name: 'Lotto prova' });
    expect(b.count).toBe(1000);
    const cards = listCards(db, { batchId: b.id, limit: 2000 });
    expect(cards).toHaveLength(1000);
    const codes = new Set<string>();
    const keys = new Set<string>();
    for (const c of cards) {
      expect(validateMatrix(c.matrix)).toEqual([]);
      expect(c.code).toMatch(/^[A-Z]\d{4}$/);
      codes.add(c.code);
      keys.add(setKey(c.matrix));
      for (let col = 0; col < 9; col++) {
        const [lo, hi] = columnRange(col);
        const nums = c.matrix.map((r) => r[col]).filter((n) => n);
        expect(nums.length).toBeGreaterThanOrEqual(1);
        expect(nums.length).toBeLessThanOrEqual(3);
        nums.forEach((n) => expect(n >= lo && n <= hi).toBe(true));
        expect([...nums].sort((a, b) => a - b)).toEqual(nums);
      }
      c.matrix.forEach((row) => {
        expect(row).toHaveLength(9);
        expect(row.filter((n) => n).length).toBe(5);
        expect(row.filter((n) => !n).length).toBe(4);
      });
    }
    expect(codes.size).toBe(1000);
    expect(keys.size).toBe(1000);
    // Un secondo lotto usa un altro prefisso: nessun codice riusato.
    const b2 = generateBatch(db, { count: 10, name: 'Lotto 2' });
    expect(b2.prefix).not.toBe(b.prefix);
  });

  it('normalizza i codici digitati', () => {
    expect(normalizeCode('b42')).toBe('B0042');
    expect(normalizeCode(' B-0042 ')).toBe('B0042');
    expect(normalizeCode('42')).toBeNull();
    expect(normalizeCode('B0')).toBeNull();
  });

  it('la validazione rifiuta righe con numeri sbagliati', () => {
    expect(validateMatrix([[1, 2, 3], [], []]).length).toBeGreaterThan(0);
    const bad = [
      [10, 12, 23, 34, 45, 0, 0, 0, 0],
      [0, 0, 0, 0, 46, 56, 66, 76, 86],
      [5, 15, 25, 35, 0, 0, 0, 0, 90],
    ];
    expect(validateMatrix(bad).join()).toMatch(/colonna 1/);
  });
});

describe('estrazioni', () => {
  it('90 numeri distinti, poi nessuna estrazione', () => {
    const t = setup();
    t.start();
    const seen = new Set<number>();
    for (let i = 0; i < 90; i++) {
      t.advance();
      const r = t.engine.run(t.cmd(), 'estrazione', 'test', () => t.engine.draw(t.gameId, i));
      expect(r.ok).toBe(true);
      const n = (r.result as { number: number }).number;
      expect(n >= 1 && n <= 90).toBe(true);
      seen.add(n);
    }
    expect(seen.size).toBe(90);
    t.advance();
    const r91 = t.engine.run(t.cmd(), 'estrazione', 'test', () => t.engine.draw(t.gameId, 90));
    expect(r91.ok).toBe(false);
    expect(t.engine.draws(t.gameId)).toHaveLength(90);
  });

  it('doppio tocco e retry con lo stesso comando non estraggono due volte', () => {
    const t = setup();
    t.start();
    t.advance();
    const id = t.cmd();
    const a = t.engine.run(id, 'estrazione', 'test', () => t.engine.draw(t.gameId, 0));
    const b = t.engine.run(id, 'estrazione', 'test', () => t.engine.draw(t.gameId, 0));
    expect(a.ok && b.ok).toBe(true);
    expect(b.replayed).toBe(true);
    expect(b.result).toEqual(a.result);
    expect(t.engine.draws(t.gameId)).toHaveLength(1);
  });

  it('due controllori in concorrenza: il secondo comando viene rifiutato', () => {
    const t = setup();
    t.start();
    t.advance();
    const a = t.engine.run(t.cmd(), 'estrazione', 'telefono', () => t.engine.draw(t.gameId, 0));
    t.advance();
    const b = t.engine.run(t.cmd(), 'estrazione', 'portatile', () => t.engine.draw(t.gameId, 0));
    expect(a.ok).toBe(true);
    expect(b.ok).toBe(false);
    expect(b.error).toMatch(/stato è cambiato/);
    expect(t.engine.draws(t.gameId)).toHaveLength(1);
  });

  it("non si estrae durante l'animazione né durante la verifica", () => {
    const t = setup();
    t.start();
    t.drawNumber(40);
    const r = t.engine.run(t.cmd(), 'estrazione', 'test', () => t.engine.draw(t.gameId, 1));
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/animazione/);
    t.call(() => t.engine.openClaimCheck(t.gameId));
    t.advance();
    const r2 = t.engine.run(t.cmd(), 'estrazione', 'test', () => t.engine.draw(t.gameId, 1));
    expect(r2.error).toMatch(/Verifica/);
  });
});

describe('verifica e vincite', () => {
  it('le righe non si sommano e la vincita vale solo con l’ultimo numero', () => {
    const t = setup();
    t.start();
    t.drawNumber(1); // riga 1 di T0001
    t.drawNumber(5); // riga 3 di T0001: 1 + 1 su righe diverse
    t.call(() => t.engine.openClaimCheck(t.gameId));
    const rep = t.engine.evaluate(t.gameId, 'T0001');
    expect(rep.rows.map((r) => r.qualifies)).toEqual([null, null, null]);
    const c = t.call(() => t.engine.addClaim(t.gameId, { code: 'T1', category: 'ambo', row: 1 }));
    expect((c.result as { status: string }).status).toBe('rejected');
    t.call(() => t.engine.resume(t.gameId));
    t.drawNumber(23); // riga 1 di T0001 arriva a 2 → ambo
    t.call(() => t.engine.openClaimCheck(t.gameId));
    expect(t.engine.evaluate(t.gameId, 'T0001').rows[0].qualifies).toBe('ambo');
    t.call(() => t.engine.resume(t.gameId));
    t.drawNumber(80); // nessuno: l'ambo non è più dichiarabile
    t.call(() => t.engine.openClaimCheck(t.gameId));
    const late = t.call(() => t.engine.addClaim(t.gameId, { code: 'T0001', category: 'ambo', row: 1 }));
    expect((late.result as { status: string; reason: string }).status).toBe('rejected');
    expect((late.result as { reason: string }).reason).toMatch(/ultimo numero/);
  });

  it('la cinquina non è un nuovo ambo e la categoria deve corrispondere al conteggio', () => {
    const t = setup();
    t.start();
    for (const n of [1, 12, 23]) t.drawNumber(n);
    t.call(() => t.engine.openClaimCheck(t.gameId));
    const wrong = t.call(() => t.engine.addClaim(t.gameId, { code: 'T0001', category: 'ambo', row: 1 }));
    expect((wrong.result as { status: string }).status).toBe('rejected');
    const ok = t.call(() => t.engine.addClaim(t.gameId, { code: 'T0001', category: 'terno', row: 1 }));
    expect((ok.result as { status: string }).status).toBe('valid');
  });

  it('una vincita per riga: la riga premiata è bloccata per le altre categorie ma non per la tombola', () => {
    const t = setup();
    t.start();
    t.drawNumber(1);
    t.drawNumber(12); // ambo riga 1 per T0001 e T0002 → 2 ambi disponibili
    t.call(() => t.engine.openClaimCheck(t.gameId));
    t.call(() => t.engine.addClaim(t.gameId, { code: 'T0001', category: 'ambo', row: 1 }));
    const conf = t.call(() => t.engine.confirmClaims(t.gameId));
    expect(conf.ok).toBe(true);
    t.call(() => t.engine.resume(t.gameId));
    t.drawNumber(23); // terno sulla riga 1 di T0001: bloccata
    t.call(() => t.engine.openClaimCheck(t.gameId));
    const rep = t.engine.evaluate(t.gameId, 'T0001');
    expect(rep.rows[0].lockedBy).toBe('ambo');
    expect(rep.rows[0].qualifies).toBeNull();
    const r = t.call(() => t.engine.addClaim(t.gameId, { code: 'T0001', category: 'terno', row: 1 }));
    expect((r.result as { reason: string }).reason).toMatch(/già premiata con ambo/);
    t.call(() => t.engine.resume(t.gameId));
    // Le altre righe restano libere.
    t.drawNumber(5);
    t.drawNumber(15);
    t.call(() => t.engine.openClaimCheck(t.gameId));
    expect(t.engine.evaluate(t.gameId, 'T0001').rows[2].qualifies).toBe('ambo');
    t.call(() => t.engine.resume(t.gameId));
    // La tombola resta sempre possibile.
    for (const n of [34, 45, 46, 56, 66, 76, 86, 25, 35, 90]) {
      t.drawNumber(n);
    }
    t.call(() => t.engine.openClaimCheck(t.gameId));
    const rep2 = t.engine.evaluate(t.gameId, 'T0001');
    expect(rep2.tombola.qualifies).toBe(true);
    const tc = t.call(() => t.engine.addClaim(t.gameId, { code: 'T0001', category: 'tombola' }));
    expect((tc.result as { status: string }).status).toBe('valid');
    expect(t.call(() => t.engine.confirmClaims(t.gameId)).ok).toBe(true);
    // Avviso: tombola assegnata con premi minori ancora disponibili, nessuna chiusura automatica.
    const cs = t.engine.controlState();
    expect(cs.warnings.join()).toMatch(/Tombola assegnata/);
    expect(cs.game!.status).toBe('active');
  });

  it('una regola disattivata permette più vincite sulla stessa riga', () => {
    const t = setup({ rules: { oneWinPerRow: false } });
    t.start();
    t.drawNumber(1);
    t.drawNumber(12);
    t.call(() => t.engine.openClaimCheck(t.gameId));
    t.call(() => t.engine.addClaim(t.gameId, { code: 'T0001', category: 'ambo', row: 1 }));
    t.call(() => t.engine.confirmClaims(t.gameId));
    t.call(() => t.engine.resume(t.gameId));
    t.drawNumber(23);
    t.call(() => t.engine.openClaimCheck(t.gameId));
    expect(t.engine.evaluate(t.gameId, 'T0001').rows[0].qualifies).toBe('terno');
  });

  it('una verifica senza conferma non blocca nulla; l’annullamento ripristina riga e premio', () => {
    const t = setup();
    t.start();
    t.drawNumber(1);
    t.drawNumber(12);
    t.call(() => t.engine.openClaimCheck(t.gameId));
    t.call(() => t.engine.addClaim(t.gameId, { code: 'T0001', category: 'ambo', row: 1 }));
    t.call(() => t.engine.resume(t.gameId)); // nessuna conferma
    expect(t.engine.categoryCounts(t.gameId).find((c) => c.category === 'ambo')!.remaining).toBe(2);
    t.drawNumber(23);
    t.call(() => t.engine.openClaimCheck(t.gameId));
    expect(t.engine.evaluate(t.gameId, 'T0001').rows[0].qualifies).toBe('terno');
    t.call(() => t.engine.addClaim(t.gameId, { code: 'T0001', category: 'terno', row: 1 }));
    const conf = t.call(() => t.engine.confirmClaims(t.gameId));
    const awardId = (conf.result as { awards: number[] }).awards[0];
    expect(t.engine.categoryCounts(t.gameId).find((c) => c.category === 'terno')!.remaining).toBe(0);
    const impact = t.engine.annulImpact(awardId);
    expect(impact.join()).toMatch(/riga 1 di T0001 torna libera/);
    const an = t.call(() => t.engine.annulAward(awardId, 'Cartella letta male'));
    expect(an.ok).toBe(true);
    expect(t.engine.categoryCounts(t.gameId).find((c) => c.category === 'terno')!.remaining).toBe(1);
    expect(t.engine.evaluate(t.gameId, 'T0001').rows[0].lockedBy).toBeNull();
    // La storia resta: la vincita annullata è ancora nel registro.
    expect(t.engine.awards(t.gameId).find((a) => a.id === awardId)!.status).toBe('annulled');
  });

  it('cartelle non attive escluse', () => {
    const t = setup();
    t.start();
    t.drawNumber(2);
    t.drawNumber(13); // ambo sulla riga 1 di T0003, non attiva
    t.call(() => t.engine.openClaimCheck(t.gameId));
    const rep = t.engine.evaluate(t.gameId, 'T0003');
    expect(rep.active).toBe(false);
    const r = t.call(() => t.engine.addClaim(t.gameId, { code: 'T0003', category: 'ambo', row: 1 }));
    expect((r.result as { reason: string }).reason).toMatch(/non attiva/);
  });

  it('pari merito: nessuna priorità al primo inserito, premi insufficienti gestiti esplicitamente', () => {
    const t = setup({
      prizes: [
        ['Ambo unico', 'ambo', 1],
        ['Riserva ambo', 'ambo', 1, true],
        ['Tombola', 'tombola', 1],
      ],
    });
    t.start();
    t.drawNumber(1);
    t.drawNumber(12); // ambo riga 1 per T0001 e T0002
    t.call(() => t.engine.openClaimCheck(t.gameId));
    const c1 = t.call(() => t.engine.addClaim(t.gameId, { code: 'T0001', category: 'ambo', row: 1 })).result as { id: number };
    const c2 = t.call(() => t.engine.addClaim(t.gameId, { code: 'T0002', category: 'ambo', row: 1 })).result as { id: number };
    const conf = t.call(() => t.engine.confirmClaims(t.gameId)).result as { awards: number[]; ties: number[] };
    expect(conf.awards).toHaveLength(0); // nessuno vince "per primo"
    expect(conf.ties).toHaveLength(1);
    expect(t.engine.categoryCounts(t.gameId).find((c) => c.category === 'ambo')!.remaining).toBe(1); // premio non consumato
    // Non si riprende finché il pari merito è aperto.
    expect(t.call(() => t.engine.resume(t.gameId)).ok).toBe(false);
    // Scelta manuale: motivo obbligatorio.
    const noReason = t.call(() => t.engine.resolveTie(conf.ties[0], { method: 'manuale', winners: [c2.id] }));
    expect(noReason.error).toMatch(/motivo/);
    const wrongMethod = t.call(() => t.engine.resolveTie(conf.ties[0], { method: 'sorteggio' }));
    expect(wrongMethod.error).toMatch(/procedura annunciata/);
    const res = t.call(() => t.engine.resolveTie(conf.ties[0], { method: 'manuale', winners: [c2.id], reason: 'Spareggio a carta più alta' }));
    expect(res.ok).toBe(true);
    // Lo sconfitto non ha la riga bloccata e può ricevere un premio di riserva.
    expect(t.engine.evaluate(t.gameId, 'T0001').rows[0].lockedBy).toBeNull();
    const reserve = t.engine.controlState().reserves[0];
    const rr = t.call(() => t.engine.assignReserve(c1.id, reserve.prizeId));
    expect(rr.ok).toBe(true);
    expect(t.engine.awards(t.gameId).filter((a) => a.status !== 'annulled')).toHaveLength(2);
    expect(t.call(() => t.engine.resume(t.gameId)).ok).toBe(true);
  });

  it('pari merito con sorteggio digitale separato dalle estrazioni', () => {
    const t = setup({ rules: { tieBreak: 'sorteggio' }, prizes: [['Ambo', 'ambo', 1], ['Tombola', 'tombola', 1]] });
    t.start();
    t.drawNumber(1);
    t.drawNumber(12);
    t.call(() => t.engine.openClaimCheck(t.gameId));
    t.call(() => t.engine.addClaim(t.gameId, { code: 'T0001', category: 'ambo', row: 1 }));
    t.call(() => t.engine.addClaim(t.gameId, { code: 'T0002', category: 'ambo', row: 1 }));
    const conf = t.call(() => t.engine.confirmClaims(t.gameId)).result as { ties: number[] };
    const before = t.engine.draws(t.gameId).length;
    const r = t.call(() => t.engine.resolveTie(conf.ties[0], { method: 'sorteggio' }));
    expect(r.ok).toBe(true);
    expect(t.engine.draws(t.gameId)).toHaveLength(before);
    const log = t.db.prepare('SELECT * FROM tiebreak_draws').all();
    expect(log).toHaveLength(1);
  });

  it('tombole su cartelle diverse; la stessa cartella non vince due tombole', () => {
    const t = setup();
    t.start();
    const all1 = [1, 12, 23, 34, 45, 46, 56, 66, 76, 86, 5, 15, 25, 35];
    for (const n of all1) t.drawNumber(n);
    t.drawNumber(90);
    t.call(() => t.engine.openClaimCheck(t.gameId));
    t.call(() => t.engine.addClaim(t.gameId, { code: 'T0001', category: 'tombola' }));
    t.call(() => t.engine.confirmClaims(t.gameId));
    t.call(() => t.engine.resume(t.gameId));
    t.call(() => t.engine.openClaimCheck(t.gameId));
    const again = t.engine.evaluate(t.gameId, 'T0001', t.engine.draws(t.gameId).length);
    expect(again.tombola.qualifies).toBe(false);
    t.call(() => t.engine.resume(t.gameId));
    const rest2 = [24, 36, 47, 48, 57, 67, 77, 87, 6, 16, 26, 37, 88];
    for (const n of rest2) t.drawNumber(n);
    t.call(() => t.engine.openClaimCheck(t.gameId));
    const c = t.call(() => t.engine.addClaim(t.gameId, { code: 'T0002', category: 'tombola' }));
    expect((c.result as { status: string }).status).toBe('valid');
    expect(t.call(() => t.engine.confirmClaims(t.gameId)).ok).toBe(true);
    expect(t.engine.awards(t.gameId).filter((a) => a.category === 'tombola')).toHaveLength(2);
  });
});

describe('premi, display e persistenza', () => {
  it('il display non riceve il premio prima della rivelazione; ripetere non riassegna', () => {
    const t = setup();
    t.start();
    t.drawNumber(1);
    t.drawNumber(12);
    t.call(() => t.engine.openClaimCheck(t.gameId));
    t.call(() => t.engine.addClaim(t.gameId, { code: 'T0001', category: 'ambo', row: 1, winnerName: 'Marco' }));
    const awardId = (t.call(() => t.engine.confirmClaims(t.gameId)).result as { awards: number[] }).awards[0];
    t.call(() => t.engine.announce(awardId));
    const pub = t.engine.publicState();
    expect(pub.stage.type).toBe('winner');
    expect(pub.stage.prize).toBeNull();
    expect(JSON.stringify(pub)).not.toContain('Ambo A');
    t.call(() => t.engine.reveal(awardId));
    const pub2 = t.engine.publicState();
    expect(pub2.stage.prize?.title).toBe('Ambo A');
    const prizeBefore = t.engine.awards(t.gameId)[0].prizeId;
    t.call(() => t.engine.reveal(awardId));
    t.call(() => t.engine.repeat(t.gameId));
    expect(t.engine.awards(t.gameId)).toHaveLength(1);
    expect(t.engine.awards(t.gameId)[0].prizeId).toBe(prizeBefore);
    expect(t.engine.publicState().stage.effectId).toBeGreaterThan(pub2.stage.effectId);
  });

  it('assegnazione per sorteggio: ogni conferma riserva un premio disponibile della categoria', () => {
    const t = setup({ rules: { prizeAssign: 'sorteggio' }, prizes: [['A', 'ambo', 1], ['B', 'ambo', 1], ['T', 'tombola', 1]] });
    t.start();
    t.drawNumber(1);
    t.drawNumber(12);
    t.call(() => t.engine.openClaimCheck(t.gameId));
    t.call(() => t.engine.addClaim(t.gameId, { code: 'T0001', category: 'ambo', row: 1 }));
    t.call(() => t.engine.addClaim(t.gameId, { code: 'T0002', category: 'ambo', row: 1 }));
    t.call(() => t.engine.confirmClaims(t.gameId));
    const titles = t.engine.awards(t.gameId).map((a) => a.prizeTitle).sort();
    expect(titles).toEqual(['A', 'B']);
  });

  it('il riavvio del server conserva estrazioni, premi e stato senza ripetere le rivelazioni', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tombola-'));
    const file = path.join(dir, 'db.sqlite');
    const t = setup({ file });
    t.start();
    t.drawNumber(1);
    t.drawNumber(12);
    t.call(() => t.engine.openClaimCheck(t.gameId));
    t.call(() => t.engine.addClaim(t.gameId, { code: 'T0001', category: 'ambo', row: 1 }));
    const awardId = (t.call(() => t.engine.confirmClaims(t.gameId)).result as { awards: number[] }).awards[0];
    t.call(() => t.engine.reveal(awardId));
    const before = t.engine.publicState();
    t.db.close();
    const db2 = openDb(file);
    const e2 = new Engine(db2);
    const after = e2.publicState();
    expect(after.game?.draws).toEqual([1, 12]);
    expect(after.stage.effectId).toBe(before.stage.effectId); // stesso effetto: il display non lo rianima
    expect(after.stage.prize?.title).toBe(before.stage.prize?.title);
    expect(e2.awards(t.gameId)).toHaveLength(1);
    db2.close();
  });

  it('le regole sono congelate all’avvio', () => {
    const t = setup();
    t.start();
    expect(() => t.admin.updateGame(t.gameId, { rules: { oneWinPerRow: false } })).toThrow(/congelate/);
  });

  it('simulazione: copia di prova con stesse regole, premi e cartelle; si gioca e si azzera senza toccare la reale', () => {
    const t = setup({ rules: { tieBreak: 'sorteggio' } });
    const simId = t.admin.simulateGame(t.gameId);
    const sim = t.admin.gameView(simId);
    expect(sim).toMatchObject({ isTest: true, status: 'setup', activeCards: 2 });
    expect(sim.name).toBe('Partita test (prova)');
    expect(sim.rules.tieBreak).toBe('sorteggio');
    expect(t.admin.listPrizes(simId).map((p) => [p.title, p.quantity])).toEqual(t.admin.listPrizes(t.gameId).map((p) => [p.title, p.quantity]));
    // Si gioca come una partita vera…
    t.call(() => t.engine.startGame(simId));
    const drawn = new Set<number>();
    for (const n of [1, 12]) {
      const remaining = [...Array(90).keys()].map((i) => i + 1).filter((x) => !drawn.has(x));
      t.engine.rand = () => remaining.indexOf(n);
      t.advance();
      expect(t.call(() => t.engine.draw(simId, drawn.size)).ok).toBe(true);
      drawn.add(n);
    }
    t.call(() => t.engine.openClaimCheck(simId));
    t.call(() => t.engine.addClaim(simId, { code: 'T0001', category: 'ambo', row: 1 }));
    expect(t.call(() => t.engine.confirmClaims(simId)).ok).toBe(true);
    // …le vincite restano fuori dall'archivio reale…
    expect(t.admin.winnersArchive()).toHaveLength(0);
    expect(t.admin.winnersArchive({ includeTest: true })).toHaveLength(1);
    // …e si azzera, mentre la partita reale resta intatta.
    t.admin.resetTestGame(simId);
    expect(t.admin.gameView(simId)).toMatchObject({ status: 'setup', draws: 0, awards: 0 });
    expect(t.admin.gameView(t.gameId)).toMatchObject({ isTest: false, status: 'setup', draws: 0 });
  });

  it('presentazione di un premio in palio: solo quello sul tabellone, mai uno già vinto, si chiude estraendo', () => {
    const t = setup();
    const prizes = t.admin.listPrizes(t.gameId);
    const ambo = prizes.find((p) => p.category === 'ambo')!;
    const terno = prizes.find((p) => p.category === 'terno')!;
    // Anche prima dell'avvio, con la partita già sul tabellone.
    t.call(() => t.engine.selectGame(t.gameId));
    expect(t.call(() => t.engine.showPreview(t.gameId, terno.id)).ok).toBe(true);
    let pub = t.engine.publicState();
    expect(pub.stage.type).toBe('preview');
    expect(pub.stage.preview).toMatchObject({ category: 'terno', title: 'Terno A' });
    expect(JSON.stringify(pub)).not.toContain('Ambo A'); // gli altri premi restano riservati
    t.start();
    t.drawNumber(1);
    t.drawNumber(12);
    t.call(() => t.engine.openClaimCheck(t.gameId));
    expect(t.call(() => t.engine.showPreview(t.gameId, terno.id)).error).toMatch(/verifica/);
    t.call(() => t.engine.addClaim(t.gameId, { code: 'T0001', category: 'ambo', row: 1 }));
    t.call(() => t.engine.addClaim(t.gameId, { code: 'T0002', category: 'ambo', row: 1 }));
    t.call(() => t.engine.confirmClaims(t.gameId));
    t.call(() => t.engine.resume(t.gameId));
    // Ambo A (quantità 2) è stato vinto due volte: non si presenta più.
    expect(t.call(() => t.engine.showPreview(t.gameId, ambo.id)).error).toMatch(/già stato vinto/);
    const board = t.engine.controlState().prizeBoard;
    expect(board.find((b) => b.prizeId === ambo.id)!.won.map((w) => w.cardCode)).toEqual(['T0001', 'T0002']);
    expect(board.find((b) => b.prizeId === terno.id)!.next).toBe(true);
    // Presenta il terno, poi estrai: l'overlay si chiude da solo.
    expect(t.call(() => t.engine.showPreview(t.gameId, terno.id)).ok).toBe(true);
    expect(t.engine.controlState().previewPrizeId).toBe(terno.id);
    t.drawNumber(40);
    pub = t.engine.publicState();
    expect(pub.stage.type).toBe('active');
    expect(pub.stage.preview).toBeNull();
    // Chiusura esplicita.
    t.advance();
    t.call(() => t.engine.showPreview(t.gameId, terno.id));
    t.call(() => t.engine.closePreview(t.gameId));
    expect(t.engine.publicState().stage.type).toBe('active');
  });

  it('vincita a vista senza cartella registrata: premio assegnato, pari merito rispettato, nessun blocco di righe', () => {
    const t = setup({ prizes: [['Ambo unico', 'ambo', 1], ['Terno', 'terno', 1], ['Tombola', 'tombola', 1]] });
    t.start();
    t.drawNumber(1);
    t.drawNumber(12);
    t.call(() => t.engine.openClaimCheck(t.gameId));
    // Prima del conteggio delle categorie: una categoria non in palio viene rifiutata.
    expect(t.call(() => t.engine.addManualClaim(t.gameId, { category: 'cinquina' })).error).toMatch(/non è in palio/);
    const m = t.call(() => t.engine.addManualClaim(t.gameId, { category: 'ambo', winnerName: 'Giulia', label: 'cartella gialla' }));
    expect(m.ok).toBe(true);
    expect(m.result).toMatchObject({ status: 'valid', manual: true, cardCode: 'cartella gialla', row: null });
    // Una cartella registrata dichiara lo stesso ambo: 2 dichiarazioni, 1 premio → pari merito, nessuna precedenza.
    const coded = t.call(() => t.engine.addClaim(t.gameId, { code: 'T0001', category: 'ambo', row: 1 })).result as { id: number };
    const conf = t.call(() => t.engine.confirmClaims(t.gameId)).result as { awards: number[]; ties: number[] };
    expect(conf.awards).toHaveLength(0);
    expect(conf.ties).toHaveLength(1);
    const manualId = (m.result as { id: number }).id;
    t.call(() => t.engine.resolveTie(conf.ties[0], { method: 'manuale', winners: [manualId], reason: 'Spareggio a voce in sala' }));
    const a = t.engine.awards(t.gameId)[0];
    expect(a).toMatchObject({ manual: true, cardCode: 'cartella gialla', winnerName: 'Giulia', category: 'ambo' });
    // La cartella registrata ha perso lo spareggio: la sua riga resta libera.
    expect(t.engine.evaluate(t.gameId, 'T0001').rows[0].lockedBy).toBeNull();
    expect(coded.id).toBeGreaterThan(0);
    // Sul tabellone: niente codice inventato.
    t.call(() => t.engine.announce(a.id));
    expect(t.engine.publicState().stage.award).toMatchObject({ manual: true, cardCode: 'cartella gialla', winnerName: 'Giulia' });
    expect(t.engine.controlState().prizeBoard.find((p) => p.category === 'ambo')!.won[0]).toMatchObject({ manual: true, winnerName: 'Giulia' });
    // Categoria esaurita.
    expect(t.call(() => t.engine.addManualClaim(t.gameId, { category: 'ambo' })).error).toMatch(/esaurita/);
    // Annullamento: il premio torna disponibile.
    expect(t.engine.annulImpact(a.id).join()).toMatch(/a vista/);
    t.call(() => t.engine.annulAward(a.id, 'Numeri letti male'));
    expect(t.engine.categoryCounts(t.gameId).find((c) => c.category === 'ambo')!.remaining).toBe(1);
    // Archivio: indicata come vincita a vista.
    expect(t.admin.winnersArchive()[0].code).toBe('a vista cartella gialla');
  });

  it('migrazione: un database della prima versione accetta le vincite a vista e conserva le vincite esistenti', async () => {
    const { DatabaseSync } = await import('node:sqlite');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tombola-mig-'));
    const file = path.join(dir, 'db.sqlite');
    const t = setup({ file });
    t.start();
    t.drawNumber(1);
    t.drawNumber(12);
    t.call(() => t.engine.openClaimCheck(t.gameId));
    t.call(() => t.engine.addClaim(t.gameId, { code: 'T0001', category: 'ambo', row: 1 }));
    t.call(() => t.engine.confirmClaims(t.gameId));
    t.db.close();
    // Riporta la tabella awards allo schema 1 (card_id obbligatorio).
    const raw = new DatabaseSync(file);
    raw.exec(`PRAGMA foreign_keys=OFF;
      CREATE TABLE awards_old AS SELECT * FROM awards; DROP TABLE awards;
      CREATE TABLE awards (id INTEGER PRIMARY KEY, game_id INTEGER NOT NULL, claim_id INTEGER NOT NULL, card_id INTEGER NOT NULL REFERENCES cards(id),
        row INTEGER, category TEXT NOT NULL, prize_id INTEGER NOT NULL, reserve INTEGER NOT NULL DEFAULT 0, winner_name TEXT, draw_idx INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'assigned', created_at INTEGER NOT NULL, revealed_at INTEGER, annulled_at INTEGER, annul_reason TEXT);
      INSERT INTO awards SELECT * FROM awards_old; DROP TABLE awards_old;
      ALTER TABLE games DROP COLUMN archived;
      UPDATE meta SET value='1' WHERE key='schema_version';`);
    raw.close();
    const db = openDb(file);
    const col = (db.prepare('PRAGMA table_info(awards)').all() as { name: string; notnull: number }[]).find((c) => c.name === 'card_id')!;
    expect(col.notnull).toBe(0);
    expect((db.prepare("SELECT value FROM meta WHERE key='schema_version'").get() as { value: string }).value).toBe(String(SCHEMA_VERSION));
    expect((db.prepare('PRAGMA table_info(games)').all() as { name: string }[]).some((c) => c.name === 'archived')).toBe(true);
    const e = new Engine(db);
    expect(e.awards(t.gameId)).toHaveLength(1);
    expect(e.awards(t.gameId)[0]).toMatchObject({ cardCode: 'T0001', manual: false });
    db.close();
  });

  it('riattiva una partita chiusa: di nuovo in preparazione con regole, premi e cartelle; il registro tiene il riepilogo', () => {
    const t = setup();
    expect(() => t.admin.reopenGame(t.gameId)).toThrow(/solo una partita chiusa/);
    t.start();
    t.drawNumber(1);
    t.drawNumber(12);
    t.call(() => t.engine.openClaimCheck(t.gameId));
    t.call(() => t.engine.addClaim(t.gameId, { code: 'T0001', category: 'ambo', row: 1, winnerName: 'Marco' }));
    t.call(() => t.engine.confirmClaims(t.gameId));
    t.call(() => t.engine.resume(t.gameId));
    expect(() => t.admin.reopenGame(t.gameId)).toThrow(/solo una partita chiusa/); // in corso
    t.call(() => t.engine.closeGame(t.gameId));
    t.admin.reopenGame(t.gameId);
    expect(t.admin.gameView(t.gameId)).toMatchObject({ status: 'setup', draws: 0, awards: 0, activeCards: 2, rulesFrozen: false });
    expect(t.engine.categoryCounts(t.gameId).find((c) => c.category === 'ambo')!.remaining).toBe(2);
    const log = t.admin.auditLog(5).find((l) => l.action === 'partita_riattivata')!;
    expect(log.detail).toMatchObject({ estrazioni: 2 });
    expect(JSON.stringify(log.detail)).toContain('Marco');
    // Pronta per un nuovo Avvia.
    t.start();
    expect(t.engine.controlState().game!.status).toBe('active');
  });

  it('azioni di gruppo: archivia, ripristina, elimina; gli errori di una partita non fermano le altre', () => {
    const t = setup();
    const second = t.admin.createGame({ eventId: t.eventId, name: 'Tombola 2' });
    t.start(); // la prima è in corso
    let r = t.admin.bulkGames('archive', [t.gameId, second]);
    expect(r.map((x) => x.ok)).toEqual([false, true]);
    expect(r[0].error).toMatch(/in corso/);
    expect(t.admin.gameView(second).archived).toBe(true);
    expect(t.engine.controlState().otherGames.map((g) => g.id)).not.toContain(second);
    expect(() => t.engine.selectGame(second)).toThrow(/archiviata/);
    t.admin.bulkGames('unarchive', [second]);
    expect(t.admin.gameView(second).archived).toBe(false);
    r = t.admin.bulkGames('delete', [t.gameId, second]);
    expect(r.map((x) => x.ok)).toEqual([false, true]);
    expect(() => t.admin.gameView(second)).toThrow();
    // Una partita reale chiusa si può eliminare.
    t.call(() => t.engine.closeGame(t.gameId));
    expect(t.admin.bulkGames('delete', [t.gameId])[0].ok).toBe(true);
    expect(() => t.admin.bulkGames('bogus' as never, [1])).toThrow(/sconosciuta/);
  });

  it('musica: play/pausa/stop del sottofondo e volume a passi del 10%, nel range 0–100%', () => {
    const t = setup();
    expect(t.engine.publicState().music).toMatchObject({ state: 'stopped', volume: 0.6, tracks: { background: null } });
    expect(t.call(() => t.engine.musicCommand('play')).error).toMatch(/Nessuna musica di sottofondo/);
    t.admin.setMusicTrack('background', 'music/abc.mp3');
    t.admin.setMusicTrack('tombola', 'music/def.mp3');
    t.admin.setMusicTrack('gift', 'music/ghi.mp3');
    expect(t.call(() => t.engine.musicCommand('play')).ok).toBe(true);
    let m = t.engine.publicState().music;
    expect(m).toMatchObject({ state: 'playing', tracks: { background: '/media/music/abc.mp3', win: null, tombola: '/media/music/def.mp3', gift: '/media/music/ghi.mp3' } });
    t.call(() => t.engine.musicCommand('pause'));
    expect(t.engine.controlState().music.state).toBe('paused');
    const stopBefore = t.engine.musicState().stopId;
    t.call(() => t.engine.musicCommand('stop'));
    m = t.engine.musicState();
    expect(m.state).toBe('stopped');
    expect(m.stopId).toBe(stopBefore + 1); // il tabellone ferma anche la musica di vincita
    for (let i = 0; i < 8; i++) t.call(() => t.engine.musicCommand('volume', 1));
    expect(t.engine.musicState().volume).toBe(1);
    for (let i = 0; i < 12; i++) t.call(() => t.engine.musicCommand('volume', -1));
    expect(t.engine.musicState().volume).toBe(0);
    // Togliendo il sottofondo dal CMS la musica si ferma.
    t.call(() => t.engine.musicCommand('play'));
    t.admin.setMusicTrack('background', null);
    expect(t.engine.musicState()).toMatchObject({ state: 'stopped', tracks: { background: null } });
  });

  it('la conferma annuncia subito il vincitore; con più vincitori il primo, gli altri restano da annunciare', () => {
    const t = setup();
    t.start();
    t.drawNumber(1);
    t.drawNumber(12); // ambo riga 1 per T0001 e T0002, 2 ambi disponibili
    t.call(() => t.engine.openClaimCheck(t.gameId));
    t.call(() => t.engine.addClaim(t.gameId, { code: 'T0001', category: 'ambo', row: 1, winnerName: 'Primo' }));
    t.call(() => t.engine.addClaim(t.gameId, { code: 'T0002', category: 'ambo', row: 1, winnerName: 'Secondo' }));
    const conf = t.call(() => t.engine.confirmClaims(t.gameId)).result as { awards: number[] };
    const pub = t.engine.publicState();
    expect(pub.stage.type).toBe('winner');
    expect(pub.stage.award).toMatchObject({ awardId: conf.awards[0], winnerName: 'Primo' });
    expect(pub.stage.effectKind).toBe('winner');
    expect(t.engine.awards(t.gameId).map((a) => a.status)).toEqual(['assigned', 'assigned']); // il secondo resta da annunciare
  });

  it('dopo l’annuncio il premio si rivela da solo (lo decide il server); ripetere l’annuncio riparte da capo', () => {
    const t = setup();
    t.start();
    t.drawNumber(1);
    t.drawNumber(12);
    t.call(() => t.engine.openClaimCheck(t.gameId));
    t.call(() => t.engine.addClaim(t.gameId, { code: 'T0001', category: 'ambo', row: 1 }));
    const awardId = (t.call(() => t.engine.confirmClaims(t.gameId)).result as { awards: number[] }).awards[0];
    expect(t.engine.controlState().autoRevealAt).toBeGreaterThan(0);
    t.advance(AUTO_REVEAL_MS - 1000);
    expect(t.engine.dueAutoReveal()).toBeNull();
    t.call(() => t.engine.repeat(t.gameId)); // ripete l'annuncio: il conto riparte
    t.advance(2000);
    expect(t.engine.dueAutoReveal()).toBeNull();
    t.advance(AUTO_REVEAL_MS);
    expect(t.engine.dueAutoReveal()).toBe(awardId);
    t.call(() => t.engine.reveal(awardId));
    expect(t.engine.publicState().stage.type).toBe('gift');
    expect(t.engine.dueAutoReveal()).toBeNull();
    expect(t.engine.controlState().autoRevealAt).toBeNull();
  });

  it('anche lo spareggio annuncia subito chi lo vince', () => {
    const t = setup({ prizes: [['Ambo unico', 'ambo', 1], ['Tombola', 'tombola', 1]] });
    t.start();
    t.drawNumber(1);
    t.drawNumber(12);
    t.call(() => t.engine.openClaimCheck(t.gameId));
    t.call(() => t.engine.addClaim(t.gameId, { code: 'T0001', category: 'ambo', row: 1 }));
    const c2 = t.call(() => t.engine.addClaim(t.gameId, { code: 'T0002', category: 'ambo', row: 1, winnerName: 'Vince' })).result as { id: number };
    const conf = t.call(() => t.engine.confirmClaims(t.gameId)).result as { ties: number[] };
    expect(t.engine.publicState().stage.type).toBe('check'); // nessun vincitore finché c'è il pari merito
    t.call(() => t.engine.resolveTie(conf.ties[0], { method: 'manuale', winners: [c2.id], reason: 'Spareggio a voce' }));
    expect(t.engine.publicState().stage.award).toMatchObject({ winnerName: 'Vince', category: 'ambo' });
  });

  it('volume di base dei brani: 100% se non impostato, limitato a 0–100% a passi del 5%', () => {
    const t = setup();
    expect(t.engine.musicState().levels).toEqual({ background: 1, win: 1, tombola: 1, gift: 1 });
    expect(t.admin.setMusicLevel('background', 0.42)).toBe(0.4);
    expect(t.admin.setMusicLevel('tombola', 3)).toBe(1);
    expect(t.admin.setMusicLevel('win', -1)).toBe(0);
    expect(t.engine.publicState().music.levels).toEqual({ background: 0.4, win: 0, tombola: 1, gift: 1 });
    expect(() => t.admin.setMusicLevel('altro' as never, 0.5)).toThrow(/sconosciuta/);
    expect(() => t.admin.setMusicLevel('gift', Number.NaN)).toThrow(/non valido/);
    // Effetti sonori incorporati: 100% se non impostato.
    expect(t.engine.musicState().effectsLevel).toBe(1);
    expect(t.admin.setEffectsLevel(0.33)).toBe(0.35);
    expect(t.admin.setEffectsLevel(2)).toBe(1);
    expect(t.admin.setEffectsLevel(0.5)).toBe(0.5);
    expect(t.engine.publicState().music.effectsLevel).toBe(0.5);
  });

  it('prova: la partita di test si azzera, quella reale no', () => {
    const t = setup();
    t.start();
    expect(() => t.admin.resetTestGame(t.gameId)).toThrow(/Solo le partite di prova/);
  });
});
