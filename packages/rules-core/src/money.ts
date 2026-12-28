/**
 * Money is always an integer number of centavos, held as a `bigint`. Floating point is never used.
 * RD$1 = 100 centavos.
 */
export type Centavos = bigint;

/** A whole-number payout multiplier: 60n means RD$60 paid for every RD$1 staked. */
export type Multiplier = bigint;

export const CENTAVOS_PER_PESO: Centavos = 100n;

/** Converts a whole number of pesos (already validated as an integer) to centavos. */
export function pesosToCentavos(pesos: number): Centavos {
  if (!Number.isSafeInteger(pesos)) {
    throw new RangeError(`pesos must be a safe integer, got ${String(pesos)}`);
  }
  return BigInt(pesos) * CENTAVOS_PER_PESO;
}

/** True when the amount is a whole number of pesos (no centavos part). */
export function isWholePesos(amount: Centavos): boolean {
  return amount % CENTAVOS_PER_PESO === 0n;
}

/** True when the amount is a whole number of pesos and at least RD$1. */
export function isPositiveWholePesos(amount: Centavos): boolean {
  return amount >= CENTAVOS_PER_PESO && isWholePesos(amount);
}

export function sumCentavos(amounts: Iterable<Centavos>): Centavos {
  let total = 0n;
  for (const amount of amounts) total += amount;
  return total;
}

export function maxCentavos(a: Centavos, b: Centavos): Centavos {
  return a > b ? a : b;
}
