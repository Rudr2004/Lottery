import { createPortal } from 'react-dom';
import { code128BBars } from '../lib/code128';
import type { PrintLayout } from '../lib/print-layout';

/** 0.375 mm per module = 3 dots on a 203 dpi thermal head; the code is 165 modules ≈ 62 mm wide. */
const MODULE_MM = 0.375;
const BAR_HEIGHT_MM = 12;

export function Barcode({ text }: { text: string }) {
  const { bars, width } = code128BBars(text);
  return (
    <svg
      className="barcode"
      role="img"
      aria-label={text}
      data-testid="print-barcode"
      data-code={text}
      width={`${width * MODULE_MM}mm`}
      height={`${BAR_HEIGHT_MM}mm`}
      viewBox={`0 0 ${width} 40`}
      preserveAspectRatio="none"
      shapeRendering="crispEdges"
    >
      <rect x="0" y="0" width={width} height="40" fill="#fff" />
      {bars.map(([x, w]) => (
        <rect key={x} x={x} y="0" width={w} height="40" fill="#000" />
      ))}
    </svg>
  );
}

const PAGE_STYLE_ID = 'ticket-page-size';

/**
 * Sets the printed page to 80 mm × the ticket's measured height, just before printing.
 *
 * styles.css keeps `@page { size: 80mm auto; margin: 0 }` as specified, but Chrome drops that
 * declaration ("auto" cannot be paired with a length in CSS `size`) and falls back to Letter
 * paper. A measured, valid `size: 80mm <height>mm` gives one roll-length page in the dialog and
 * in a PDF; on a thermal printer the driver's roll width applies either way (D50).
 */
export function fitPageToTicket(): void {
  const ticket = document.querySelector<HTMLElement>('.print-root .print-ticket');
  if (!ticket) return;
  const heightMm = Math.ceil((ticket.getBoundingClientRect().height * 25.4) / 96) + 2;
  let style = document.getElementById(PAGE_STYLE_ID);
  if (!style) {
    style = document.createElement('style');
    style.id = PAGE_STYLE_ID;
    document.head.appendChild(style);
  }
  style.textContent = `@page { size: 80mm ${heightMm}mm; margin: 0; }`;
}

/**
 * The 80 mm ticket. Rendered outside the app's root so the print stylesheet can hide the app and
 * print only this (styles.css). Kept off-screen (not display: none) so its height can be measured.
 */
export function PrintTicket({ layout }: { layout: PrintLayout }) {
  return createPortal(
    <div className="print-root" data-testid="print-root" aria-hidden="true">
      <article className="print-ticket" lang={layout.language}>
        <h1 className="pt-business">{layout.business}</h1>
        {layout.copy && (
          <div className="pt-copy" data-testid="print-copy">
            <strong>{layout.copy.mark}</strong>
            <span>{layout.copy.reprinted}</span>
          </div>
        )}
        <dl className="pt-facts">
          {layout.facts.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <table className="pt-lines">
          <thead>
            <tr>
              <th>{layout.lineHeader[0]}</th>
              <th>{layout.lineHeader[1]}</th>
              <th className="pt-num">{layout.lineHeader[2]}</th>
            </tr>
          </thead>
          {layout.lines.map((line, i) => (
            <tbody key={i} data-testid={`print-line-${i}`}>
              <tr>
                <td>{line.bet}</td>
                <td className="pt-numbers">{line.numbers}</td>
                <td className="pt-num">{line.stake}</td>
              </tr>
              <tr>
                <td colSpan={3} className="pt-potential">
                  <span className="pt-prizes-label">{line.prizesLabel}:</span>
                  <span className="pt-prizes">
                    {line.prizes.map(([label, amount]) => (
                      <span key={label} className="pt-prize">
                        <span>{label}</span>
                        <span>{amount}</span>
                      </span>
                    ))}
                  </span>
                </td>
              </tr>
            </tbody>
          ))}
        </table>
        <p className="pt-total" data-testid="print-total">
          <span>{layout.total[0]}</span>
          <span>{layout.total[1]}</span>
        </p>
        <p className="pt-code-label">{layout.codeLabel}</p>
        <p className="pt-code" data-testid="print-code">
          {layout.code}
        </p>
        <div className="pt-barcode">
          <Barcode text={layout.code} />
        </div>
        {layout.copy && (
          <p className="pt-copy pt-copy-end">
            <strong>{layout.copy.mark}</strong>
          </p>
        )}
      </article>
    </div>,
    document.body,
  );
}
