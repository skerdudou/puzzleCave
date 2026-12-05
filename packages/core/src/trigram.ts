// A player's signature on a record: three capital letters, as on an arcade high-score table.

/** Three capital letters A-Z, nothing else (no accents, digits or spaces). */
export const TRIGRAM_RE = /^[A-Z]{3}$/;

/** Trigrams nobody may sign with: insults, slurs and obvious vulgarities (French and English). */
export const BLOCKED_TRIGRAMS: ReadonlySet<string> = new Set(
  [
    'FDP',
    'NTM',
    'KKK',
    'SEX',
    'FUK',
    'NIK',
    'ASS',
    'PUT',
    'CUL',
    'PDS',
    'SS1',
    'FCK',
    'FUC',
    'CUM',
    'TIT',
    'DIK',
    'COC',
    'CON',
    'BIT',
    'NAZ',
    'NIG',
    'FAG',
    'WTF',
    'ZOB',
    'PIS',
    'PNT',
    'NZI',
  ].filter((t) => TRIGRAM_RE.test(t)),
);

/** True when `s` is three capital letters and not a blocked trigram. */
export function isTrigramAllowed(s: string): boolean {
  return TRIGRAM_RE.test(s) && !BLOCKED_TRIGRAMS.has(s);
}
