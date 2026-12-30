import type { Conditions, Mountain } from '../../../shared/types.ts';
import { Card, WarningIcon } from '../../components/ui.tsx';
import { age, feet, hoursSince, inches, signedInches } from '../../lib/format.ts';

const OLD_READING_HOURS = 24;

export function ConditionsCard({ mountain, conditions }: { mountain: Mountain; conditions: Conditions | null }) {
  if (!conditions) {
    return (
      <Card title="Snow on the ground">
        <p>
          {mountain.snotel
            ? `No recent reading from the ${mountain.snotel.name} station.`
            : `There is no snow station near ${mountain.name}. The resort's report has its measured depth.`}
        </p>
      </Card>
    );
  }

  const c = conditions;
  const rows: [string, string | null][] = [
    ['Change in 24 h', c.depthChange24hIn === null ? null : signedInches(c.depthChange24hIn)],
    ['Change in 7 days', c.depthChange7dIn === null ? null : signedInches(c.depthChange7dIn)],
    ['Water in the snow', c.sweIn === null ? null : `${c.sweIn.toFixed(1)}″`],
    ['Temperature', c.tempF === null ? null : `${Math.round(c.tempF)}°F`.replace('-', '−')],
  ];

  return (
    <Card title="Snow on the ground">
      <p className="depth">{c.depthIn === null ? 'No depth reading' : `${inches(c.depthIn)} deep`}</p>
      <dl className="facts">
        {rows.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value ?? <span className="missing">No data</span>}</dd>
          </div>
        ))}
      </dl>
      <p className="hint">
        Measured {age(c.observedAt)} at the {c.stationName} station, {feet(c.stationElevationFt)},{' '}
        {c.distanceMi.toFixed(1)} miles away.
      </p>
      {hoursSince(c.observedAt) > OLD_READING_HOURS && (
        <p className="stale">
          <WarningIcon /> This reading is old.
        </p>
      )}
    </Card>
  );
}
