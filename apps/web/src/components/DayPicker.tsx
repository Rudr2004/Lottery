import { useTranslation } from 'react-i18next';
import { serverNow } from '../api/client';
import { addDays, formatDay, formatDayShort, localDate } from '../lib/time';

/**
 * Picks the day a list shows: previous / next day arrows around the day in short form ("mié, 23 dic"),
 * with "Hoy" / "Mañana" / "Ayer" beside it. The native calendar sits invisibly over the day, so a
 * click opens it and typing a date still works. Days are Santo Domingo days, like the draw times.
 */
export function DayPicker({ value, onChange }: { value: string; onChange: (date: string) => void }) {
  const { t, i18n } = useTranslation();
  const today = localDate(new Date(serverNow()));
  const relative = value === today ? t('schedule.today') : value === addDays(today, 1) ? t('schedule.tomorrow') : value === addDays(today, -1) ? t('schedule.yesterday') : null;
  const otherYear = value.slice(0, 4) !== today.slice(0, 4);
  return (
    <div className="day-picker" role="group" aria-label={t('draws.date')}>
      <button type="button" className="day-step" aria-label={t('schedule.prevDay')} onClick={() => onChange(addDays(value, -1))}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="m15 5-7 7 7 7" />
        </svg>
      </button>
      <label className="day-field" title={formatDay(value, i18n.language, otherYear)}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <rect x="3" y="5" width="18" height="16" rx="2" />
          <path d="M3 10h18M8 3v4M16 3v4" />
        </svg>
        <span data-testid="day-name">{formatDayShort(value, i18n.language, otherYear)}</span>
        {relative && <span className="day-relative">{relative}</span>}
        <input type="date" aria-label={t('schedule.pickDay')} value={value} onChange={(e) => e.target.value && onChange(e.target.value)} />
      </label>
      <button type="button" className="day-step" aria-label={t('schedule.nextDay')} onClick={() => onChange(addDays(value, 1))}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="m9 5 7 7-7 7" />
        </svg>
      </button>
      {value !== today && (
        <button type="button" className="chip" onClick={() => onChange(today)}>
          {t('schedule.today')}
        </button>
      )}
    </div>
  );
}
