import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api, serverNow } from '../api/client';
import type { PrintRecord, PrintResponse, Ticket } from '../api/types';
import { DateTime, ErrorBox, Loading, Notice } from '../components/common';
import { fitPageToTicket, PrintTicket } from '../components/PrintTicket';
import { Ticket3D } from '../components/Ticket3D';
import { TicketView } from '../components/TicketView';
import { buildPrintLayout } from '../lib/print-layout';
import { Link, navigate, useRoute } from '../lib/router';
import { useResource } from '../lib/use-resource';
import { useUser } from '../session';

/**
 * S2 (after a sale) and A9: one ticket by code, with printing.
 *
 * Printing records the print on the server first (the first is the original, any later one a
 * copy), then opens the browser's print dialog with the 80 mm layout. The sale is already
 * committed before this page opens: cancelling the dialog changes nothing. Browsers do not say
 * whether paper came out, so a print counts once the dialog has been opened (D49).
 */
export function TicketPage({ code }: { code: string }) {
  const { t, i18n } = useTranslation();
  const user = useUser();
  const route = useRoute();
  const [tick, setTick] = useState(0);
  const ticket = useResource(() => api.get<{ ticket: Ticket }>(`/api/tickets/${encodeURIComponent(code)}`), `${code}|${tick}`);
  const history = useResource(
    () => (user.role === 'ADMIN' ? api.get<{ prints: PrintRecord[] }>(`/api/tickets/${encodeURIComponent(code)}/prints`) : Promise.resolve(null)),
    `${code}|${tick}|prints`,
  );
  const [printData, setPrintData] = useState<PrintResponse | null>(null);
  const [printError, setPrintError] = useState<unknown>(undefined);
  const [busy, setBusy] = useState(false);
  const openDialog = useRef(false);
  const autoPrinted = useRef(false);
  // Arrived straight from a sale (#/tickets/CODE?print=1): show the success banner for this visit.
  const [justSold] = useState(() => route.query.get('print') === '1');

  const print = async () => {
    setBusy(true);
    setPrintError(undefined);
    try {
      const data = await api.post<PrintResponse>(`/api/tickets/${encodeURIComponent(code)}/print`);
      openDialog.current = true;
      setPrintData(data);
      setTick((n) => n + 1);
    } catch (error) {
      setPrintError(error);
    } finally {
      setBusy(false);
    }
  };

  // Open the dialog once the layout for this print is on the page.
  useEffect(() => {
    if (printData && openDialog.current) {
      openDialog.current = false;
      fitPageToTicket();
      window.print();
    }
  }, [printData]);

  // Right after a sale (#/tickets/CODE?print=1): print once, and drop the flag so a reload does not reprint.
  const autoPrint = route.query.get('print') === '1';
  useEffect(() => {
    if (!autoPrint || autoPrinted.current) return;
    autoPrinted.current = true;
    window.history.replaceState(null, '', `#/tickets/${encodeURIComponent(code)}`);
    void print();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per page, on arrival from the sale
  }, [autoPrint, code]);

  const data = ticket.data?.ticket;
  const mayPrint = data !== undefined && !data.cancellation && (user.role === 'ADMIN' || data.seller.id === user.id);
  // C-10: who may try to cancel (the server decides for sure): an admin, the team's manager, or the
  // seller within 10 minutes of the sale; only while the draw is open and the ticket unpaid.
  const mayCancel =
    data !== undefined &&
    !data.cancellation &&
    !data.payment &&
    data.draw.status === 'OPEN' &&
    Date.parse(data.draw.cutoffAt) > serverNow() &&
    (user.role === 'ADMIN' || user.role === 'MANAGER' || (data.seller.id === user.id && serverNow() - Date.parse(data.soldAt) <= 10 * 60_000));
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState('');
  const [cancelError, setCancelError] = useState<unknown>(undefined);
  const [cancelled, setCancelled] = useState(false);
  const cancelTicket = async () => {
    setBusy(true);
    setCancelError(undefined);
    try {
      await api.post(`/api/tickets/${encodeURIComponent(code)}/cancel`, reason.trim() ? { reason: reason.trim() } : {});
      setConfirming(false);
      setCancelled(true);
      setTick((n) => n + 1);
    } catch (error) {
      setCancelError(error);
    } finally {
      setBusy(false);
    }
  };
  const cancelButton = mayCancel && (
    <button type="button" className="danger-outline" onClick={() => setConfirming(true)} disabled={busy} data-testid="cancel-button">
      {t('cancel.button')}
    </button>
  );
  const layout = printData ? buildPrintLayout(printData, i18n.getFixedT(printData.ticket.language)) : null;

  const printButton = mayPrint && (
    <button type="button" className={justSold ? undefined : 'primary'} onClick={() => void print()} disabled={busy} data-testid="print-button">
      {busy ? t('print.printing') : data.printed ? t('print.reprint') : t('print.print')}
    </button>
  );

  return (
    <section>
      {justSold && user.role === 'SELLER' ? (
        <div className="sale-banner" data-testid="sale-banner">
          <div>
            <p className="sold">✓ {t('sell.sold')}</p>
            <span className="sale-code">{code}</span>
          </div>
          {data && (
            // The sold ticket prints out of a terminal slot and flips to face the seller (once).
            <div className="sale-print" aria-hidden="true">
              <span className="sale-slot" />
              <span className="sale-paper">
                <Ticket3D numbers={data.lines[0]?.numbers ?? []} variant="print" />
              </span>
            </div>
          )}
          <p className="actions">
            {printButton}
            {cancelButton}
            <button type="button" className="primary big" onClick={() => navigate('/sell')} autoFocus>
              {t('sell.newTicket')}
            </button>
          </p>
        </div>
      ) : (
        <p className="actions">
          {user.role === 'SELLER' ? (
            <Link to="/sell" className="button">
              {t('sell.newTicket')}
            </Link>
          ) : (
            <Link to={user.role === 'MANAGER' ? '/team' : '/admin/tickets'} className="button">
              {user.role === 'MANAGER' ? t('nav.team') : t('lookup.another')}
            </Link>
          )}
          {printButton}
          {cancelButton}
        </p>
      )}
      {confirming && (
        <div className="card cancel-confirm" role="alertdialog" aria-labelledby="cancel-title" data-testid="cancel-confirm">
          <h2 id="cancel-title">{t('cancel.title')}</h2>
          <p>{t('cancel.body')}</p>
          <label>
            {t('cancel.reason')}
            <input name="reason" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} autoFocus />
          </label>
          <p className="actions">
            <button type="button" className="danger" onClick={() => void cancelTicket()} disabled={busy} data-testid="cancel-confirm-button">
              {t('cancel.confirm')}
            </button>
            <button type="button" onClick={() => setConfirming(false)} disabled={busy}>
              {t('cancel.keep')}
            </button>
          </p>
          {user.role === 'SELLER' && <p className="hint">{t('cancel.sellerWindow')}</p>}
        </div>
      )}
      {cancelled && <Notice>{t('cancel.done')}</Notice>}
      <ErrorBox error={cancelError} />
      <ErrorBox error={printError} />
      {ticket.loading && !data && <Loading />}
      <ErrorBox error={ticket.error} />
      {data && (
        <div className="card">
          <TicketView ticket={data} />
        </div>
      )}
      {history.data && (
        <section className="card" data-testid="print-history">
          <h2>{t('print.history')}</h2>
          {history.data.prints.length === 0 ? (
            <p className="muted">{t('print.none')}</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>{t('print.kind')}</th>
                  <th>{t('print.printedBy')}</th>
                  <th>{t('print.printedAt')}</th>
                </tr>
              </thead>
              <tbody>
                {history.data.prints.map((p) => (
                  <tr key={p.id}>
                    <td>{p.isCopy ? t('print.copyKind') : t('print.original')}</td>
                    <td>{p.printedBy.displayName}</td>
                    <td>
                      <DateTime iso={p.printedAt} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}
      {layout && <PrintTicket layout={layout} />}
    </section>
  );
}

/** A9: look up a ticket by its code, typed or scanned (a scanner types the code and Enter). */
export function TicketLookup() {
  const { t } = useTranslation();
  const [code, setCode] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (code.trim()) navigate(`/tickets/${encodeURIComponent(code.trim())}`);
  };
  return (
    <section>
      <header className="page-hero">
        <h1>{t('lookup.title')}</h1>
        <form onSubmit={submit} className="inline">
          <label>
            {t('lookup.code')}
            <input name="code" value={code} onChange={(e) => setCode(e.target.value)} autoFocus autoComplete="off" />
          </label>
          <button type="submit" className="primary">
            {t('lookup.submit')}
          </button>
        </form>
      </header>
    </section>
  );
}
