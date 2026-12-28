/**
 * JSON for the API: bigint values (money in centavos, payout multipliers) are written as strings of
 * digits, so they never pass through a JS Number. The web app reads them with BigInt().
 */
export function stringifyJson(payload: unknown): string {
  return JSON.stringify(payload, (_key, value: unknown) => (typeof value === 'bigint' ? value.toString() : value));
}
