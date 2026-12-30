/**
 * Money in the web app. The API sends money as strings of centavos ("500" = RD$5). These helpers
 * work on those strings with BigInt and string operations only: money never passes through a
 * JavaScript Number (lint rule + tests).
 */

const DIGITS = /^\d+$/;

/** Parses an API centavo string. Throws on anything that is not a string of digits. */
export function centavos(value: string): bigint {
  if (!DIGITS.test(value)) throw new Error(`not a centavo amount: ${value}`);
  return BigInt(value);
}

/** Parses a centavo string that may be negative ("-120700"), such as a net that prizes pushed below zero. */
export function signedCentavos(value: string): bigint {
  return value.startsWith('-') ? -centavos(value.slice(1)) : centavos(value);
}

export type MoneyUnit = 'PESOS' | 'POINTS';
let unit: MoneyUnit = 'PESOS';

/** MONEY_UNIT from the server: pesos ("RD$1,300") or points ("1,300 pts"). Set once the session loads. */
export function setMoneyUnit(next: MoneyUnit): void {
  unit = next;
}

/** The short unit label for input fields and axes: "RD$" or "pts". */
export const moneyUnitLabel = (): string => (unit === 'POINTS' ? 'pts' : 'RD$');

/** An already formatted number with the unit: "RD$1,300" or "1,300 pts". */
export const withUnit = (amount: string): string => (unit === 'POINTS' ? `${amount} pts` : `RD$${amount}`);

function groupThousands(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/**
 * "RD$1,300" for whole pesos (every stake, limit and prize in the POC is whole pesos), and
 * "RD$1,300.50" if there are centavos. Accepts a centavo string or bigint; negatives get a minus.
 */
export function formatMoney(value: string | bigint): string {
  const amount = typeof value === 'bigint' ? value : signedCentavos(value);
  const negative = amount < 0n;
  const abs = negative ? -amount : amount;
  const pesos = groupThousands((abs / 100n).toString());
  const cents = abs % 100n;
  const text = withUnit(cents === 0n ? pesos : `${pesos}.${cents.toString().padStart(2, '0')}`);
  return negative ? `-${text}` : text;
}

/** A whole-peso amount typed by a person ("5", "1,000", "RD$20") → centavo string, or null if invalid or < 1. */
export function pesosInputToCentavos(input: string): string | null {
  const cleaned = input.trim().replace(/^RD\$/i, '').replace(/\s*pts$/i, '').replace(/,/g, '').trim();
  if (!DIGITS.test(cleaned)) return null;
  const pesos = BigInt(cleaned);
  if (pesos < 1n) return null;
  return (pesos * 100n).toString();
}

/** A centavo string → the whole-peso text for an input field ("2000" → "20"). */
export function centavosToPesosInput(value: string): string {
  const amount = centavos(value);
  return amount % 100n === 0n ? (amount / 100n).toString() : `${amount / 100n}.${(amount % 100n).toString().padStart(2, '0')}`;
}

/** Sum of centavo strings or bigints, as a bigint. */
export function sumMoney(values: readonly (string | bigint)[]): bigint {
  return values.reduce<bigint>((total, v) => total + (typeof v === 'bigint' ? v : centavos(v)), 0n);
}
