import type { SnowRange } from '../../shared/types.ts';
import { age, rangeText } from '../lib/format.ts';
import type { BarHeight } from '../lib/scale.ts';
import { Notice } from './ui.tsx';

/** Snow piled up: solid where every forecast reaches, lighter where two do, faint where one does. */
function Pile({ range, height }: { range: SnowRange; height: BarHeight }) {
  const layers = [
    ['one', range.high],
    ['two', range.agreed],
    ['all', Object.values(range.byModel).includes(null) ? null : range.low],
  ] as const;
  return (
    <div className="pile" aria-hidden="true">
      {layers.map(([name, value]) =>
        value !== null && value >= 0.05 ? <div key={name} className={`pile-${name}`} style={{ height: `${height(value)}%` }} /> : null,
      )}
    </div>
  );
}

export function PastBar({ amountIn, height }: { amountIn: number; height: BarHeight }) {
  return (
    <div className="pile" aria-hidden="true">
      {amountIn >= 0.05 && <div className="pile-past" style={{ height: `${height(amountIn)}%` }} />}
    </div>
  );
}

/** Hidden from screen readers: callers give the day's full text. */
export function DayColumn({ range, height, name }: { range: SnowRange; height: BarHeight; name: string }) {
  const { amount } = rangeText(range);
  return (
    <>
      {range.high === null ? (
        <span className="day-missing" aria-hidden="true">
          No data
        </span>
      ) : (
        <Pile range={range} height={height} />
      )}
      <span className="day-name" aria-hidden="true">
        {name}
      </span>
      <span className={amount === '0″' ? 'day-amount day-zero' : 'day-amount'} aria-hidden="true">
        {amount}
      </span>
    </>
  );
}

export function GroupTotal({ range }: { range: SnowRange }) {
  // One missing day leaves no total, though the other days have amounts.
  const text =
    range.high === null
      ? { amount: '–', spread: 'No total', spoken: 'no total, some days are missing' }
      : rangeText(range);
  return (
    <>
      <span className="visually-hidden">{text.spoken}. </span>
      <span className="total-amount" aria-hidden="true">
        {text.amount}
      </span>{' '}
      <span className="total-spread" aria-hidden="true">
        {text.spread}
      </span>
    </>
  );
}

export function PileKey({ title = 'Forecast by', past = false }: { title?: string; past?: boolean }) {
  return (
    <p className="pile-key">
      {past && (
        <span>
          <i className="key-past" /> Past snow
        </span>
      )}
      <span>{title}</span>
      <span>
        <i className="key-all" /> all
      </span>
      <span>
        <i className="key-two" /> two
      </span>
      <span>
        <i className="key-one" /> one source
      </span>
    </p>
  );
}

/** An offline copy's "today" started counting when it was saved, so its age changes what the amounts mean. */
export function SavedNotice({ savedAt }: { savedAt: string }) {
  return (
    <Notice tone="warning">
      The latest forecast didn't load. This one was saved {age(savedAt)}, and its first day counts from then.
    </Notice>
  );
}
