import { useTranslation } from 'react-i18next';
import type { Potential, Ticket } from '../api/types';
import { formatMoney } from '../lib/money';
import { formatDateTime } from '../lib/time';
import { Link } from '../lib/router';
import { Balls, BetTypeName, DateTime, Money, Status } from './common';

/** P-10: what each line can win (per position, per combination, full / 2-of-3). */
export function PotentialText({ potential }: { potential: Potential }) {
  const { t } = useTranslation();
  switch (potential.betType) {
    case 'SINGLE':
      return <>{t('ticket.potentialSingle', { first: formatMoney(potential.first), second: formatMoney(potential.second), third: formatMoney(potential.third) })}</>;
    case 'PAIR':
      return <>{t('ticket.potentialPair', { firstSecond: formatMoney(potential.firstSecond), firstThird: formatMoney(potential.firstThird), secondThird: formatMoney(potential.secondThird) })}</>;
    case 'TRIPLE':
      return potential.twoOfThree === null ? (
        <>{t('ticket.potentialTriple', { all: formatMoney(potential.all) })}</>
      ) : (
        <>{t('ticket.potentialTriple2of3', { all: formatMoney(potential.all), twoOfThree: formatMoney(potential.twoOfThree) })}</>
      );
  }
}

/** S2 / A9: a ticket with its lines, potential winnings, results, prize and payment. */
export function TicketView({ ticket }: { ticket: Ticket }) {
  const { t, i18n } = useTranslation();
  const others = ticket.group?.tickets.filter((g) => g.code !== ticket.code) ?? [];
  return (
    <article className={ticket.cancellation ? 'ticket ticket-cancelled' : 'ticket'} aria-label={t('ticket.title', { code: ticket.code })}>
      {ticket.cancellation && (
        <p className="cancel-banner" role="status" data-testid="ticket-cancelled">
          <strong>{t('cancel.cancelled')}</strong>
          <span>{t('cancel.banner', { name: ticket.cancellation.by.displayName, at: formatDateTime(ticket.cancellation.at, i18n.language) })}</span>
          {ticket.cancellation.reason && <span className="cancel-reason">“{ticket.cancellation.reason}”</span>}
        </p>
      )}
      <header>
        <h2>
          {t('ticket.code')} <span className="ticket-code" data-testid="ticket-code">{ticket.code}</span>
        </h2>
        <dl className="facts">
          <dt>{t('ticket.lottery')}</dt>
          <dd>{ticket.draw.lotteryName}</dd>
          <dt>{t('ticket.drawAt')}</dt>
          <dd>
            <DateTime iso={ticket.draw.drawAt} /> <Status status={ticket.draw.status} />
          </dd>
          <dt>{t('ticket.soldAt')}</dt>
          <dd>
            <DateTime iso={ticket.soldAt} />
          </dd>
          <dt>{t('ticket.seller')}</dt>
          <dd>
            {ticket.seller.displayName} · {ticket.branch.name}
          </dd>
          {ticket.commission !== '0' && (
            <>
              <dt>{t('sellers.commission')}</dt>
              <dd data-testid="ticket-commission">
                <Money value={ticket.commission} />
              </dd>
            </>
          )}
        </dl>
      </header>
      {others.length > 0 && (
        <p className="ticket-group" data-testid="ticket-group">
          <span className="muted">{t('group.title')}:</span>
          {others.map((g) => (
            <Link key={g.code} to={`/tickets/${encodeURIComponent(g.code)}`} className="group-chip">
              <strong>{g.lotteryName}</strong> <span className="mono">{g.code}</span>
            </Link>
          ))}
        </p>
      )}
      <table>
        <thead>
          <tr>
            <th>{t('ticket.bet')}</th>
            <th>{t('ticket.numbers')}</th>
            <th className="num">{t('ticket.stake')}</th>
            <th>{t('ticket.potential')}</th>
            {ticket.prize !== null && <th className="num">{t('ticket.prize')}</th>}
          </tr>
        </thead>
        <tbody>
          {ticket.lines.map((line) => (
            <tr key={line.lineIndex}>
              <td>
                <BetTypeName betType={line.betType} />
              </td>
              <td>
                <Balls numbers={line.numbers} />
              </td>
              <td className="num">
                <Money value={line.stake} />
              </td>
              <td className="small">
                <PotentialText potential={line.potential} />
              </td>
              {ticket.prize !== null && (
                <td className="num">
                  <Money value={line.prize ?? '0'} />
                </td>
              )}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th colSpan={2}>{t('ticket.total')}</th>
            <th className="num" data-testid="ticket-total">
              <Money value={ticket.totalStake} />
            </th>
            <th />
            {ticket.prize !== null && <th />}
          </tr>
        </tfoot>
      </table>
      {ticket.cancellation ? null : ticket.draw.results ? (
        <p className="ticket-outcome">
          {t('ticket.results')} <Balls numbers={ticket.draw.results} /> —{' '}
          <strong data-testid="ticket-prize">{ticket.prize !== null && ticket.prize !== '0' ? t('ticket.wins', { prize: formatMoney(ticket.prize) }) : t('ticket.noPrize')}</strong>
        </p>
      ) : (
        <p className="muted">{t('ticket.awaitingResults')}</p>
      )}
      {ticket.payment && (
        <p className="paid" data-testid="ticket-paid">
          {t('ticket.paidBy', { name: ticket.payment.paidBy.displayName })} <DateTime iso={ticket.payment.paidAt} />
        </p>
      )}
    </article>
  );
}
