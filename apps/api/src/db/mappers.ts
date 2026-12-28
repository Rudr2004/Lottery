import type { DrawSchedule, PayoutTable, SoldLine } from '@lottery/rules-core';
import type { Selectable } from 'kysely';
import type { DrawTable, TicketLineTable } from './schema';

type DrawPayoutColumns = Pick<
  Selectable<DrawTable>,
  | 'single_first'
  | 'single_second'
  | 'single_third'
  | 'pair_first_second'
  | 'pair_first_third'
  | 'pair_second_third'
  | 'triple_all'
  | 'triple_two_of_three'
  | 'triple_two_of_three_enabled'
>;

export function payoutTableFromDraw(row: DrawPayoutColumns): PayoutTable {
  return {
    single: { first: row.single_first, second: row.single_second, third: row.single_third },
    pair: { firstSecond: row.pair_first_second, firstThird: row.pair_first_third, secondThird: row.pair_second_third },
    triple: { all: row.triple_all, twoOfThree: row.triple_two_of_three, twoOfThreeEnabled: row.triple_two_of_three_enabled },
  };
}

export function scheduleFromDraw(row: Pick<Selectable<DrawTable>, 'open_at' | 'cutoff_at' | 'draw_at'>): DrawSchedule {
  return { openAt: row.open_at.getTime(), cutoffAt: row.cutoff_at.getTime(), drawAt: row.draw_at.getTime() };
}

export function resultsFromDraw(row: Pick<Selectable<DrawTable>, 'result_1' | 'result_2' | 'result_3'>): [number, number, number] | null {
  return row.result_1 === null || row.result_2 === null || row.result_3 === null ? null : [row.result_1, row.result_2, row.result_3];
}

type LineRow = Omit<Selectable<TicketLineTable>, 'ticket_id' | 'limit_key_id' | 'prize'>;

function required<T>(value: T | null, column: string): T {
  if (value === null) throw new Error(`ticket_line.${column} is NULL for its bet type (schema guarantees otherwise)`);
  return value;
}

/** Rebuilds a sold line (bet + payout snapshot) from its row. Prizes are computed only from this. */
export function soldLineFromRow(row: LineRow): SoldLine {
  const n = row.numbers;
  switch (row.bet_type) {
    case 'SINGLE':
      return {
        betType: 'SINGLE',
        numbers: [n[0]!],
        stake: row.stake,
        payouts: { first: required(row.single_first, 'single_first'), second: required(row.single_second, 'single_second'), third: required(row.single_third, 'single_third') },
      };
    case 'PAIR':
      return {
        betType: 'PAIR',
        numbers: [n[0]!, n[1]!],
        stake: row.stake,
        payouts: {
          firstSecond: required(row.pair_first_second, 'pair_first_second'),
          firstThird: required(row.pair_first_third, 'pair_first_third'),
          secondThird: required(row.pair_second_third, 'pair_second_third'),
        },
      };
    case 'TRIPLE':
      return {
        betType: 'TRIPLE',
        numbers: [n[0]!, n[1]!, n[2]!],
        stake: row.stake,
        payouts: {
          all: required(row.triple_all, 'triple_all'),
          twoOfThree: required(row.triple_two_of_three, 'triple_two_of_three'),
          twoOfThreeEnabled: required(row.triple_two_of_three_enabled, 'triple_two_of_three_enabled'),
        },
      };
  }
}

/** The snapshot columns for inserting a sold line. */
export function snapshotColumns(line: SoldLine) {
  const empty = {
    single_first: null,
    single_second: null,
    single_third: null,
    pair_first_second: null,
    pair_first_third: null,
    pair_second_third: null,
    triple_all: null,
    triple_two_of_three: null,
    triple_two_of_three_enabled: null,
  };
  switch (line.betType) {
    case 'SINGLE':
      return { ...empty, single_first: line.payouts.first, single_second: line.payouts.second, single_third: line.payouts.third };
    case 'PAIR':
      return { ...empty, pair_first_second: line.payouts.firstSecond, pair_first_third: line.payouts.firstThird, pair_second_third: line.payouts.secondThird };
    case 'TRIPLE':
      return { ...empty, triple_all: line.payouts.all, triple_two_of_three: line.payouts.twoOfThree, triple_two_of_three_enabled: line.payouts.twoOfThreeEnabled };
  }
}
