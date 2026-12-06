// A player's signature on a record: three characters, as on an arcade high-score table.

/**
 * The initials' pattern: three capital letters A-Z, or two letters and one separator (`.` or
 * `-`) in the middle or last position (`J.P`, `JP-`). The first is always a letter.
 */
export const TRIGRAM_SOURCE = '[A-Z](?:[A-Z]{2}|[.-][A-Z]|[A-Z][.-])';

/** Initials and nothing else (no accents, digits, spaces, nor a second separator). */
export const TRIGRAM_RE = new RegExp(`^${TRIGRAM_SOURCE}$`);

/** Initials nobody may sign with: insults, slurs and obvious vulgarities (French and English). */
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
    // separated forms, kept only where they still read as the word (reviewed by hand, not
    // generated: J.P-like abbreviations of the others read as nothing)
    'S.S', // SS (SS1)
    'S-S',
    'SS.',
    'SS-',
    'K.K', // KKK, and "kk" (French slang for caca)
    'K-K',
    'KK.',
    'KK-',
    'P.D', // PDS: "pédé"
    'P-D',
    'PD.',
    'PD-',
    'F.K', // FUK, FCK: f**k
    'F-K',
    'FU.', // FUC, FUK: "f.u."
    'FU-',
  ].filter((t) => TRIGRAM_RE.test(t)),
);

/** True when `s` has the initials' form and is not blocked. */
export function isTrigramAllowed(s: string): boolean {
  return TRIGRAM_RE.test(s) && !BLOCKED_TRIGRAMS.has(s);
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
/** What each position of the arcade entry cycles through: the separators after Z, not first. */
const CYCLES = [LETTERS, `${LETTERS}.-`, `${LETTERS}.-`] as const;

/**
 * The initials with the character at `i` turned `by` steps (1 up, -1 down) through its cycle,
 * skipping what would break the form (a second separator).
 */
export function turnTrigram(s: string, i: number, by: number): string {
  const cycle = CYCLES[i]!;
  let k = cycle.indexOf(s[i]!);
  for (let n = 0; n < cycle.length; n++) {
    k = (k + by + cycle.length) % cycle.length;
    const next = s.slice(0, i) + cycle[k] + s.slice(i + 1);
    if (TRIGRAM_RE.test(next)) return next;
  }
  return s;
}

/** The initials with `c` typed at `i` (a letter upper-cased), or undefined when it does not fit. */
export function setTrigramChar(s: string, i: number, c: string): string | undefined {
  const up = c.toUpperCase();
  if (up.length !== 1 || !CYCLES[i]?.includes(up)) return undefined;
  const next = s.slice(0, i) + up + s.slice(i + 1);
  return TRIGRAM_RE.test(next) ? next : undefined;
}
