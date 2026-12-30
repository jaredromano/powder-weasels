export interface LocalDay {
  date: string; // YYYY-MM-DD
  start: number; // unix seconds
  end: number;
}

/** Local calendar days from `first` days after today (negative for the past). DST days last 23 or 25 hours. */
export function localDays(timezone: string, now: number, count: number, first = 0): LocalDay[] {
  // sv-SE formats as "2026-12-29 15:04:05".
  const format = new Intl.DateTimeFormat('sv-SE', { timeZone: timezone, dateStyle: 'short', timeStyle: 'medium' });
  const local = (ts: number) => format.format(ts * 1000);
  const offset = (ts: number) => Date.parse(`${local(ts).replace(' ', 'T')}Z`) / 1000 - ts;
  const midnight = (utcMidnight: number) => utcMidnight - offset(utcMidnight - offset(utcMidnight));

  const today = Date.parse(local(now).slice(0, 10)) / 1000;
  return Array.from({ length: count }, (_, i) => {
    const utcMidnight = today + (first + i) * 86400;
    return {
      date: new Date(utcMidnight * 1000).toISOString().slice(0, 10),
      start: midnight(utcMidnight),
      end: midnight(utcMidnight + 86400),
    };
  });
}
