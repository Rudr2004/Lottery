import { useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiFailure } from '../../api/client';
import type { Ticket } from '../../api/types';
import { Balls, BetTypeName, Money, PageHeader } from '../../components/common';
import { TicketView } from '../../components/TicketView';
import { describeError } from '../../lib/errors';
import { formatMoney } from '../../lib/money';
import { formatDateTime } from '../../lib/time';

/**
 * S4 (and A7's "mark paid"): find a ticket by code, see its prize, pay it. The server decides:
 * not a winner, results not entered, already paid (by whom and when) all come back as messages.
 */
export function Pay() {
  const { t, i18n } = useTranslation();
  const [code, setCode] = useState('');
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [error, setError] = useState<unknown>(undefined);
  const [paid, setPaid] = useState(false);
  const [busy, setBusy] = useState(false);
  // A scanner types the code and Enter; selecting the field afterwards lets the next scan replace it.
  const codeInput = useRef<HTMLInputElement>(null);

  const find = async (event: FormEvent) => {
    event.preventDefault();
    setError(undefined);
    setPaid(false);
    setTicket(null);
    if (!code.trim()) return;
    setBusy(true);
    try {
      setTicket((await api.get<{ ticket: Ticket }>(`/api/tickets/${encodeURIComponent(code.trim())}`)).ticket);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
      codeInput.current?.select();
    }
  };

  const pay = async () => {
    if (!ticket) return;
    setBusy(true);
    setError(undefined);
    try {
      setTicket((await api.post<{ ticket: Ticket }>(`/api/tickets/${ticket.code}/pay`)).ticket);
      setPaid(true);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
      codeInput.current?.select(); // ready for the next scan
    }
  };

  const payButton = (primary: boolean) =>
    ticket && !ticket.payment ? (
      <button type="button" className={primary ? 'primary big' : undefined} onClick={() => void pay()} disabled={busy} title={busy ? t('common.working') : undefined}>
        {ticket.prize && ticket.prize !== '0' ? t('pay.payPrize', { prize: formatMoney(ticket.prize) }) : t('pay.pay')}
      </button>
    ) : null;

  /** One large card: the outcome of the last lookup or payment. Every decision comes from the server. */
  const card = (() => {
    if (paid && ticket?.prize) {
      return (
        <div className="result-card done" data-testid="pay-result" role="status">
          <h2>{t('pay.done', { prize: formatMoney(ticket.prize) })}</h2>
        </div>
      );
    }
    if (error !== undefined) {
      const message = describeError(t, error, i18n.language).message;
      const code = error instanceof ApiFailure ? error.code : null;
      const kind = code === 'ALREADY_PAID' ? 'paid-card' : code === 'NOT_A_WINNER' || code === 'RESULTS_NOT_ENTERED' ? 'none' : 'missing';
      const title = kind === 'paid-card' ? t('pay.alreadyPaidTitle') : kind === 'none' ? t('ticket.noPrize') : code === 'TICKET_NOT_FOUND' ? t('pay.notFoundTitle') : t('pay.failedTitle');
      return (
        <div className={`result-card ${kind}`} data-testid="pay-result" role="alert">
          <h2>{kind === 'paid-card' ? <span className="label label-warning">{title}</span> : title}</h2>
          <p>{message}</p>
        </div>
      );
    }
    if (!ticket) return null;
    if (ticket.payment) {
      return (
        <div className="result-card paid-card" data-testid="pay-result">
          <h2>
            <span className="label label-warning">{t('pay.alreadyPaidTitle')}</span>
          </h2>
          <p>{t('errors.ALREADY_PAID', { paidBy: ticket.payment.paidBy.displayName, paidAt: formatDateTime(ticket.payment.paidAt, i18n.language) })}</p>
        </div>
      );
    }
    if (!ticket.draw.results || !ticket.prize || ticket.prize === '0') {
      return (
        <div className="result-card none" data-testid="pay-result">
          <h2>{ticket.draw.results ? t('ticket.noPrize') : t('ticket.awaitingResults')}</h2>
          <p className="actions">{payButton(false)}</p>
        </div>
      );
    }
    return (
      <div className="result-card win" data-testid="pay-result">
        <h2>
          <span className="kicker">{t('pay.prizeLabel')}</span> <span className="amount">{formatMoney(ticket.prize)}</span>
        </h2>
        <p className="result-balls">
          <span>{t('ticket.results')}</span> <Balls numbers={ticket.draw.results} />
        </p>
        <ul className="breakdown">
          {ticket.lines
            .filter((line) => line.prize !== null && line.prize !== '0')
            .map((line) => (
              <li key={line.lineIndex}>
                <span>
                  <Balls numbers={line.numbers} /> <span className="bet-tag"><BetTypeName betType={line.betType} /></span> · <Money value={line.stake} />
                </span>
                <Money value={line.prize ?? '0'} />
              </li>
            ))}
        </ul>
        {payButton(true)}
      </div>
    );
  })();

  return (
    <section>
      <PageHeader title={t('pay.title')} />
      <form onSubmit={(e) => void find(e)} className="pay-form">
        <label>
          {t('lookup.code')}
          <input ref={codeInput} name="code" value={code} onChange={(e) => setCode(e.target.value)} autoFocus autoComplete="off" spellCheck={false} />
        </label>
        <button type="submit" className="big" disabled={busy} title={busy ? t('common.working') : undefined}>
          {t('pay.find')}
        </button>
      </form>
      {(card || ticket) && (
        <div className="pay-result">
          {card}
          {ticket && (
            <details className="pay-details">
              <summary>{t('pay.details')}</summary>
              <TicketView ticket={ticket} />
            </details>
          )}
        </div>
      )}
    </section>
  );
}
