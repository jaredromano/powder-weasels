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
  const utcMidnights = Array.from({ length: count + 1 }, (_, i) => today + (first + i) * 86400);
  const firstStart = midnight(utcMidnights[0]!);
  // Formatting is slow, so look up every midnight only when the clocks change in between.
  const evenDays = midnight(utcMidnights[count]!) - firstStart === count * 86400;
  const starts = utcMidnights.map((utcMidnight, i) => (evenDays ? firstStart + i * 86400 : midnight(utcMidnight)));
  return starts.slice(0, -1).map((start, i) => ({
    date: new Date(utcMidnights[i]! * 1000).toISOString().slice(0, 10),
    start,
    end: starts[i + 1]!,
  }));
}
