import type { ReactNode } from 'react';
import { type Band, type DayForecast, MODELS, type Mountain, type PastDay } from '../../../shared/types.ts';
import { dayName, feet, inches, localDate, rangeText } from '../../lib/format.ts';
import { MODEL_NAMES } from '../../lib/models.ts';

const Missing = () => <span className="missing">No data</span>;

function DayTable<T extends { date: string }>({
  caption,
  heads,
  days,
  timezone,
  cells,
}: {
  caption: string;
  heads: string[];
  days: T[];
  timezone: string;
  cells: (day: T) => ReactNode[];
}) {
  const today = localDate(timezone);
  return (
    <table className="days">
      <caption>{caption}</caption>
      <thead>
        <tr>
          <th scope="col">Day</th>
          {heads.map((h) => (
            <th key={h} scope="col">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {days.map((d) => (
          <tr key={d.date}>
            <th scope="row">{dayName(d.date, today)}</th>
            {cells(d).map((cell, i) => (
              <td key={heads[i]}>{cell ?? <Missing />}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function DailyWeather({ days, mountain }: { days: DayForecast[]; mountain: Mountain }) {
  const degrees = (v: number | null) => (v === null ? '–' : `${Math.round(v)}°`.replace('-', '−'));
  return (
    <>
      <DayTable
        caption="Weather at the summit"
        heads={['High / low', 'Max wind', 'Freezing level']}
        days={days}
        timezone={mountain.timezone}
        cells={(d) => [
          d.summitHighF === null && d.summitLowF === null
            ? null
            : `${degrees(d.summitHighF)} / ${degrees(d.summitLowF)}`,
          d.summitMaxWindMph === null ? null : `${Math.round(d.summitMaxWindMph)} mph`,
          d.freezingLevelMaxFt === null ? null : feet(Math.round(d.freezingLevelMaxFt / 100) * 100),
        ]}
      />
      <p className="hint">
        The freezing level is the day's highest, from GFS only. Well below it, expect rain or wet snow. The base is at{' '}
        {feet(mountain.elevationFt.base)}.
      </p>
    </>
  );
}

/** What fell on each of the last seven whole days: measured at the station, and calculated by the models. */
export function PastSnow({ days, band, mountain }: { days: PastDay[]; band: Band; mountain: Mountain }) {
  const { snotel } = mountain;
  if (days.every((d) => d.estimate === null && d.stationGainIn === null)) return null;
  return (
    <section aria-labelledby="past-title">
      <h2 id="past-title">Last 7 days</h2>
      <DayTable
        caption={`Snowfall, with models at the ${bandName(band)}`}
        heads={[...(snotel ? ['Station gain'] : []), 'Models', 'Model range']}
        days={days}
        timezone={mountain.timezone}
        cells={(d) => {
          const estimate = d.estimate?.[band] ?? null;
          const text = rangeText(estimate);
          return [
            ...(snotel ? [d.stationGainIn === null ? null : inches(d.stationGainIn)] : []),
            estimate?.agreed == null ? null : text.amount,
            estimate?.high == null ? null : text.spread,
          ];
        }}
      />
      <p className="hint">
        {snotel &&
          `Station gain is how much deeper the snow got at ${snotel.name}, ${snotel.distanceMi.toFixed(1)} miles away. Snow settles, so more may have fallen. `}
        Models are calculated, not measured.
      </p>
    </section>
  );
}

const bandName = (band: Band) => (band === 'mid' ? 'mid-mountain' : band);

export function ModelTable({ days, band, timezone }: { days: DayForecast[]; band: Band; timezone: string }) {
  return (
    <details>
      <summary>Every model, every day</summary>
      <DayTable
        caption={`Snow at the ${bandName(band)}`}
        heads={MODELS.map((m) => MODEL_NAMES[m])}
        days={days}
        timezone={timezone}
        cells={(d) =>
          MODELS.map((m) => {
            const value = d.snow[band].byModel[m];
            return value === null ? null : inches(value);
          })
        }
      />
    </details>
  );
}
