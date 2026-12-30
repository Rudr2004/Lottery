import { useTranslation } from 'react-i18next';
import { api } from '../../api/client';
import type { Draw, Report as ReportData, ReportTotals } from '../../api/types';
import { ErrorBox, Loading, Monogram, Money, Status, Tiles } from '../../components/common';
import { ReportChart, type ChartRow } from '../../components/ReportChart';
import { centavos, signedCentavos, sumMoney } from '../../lib/money';
import { Link, navigate, useRoute } from '../../lib/router';
import { formatTime, localDate } from '../../lib/time';
import { useResource } from '../../lib/use-resource';
import { DayPicker } from '../../components/DayPicker';
import { DrawTabs } from './DrawDetail';

function Cells({ row, commission = false }: { row: ReportTotals; commission?: boolean }) {
  return (
    <>
      <td className="num">{row.tickets}</td>
      <td className="num">
        <Money value={row.sales} />
      </td>
      <td className="num">
        <Money value={row.prizes} />
      </td>
      <td className="num">
        <Money value={row.prizesPaid} />
      </td>
      <td className="num">
        <Money value={row.net} />
      </td>
      {commission && (
        <td className="num">
          <Money value={row.commission ?? '0'} />
        </td>
      )}
    </>
  );
}

/** A report row as chart data (amounts in centavos). */
const chartRow = (key: string, label: string, row: ReportTotals): ChartRow => ({
  key,
  label,
  tickets: row.tickets,
  sales: centavos(row.sales),
  prizes: centavos(row.prizes),
  net: signedCentavos(row.net),
});

/** Tickets, sales, prizes and net as one row of tiles; a negative net (prizes above sales) shows in amber. */
function TotalTiles({ tickets, sales, prizes, net, testId }: { tickets: number; sales: bigint; prizes: bigint; net: bigint; testId: string }) {
  const { t } = useTranslation();
  return (
    <Tiles
      testId={testId}
      parts={[
        { label: t('report.tickets'), value: tickets },
        { label: t('report.sales'), value: <Money value={sales} /> },
        { label: t('report.prizes'), value: <Money value={prizes} /> },
        { label: t('report.net'), value: <Money value={net} />, tone: net < 0n ? 'warn' : 'ok' },
      ]}
    />
  );
}

function Head({ first, commission = false }: { first: string; commission?: boolean }) {
  const { t } = useTranslation();
  return (
    <thead>
      <tr>
        <th>{first}</th>
        <th className="num">{t('report.tickets')}</th>
        <th className="num">{t('report.sales')}</th>
        <th className="num">{t('report.prizes')}</th>
        <th className="num">{t('report.prizesPaid')}</th>
        <th className="num">{t('report.net')}</th>
        {commission && <th className="num">{t('report.commission')}</th>}
      </tr>
    </thead>
  );
}

