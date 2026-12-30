import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import type { Team as TeamData } from '../../api/types';
import { DateTime, ErrorBox, Loading, Monogram, Money, Status, Tiles } from '../../components/common';
import { Link, navigate } from '../../lib/router';
import { formatDateTime } from '../../lib/time';
import { useResource } from '../../lib/use-resource';

/**
 * C-12, the manager's screen: their group of sellers, and for a draw each seller's sales, commission
 * and prizes plus every ticket the group sold (open one to cancel it). Refreshes while the draw is open.
 */
export function Team() {
  const { t, i18n } = useTranslation();
  const [chosen, setChosen] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const team = useResource(() => api.get<TeamData>(`/api/team${chosen ? `?drawId=${chosen}` : ''}`), chosen ?? 'latest', { refreshMs: 15_000 });
  const data = team.data;

  const lookup = (event: FormEvent) => {
    event.preventDefault();
    if (code.trim()) navigate(`/tickets/${encodeURIComponent(code.trim())}`);
  };

  if (team.loading && !data) return <Loading />;
  return (
    <section>
      <header className="page-hero">
        <h1>{t('team.title')}</h1>
        <form onSubmit={lookup} className="inline">
          <label>
            {t('lookup.code')}
            <input name="code" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" />
          </label>
          <button type="submit">{t('lookup.submit')}</button>
        </form>
      </header>
      <ErrorBox error={team.error} />
      {data && data.sellers.length === 0 && <p className="card empty">{t('team.noSellers')}</p>}
      {data && data.sellers.length > 0 && (
        <>
          {data.draws.length === 0 ? (
            <p className="muted">{t('team.noDraws')}</p>
          ) : (
            <label className="team-draw">
              {t('team.draw')}
              <select value={data.draw?.id ?? ''} onChange={(e) => setChosen(e.target.value)}>
                {data.draws.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.lotteryName} — {formatDateTime(d.drawAt, i18n.language)} — {t(`status.${d.status}`)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {data.draw && (
            <>
              <Tiles
                testId="team-totals"
                parts={[
                  { label: t('team.tickets'), value: data.totals.tickets },
                  { label: t('team.sales'), value: <Money value={data.totals.sales} /> },
                  { label: t('team.commission'), value: <Money value={data.totals.commission} /> },
                  { label: t('team.prizes'), value: <Money value={data.totals.prizes} /> },
                  ...(data.totals.cancelled > 0 ? [{ label: t('team.cancelled'), value: data.totals.cancelled, tone: 'warn' as const }] : []),
                ]}
              />
              <table data-testid="team-sellers">
                <thead>
                  <tr>
                    <th>{t('team.seller')}</th>
                    <th className="num">{t('team.tickets')}</th>
                    <th className="num">{t('team.sales')}</th>
                    <th className="num">{t('team.commission')}</th>
                    <th className="num">{t('team.prizes')}</th>
                    <th className="num">{t('team.cancelled')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.bySeller.map((r) => (
                    <tr key={r.sellerId}>
                      <td>
                        <span className="with-mono">
                          <Monogram name={r.sellerName} />
                          <span>{r.sellerName}</span>
                        </span>
                      </td>
                      <td className="num">{r.tickets}</td>
                      <td className="num">
                        <Money value={r.sales} />
                      </td>
                      <td className="num">
                        <Money value={r.commission} />
                      </td>
                      <td className="num">
                        <Money value={r.prizes} />
                      </td>
                      <td className="num">{r.cancelled}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <h2>{t('team.ticketsTitle')}</h2>
              {data.tickets.length === 0 ? (
                <p className="muted">{t('team.noTickets')}</p>
              ) : (
                <table data-testid="team-tickets">
                  <thead>
                    <tr>
                      <th>{t('ticket.code')}</th>
                      <th>{t('ticket.seller')}</th>
                      <th>{t('ticket.soldAt')}</th>
                      <th className="num">{t('ticket.total')}</th>
                      <th className="num">{t('ticket.prize')}</th>
                      <th>{t('ticket.status')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.tickets.map((ticket) => (
                      <tr key={ticket.id} className={ticket.cancellation ? 'row-cancelled' : undefined}>
                        <td>
                          <Link to={`/tickets/${ticket.code}`} className="code-link">
                            {ticket.code}
                          </Link>
                        </td>
                        <td>{ticket.seller.displayName}</td>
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
        </>
      )}
    </section>
  );
}
