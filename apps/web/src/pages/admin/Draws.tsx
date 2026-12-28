import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import type { Draw } from '../../api/types';
import { sumMoney } from '../../lib/money';
import { ErrorBox, Loading, Monogram, Money, PageHeader, Progress, Status, Tiles } from '../../components/common';
import { Link, navigate, useRoute } from '../../lib/router';
import { formatTime, localDate } from '../../lib/time';
import { useResource } from '../../lib/use-resource';
import { DayPicker } from '../../components/DayPicker';

/** A2: draws of a day (Santo Domingo date), with status and sales against the draw limit. */
export function Draws() {
  const { t, i18n } = useTranslation();
  const route = useRoute();
  const date = route.query.get('date') ?? localDate();
  const draws = useResource(() => api.get<{ draws: Draw[] }>(`/api/draws?date=${date}`), date);

  const open = (id: string) => navigate(`/admin/draws/${id}`);
  return (
    <section>
      <PageHeader
        title={t('draws.title')}
        actions={
          <Link to="/admin/draws/new" className="button primary">
            {t('draws.new')}
          </Link>
        }
      />
      <div className="toolbar">
        <DayPicker value={date} onChange={(d) => navigate(`/admin/draws?date=${d}`)} />
      </div>
      <ErrorBox error={draws.error} />
      {draws.loading && !draws.data && <Loading />}
      {draws.data && draws.data.draws.length === 0 && (
        <div className="card empty">
          <p>{t('draws.none')}</p>
          <Link to="/admin/draws/new" className="button">
            {t('draws.new')}
          </Link>
        </div>
      )}
      {draws.data && draws.data.draws.length > 0 && (
        <Tiles
          testId="draws-summary"
          parts={[
            { label: t('draws.title'), value: draws.data.draws.length },
            { label: t('status.OPEN'), value: draws.data.draws.filter((d) => d.status === 'OPEN').length, tone: 'ok' },
            { label: t('draws.sold'), value: <Money value={sumMoney(draws.data.draws.map((d) => d.total.consumed))} /> },
          ]}
        />
      )}
      {draws.data && draws.data.draws.length > 0 && (
        <table className="draws-table">
          <thead>
            <tr>
              <th>{t('draws.lottery')}</th>
              <th>{t('draws.opens')}</th>
              <th>{t('draws.cutoff')}</th>
              <th>{t('draws.drawTime')}</th>
              <th>{t('draws.status')}</th>
              <th className="num">{t('draws.sold')}</th>
            </tr>
          </thead>
          <tbody>
            {draws.data.draws.map((d) => (
              <tr key={d.id} className="clickable" onClick={() => open(d.id)}>
                <td>
                  {/* The link keeps the row reachable by keyboard; a click anywhere on the row opens it too. */}
                  <span className="with-mono">
                    <Monogram name={d.lottery.name} />
                    <Link to={`/admin/draws/${d.id}`} onClick={(e) => e.stopPropagation()}>
                      {d.lottery.name}
                    </Link>
                  </span>
                </td>
                <td className="time">{formatTime(d.openAt, i18n.language)}</td>
                <td className="time">{formatTime(d.cutoffAt, i18n.language)}</td>
                <td className="time">{formatTime(d.drawAt, i18n.language)}</td>
                <td>
                  <Status status={d.status} />
                </td>
                <td className="num">
                  <span className="sold-cell">
                    <span>
                      <Money value={d.total.consumed} /> <span className="muted">/ <Money value={d.total.limit} /></span>
                    </span>
                    <Progress consumed={d.total.consumed} limit={d.total.limit} label={t('draws.sold')} />
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
