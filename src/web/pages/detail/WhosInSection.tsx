import type { Me, Mountain } from '../../../shared/types.ts';
import { AddSkiDay, mountainName, SkiDayRow, useSkiDays } from '../../components/ski-days.tsx';
import { Button, Card } from '../../components/ui.tsx';
import { dayName } from '../../lib/format.ts';
import { useMe } from '../../lib/me.tsx';
import { groupByDate } from '../../lib/ski-days.ts';

export function WhosInSection({ mountain }: { mountain: Mountain }) {
  const { me } = useMe();
  if (!me) return null;
  return (
    <Card title="Who's in">
      <MountainSkiDays me={me} mountain={mountain} />
    </Card>
  );
}

function MountainSkiDays({ me, mountain }: { me: Me; mountain: Mountain }) {
  const skiDays = useSkiDays();
  const { days, error, reload } = skiDays;
  if (!days) {
    if (!error) return <p className="hint">Loading ski days</p>;
    return (
      <>
        <p>{error.message}</p>
        <Button look="quiet" onClick={reload}>
          Try again
        </Button>
      </>
    );
  }

  const here = groupByDate(
    days.filter((day) => day.mountainId === mountain.id),
    mountainName,
  );
  return (
    <>
      {here.length === 0 && <p>Nobody has added a day here yet.</p>}
      {here.length > 0 && (
        <ul className="full">
          {here.flatMap(({ date, days: list }) =>
            list.map((day) => (
              <SkiDayRow key={date} day={day} me={me} skiDays={skiDays} label={<strong>{dayName(date, '', 'long')}</strong>} />
            )),
          )}
        </ul>
      )}
      <AddSkiDay me={me} skiDays={skiDays} mountainId={mountain.id} />
    </>
  );
}
