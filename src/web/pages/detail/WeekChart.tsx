import { type CSSProperties, useState } from 'react';
import { type Band, type DayForecast, MODELS } from '../../../shared/types.ts';
import { Pile } from '../../components/snow.tsx';
import { dayName, inches, localDate, rangeText } from '../../lib/format.ts';
import { MODEL_NAMES } from '../../lib/models.ts';
import { scaleMax, stakeTicks } from '../../lib/scale.ts';

/** Snow per day, read against a snow stake. Tap, hover or focus a day to see each model below it. */
export function WeekChart({ days, band, timezone }: { days: DayForecast[]; band: Band; timezone: string }) {
  const today = localDate(timezone);
  const [selected, setSelected] = useState(0);
  const day = days[Math.min(selected, days.length - 1)]!;
  const ticks = stakeTicks(scaleMax(days.map((d) => d.snow[band])));
  const max = ticks.at(-1)!;

  return (
    <figure className="week">
      <div className="week-plot" style={{ '--days': days.length } as CSSProperties}>
        <div className="stake" aria-hidden="true">
          {ticks.map((t) => (
            <span key={t} style={{ bottom: `${(t / max) * 100}%` }}>
              {t}
            </span>
          ))}
        </div>
        <div className="week-grid" aria-hidden="true">
          {ticks.map((t) => (
            <i key={t} style={{ bottom: `${(t / max) * 100}%` }} />
          ))}
        </div>
        {days.map((d, i) => {
          const range = d.snow[band];
          const text = rangeText(range);
          return (
            <button
              key={d.date}
              type="button"
              className="week-day"
              aria-pressed={d === day}
              aria-label={`${dayName(d.date, today, 'long')}: ${text.spoken}`}
              onClick={() => setSelected(i)}
              onFocus={() => setSelected(i)}
              onPointerEnter={(e) => e.pointerType === 'mouse' && setSelected(i)}
            >
              <Pile range={range} max={max} />
              <span className="week-label">
                {dayName(d.date, today)}
                {range.high === null ? <span>No data</span> : <b>{text.amount}</b>}
              </span>
            </button>
          );
        })}
      </div>
      <figcaption>
        <b>{dayName(day.date, today, 'long')}</b>
        <ul>
          {MODELS.map((m) => {
            const value = day.snow[band].byModel[m];
            return (
              <li key={m}>
                <b>{value === null ? 'No data' : inches(value)}</b>
                {MODEL_NAMES[m]}
              </li>
            );
          })}
        </ul>
      </figcaption>
    </figure>
  );
}
