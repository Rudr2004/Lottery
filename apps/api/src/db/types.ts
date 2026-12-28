import pg from 'pg';

/**
 * Type parsers for this app's pool. Money is bigint centavos, so every int8 value must come back
 * as a JS BigInt: never a Number (silent precision loss) and never a string (pg's default).
 * Aggregates over bigint (SUM) return `numeric`; those come back as BigInt too, and a non-integer
 * numeric is an error, since this schema never stores fractional amounts.
 */
const OID = {
  int8: 20,
  numeric: 1700,
  int8Array: 1016,
  numericArray: 1231,
} as const;

const INTEGER = /^-?\d+$/;

export function parseInt8(value: string): bigint {
  return BigInt(value);
}

export function parseIntegerNumeric(value: string): bigint {
  if (!INTEGER.test(value)) {
    throw new RangeError(`Non-integer numeric value from the database: ${value}. Money is integer centavos.`);
  }
  return BigInt(value);
}

type TextParser = (value: string) => unknown;

function arrayOf(oid: number, element: (value: string) => bigint): TextParser {
  const parseArray = pg.types.getTypeParser(oid, 'text') as (value: string) => (string | null)[];
  return (value) => parseArray(value).map((item) => (item === null ? null : element(item)));
}

const overrides = new Map<number, TextParser>([
  [OID.int8, parseInt8],
  [OID.numeric, parseIntegerNumeric],
  [OID.int8Array, arrayOf(OID.int8Array, parseInt8)],
  [OID.numericArray, arrayOf(OID.numericArray, parseIntegerNumeric)],
]);

/** Pass as `types` in a pg Pool/Client config. Scoped to the pool: no global pg state is changed. */
export const typeParsers: pg.CustomTypesConfig = {
  getTypeParser: ((oid: number, format?: 'text' | 'binary') => {
    if (format !== 'binary') {
      const parser = overrides.get(oid);
      if (parser) return parser;
    }
    return pg.types.getTypeParser(oid, format) as TextParser;
  }) as pg.CustomTypesConfig['getTypeParser'],
};
