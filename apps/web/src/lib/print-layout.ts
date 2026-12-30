import { formatBetNumbers } from '@lottery/rules-core';
import type { TFunction } from 'i18next';
import type { PrintResponse, TicketLine } from '../api/types';
import { formatMoney } from './money';
import { formatDateTime } from './time';

/**
 * Everything that goes on the 80 mm ticket, as text, in the ticket's language (the seller's
 * language at the sale), whatever language the person printing uses. Money is formatted from
 * the API's centavo strings with BigInt; times are Santo Domingo time.
 */
export interface PrintLayout {
  readonly language: 'es' | 'en';
  readonly business: string;
  /** Present on every reprint: "COPIA" / "COPY" and when it was reprinted. Null on the original. */
  readonly copy: { readonly mark: string; readonly reprinted: string } | null;
  readonly facts: readonly (readonly [label: string, value: string])[];
  readonly lineHeader: readonly [bet: string, numbers: string, stake: string];
  readonly lines: readonly PrintLine[];
  readonly total: readonly [label: string, amount: string];
  readonly codeLabel: string;
  readonly code: string;
}

export interface PrintLine {
  readonly bet: string;
  readonly numbers: string;
  readonly stake: string;
  /** Caption over the prizes: "Posible premio" / "Potential winnings". */
  readonly prizesLabel: string;
  /**
   * Every amount this line can win, printed at the sale so the customer knows before the draw:
   * quiniela if the number comes out 1st, 2nd or 3rd; palé for each pair of positions; tripleta all
   * three (and two of three when the draw pays it).
   */
  readonly prizes: readonly (readonly [label: string, amount: string])[];
}

function linePrizes(t: TFunction, line: TicketLine): PrintLine['prizes'] {
  const p = line.potential;
  switch (p.betType) {
    case 'SINGLE':
      return [
        [t('payout.first'), formatMoney(p.first)],
        [t('payout.second'), formatMoney(p.second)],
        [t('payout.third'), formatMoney(p.third)],
      ];
    case 'PAIR':
      return [
        [t('payout.firstSecond'), formatMoney(p.firstSecond)],
        [t('payout.firstThird'), formatMoney(p.firstThird)],
        [t('payout.secondThird'), formatMoney(p.secondThird)],
      ];
    case 'TRIPLE':
      return p.twoOfThree === null
        ? [[t('payout.all'), formatMoney(p.all)]]
        : [
            [t('payout.all'), formatMoney(p.all)],
            [t('payout.twoOfThree'), formatMoney(p.twoOfThree)],
          ];
  }
}

/** `t` must be fixed to `data.ticket.language` (i18n.getFixedT). */
export function buildPrintLayout(data: PrintResponse, t: TFunction): PrintLayout {
  const { ticket, print, business } = data;
  const language = ticket.language;
  return {
    language,
    business: business.name,
    copy: print.isCopy ? { mark: t('print.copy'), reprinted: t('print.reprinted', { time: formatDateTime(print.printedAt, language) }) } : null,
    facts: [
      [t('print.branch'), ticket.branch.name],
      [t('ticket.seller'), ticket.seller.displayName],
      [t('ticket.lottery'), ticket.draw.lotteryName],
      [t('ticket.drawAt'), formatDateTime(ticket.draw.drawAt, language)],
      [t('ticket.soldAt'), formatDateTime(ticket.soldAt, language)],
    ],
    lineHeader: [t('ticket.bet'), t('ticket.numbers'), t('ticket.stake')],
    lines: ticket.lines.map((line) => ({
      bet: t(`bet.${line.betType}`),
      numbers: formatBetNumbers(line.numbers),
      stake: formatMoney(line.stake),
      prizesLabel: t('ticket.potential'),
      prizes: linePrizes(t, line),
    })),
    total: [t('ticket.total'), formatMoney(ticket.totalStake)],
    codeLabel: t('ticket.code'),
    code: ticket.code,
  };
}
