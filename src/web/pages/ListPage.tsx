import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { MountainSummary } from '../../shared/types.ts';
import { DayColumn, GroupTotal, PileKey, SavedNotice } from '../components/snow.tsx';
import { buttonClass, EmptyState, ErrorState, Loading, Notice, Segmented, Switch, WarningIcon } from '../components/ui.tsx';
import { age, dayName, inches, isStale, localDate, rangeText } from '../lib/format.ts';
import { useMe } from '../lib/me.tsx';
import { GROUP_NAMES, HALVES, saveSpan, savedSpan, type Span, SPAN_GROUPS, SPANS } from '../lib/outlook.ts';
import { headline, sortBySnow } from '../lib/ranking.ts';
import { type BarHeight, scaleMax, squareRootHeight } from '../lib/scale.ts';
import { useApi } from '../lib/use-api.ts';
import { useTitle } from '../lib/use-title.ts';

const IKON_KEY = 'ikon-only';

export function ListPage() {
  useTitle(undefined);
  const { data, savedAt, error, reload } = useApi<MountainSummary[]>('/mountains');
  const { me, status, settled } = useMe();
  const [span, setSpan] = useState(savedSpan);
  const [ikonOnly, setIkonOnly] = useState(() => localStorage.getItem(IKON_KEY) === 'on');

  if (!data && error) return <ErrorState error={error} onRetry={reload} />;
  if (!data || !settled) return <Loading label="Loading forecasts" />;
  if (data.length === 0) return <EmptyState title="No mountains yet" />;

  const showIkonOnly = (on: boolean) => {
    setIkonOnly(on);
    if (on) localStorage.setItem(IKON_KEY, 'on');
    else localStorage.removeItem(IKON_KEY);
  };
  const showDays = (days: Span) => {
    setSpan(days);
    saveSpan(days);
  };
  const shown = ikonOnly ? data.filter((s) => s.mountain.ikon) : data;
  const { title, detail } = headline(shown, span);
  const followedIds = new Set(me?.follows.map((f) => f.mountainId));
  const sorted = sortBySnow(shown, span);
  const followed = sorted.filter((s) => followedIds.has(s.mountain.id));
  const others = sorted.filter((s) => !followedIds.has(s.mountain.id));
  const height = squareRootHeight(scaleMax(shown.flatMap((s) => s.outlook?.days.slice(0, span).map((d) => d.snow) ?? [])));

  return (
    <div className="list-page">
      <h1 className="lead">{title}</h1>
      {detail && <p className="lead-detail">{detail}</p>}
      {status === 'ready' && !me && (
        <section className="join-prompt" aria-label="Join">
          <p>Have an invite code? Get storm alerts and see who's in.</p>
          <Link to="/settings" className={buttonClass()}>
            Join
          </Link>
        </section>
      )}
      {error && <Notice tone="warning">Couldn't refresh. {error.message}</Notice>}
      {savedAt && <SavedNotice savedAt={savedAt} />}
      <Switch label="Ikon Pass mountains only" checked={ikonOnly} onChange={showIkonOnly} />
      <PileKey title="Summit snow forecast by" />
      <div className={rowClass('list-head', span)}>
        <Segmented
          legend="Days to show"
          options={SPANS.map((days) => ({ value: days, label: `${days} days` }))}
          value={span}
          onChange={showDays}
        />
        {/* Every row repeats this for screen readers. */}
        <div className="row-totals" aria-hidden="true">
          {SPAN_GROUPS[span].map((group) => (
            <span key={group}>{GROUP_NAMES[group]}</span>
          ))}
        </div>
      </div>
      {followed.length > 0 && <h2 className="group">Following</h2>}
      <MountainRows list={followed} span={span} height={height} />
      {followed.length > 0 && others.length > 0 && <h2 className="group">More mountains</h2>}
      <MountainRows list={others} span={span} height={height} />
    </div>
  );
}

const rowClass = (name: string, span: Span) => (span === 10 ? `${name} two-halves` : name);

function MountainRows({ list, span, height }: { list: MountainSummary[]; span: Span; height: BarHeight }) {
  if (list.length === 0) return null;
  return (
    <ul className="snow-rows">
      {list.map((s) => (
        <li key={s.mountain.id} className={rowClass('snow-row', span)}>
          <div className="row-label">
            <Link to={`/m/${s.mountain.id}`} className="row-link">
              {s.mountain.name}
            </Link>
            <p>
              <span>{s.mountain.region}</span> <span>{depthText(s)}</span>{' '}
              {s.pastWeek && <span>{pastWeekText(s.pastWeek)}</span>}
            </p>
            {isStale(s) && (
              <p className="stale">
                <WarningIcon /> {s.forecastAt ? `Old forecast, ${age(s.forecastAt)}` : 'No forecast yet'}
              </p>
            )}
          </div>
          {s.outlook && <Outlook outlook={s.outlook} timezone={s.mountain.timezone} span={span} height={height} />}
        </li>
      ))}
    </ul>
  );
}

function Outlook({
  outlook,
  timezone,
  span,
  height,
}: {
  outlook: NonNullable<MountainSummary['outlook']>;
  timezone: string;
  span: Span;
  height: BarHeight;
}) {
  const today = localDate(timezone);
  const shown = outlook.days.slice(0, span);
  return (
    <>
      <div className="row-totals">
        {SPAN_GROUPS[span].map((group) => (
          <p key={group}>
            <span className="visually-hidden">{GROUP_NAMES[group]}: </span>
            <GroupTotal range={outlook.totals[group]} />
          </p>
        ))}
      </div>
      <div className="row-days">
        {HALVES.map((half) => shown.slice(half.from, half.to)).map(
          (days, i) =>
            days.length > 0 && (
              <div key={i} className={i === 1 ? 'day-panel far' : 'day-panel'}>
                {days.map((d) => (
                  <div key={d.date} className="day">
                    <span className="visually-hidden">
                      {dayName(d.date, today, 'long')}: {rangeText(d.snow).spoken}.
                    </span>
                    <DayColumn range={d.snow} height={height} name={dayName(d.date, today)} />
                  </div>
                ))}
              </div>
            ),
        )}
      </div>
    </>
  );
}

/** A tilde marks a model estimate, since most rows show a measured gain. Not before "<1″", where it looks like a typo. */
function pastWeekText({ amountIn, source }: NonNullable<MountainSummary['pastWeek']>) {
  const amount = inches(amountIn);
  if (source === 'station' || amount.startsWith('<')) return `${amount} past 7 days`;
  return (
    <>
      <span aria-hidden="true">~</span>
      <span className="visually-hidden">About </span>
      {amount} past 7 days
    </>
  );
}

function depthText({ mountain, conditions }: MountainSummary): string {
  if (!mountain.snotel) return 'No snow station';
  if (conditions?.depthIn == null) return 'No depth reading';
  return `${inches(conditions.depthIn)} deep`;
}
