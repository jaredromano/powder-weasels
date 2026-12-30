import { useState } from 'react';
import { Link } from 'react-router-dom';
import { type MountainSummary, type WindowHours, WINDOWS } from '../../shared/types.ts';
import { PileKey, SavedNotice, SnowRow } from '../components/snow.tsx';
import { buttonClass, EmptyState, ErrorState, Loading, Notice, Switch, WarningIcon } from '../components/ui.tsx';
import { age, inches, isStale } from '../lib/format.ts';
import { useMe } from '../lib/me.tsx';
import { headline, sortBySnow } from '../lib/ranking.ts';
import { scaleMax } from '../lib/scale.ts';
import { useApi } from '../lib/use-api.ts';
import { useTitle } from '../lib/use-title.ts';

const IKON_KEY = 'ikon-only';

export function ListPage() {
  useTitle(undefined);
  const { data, savedAt, error, reload } = useApi<MountainSummary[]>('/mountains');
  const { me, status } = useMe();
  const [hours, setHours] = useState<WindowHours>(24);
  const [ikonOnly, setIkonOnly] = useState(() => localStorage.getItem(IKON_KEY) === 'on');

  if (!data) {
    if (error) return <ErrorState error={error} onRetry={reload} />;
    return <Loading label="Loading forecasts" />;
  }
  if (data.length === 0) return <EmptyState title="No mountains yet" />;

  const showIkonOnly = (on: boolean) => {
    setIkonOnly(on);
    if (on) localStorage.setItem(IKON_KEY, 'on');
    else localStorage.removeItem(IKON_KEY);
  };
  const shown = ikonOnly ? data.filter((s) => s.mountain.ikon) : data;
  const { title, detail } = headline(shown, hours);
  const followedIds = new Set(me?.follows.map((f) => f.mountainId));
  const sorted = sortBySnow(shown, hours);
  const followed = sorted.filter((s) => followedIds.has(s.mountain.id));
  const others = sorted.filter((s) => !followedIds.has(s.mountain.id));
  const max = scaleMax(shown.flatMap((s) => WINDOWS.map((w) => s.next?.[w])));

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
      <PileKey />
      <div className="column-heads" role="group" aria-label="Sort by summit snow in the next">
        <span>Summit snow in</span>
        <div>
          {WINDOWS.map((w) => (
            <button key={w} type="button" aria-pressed={w === hours} onClick={() => setHours(w)}>
              {w} h
            </button>
          ))}
        </div>
      </div>
      {followed.length > 0 && <h2 className="group">Following</h2>}
      <MountainRows list={followed} max={max} />
      {followed.length > 0 && others.length > 0 && <h2 className="group">More mountains</h2>}
      <MountainRows list={others} max={max} />
    </div>
  );
}

function MountainRows({ list, max }: { list: MountainSummary[]; max: number }) {
  if (list.length === 0) return null;
  return (
    <ul className="snow-rows">
      {list.map((s) => (
        <SnowRow
          key={s.mountain.id}
          next={s.next}
          max={max}
          label={
            <>
              <Link to={`/m/${s.mountain.id}`} className="snow-row-link">
                {s.mountain.name}
              </Link>
              <span>{s.mountain.region}</span>
              <span>{depthText(s)}</span>
              {s.pastWeek && <span>{pastWeekText(s.pastWeek)}</span>}
              {isStale(s) && (
                <span className="stale">
                  <WarningIcon /> {s.forecastAt ? `Old forecast, ${age(s.forecastAt)}` : 'No forecast yet'}
                </span>
              )}
            </>
          }
        />
      ))}
    </ul>
  );
}

/** A tilde marks a model estimate, since most rows show a measured gain. */
function pastWeekText({ amountIn, source }: NonNullable<MountainSummary['pastWeek']>) {
  const amount = inches(amountIn);
  if (source === 'station') return `${amount} past 7 days`;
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
