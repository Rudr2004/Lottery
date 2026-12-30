import { describe, expect, it } from 'vitest';
import type { PrintResponse } from '../src/api/types';
import i18n from '../src/i18n';
import { buildPrintLayout } from '../src/lib/print-layout';

function response(language: 'es' | 'en', isCopy: boolean): PrintResponse {
  return {
    business: { name: 'Banca Demo' },
    print: { id: 'p', isCopy, printedAt: '2026-12-29T17:30:00.000Z', printedBy: { id: 'u', displayName: 'Vendedor A' } },
    ticket: {
      id: 't',
      code: '3Q38F6V501',
      language,
      printed: true,
      draw: { id: 'd', lotteryName: 'Lotería Demo', status: 'OPEN', cutoffAt: '2026-12-29T16:50:00.000Z', drawAt: '2026-12-29T17:00:00.000Z', results: null },
      branch: { id: 'b', code: 'SUC-01', name: 'Sucursal Principal' },
      seller: { id: 'u', displayName: 'Vendedor A' },
      soldAt: '2026-12-29T14:05:00.000Z',
      totalStake: '2600',
      prize: null,
      payment: null,
      commission: '0',
      cancellation: null,
      group: null,
      lines: [
        { lineIndex: 0, betType: 'SINGLE', numbers: [7], stake: '1800', prize: null, potential: { betType: 'SINGLE', first: '108000', second: '14400', third: '7200', max: '108000' } },
        { lineIndex: 1, betType: 'PAIR', numbers: [12, 34], stake: '500', prize: null, potential: { betType: 'PAIR', firstSecond: '500000', firstThird: '500000', secondThird: '50000', max: '500000' } },
        { lineIndex: 2, betType: 'TRIPLE', numbers: [1, 2, 3], stake: '300', prize: null, potential: { betType: 'TRIPLE', all: '6000000', twoOfThree: '30000', max: '6000000' } },
      ],
    },
  };
}

const layout = (language: 'es' | 'en', isCopy: boolean) => buildPrintLayout(response(language, isCopy), i18n.getFixedT(language));

describe('80 mm ticket layout data', () => {
  it('Spanish original: business, branch, seller, draw, sale time (Santo Domingo), lines, total, code; no copy mark', () => {
    const l = layout('es', false);
    expect(l.business).toBe('Banca Demo');
    expect(l.copy).toBeNull();
    expect(l.facts).toEqual([
      ['Sucursal', 'Sucursal Principal'],
      ['Vendedor', 'Vendedor A'],
      ['Lotería', 'Lotería Demo'],
      ['Sorteo', expect.stringMatching(/29 dic 2026.*1:00/)],
      ['Vendido', expect.stringMatching(/29 dic 2026.*10:05/)], // 14:05 UTC = 10:05 in Santo Domingo
    ]);
    expect(l.lines.map((x) => [x.bet, x.numbers, x.stake])).toEqual([
      ['Quiniela', '07', 'RD$18'],
      ['Palé', '12-34', 'RD$5'],
      ['Tripleta', '01-02-03', 'RD$3'],
    ]);
    expect(l.lines.map((x) => x.prizesLabel)).toEqual(['Posible premio', 'Posible premio', 'Posible premio']);
    expect(l.lines.map((x) => x.prizes)).toEqual([
      [
        ['1ra', 'RD$1,080'],
        ['2da', 'RD$144'],
        ['3ra', 'RD$72'],
      ],
      [
        ['1ra+2da', 'RD$5,000'],
        ['1ra+3ra', 'RD$5,000'],
        ['2da+3ra', 'RD$500'],
      ],
      [
        ['Los tres', 'RD$60,000'],
        ['Dos de tres', 'RD$300'],
      ],
    ]);
    expect(l.total).toEqual(['Total', 'RD$26']);
    expect(l.code).toBe('3Q38F6V501');
  });

  it('a reprint is marked COPIA with the reprint time', () => {
    const copy = layout('es', true).copy;
    expect(copy?.mark).toBe('COPIA');
    expect(copy?.reprinted).toMatch(/^Reimpreso: 29 dic 2026.*1:30/);
  });

  it('English ticket: English labels and COPY mark, same amounts', () => {
    const l = layout('en', true);
    expect(l.copy?.mark).toBe('COPY');
    expect(l.copy?.reprinted).toMatch(/^Reprinted: Dec 29, 2026.*1:30/);
    expect(l.facts.map(([label]) => label)).toEqual(['Branch', 'Seller', 'Lottery', 'Draw', 'Sold']);
    expect(l.lines.map((x) => x.bet)).toEqual(['Single', 'Pair', 'Triple']);
    expect(l.lines[1]!.prizesLabel).toBe('Potential winnings');
    expect(l.lines[1]!.prizes).toEqual([
      ['1st+2nd', 'RD$5,000'],
      ['1st+3rd', 'RD$5,000'],
      ['2nd+3rd', 'RD$500'],
    ]);
    expect(l.total).toEqual(['Total', 'RD$26']);
  });

  it('the ticket language wins over the language of whoever prints', async () => {
    await i18n.changeLanguage('en');
    try {
      expect(layout('es', false).facts[0]![0]).toBe('Sucursal');
    } finally {
      await i18n.changeLanguage('es');
    }
  });
});
