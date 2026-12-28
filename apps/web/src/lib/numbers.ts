/** "7", "5-9", "1 5 9" → [7], [5, 9], [1, 5, 9]; null if anything is not a 1–3 digit number. Range checks are rules-core's. */
export function parseNumbers(text: string): number[] | null {
  const parts = text.trim().split(/[\s,.\-/+]+/).filter(Boolean);
  if (parts.length === 0 || !parts.every((p) => /^\d{1,3}$/.test(p))) return null;
  return parts.map((p) => Number.parseInt(p, 10));
}

/**
 * Keeps the number field to what a bet can hold while the seller types: at most `maxNumbers`
 * numbers of at most `maxDigits` digits. Any separator (space, comma, dash, dot, slash, plus)
 * becomes one space; a digit after a full number starts the next number, so "274512" reads
 * "27 45 12"; anything past the last number, and any other character, is dropped.
 */
export function limitNumbersInput(text: string, maxNumbers: number, maxDigits: number): string {
  let out = '';
  let groups = 0;
  let digits = 0;
  for (const ch of text) {
    if (ch >= '0' && ch <= '9') {
      if (digits === 0 || digits === maxDigits) {
        if (groups === maxNumbers) continue;
        if (digits === maxDigits) out += ' ';
        groups++;
        digits = 0;
      }
      out += ch;
      digits++;
    } else if (/[\s,.\-/+]/.test(ch) && digits > 0 && groups < maxNumbers) {
      out += ' ';
      digits = 0;
    }
  }
  return out;
}

/** Digits in the highest playable number: 2 for 1–99. */
export const digitsFor = (numberMax: number): number => String(numberMax).length;

/**
 * The colour family of a lottery ball, by range of 20 (1–20 → 0, 21–40 → 1, … 81–99 → 4), as
 * many lotteries colour their balls. Presentation only: styles.css maps each tone to a colour.
 */
export const ballTone = (n: number): number => Math.min(4, Math.max(0, Math.floor((n - 1) / 20)));
