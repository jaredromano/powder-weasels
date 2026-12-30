import type { ReactNode } from 'react';
import { type SnowRange, type WindowHours, WINDOWS } from '../../shared/types.ts';
import { age, rangeText } from '../lib/format.ts';
import { Notice } from './ui.tsx';

/** Snow piled to `max`: solid where every model reaches, lighter where two do, faint where one does. */
export function Pile({ range, max }: { range: SnowRange | null; max: number }) {
  const layers = [
    ['one', range?.high],
    ['two', range?.agreed],
    ['all', range?.agreed == null ? null : range.low],
  ] as const;
  return (
    <div className="pile" aria-hidden="true">
      {layers.map(([name, value]) =>
        value ? <div key={name} className={`pile-${name}`} style={{ height: `${(value / max) * 100}%` }} /> : null,
      )}
    </div>
  );
}

/** The next 24, 48 and 72 hours side by side on one scale. */
export function SnowBays({ next, max }: { next: Record<WindowHours, SnowRange> | null; max: number }) {
  return (
    <div className="bays">
      {WINDOWS.map((hours) => {
        const range = next?.[hours] ?? null;
        const text = rangeText(range);
        return (
          <div key={hours} className="bay">
            <span className="visually-hidden">
              Next {hours} hours: {text.spoken}.
            </span>
            <span className="bay-amount" aria-hidden="true">
              {text.amount}
            </span>
            <span className="bay-spread" aria-hidden="true">
              {text.spread}
            </span>
            <Pile range={range} max={max} />
          </div>
        );
      })}
    </div>
  );
}

export function SnowRow({
  label,
  next,
  max,
}: {
  label: ReactNode;
  next: Record<WindowHours, SnowRange> | null;
  max: number;
}) {
  return (
    <li className="snow-row">
      <div className="snow-row-label">{label}</div>
      <SnowBays next={next} max={max} />
    </li>
  );
}

export function PileKey() {
  return (
    <p className="pile-key">
      <span>Forecast by</span>
      <span>
        <i className="key-all" /> all
      </span>
      <span>
        <i className="key-two" /> two
      </span>
      <span>
        <i className="key-one" /> one model
      </span>
    </p>
  );
}

/** An offline copy's "next 24 hours" started when it was saved, so its age changes what the amounts mean. */
export function SavedNotice({ savedAt }: { savedAt: string }) {
  return (
    <Notice tone="warning">
      The latest forecast didn't load. This one was saved {age(savedAt)}, and its hours count from then.
    </Notice>
  );
}
