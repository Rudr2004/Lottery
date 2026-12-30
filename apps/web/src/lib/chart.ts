import { formatMoney, withUnit } from './money';

/** Axis and bar maths for the report charts. Amounts are bigint centavos, like every amount in the app. */

const ONE_PESO = 100n;

/**
 * A clean axis in centavos: the step is 1, 2 or 5 × 10ⁿ pesos, about four steps to the top, and
 * the axis ends on a whole step at or above the largest amount. All bigint, like every amount.
 */
export function niceScale(topCentavos: bigint): { max: bigint; steps: number } {
  if (topCentavos <= 0n) return { max: 10n * ONE_PESO, steps: 2 };
  const rough = (topCentavos + 3n) / 4n; // ceil(top / 4)
  let magnitude = ONE_PESO;
  while (magnitude * 10n <= rough) magnitude *= 10n;
  const step = [1n, 2n, 5n, 10n].map((m) => m * magnitude).find((s) => s >= rough) ?? 10n * magnitude;
  const steps = (topCentavos + step - 1n) / step; // ceil(top / step)
  return { max: steps * step, steps: Number(steps) }; // a count of steps (1–5), not money
}

/** "12.5" from tenths, dropping a trailing ".0". */
const tenths = (n: bigint): string => (n % 10n === 0n ? `${n / 10n}` : `${n / 10n}.${n % 10n}`);

/** Axis tick text: in full under RD$10,000, compact from there (RD$20K, RD$1.5M). */
export function tickLabel(centavos: bigint): string {
  if (centavos >= 1_000_000n * ONE_PESO) return withUnit(`${tenths(centavos / (100_000n * ONE_PESO))}M`);
  if (centavos >= 10_000n * ONE_PESO) return withUnit(`${tenths(centavos / (100n * ONE_PESO))}K`);
  return formatMoney(centavos);
}

/** `part` as a CSS percentage of `whole`, to two decimals, from integer basis points. */
export function percentOf(part: bigint, whole: bigint): string {
  if (whole <= 0n || part <= 0n) return '0%';
  const bp = (part * 10_000n) / whole;
  return `${bp / 100n}.${`${bp % 100n}`.padStart(2, '0')}%`;
}
