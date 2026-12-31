import { type CSSProperties, useState } from 'react';
import { type Band, type DayForecast, type GroupTotals } from '../../../shared/types.ts';
import { DayColumn, GroupTotal } from '../../components/snow.tsx';
import { dayName, inches, localDate, rangeText } from '../../lib/format.ts';
import { MODEL_NAMES, sourcesFor } from '../../lib/models.ts';
import { GROUP_NAMES, HALVES } from '../../lib/outlook.ts';
import { linearHeight, scaleMax, stakeTicks } from '../../lib/scale.ts';

/** Snow per day, read against a snow stake. Tap, hover or focus a day to see each forecast below it. */
export function OutlookChart({
  days,
  totals,
  band,
  timezone,
}: {
  days: DayForecast[];
  totals: GroupTotals;
  band: Band;
  timezone: string;
}) {
  const today = localDate(timezone);
  const [selected, setSelected] = useState(0);
  const day = days[selected]!;
  const ticks = stakeTicks(scaleMax(days.map((d) => d.snow[band])));
  const height = linearHeight(ticks.at(-1)!);
  const at = (tick: number): CSSProperties => ({ bottom: `${height(tick)}%` });

  return (
    <figure className="outlook">
      <div className="outlook-plot">
        <div className="stake" aria-hidden="true">
          {ticks.map((t) => (
            <span key={t} style={at(t)}>
              {t}
            </span>
          ))}
        </div>
        <div className="outlook-grid" aria-hidden="true">
          {ticks.map((t) => (
            <i key={t} style={at(t)} />
          ))}
        </div>
        {HALVES.map(({ group, from, to }) => (
          <div key={group} className={from > 0 ? 'outlook-half far' : 'outlook-half'}>
            <p>
              <span className="outlook-group">{GROUP_NAMES[group]}</span> <GroupTotal range={totals[group]} />
            </p>
            {days.slice(from, to).map((d, i) => (
              <button
                key={d.date}
                type="button"
                className="day"
                aria-pressed={d === day}
                aria-label={`${dayName(d.date, today, 'long')}: ${rangeText(d.snow[band]).spoken}`}
                onClick={() => setSelected(from + i)}
                onFocus={() => setSelected(from + i)}
                onPointerEnter={(e) => e.pointerType === 'mouse' && setSelected(from + i)}
              >
                <DayColumn range={d.snow[band]} height={height} name={dayName(d.date, today)} />
              </button>
            ))}
          </div>
        ))}
      </div>
      <figcaption>
        <b>
          {dayName(day.date, today, 'long')}
          {day.date === today && ', the rest of today'}
        </b>
        <ul>
          {sourcesFor(days, band).map((m) => {
            const value = day.snow[band].byModel[m];
            return (
              <li key={m}>
                <b>{value === undefined ? '–' : value === null ? 'No data' : inches(value)}</b>
                {MODEL_NAMES[m]}
              </li>
            );
          })}
        </ul>
      </figcaption>
    </figure>
  );
}
