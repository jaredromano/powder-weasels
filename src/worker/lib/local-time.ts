// Building a formatter is slow, and the free plan's CPU limit is tight.
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timezone: string): Intl.DateTimeFormat {
  let format = formatters.get(timezone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
    });
    formatters.set(timezone, format);
  }
  return format;
}

/** Local date (YYYY-MM-DD) and hour at a unix time. Null for an unknown timezone. */
export function localTime(now: number, timezone: string): { date: string; hour: number } | null {
  try {
    const parts = formatter(timezone).formatToParts(now * 1000);
    const get = (type: string) => parts.find((part) => part.type === type)!.value;
    return { date: `${get('year')}-${get('month')}-${get('day')}`, hour: Number(get('hour')) };
  } catch (err) {
    console.error('unknown timezone', timezone, err);
    return null;
  }
}
