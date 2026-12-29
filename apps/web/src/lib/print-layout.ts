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
  /** This line's multiplier and estimated earning, e.g. "×60 · Ganancia estimada: RD$1,080". */
  readonly potential: string;
}

/**
 * The line's headline prize, the same one the sell screen shows: quiniela's 1st position (its `max`
 * adds positions only a repeated number can pay), palé's best pair, tripleta's all three; and the
 * multiplier it comes from (prize ÷ stake: every prize is stake × a whole multiplier).
 */
function estimateText(t: TFunction, line: TicketLine): string {
  const p = line.potential;
  const top = BigInt(p.betType === 'SINGLE' ? p.first : p.max);
  const stake = BigInt(line.stake);
  const multiplier = stake > 0n ? top / stake : 0n;
  return t('ticket.printEstimate', { multiplier: Number(multiplier).toLocaleString('en-US'), amount: formatMoney(top.toString()) });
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
      potential: estimateText(t, line),
    })),
    total: [t('ticket.total'), formatMoney(ticket.totalStake)],
    codeLabel: t('ticket.code'),
    code: ticket.code,
  };
}
