import { useTranslation } from 'react-i18next';
import { niceScale, percentOf, tickLabel } from '../lib/chart';
import { formatMoney } from '../lib/money';

/** One row of the chart: a seller, a branch or a draw, with its amounts in centavos. */
export interface ChartRow {
  key: string;
  label: string;
  tickets: number;
  sales: bigint;
  prizes: bigint;
  net: bigint;
}

/**
 * Sales against prizes per row, as paired horizontal bars on one shared RD$ axis (never two
 * scales). Gold = sales, violet = prizes (checked for colour-blind separation on the card
 * surface). Each bar ends in its amount; hovering or focusing a row shows tickets, sales, prizes
 * and net. The table under each chart carries every value, so nothing depends on the chart.
 */
export function ReportChart({ rows, label, testId }: { rows: readonly ChartRow[]; label: string; testId: string }) {
  const { t } = useTranslation();
  const larger = (a: bigint, b: bigint) => (a > b ? a : b);
  const top = rows.reduce((m, r) => larger(m, larger(r.sales, r.prizes)), 0n);
  const { max, steps } = niceScale(top);
  const ticks = Array.from({ length: steps + 1 }, (_, i) => ({ at: `${(i * 100) / steps}%`, text: tickLabel((max * BigInt(i)) / BigInt(steps)) }));

  return (
    <figure className="chart" data-testid={testId} aria-label={label}>
      <figcaption className="chart-legend">
        <span>
          <i className="chart-key sales" /> {t('report.sales')}
        </span>
        <span>
          <i className="chart-key prizes" /> {t('report.prizes')}
        </span>
      </figcaption>
      <div className="chart-plot">
        {rows.map((r) => (
          <div
            key={r.key}
            className="chart-row"
            role="img"
            tabIndex={0}
            aria-label={`${r.label}: ${t('report.sales')} ${formatMoney(r.sales)}, ${t('report.prizes')} ${formatMoney(r.prizes)}`}
          >
            <span className="chart-label">{r.label}</span>
            <span className="chart-bars">
              {ticks.map((tick) => (
                <i key={tick.at} className="chart-grid" style={{ left: tick.at }} />
              ))}
              <span className="chart-bar-line">
                <span className="chart-bar sales" style={{ width: percentOf(r.sales, max) }} />
                <span className="chart-value">{formatMoney(r.sales)}</span>
              </span>
              <span className="chart-bar-line">
                <span className="chart-bar prizes" style={{ width: percentOf(r.prizes, max) }} />
                <span className="chart-value">{formatMoney(r.prizes)}</span>
              </span>
            </span>
            <span className="chart-tip" aria-hidden="true">
              <b>{r.label}</b>
              <span>
                <i className="chart-key line sales" /> <strong>{formatMoney(r.sales)}</strong> {t('report.sales')}
              </span>
              <span>
                <i className="chart-key line prizes" /> <strong>{formatMoney(r.prizes)}</strong> {t('report.prizes')}
              </span>
              <span>
                <strong>{formatMoney(r.net)}</strong> {t('report.net')} · <strong>{r.tickets}</strong> {t('report.tickets')}
              </span>
            </span>
          </div>
        ))}
        <div className="chart-axis" aria-hidden="true">
          <span />
          <span className="chart-ticks">
            {ticks.map((tick) => (
              <span key={tick.at} style={{ left: tick.at }}>
                {tick.text}
              </span>
            ))}
          </span>
        </div>
      </div>
    </figure>
  );
}
