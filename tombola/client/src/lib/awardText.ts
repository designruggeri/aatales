// Come si indica la cartella di una vincita: codice registrato oppure "a vista" (cartella non registrata).

export function cardLabel(x: { cardCode: string; manual?: boolean }): string {
  if (!x.manual) return x.cardCode;
  return x.cardCode ? `a vista · ${x.cardCode}` : 'a vista';
}

/** Riga pubblica "nome · cartella · riga", senza separatori vuoti. */
export function publicWho(x: { cardCode: string; manual?: boolean; winnerName: string | null; row: number | null }): string {
  return [x.winnerName, x.manual ? x.cardCode : x.cardCode && `cartella ${x.cardCode}`, x.row ? `riga ${x.row}` : '']
    .filter(Boolean)
    .join(' · ');
}
