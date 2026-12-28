/**
 * Rules that the client has not confirmed yet ([SETTING] in docs/RULES.md). Each one is a typed
 * value read by the rule functions, so a different answer means changing config, not code.
 * See docs/OPEN_QUESTIONS.md for the question behind each one.
 */
export type SingleRepeatMode = 'each' | 'best';

export interface RulesSettings {
  /** Lowest playable number (Q1). */
  readonly numberMin: number;
  /** Highest playable number (Q1). */
  readonly numberMax: number;
  /** May the same number appear in more than one result position? (Q2) */
  readonly allowRepeatedResults: boolean;
  /**
   * Single bet on a number that appears in several positions (Q3):
   * `each` pays the sum of the payouts of every matching position, `best` only the highest one.
   */
  readonly singleRepeatMode: SingleRepeatMode;
  /**
   * Default of the per-draw "2-of-3" switch for new draws (Q4). The prize itself always uses the
   * switch stored in the line's payout snapshot.
   */
  readonly triple2of3Enabled: boolean;
  /** May a limit be lowered (but never below what is sold) while the draw is open? (Q6) */
  readonly allowLimitDecreaseWhileOpen: boolean;
  /** Technical cap on lines per ticket, to bound request size (Q10). */
  readonly maxLinesPerTicket: number;
}

export const DEFAULT_SETTINGS: RulesSettings = Object.freeze({
  numberMin: 1,
  numberMax: 99,
  allowRepeatedResults: true,
  singleRepeatMode: 'each',
  triple2of3Enabled: true,
  allowLimitDecreaseWhileOpen: true,
  maxLinesPerTicket: 100,
});

/** Throws if the settings are inconsistent. Call once when the settings are loaded. */
export function assertValidSettings(settings: RulesSettings): void {
  const { numberMin, numberMax, maxLinesPerTicket } = settings;
  if (!Number.isSafeInteger(numberMin) || !Number.isSafeInteger(numberMax) || numberMin < 0) {
    throw new RangeError('numberMin and numberMax must be non-negative integers');
  }
  if (numberMax - numberMin + 1 < 3) {
    throw new RangeError('the number range must hold at least 3 numbers (a triple needs 3 distinct numbers)');
  }
  if (!Number.isSafeInteger(maxLinesPerTicket) || maxLinesPerTicket < 1) {
    throw new RangeError('maxLinesPerTicket must be a positive integer');
  }
  if (settings.singleRepeatMode !== 'each' && settings.singleRepeatMode !== 'best') {
    throw new RangeError('singleRepeatMode must be "each" or "best"');
  }
}
