import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { serverNow } from '../api/client';
import { addDays, daysBetween, formatDay, formatDuration, formatTime, fromLocalParts, localDate, toLocalParts } from '../lib/time';

/** Opening, cut-off and draw time, each as a Santo Domingo date and time typed in separate fields. */
export interface ScheduleValue {
  readonly openDate: string;
  readonly openTime: string;
  readonly cutoffDate: string;
  readonly cutoffTime: string;
  readonly drawDate: string;
  readonly drawTime: string;
}

type Moment = 'open' | 'cutoff' | 'draw';
/** What is wrong with one moment, as a translation key under schedule.*. */
export type ScheduleIssues = Partial<Record<Moment, 'incomplete' | 'cutoffPassed' | 'closeBeforeOpen' | 'drawBeforeClose'>>;

export function scheduleFromIso(openAt: string, cutoffAt: string, drawAt: string): ScheduleValue {
  const o = toLocalParts(openAt);
  const c = toLocalParts(cutoffAt);
  const d = toLocalParts(drawAt);
  return { openDate: o.date, openTime: o.time, cutoffDate: c.date, cutoffTime: c.time, drawDate: d.date, drawTime: d.time };
}

export function scheduleToIso(v: ScheduleValue): { openAt: string; cutoffAt: string; drawAt: string } | null {
  const openAt = fromLocalParts(v.openDate, v.openTime);
  const cutoffAt = fromLocalParts(v.cutoffDate, v.cutoffTime);
  const drawAt = fromLocalParts(v.drawDate, v.drawTime);
  return openAt && cutoffAt && drawAt ? { openAt, cutoffAt, drawAt } : null;
}

/** The current Santo Domingo time rounded up to the next 5 minutes, as "HH:MM" plus its date. */
function nextFiveMinutes(now: number): { date: string; time: string } {
  const rounded = Math.ceil(now / 300_000) * 300_000;
  return toLocalParts(new Date(rounded).toISOString());
}

/**
 * A new draw's times: the usual 08:00 / 12:50 / 13:00 (seed configuration) today. If 08:00 has
 * passed, sales open at the next 5 minutes instead; if 12:50 has passed too, the usual times tomorrow.
 * So a new draw never starts with times already gone.
 */
export function defaultSchedule(now: number): ScheduleValue {
  const today = localDate(new Date(now));
  const at = (date: string, time: string) => Date.parse(fromLocalParts(date, time)!);
  const usual = (date: string): ScheduleValue => ({ openDate: date, openTime: '08:00', cutoffDate: date, cutoffTime: '12:50', drawDate: date, drawTime: '13:00' });
  if (at(today, '08:00') > now) return usual(today);
  const soon = nextFiveMinutes(now);
  if (soon.date === today && at(today, '12:50') > at(soon.date, soon.time)) return { ...usual(today), openTime: soon.time };
  return usual(addDays(today, 1));
}

/**
 * Plain-language checks shown beside each field (the server still decides: D-2, D-4, D-8).
 * An opening time already reached is fine (sales start as soon as the draw is opened); a closing
 * time already passed is not, since the draw could never be opened (D-4).
 */
export function scheduleIssues(v: ScheduleValue, now: number): ScheduleIssues {
  const iso = scheduleToIso(v);
  if (!iso) {
    const issues: ScheduleIssues = {};
    if (!fromLocalParts(v.openDate, v.openTime)) issues.open = 'incomplete';
    if (!fromLocalParts(v.cutoffDate, v.cutoffTime)) issues.cutoff = 'incomplete';
    if (!fromLocalParts(v.drawDate, v.drawTime)) issues.draw = 'incomplete';
    return issues;
  }
  const open = Date.parse(iso.openAt);
  const cutoff = Date.parse(iso.cutoffAt);
  const draw = Date.parse(iso.drawAt);
  const issues: ScheduleIssues = {};
  if (cutoff <= now) issues.cutoff = 'cutoffPassed';
  else if (cutoff <= open) issues.cutoff = 'closeBeforeOpen';
  if (draw < cutoff) issues.draw = 'drawBeforeClose';
  return issues;
}

