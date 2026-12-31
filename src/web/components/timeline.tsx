import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { DayGroup, MountainSummary, PastPeriod, PastSource } from '../../shared/types.ts';
import { age, dayName, inches, isStale, localDate, rangeText } from '../lib/format.ts';
import { GROUP_NAMES, HALVES, PAST_NAMES } from '../lib/outlook.ts';
import type { BarHeight } from '../lib/scale.ts';
import { DayColumn, GroupTotal, PastBar } from './snow.tsx';
import { StarButton, WarningIcon } from './ui.tsx';

const PAST_ORDER: DayGroup[] = ['days6to10', 'days1to5'];
const SOURCE_NAMES: Record<PastSource, string> = { station: 'measured', models: 'estimated' };

// Kept while the app is open, so coming back from a mountain shows the same days.
let place = 0.5;

const panRange = (el: HTMLElement) => el.scrollWidth - el.clientWidth;

export function SnowTimeline({ children }: { children: ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [end, setEnd] = useState<'start' | 'end' | null>(null);

  const noteEnd = (el: HTMLElement) =>
    setEnd(el.scrollLeft <= 1 ? 'start' : el.scrollLeft >= panRange(el) - 1 ? 'end' : null);

  useLayoutEffect(() => {
    const el = scroller.current!;
    const fit = () => {
      el.scrollLeft = panRange(el) * place;
      noteEnd(el);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const pan = (direction: -1 | 1) => {
    const el = scroller.current!;
    const stop = Math.min(1, Math.max(0, Math.round(place * 2) / 2 + direction / 2));
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ left: panRange(el) * stop, behavior: still ? 'auto' : 'smooth' });
  };

  return (
    <div className="timeline">
      <div className="pan">
        <button type="button" onClick={() => pan(-1)} aria-disabled={end === 'start'}>
          <span aria-hidden="true">‹</span> Earlier
        </button>
        <button type="button" onClick={() => pan(1)} aria-disabled={end === 'end'}>
          Later <span aria-hidden="true">›</span>
        </button>
      </div>
      <div
        className="timeline-rows"
        ref={scroller}
        onScroll={({ currentTarget: el }) => {
          if (panRange(el) > 1) place = el.scrollLeft / panRange(el);
          noteEnd(el);
        }}
      >
        {children}
      </div>
    </div>
  );
}

export function SnowRow({
  summary,
  height,
  favorite,
  onFavorite,
}: {
  summary: MountainSummary;
  height: BarHeight;
  favorite: boolean;
  onFavorite: () => void;
}) {
  const { mountain, outlook, recent } = summary;
  const today = localDate(mountain.timezone);
  return (
    <li className="snow-row">
      <div className="row-label">
        <div className="row-text">
          <Link to={`/m/${mountain.id}`} className="row-link">
            {mountain.name}
          </Link>
          <p>
            <span>{mountain.region}</span> <span>{depthText(summary)}</span>
          </p>
          {isStale(summary) && (
            <p className="stale">
              <WarningIcon /> {summary.forecastAt ? `Old forecast, ${age(summary.forecastAt)}` : 'No forecast yet'}
            </p>
          )}
        </div>
        <StarButton name={mountain.name} on={favorite} onClick={onFavorite} />
      </div>
      <div className="strip">
        {PAST_ORDER.map((group) => (
          <Past key={group} name={PAST_NAMES[group]} period={recent.groups[group]} today={today} height={height} />
        ))}
        <Last24h amount={recent.last24h} height={height} />
        {HALVES.map(({ group, from, to }) => (
          <div key={group} className={group === 'days6to10' ? 'period far' : 'period'}>
            <PeriodName>{GROUP_NAMES[group]}</PeriodName>
            <p>
              {outlook ? <GroupTotal range={outlook.totals[group]} /> : <span className="total-spread">No forecast</span>}
            </p>
            {outlook && (
              <div className="day-panel">
                {outlook.days.slice(from, to).map((d) => (
                  <div key={d.date} className="day">
                    <span className="visually-hidden">
                      {dayName(d.date, today, 'long')}: {rangeText(d.snow).spoken}.
                    </span>
                    <DayColumn range={d.snow} height={height} name={dayName(d.date, today)} />
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </li>
  );
}

function Past({ name, period, today, height }: { name: string; period: PastPeriod; today: string; height: BarHeight }) {
  const { totalIn, source, days } = period;
  const empty = days.every((d) => d.amountIn === null);
  return (
    <div className="period">
      <PeriodName>{name}</PeriodName>
      <p>
        <span className="total-amount">{totalIn === null ? '–' : inches(totalIn)}</span>{' '}
        <span className="total-spread">{totalIn !== null ? SOURCE_NAMES[source] : empty ? 'No data' : 'No total'}</span>
        <span className="visually-hidden">.</span>
      </p>
      <div className="day-panel">
        {days.map(({ date, amountIn }) => {
          const amount = amountIn === null ? '–' : inches(amountIn);
          return (
            <div key={date} className="day">
              <span className="visually-hidden">
                {dayName(date, today, 'long')}: {amountIn === null ? 'no data' : amount}.
              </span>
              <PastBar amountIn={amountIn ?? 0} height={height} />
              <span className="day-name" aria-hidden="true">
                {dayName(date, today)}
              </span>
              <span className={amount === '0″' ? 'day-amount day-zero' : 'day-amount'} aria-hidden="true">
                {amount}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Last24h({ amount, height }: { amount: MountainSummary['recent']['last24h']; height: BarHeight }) {
  return (
    <div className="period last-day">
      <PeriodName>Last 24 h</PeriodName>
      <div className="day-panel">
        <PastBar amountIn={amount?.amountIn ?? 0} height={height} />
        <span className="total-amount">{amount ? inches(amount.amountIn) : '–'}</span>{' '}
        <span className="day-name">{amount ? SOURCE_NAMES[amount.source] : 'No data'}</span>
        <span className="visually-hidden">.</span>
      </div>
    </div>
  );
}

function PeriodName({ children }: { children: string }) {
  return (
    <p className="period-name">
      {children}
      <span className="visually-hidden">: </span>
    </p>
  );
}

function depthText({ conditions, mountain }: MountainSummary): string {
  if (conditions?.depthIn != null) return `${inches(conditions.depthIn)} base depth`;
  return mountain.snotel ? 'No depth reading' : 'No snow station';
}
