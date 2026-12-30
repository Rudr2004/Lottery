import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import type { Draw, MyTickets } from '../../api/types';
import { DateTime, ErrorBox, Loading, Money, Status, Tiles } from '../../components/common';
import { Link } from '../../lib/router';
import { formatDateTime } from '../../lib/time';
import { useResource } from '../../lib/use-resource';

/** S3: the seller's own tickets for a draw, with totals (Q18: only their own). */
export function MySales() {
  const { t, i18n } = useTranslation();
  const draws = useResource(() => api.get<{ draws: Draw[] }>('/api/my/draws'), 'my-draws');
  const [chosen, setChosen] = useState<string | null>(null);
  const list = draws.data?.draws ?? [];
  const drawId = chosen ?? list[0]?.id ?? null;
  const tickets = useResource(() => (drawId ? api.get<MyTickets>(`/api/my/tickets?drawId=${drawId}`) : Promise.resolve(null)), drawId ?? '');

  if (draws.loading && !draws.data) return <Loading />;
  return (
    <section>
      <header className="page-hero">
        <h1>{t('mySales.title')}</h1>
        <ErrorBox error={draws.error} />
        {list.length === 0 ? (
          <p className="muted">{t('mySales.none')}</p>
        ) : (
          <label>
            {t('mySales.draw')}
            <select value={drawId ?? ''} onChange={(e) => setChosen(e.target.value)}>
              {list.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.lottery.name} — {formatDateTime(d.drawAt, i18n.language)} — {t(`status.${d.status}`)}
                </option>
              ))}
            </select>
          </label>
        )}
      </header>
      <ErrorBox error={tickets.error} />
      {tickets.loading && !tickets.data && drawId && <Loading />}
      {tickets.data && (
        <>
          <Tiles
            testId="my-totals"
            parts={[
              { label: t('mySales.totals', { count: tickets.data.totals.tickets }) },
              { label: t('mySales.sold'), value: <Money value={tickets.data.totals.totalStake} /> },
              { label: t('mySales.prizes'), value: <Money value={tickets.data.totals.totalPrize} /> },
              // Commission and cancellations only when there are any, so the usual view stays as it was.
              ...(tickets.data.totals.totalCommission !== '0' ? [{ label: t('mySales.commission'), value: <Money value={tickets.data.totals.totalCommission} /> }] : []),
              ...(tickets.data.totals.cancelled > 0 ? [{ label: t('mySales.cancelledCount', { count: tickets.data.totals.cancelled }) }] : []),
            ]}
          />
          {tickets.data.tickets.length === 0 ? (
            <div className="card empty">
              <p>{t('mySales.noTickets')}</p>
              <Link to="/sell" className="button primary">
                {t('nav.sell')}
              </Link>
            </div>
          ) : (
          <table>
            <thead>
              <tr>
                <th>{t('ticket.code')}</th>
                <th>{t('ticket.soldAt')}</th>
                <th className="num">{t('ticket.total')}</th>
                <th className="num">{t('ticket.prize')}</th>
                <th>{t('ticket.status')}</th>
              </tr>
            </thead>
            <tbody>
              {tickets.data.tickets.map((ticket) => (
                <tr key={ticket.id} className={ticket.cancellation ? 'row-cancelled' : undefined}>
                  <td>
                    <Link to={`/tickets/${ticket.code}`} className="code-link">
                      {ticket.code}
                    </Link>
                  </td>
                  <td>
                    <DateTime iso={ticket.soldAt} />
                  </td>
                  <td className="num">
                    <Money value={ticket.totalStake} />
                  </td>
                  <td className="num">{ticket.prize === null ? '—' : <Money value={ticket.prize} />}</td>
                  <td>
                    {ticket.cancellation ? (
                      <span className="status status-cancelled">{t('cancel.cancelled')}</span>
                    ) : ticket.payment ? (
                      t('ticket.paid')
                    ) : (
                      <Status status={ticket.draw.status} />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          )}
        </>
      )}
    </section>
  );
}