/** Re-renders every 30 s so "in 28 min" and the past-time checks stay current. */
function useNow(): number {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const id = setInterval(() => setNow(serverNow()), 30_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

/**
 * The schedule as three steps (sales open, sales close, draw), each with a date and a time field,
 * a hint saying when that is ("in 28 min", "Today") or what is wrong, and a summary sentence.
 * Changing the opening date moves the other two dates with it.
 */
export function ScheduleFields({ value, onChange, showIssues }: { value: ScheduleValue; onChange: (v: ScheduleValue) => void; showIssues: boolean }) {
  const { t, i18n } = useTranslation();
  const now = useNow();
  const today = localDate(new Date(now));
  const issues = scheduleIssues(value, now);
  const iso = scheduleToIso(value);

  const dayName = (date: string) =>
    date === today ? t('schedule.today') : date === addDays(today, 1) ? t('schedule.tomorrow') : formatDay(date, i18n.language, date.slice(0, 4) !== today.slice(0, 4));
  const relative = (at: string | null) => {
    if (!at) return '';
    const ms = Date.parse(at) - now;
    const d = formatDuration(ms, t('schedule.lessThanMinute'));
    return ms >= 0 ? t('schedule.inDuration', { duration: d }) : t('schedule.agoDuration', { duration: d });
  };

  const setOpenDate = (date: string) => {
    // The whole schedule moves with the opening day.
    const shift = value.openDate && date ? daysBetween(value.openDate, date) : 0;
    onChange({ ...value, openDate: date, cutoffDate: shift ? addDays(value.cutoffDate, shift) : value.cutoffDate, drawDate: shift ? addDays(value.drawDate, shift) : value.drawDate });
  };
  const setNow = () => {
    const soon = toLocalParts(new Date(Math.floor(now / 60_000) * 60_000).toISOString());
    const shift = value.openDate ? daysBetween(value.openDate, soon.date) : 0;
    onChange({ ...value, openDate: soon.date, openTime: soon.time, cutoffDate: shift ? addDays(value.cutoffDate, shift) : value.cutoffDate, drawDate: shift ? addDays(value.drawDate, shift) : value.drawDate });
  };

  const openIso = fromLocalParts(value.openDate, value.openTime);
  const openReached = openIso !== null && Date.parse(openIso) <= now;
  const rows: { m: Moment; label: string; date: string; time: string; setDate: (d: string) => void; setTime: (x: string) => void; at: string | null }[] = [
    { m: 'open', label: t('schedule.open'), date: value.openDate, time: value.openTime, setDate: setOpenDate, setTime: (x) => onChange({ ...value, openTime: x }), at: openIso },
    { m: 'cutoff', label: t('schedule.cutoff'), date: value.cutoffDate, time: value.cutoffTime, setDate: (d) => onChange({ ...value, cutoffDate: d }), setTime: (x) => onChange({ ...value, cutoffTime: x }), at: fromLocalParts(value.cutoffDate, value.cutoffTime) },
    { m: 'draw', label: t('schedule.draw'), date: value.drawDate, time: value.drawTime, setDate: (d) => onChange({ ...value, drawDate: d }), setTime: (x) => onChange({ ...value, drawTime: x }), at: fromLocalParts(value.drawDate, value.drawTime) },
  ];

  return (
    <div className="schedule">
      <ol className="schedule-steps">
        {rows.map((r) => {
          const issue = issues[r.m];
          const shown = issue && (showIssues || issue === 'cutoffPassed');
          return (
            <li key={r.m} className={shown ? 'has-issue' : undefined}>
              <span className="step-label">{r.label}</span>
              <span className="step-fields">
                <input type="date" aria-label={`${r.label}: ${t('schedule.dateLabel')}`} data-testid={`${r.m}-date`} value={r.date} min={r.m === 'open' ? undefined : today} onChange={(e) => r.setDate(e.target.value)} required />
                <input type="time" aria-label={`${r.label}: ${t('schedule.timeLabel')}`} data-testid={`${r.m}-time`} value={r.time} onChange={(e) => r.setTime(e.target.value)} required />
                {r.m === 'open' && (
                  <button type="button" className="chip" onClick={setNow}>
                    {t('schedule.now')}
                  </button>
                )}
              </span>
              <span className={shown ? 'step-hint error' : 'step-hint'}>
                {shown
                  ? t(`schedule.${issue}`)
                  : r.m === 'open' && openReached
                    ? t('schedule.startsWhenOpened')
                    : r.at
                      ? `${dayName(r.date)} · ${relative(r.at)}`
                      : ''}
              </span>
            </li>
          );
        })}
      </ol>
      {iso && Object.keys(issues).length === 0 && (
        <p className="schedule-summary" data-testid="schedule-summary">
          {t('schedule.summary', {
            day: dayName(value.openDate),
            open: openReached ? t('schedule.rightAway') : t('schedule.fromTime', { time: formatTime(iso.openAt, i18n.language) }),
            close: formatTime(iso.cutoffAt, i18n.language),
            length: formatDuration(Date.parse(iso.cutoffAt) - Math.max(now, Date.parse(iso.openAt)), t('schedule.lessThanMinute')),
            draw: formatTime(iso.drawAt, i18n.language),
          })}
        </p>
      )}
      <p className="hint">{t('schedule.zoneHint', { time: formatTime(new Date(now).toISOString(), i18n.language) })}</p>
    </div>
  );
}
