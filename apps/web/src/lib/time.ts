/**
 * Times are stored and sent in UTC; people see and type them in Santo Domingo time
 * (America/Santo_Domingo, UTC−4 all year, no daylight saving).
 */
export const TIME_ZONE = 'America/Santo_Domingo';
export const UTC_OFFSET = '-04:00';

const localeOf = (language: string) => (language === 'en' ? 'en-US' : 'es-DO');

export function formatDateTime(iso: string, language: string): string {
  return new Intl.DateTimeFormat(localeOf(language), { timeZone: TIME_ZONE, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
}

export function formatTime(iso: string, language: string, withSeconds = false): string {
  return new Intl.DateTimeFormat(localeOf(language), { timeZone: TIME_ZONE, hour: 'numeric', minute: '2-digit', ...(withSeconds ? { second: '2-digit' } : {}) }).format(new Date(iso));
}

function partsInZone(date: Date): Record<string, string> {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  return Object.fromEntries(parts.map((p) => [p.type, p.value]));
}

/** Today's date in Santo Domingo, YYYY-MM-DD, for a given instant (default: now). */
export function localDate(at: Date = new Date()): string {
  const p = partsInZone(at);
  return `${p.year}-${p.month}-${p.day}`;
}

/** An instant → the value of an <input type="datetime-local"> in Santo Domingo time ("2026-12-29T08:00"). */
export function toLocalInput(iso: string): string {
  const p = partsInZone(new Date(iso));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/** A datetime-local value typed in Santo Domingo time → ISO 8601 with the -04:00 offset, whole seconds. */
export function fromLocalInput(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  return `${value}:00${UTC_OFFSET}`;
}

/** Remaining time as "1:05:09" or "4:09"; "0:00" once passed. */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(h > 0 ? 2 : 1, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** An instant → Santo Domingo date ("2026-12-29") and time ("08:00"), for separate date and time fields. */
export function toLocalParts(iso: string): { date: string; time: string } {
  const [date, time] = toLocalInput(iso).split('T') as [string, string];
  return { date, time };
}

/** A Santo Domingo date and time typed in separate fields → ISO 8601 with the -04:00 offset; null if incomplete. */
export function fromLocalParts(date: string, time: string): string | null {
  return fromLocalInput(`${date}T${time}`);
}

/** "2026-12-29" plus n days, as a date string (calendar arithmetic, no time zone involved). */
export function addDays(date: string, days: number): string {
  const t = new Date(`${date}T12:00:00Z`);
  t.setUTCDate(t.getUTCDate() + days);
  return t.toISOString().slice(0, 10);
}

/** Whole days from date a to date b ("2026-12-29" → "2026-12-31" = 2). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
}

/** A date string as people say it: "Tuesday, December 29" (with the year when it is not this year). */
export function formatDay(date: string, language: string, withYear = false): string {
  return new Intl.DateTimeFormat(language === 'en' ? 'en-US' : 'es-DO', {
    timeZone: 'UTC',
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    ...(withYear ? { year: 'numeric' } : {}),
  }).format(new Date(`${date}T12:00:00Z`));
}

/** A duration as "5 h 18 min", "28 min" or "less than 1 min". */
export function formatDuration(ms: number, lessThanMinute: string): string {
  const minutes = Math.floor(Math.abs(ms) / 60_000);
  if (minutes === 0) return lessThanMinute;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? (m > 0 ? `${h} h ${m} min` : `${h} h`) : `${m} min`;
}

/** A day in short form: "mié, 23 dic" / "Wed, Dec 23" (the year added when it is not this year). */
export function formatDayShort(date: string, language: string, withYear = false): string {
  return new Intl.DateTimeFormat(language === 'en' ? 'en-US' : 'es-DO', {
    timeZone: 'UTC',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(withYear ? { year: 'numeric' } : {}),
  })
    .format(new Date(`${date}T12:00:00Z`))
    .replace(/\./g, '');
}
