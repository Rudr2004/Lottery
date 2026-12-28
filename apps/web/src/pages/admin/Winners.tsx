import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import type { Winners as WinnersData } from '../../api/types';
import { DateTime, ErrorBox, Loading, Money, Tiles } from '../../components/common';
import { Link } from '../../lib/router';
import { useResource } from '../../lib/use-resource';
import { DrawTabs } from './DrawDetail';

/** A7: winning tickets with totals (total, paid, unpaid) and "mark paid". */
export function Winners({ drawId }: { drawId: string }) {
  const { t } = useTranslation();
  const [tick, setTick] = useState(0);
  const winners = useResource(() => api.get<WinnersData>(`/api/draws/${drawId}/winners`), `${drawId}|${tick}`, { refreshMs: 10_000 });
  const [error, setError] = useState<unknown>(undefined);
  const [busy, setBusy] = useState<string | null>(null);

  const pay = async (code: string) => {
    setBusy(code);
    setError(undefined);
    try {
      await api.post(`/api/tickets/${code}/pay`);
      setTick((n) => n + 1);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };

  const data = winners.data;
  return (
    <DrawTabs drawId={drawId} refreshKey={tick} onChanged={() => setTick((n) => n + 1)}>
      {winners.loading && !data && <Loading />}
      <ErrorBox error={winners.error} />
      <ErrorBox error={error} />
      {data && (
        <>
          <Tiles
            testId="winner-totals"
            parts={[
              { label: t('winners.count', { count: data.totals.winningTickets }) },
              { label: t('winners.total'), value: <Money value={data.totals.totalPayout} /> },
              { label: t('winners.paid'), value: <Money value={data.totals.paid} />, tone: 'ok' },
              { label: t('winners.unpaid'), value: <Money value={data.totals.unpaid} />, tone: data.totals.unpaid === '0' ? undefined : 'warn' },
            ]}
          />
          {data.tickets.length === 0 ? (
            <p className="muted">{t('winners.none')}</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>{t('ticket.code')}</th>
                  <th>{t('ticket.seller')}</th>
                  <th className="num">{t('ticket.prize')}</th>
                  <th>{t('winners.payment')}</th>
                </tr>
              </thead>
              <tbody>
                {data.tickets.map((w) => (
                  <tr key={w.id}>
                    <td>
                      <Link to={`/tickets/${w.code}`} className="code-link">
                        {w.code}
                      </Link>
                    </td>
                    <td>
                      {w.seller.displayName} · {w.branch.name}
                    </td>
                    <td className="num">
                      <Money value={w.prize ?? '0'} />
                    </td>
                    <td>
                      {w.payment ? (
                        <>
                          {t('ticket.paidBy', { name: w.payment.paidBy.displayName })} <DateTime iso={w.payment.paidAt} />
                        </>
                      ) : (
                        <button type="button" onClick={() => void pay(w.code)} disabled={busy !== null} title={busy !== null ? t('common.working') : undefined}>
                          {t('winners.markPaid')}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </DrawTabs>
  );
}