/** A8: sales, prizes, prizes paid and net, by seller and by branch; the totals always agree (I-7). */
export function DrawReport({ drawId }: { drawId: string }) {
  const { t } = useTranslation();
  const report = useResource(() => api.get<ReportData>(`/api/draws/${drawId}/report`), drawId);
  const r = report.data;
  // Seller commission: a column by seller, only once some seller earns one (the usual report is unchanged).
  const commission = r?.total.commission !== undefined && r.total.commission !== '0';
  return (
    <DrawTabs drawId={drawId}>
      {report.loading && !r && <Loading />}
      <ErrorBox error={report.error} />
      {r && (
        <>
          <TotalTiles
            testId="report-totals"
            tickets={r.total.tickets}
            sales={centavos(r.total.sales)}
            prizes={centavos(r.total.prizes)}
            net={signedCentavos(r.total.net)}
          />
          <h2>{t('report.bySeller')}</h2>
          <ReportChart
            testId="chart-by-seller"
            label={t('report.bySeller')}
            rows={r.bySeller.map((row) => chartRow(`${row.branchId}|${row.sellerId}`, `${row.sellerName} · ${row.branchName}`, row))}
          />
          <table data-testid="report-by-seller">
            <Head first={t('report.seller')} commission={commission} />
            <tbody>
              {r.bySeller.map((row) => (
                <tr key={`${row.branchId}|${row.sellerId}`}>
                  <td>
                    {row.sellerName} · {row.branchName}
                  </td>
                  <Cells row={row} commission={commission} />
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th>{t('report.total')}</th>
                <Cells row={r.total} commission={commission} />
              </tr>
            </tfoot>
          </table>
          <h2>{t('report.byBranch')}</h2>
          <ReportChart testId="chart-by-branch" label={t('report.byBranch')} rows={r.byBranch.map((row) => chartRow(row.branchId, row.branchName, row))} />
          <table data-testid="report-by-branch">
            <Head first={t('report.branch')} />
            <tbody>
              {r.byBranch.map((row) => (
                <tr key={row.branchId}>
                  <td>{row.branchName}</td>
                  <Cells row={row} />
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th>{t('report.total')}</th>
                <Cells row={r.total} />
              </tr>
            </tfoot>
          </table>
          <p className={r.totalsAgree ? 'ok agree' : 'error'} data-testid="totals-agree">
            {r.totalsAgree ? t('report.totalsAgree') : t('report.totalsDisagree')}
          </p>
        </>
      )}
    </DrawTabs>
  );
}

/**
 * The day at a glance on the report entry: totals and sales against prizes for every draw that has
 * opened (drafts have no sales). Reads each draw's report; the list below still opens each one.
 */
function DayOverview({ draws }: { draws: readonly Draw[] }) {
  const { t, i18n } = useTranslation();
  const sold = draws.filter((d) => d.status !== 'DRAFT');
  const key = sold.map((d) => d.id).join(',');
  const reports = useResource(() => Promise.all(sold.map((d) => api.get<ReportData>(`/api/draws/${d.id}/report`))), key);
  if (sold.length === 0 || !reports.data) return null;
  const rows = reports.data.map((r) => chartRow(r.draw.id, `${r.draw.lotteryName} · ${formatTime(r.draw.drawAt, i18n.language)}`, r.total));
  return (
    <>
      <TotalTiles
        testId="day-totals"
        tickets={rows.reduce((n, r) => n + r.tickets, 0)}
        sales={sumMoney(rows.map((r) => r.sales))}
        prizes={sumMoney(rows.map((r) => r.prizes))}
        net={sumMoney(rows.map((r) => r.net))}
      />
      <h2>{t('report.byDraw')}</h2>
      <ReportChart testId="chart-by-draw" label={t('report.byDraw')} rows={rows} />
    </>
  );
}

/** A8 entry: choose a day's draw. */
export function ReportIndex() {
  const { t, i18n } = useTranslation();
  const route = useRoute();
  const date = route.query.get('date') ?? localDate();
  const draws = useResource(() => api.get<{ draws: Draw[] }>(`/api/draws?date=${date}`), date);
  return (
    <section>
      <header className="page-hero">
        <h1>{t('report.title')}</h1>
        <div className="toolbar">
          <DayPicker value={date} onChange={(d) => navigate(`/admin/report?date=${d}`)} />
        </div>
      </header>
      <ErrorBox error={draws.error} />
      {draws.loading && !draws.data && <Loading />}
      {draws.data && draws.data.draws.length === 0 && (
        <div className="card empty">
          <p>{t('draws.none')}</p>
        </div>
      )}
      {draws.data && draws.data.draws.length > 0 && <DayOverview draws={draws.data.draws} />}
      {draws.data && draws.data.draws.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>{t('draws.lottery')}</th>
              <th>{t('draws.drawTime')}</th>
              <th>{t('draws.status')}</th>
            </tr>
          </thead>
          <tbody>
            {draws.data.draws.map((d) => (
              <tr key={d.id} className="clickable" onClick={() => navigate(`/admin/draws/${d.id}/report`)}>
                <td>
                  <span className="with-mono">
                    <Monogram name={d.lottery.name} />
                    <Link to={`/admin/draws/${d.id}/report`} onClick={(e) => e.stopPropagation()}>
                      <strong>{d.lottery.name}</strong>
                    </Link>
                  </span>
                </td>
                <td className="time">{formatTime(d.drawAt, i18n.language)}</td>
                <td>
                  <Status status={d.status} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
