import { Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import { moneyNumberSelectors } from '../money-lint.js';

const linter = new Linter({ configType: 'flat' });
const config: Linter.Config[] = [
  {
    files: ['**/*.ts'],
    languageOptions: { parser: tseslint.parser },
    rules: { 'no-restricted-syntax': ['error', ...moneyNumberSelectors] },
  },
];
const problems = (code: string): number => linter.verify(code, config, 'file.ts').length;

describe('money never passes through Number (item 4)', () => {
  it.each([
    'Number(stake)',
    'Number(row.total_stake)',
    'Number(body.prize)',
    'parseInt(amountText, 10)',
    'parseFloat(payoutInput)',
    'Number.parseInt(line.stake, 10)',
    '+consumed',
    '+req.body.limitAmount',
    'Number(String(available))',
  ])('flags %s', (code) => {
    expect(problems(code)).toBe(1);
  });

  it.each(['BigInt(stake)', 'BigInt(row.total_stake)', 'Number(env.API_PORT)', 'Number(count)', 'String(prize)', 'stake + 100n'])('allows %s', (code) => {
    expect(problems(code)).toBe(0);
  });
});
