import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { MountainSummary } from '../../shared/types.ts';
import { PileKey, SavedNotice } from '../components/snow.tsx';
import { SnowRow, SnowTimeline } from '../components/timeline.tsx';
import { Button, buttonClass, EmptyState, ErrorState, Loading, Notice, Segmented } from '../components/ui.tsx';
import { useFavorites } from '../lib/favorites.ts';
import { ALL_REGIONS, matches, type PassFilter, regionOptions } from '../lib/filters.ts';
import { useMe } from '../lib/me.tsx';
import { headline, sortBySnow } from '../lib/ranking.ts';
import { timelineScale } from '../lib/scale.ts';
import { useApi } from '../lib/use-api.ts';
import { useTitle } from '../lib/use-title.ts';

const PASS_KEY = 'pass-shown';
const OLD_IKON_KEY = 'ikon-only';
const REGION_KEY = 'region-shown';
const VIEW_KEY = 'mountains-shown';

type View = 'favorites' | 'all';

function savedPass(): PassFilter {
  const saved = localStorage.getItem(PASS_KEY) ?? (localStorage.getItem(OLD_IKON_KEY) === 'on' ? 'ikon' : 'any');
  return saved === 'ikon' || saved === 'epic' ? saved : 'any';
}

export function ListPage() {
  useTitle(undefined);
  const { data, savedAt, error, reload } = useApi<MountainSummary[]>('/v2/mountains');
  const { me, status, settled } = useMe();
  const [pass, setPass] = useState(savedPass);
  const [region, setRegion] = useState(() => localStorage.getItem(REGION_KEY) ?? ALL_REGIONS);
  const { favorites, toggle } = useFavorites();
  const [view, setView] = useState<View>(() => (localStorage.getItem(VIEW_KEY) === 'favorites' ? 'favorites' : 'all'));
  // A mountain unstarred here stays until the view changes, so a wrong tap is easy to undo.
  const [kept, setKept] = useState(favorites);

  if (!data && error) return <ErrorState error={error} onRetry={reload} />;
  if (!data || !settled) return <Loading label="Loading forecasts" />;
  if (data.length === 0) return <EmptyState title="No mountains yet" />;

  const showPass = (next: PassFilter) => {
    setPass(next);
    localStorage.setItem(PASS_KEY, next);
  };
  const showRegion = (next: string) => {
    setRegion(next);
    localStorage.setItem(REGION_KEY, next);
  };
  const show = (next: View) => {
    setView(next);
    setKept(favorites);
    localStorage.setItem(VIEW_KEY, next);
  };
  const onlyFavorites = view === 'favorites';
  const shown = data.filter(({ mountain }) =>
    onlyFavorites ? kept.includes(mountain.id) || favorites.includes(mountain.id) : matches(mountain, pass, region),
  );
  const { title, detail } = headline(shown);
  const followedIds = new Set(me?.follows.map((f) => f.mountainId));
  const sorted = sortBySnow(shown);
  const followed = onlyFavorites ? [] : sorted.filter((s) => followedIds.has(s.mountain.id));
  const others = sorted.filter((s) => !followed.includes(s));
  const height = timelineScale(shown);
  const rows = (list: MountainSummary[]) => (
    <ul className="snow-rows">
      {list.map((s) => (
        <SnowRow
          key={s.mountain.id}
          summary={s}
          height={height}
          favorite={favorites.includes(s.mountain.id)}
          onFavorite={() => toggle(s.mountain.id)}
        />
      ))}
    </ul>
  );

  return (
    <div className="list-page">
      <h1 className="lead">{shown.length > 0 ? title : onlyFavorites ? 'No favorites yet' : 'No mountains match'}</h1>
      {shown.length > 0 && detail && <p className="lead-detail">{detail}</p>}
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
      <Segmented
        legend="Mountains to show"
        options={[
          { value: 'favorites', label: 'Favorites' },
          { value: 'all', label: 'All mountains' },
        ]}
        value={view}
        onChange={show}
      />
      {!onlyFavorites && (
        <div className="filters">
          <Segmented
            legend="Pass"
            options={[
              { value: 'any', label: 'All' },
              { value: 'ikon', label: 'Ikon' },
              { value: 'epic', label: 'Epic' },
            ]}
            value={pass}
            onChange={showPass}
          />
          <select className="control" aria-label="Region" value={region} onChange={(e) => showRegion(e.target.value)}>
            <option value={ALL_REGIONS}>All regions</option>
            {regionOptions(data.map((s) => s.mountain), pass, region).map((o) => (
              <option key={o.region} value={o.region}>
                {o.region} ({o.count})
              </option>
            ))}
          </select>
        </div>
      )}
      {shown.length === 0 && !onlyFavorites ? (
        <div className="none-shown">
          <p>
            {pass === 'any' ? `No mountains in ${region}.` : `No ${pass === 'ikon' ? 'Ikon' : 'Epic'} Pass mountains in ${region}.`}
          </p>
          <Button onClick={() => showRegion(ALL_REGIONS)}>Show all regions</Button>
        </div>
      ) : shown.length === 0 ? (
        <div className="none-shown">
          <p>Tap the star next to a mountain and it shows up here.</p>
          <Button
            onClick={() => {
              show('all');
              document.getElementById('main')?.focus();
            }}
          >
            Pick from all mountains
          </Button>
        </div>
      ) : (
        <>
          <PileKey title="Summit forecast by" past />
          <SnowTimeline>
            {followed.length > 0 && (
              <>
                <h2 className="group">Following</h2>
                {rows(followed)}
              </>
            )}
            {followed.length > 0 && others.length > 0 && <h2 className="group">More mountains</h2>}
            {others.length > 0 && rows(others)}
          </SnowTimeline>
        </>
      )}
    </div>
  );
}
