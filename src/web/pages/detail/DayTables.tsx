import type { ReactNode } from 'react';
import { rangeFrom, stationMissedSnow, sum } from '../../../shared/snow-math.ts';
import {
  type Band,
  BANDS,
  type DayForecast,
  type GroupTotals,
  type ModelId,
  type Mountain,
  type PastDay,
  type SnowRange,
} from '../../../shared/types.ts';
import { dayName, feet, inches, localDate } from '../../lib/format.ts';
import { shortName, sourcesFor } from '../../lib/models.ts';
import { BAND_NAMES, GROUP_NAMES, HALVES, PAST_NAMES } from '../../lib/outlook.ts';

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
        heads={['High / low', 'Max gust', 'Freezing level']}
        groups={HALVES.map(({ group, from, to }) => ({
          title: { name: GROUP_NAMES[group] },
          rows: days.slice(from, to).map(row),
        }))}
      />
      <p className="hint">
        Gusts are the strongest expected near the summit, where wind can close lifts. The freezing level is the day's highest, from GFS only. Well below it, expect rain or wet snow. The base is at{' '}
        {feet(mountain.elevationFt.base)}.
      </p>
    </>
  );
}

/** What fell today and on each of the last ten whole days: calculated by the models, and measured at the station. */
export function PastSnow({ todaySoFar, days, mountain }: { todaySoFar: PastDay; days: PastDay[]; mountain: Mountain }) {
  const { snotel } = mountain;
  if ([todaySoFar, ...days].every((d) => d.estimate === null && d.stationGainIn === null)) return null;
  const today = localDate(mountain.timezone);
  const amount = (v: number | null) => (v === null ? null : inches(v));
  const row = (d: PastDay, name: string): Row => ({
    name,
    cells: [
      ...BANDS.map((band) => amount(d.estimate?.[band].agreed ?? null)),
      ...(snotel ? [amount(d.stationGainIn)] : []),
    ],
  });
  // Each model is added up first, as in the list, so the days may not add up to the total.
  const estimated = (group: PastDay[], band: Band) => {
    const model = (m: ModelId) => sum(group.map((d) => d.estimate?.[band].byModel[m]));
    return rangeFrom({ gfs: model('gfs'), ecmwf: model('ecmwf'), gem: model('gem') }).agreed;
  };
  const missed = (d: PastDay) => d.stationGainIn !== null && stationMissedSnow(d.stationGainIn, d.estimate?.summit ?? null);
  const totals = (group: PastDay[]) =>
    [
      ...BANDS.map((band) => estimated(group, band)),
      ...(snotel ? [sum(group.map((d) => (missed(d) ? null : d.stationGainIn)))] : []),
    ].map((v) => amount(v) ?? 'No total');
  return (
    <section aria-labelledby="past-title">
      <h2 id="past-title">Past 10 days</h2>
      <DayTable
        caption="Snowfall by elevation"
        heads={['Base', 'Mid', 'Summit', ...(snotel ? ['Measured'] : [])]}
        groups={[
          { rows: [row(todaySoFar, 'Today so far')] },
          ...HALVES.map(({ group, from, to }) => ({
            title: { name: PAST_NAMES[group], cells: totals(days.slice(from, to)) },
            rows: days.slice(from, to).map((d) => row(d, dayName(d.date, today, 'dated'))),
          })),
        ]}
      />
      <p className="hint">
        Base, mid and summit are what the weather models say fell.
        {snotel &&
          ` Measured is how much deeper the snow got at the ${snotel.name} station, ${snotel.distanceMi.toFixed(1)} miles away. Snow settles, so more may have fallen.`}
        {days.some(missed) && ' It seems to have missed a storm, so those five days have no measured total.'}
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
  const sources = sourcesFor(days, band);
  const cells = (range: SnowRange) =>
    sources.map((m) => {
      const value = range.byModel[m];
      return value === undefined ? '–' : value === null ? null : inches(value);
    });
  return (
    <details>
      <summary>Every forecast, every day</summary>
      <DayTable
        caption={`Snow at the ${BAND_NAMES[band]}`}
        heads={sources.map(shortName)}
        groups={HALVES.map(({ group, from, to }) => ({
          title: { name: GROUP_NAMES[group], cells: cells(totals[group]) },
          rows: days.slice(from, to).map((d) => ({ name: dayName(d.date, today, 'dated'), cells: cells(d.snow[band]) })),
        }))}
      />
    </details>
  );
}
