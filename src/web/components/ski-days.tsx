import { type FormEvent, type ReactNode, useState } from 'react';
import { MOUNTAINS } from '../../shared/mountains.ts';
import type { Me, SkiDay } from '../../shared/types.ts';
import { request } from '../lib/api.ts';
import { dayName } from '../lib/format.ts';
import { isIn, peopleText, replaceDay, skiDates } from '../lib/ski-days.ts';
import { useAction } from '../lib/use-action.ts';
import { useApi } from '../lib/use-api.ts';
import { ActionError, Button, Field } from './ui.tsx';

export function useSkiDays() {
  const { data, error, reload, update } = useApi<SkiDay[]>('/ski-days');
  const setIn = async (mountainId: string, date: string, going: boolean) => {
    const changed = await request<SkiDay>(going ? 'PUT' : 'DELETE', `/ski-days/${mountainId}/${date}`);
    update((days) => replaceDay(days, changed));
  };
  return { days: data, error, reload, setIn };
}

type SkiDays = ReturnType<typeof useSkiDays>;

export function SkiDayRow({ day, label, me, skiDays }: { day: SkiDay; label: ReactNode; me: Me; skiDays: SkiDays }) {
  const { busy, error, run } = useAction();
  const going = isIn(day, me.id);
  return (
    <li className="list-row">
      <div>
        {label}
        <p>{peopleText(day, me.id)}</p>
        <ActionError error={error} />
      </div>
      <Button
        look="quiet"
        busy={busy}
        onClick={() => run(() => skiDays.setIn(day.mountainId, day.date, !going))}
        aria-label={`${going ? "I'm out" : "I'm in"}, ${mountainName(day.mountainId)}, ${dayName(day.date, '', 'long')}`}
      >
        {going ? "I'm out" : "I'm in"}
      </Button>
    </li>
  );
}

/** Without a `mountainId` the form asks for the mountain too. */
export function AddSkiDay({ me, skiDays, mountainId }: { me: Me; skiDays: SkiDays; mountainId?: string }) {
  const { busy, error, run } = useAction();
  const dates = skiDates(me.timezone);
  const [picked, setPicked] = useState(me.follows[0]?.mountainId ?? '');
  const [pickedDate, setPickedDate] = useState(dates[1]!);
  // A picked day can pass while the app stays open.
  const date = dates.includes(pickedDate) ? pickedDate : dates[0]!;
  const target = mountainId ?? picked;
  const existing = skiDays.days?.find((day) => day.mountainId === target && day.date === date);
  const going = existing !== undefined && isIn(existing, me.id);
  const followed = new Set(me.follows.map((f) => f.mountainId));
  const mountains = [...MOUNTAINS].sort((a, b) => a.name.localeCompare(b.name));
  const options = (list: typeof MOUNTAINS) =>
    list.map((m) => (
      <option key={m.id} value={m.id}>
        {m.name}
      </option>
    ));

  const add = (event: FormEvent) => {
    event.preventDefault();
    void run(() => skiDays.setIn(target, date, true));
  };

  return (
    <form className="add-day" onSubmit={add}>
      {!mountainId && (
        <Field label="Mountain">
          {(control) => (
            <select {...control} value={picked} onChange={(e) => setPicked(e.target.value)} required>
              <option value="" disabled>
                Pick a mountain
              </option>
              {followed.size > 0 && <optgroup label="Following">{options(mountains.filter((m) => followed.has(m.id)))}</optgroup>}
              <optgroup label={followed.size > 0 ? 'More mountains' : 'Mountains'}>
                {options(mountains.filter((m) => !followed.has(m.id)))}
              </optgroup>
            </select>
          )}
        </Field>
      )}
      <Field label="Day">
        {(control) => (
          <select {...control} value={date} onChange={(e) => setPickedDate(e.target.value)}>
            {dates.map((d) => (
              <option key={d} value={d}>
                {d === dates[0] ? `Today, ${dayName(d, '', 'long')}` : dayName(d, '', 'long')}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Button type="submit" busy={busy} disabled={going}>
        {going ? "You're in" : "I'm in"}
      </Button>
      <ActionError error={error} />
    </form>
  );
}

export const mountainName = (id: string) => MOUNTAINS.find((m) => m.id === id)?.name ?? id;
