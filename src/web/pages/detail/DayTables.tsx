import type { ReactNode } from 'react';
import {
  type Band,
  type DayForecast,
  type GroupTotals,
  MODELS,
  type Mountain,
  type PastDay,
  type SnowRange,
} from '../../../shared/types.ts';
import { dayName, feet, inches, localDate, rangeText } from '../../lib/format.ts';
import { MODEL_NAMES } from '../../lib/models.ts';
import { BAND_NAMES, GROUP_NAMES, HALVES } from '../../lib/outlook.ts';

const Missing = () => <span className="missing">No data</span>;

interface Row {
  name: string;
  cells: ReactNode[];
}

/** Null cells read "No data". A group without cells is only a heading. */
function DayTable({
  caption,
  heads,
  groups,
}: {
  caption: string;
  heads: string[];
  groups: { title?: Partial<Row>; rows: Row[] }[];
}) {
  const cells = (row: ReactNode[]) => row.map((cell, i) => <td key={heads[i]}>{cell ?? <Missing />}</td>);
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
      {groups.map(({ title, rows }, i) => (
        <tbody key={i}>
          {title && (
            <tr className="days-group">
              <th scope="rowgroup" colSpan={title.cells ? 1 : heads.length + 1}>
                {title.name}
              </th>
              {title.cells && cells(title.cells)}
            </tr>
          )}
          {rows.map((row) => (
            <tr key={row.name}>
              <th scope="row">{row.name}</th>
              {cells(row.cells)}
            </tr>
          ))}
        </tbody>
      ))}
    </table>
  );
}

export function DailyWeather({ days, mountain }: { days: DayForecast[]; mountain: Mountain }) {
  const today = localDate(mountain.timezone);
  const degrees = (v: number | null) => (v === null ? '–' : `${Math.round(v)}°`.replace('-', '−'));
  const row = (d: DayForecast): Row => ({
    name: dayName(d.date, today, 'dated'),
    cells: [
      d.summitHighF === null && d.summitLowF === null ? null : `${degrees(d.summitHighF)} / ${degrees(d.summitLowF)}`,
      d.summitMaxWindMph === null ? null : `${Math.round(d.summitMaxWindMph)} mph`,
      d.freezingLevelMaxFt === null ? null : feet(Math.round(d.freezingLevelMaxFt / 100) * 100),
    ],
  });
  return (
    <>
      <DayTable
        caption="Whole days, midnight to midnight"
        heads={['High / low', 'Max wind', 'Freezing level']}
        groups={HALVES.map(({ group, from, to }) => ({
          title: { name: GROUP_NAMES[group] },
          rows: days.slice(from, to).map(row),
        }))}
      />
      <p className="hint">
        The freezing level is the day's highest, from GFS only. Well below it, expect rain or wet snow. The base is at{' '}
        {feet(mountain.elevationFt.base)}.
      </p>
    </>
  );
}

/** What fell today and on each of the last seven whole days: measured at the station, and calculated by the models. */
export function PastSnow({
  todaySoFar,
  days,
  band,
  mountain,
}: {
  todaySoFar: PastDay;
  days: PastDay[];
  band: Band;
  mountain: Mountain;
}) {
  const { snotel } = mountain;
  if ([todaySoFar, ...days].every((d) => d.estimate === null && d.stationGainIn === null)) return null;
  const today = localDate(mountain.timezone);
  const row = (d: PastDay, name: string): Row => {
    const estimate = d.estimate?.[band] ?? null;
    const text = rangeText(estimate);
    return {
      name,
      cells: [
        ...(snotel ? [d.stationGainIn === null ? null : inches(d.stationGainIn)] : []),
        estimate?.agreed == null ? null : text.amount,
        estimate?.high == null ? null : text.spread,
      ],
    };
  };
  return (
    <section aria-labelledby="past-title">
      <h2 id="past-title">Today and the last 7 days</h2>
      <DayTable
        caption={`Snowfall, with models at the ${BAND_NAMES[band]}`}
        heads={[...(snotel ? ['Station gain'] : []), 'Models', 'Model range']}
        groups={[{ rows: [row(todaySoFar, 'Today so far'), ...days.map((d) => row(d, dayName(d.date, today, 'dated')))] }]}
      />
      <p className="hint">
        {snotel &&
          `Station gain is how much deeper the snow got at ${snotel.name}, ${snotel.distanceMi.toFixed(1)} miles away. Snow settles, so more may have fallen. `}
        Models are calculated, not measured.
      </p>
    </section>
  );
}

export function ModelTable({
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
  const cells = (range: SnowRange) =>
    MODELS.map((m) => {
      const value = range.byModel[m];
      return value === null ? null : inches(value);
    });
  return (
    <details>
      <summary>Every model, every day</summary>
      <DayTable
        caption={`Snow at the ${BAND_NAMES[band]}`}
        heads={MODELS.map((m) => MODEL_NAMES[m])}
        groups={HALVES.map(({ group, from, to }) => ({
          title: { name: GROUP_NAMES[group], cells: cells(totals[group]) },
          rows: days.slice(from, to).map((d) => ({ name: dayName(d.date, today, 'dated'), cells: cells(d.snow[band]) })),
        }))}
      />
    </details>
  );
}
