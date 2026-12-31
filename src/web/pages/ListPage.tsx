import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { MountainSummary } from '../../shared/types.ts';
import { PileKey, SavedNotice } from '../components/snow.tsx';
import { SnowRow, SnowTimeline } from '../components/timeline.tsx';
import { Button, buttonClass, EmptyState, ErrorState, Loading, Notice, Segmented, Switch } from '../components/ui.tsx';
import { useFavorites } from '../lib/favorites.ts';
import { useMe } from '../lib/me.tsx';
import { headline, sortBySnow } from '../lib/ranking.ts';
import { timelineScale } from '../lib/scale.ts';
import { useApi } from '../lib/use-api.ts';
import { useTitle } from '../lib/use-title.ts';

const IKON_KEY = 'ikon-only';
const VIEW_KEY = 'mountains-shown';

type View = 'favorites' | 'all';

export function ListPage() {
  useTitle(undefined);
  const { data, savedAt, error, reload } = useApi<MountainSummary[]>('/v2/mountains');
  const { me, status, settled } = useMe();
  const [ikonOnly, setIkonOnly] = useState(() => localStorage.getItem(IKON_KEY) === 'on');
  const { favorites, toggle } = useFavorites();
  const [view, setView] = useState<View>(() => (localStorage.getItem(VIEW_KEY) === 'favorites' ? 'favorites' : 'all'));
  // A mountain unstarred here stays until the view changes, so a wrong tap is easy to undo.
  const [kept, setKept] = useState(favorites);

  if (!data && error) return <ErrorState error={error} onRetry={reload} />;
  if (!data || !settled) return <Loading label="Loading forecasts" />;
  if (data.length === 0) return <EmptyState title="No mountains yet" />;

  const showIkonOnly = (on: boolean) => {
    setIkonOnly(on);
    if (on) localStorage.setItem(IKON_KEY, 'on');
    else localStorage.removeItem(IKON_KEY);
  };
  const show = (next: View) => {
    setView(next);
    setKept(favorites);
    localStorage.setItem(VIEW_KEY, next);
  };
  const onlyFavorites = view === 'favorites';
  const shown = data.filter(({ mountain }) =>
    onlyFavorites ? kept.includes(mountain.id) || favorites.includes(mountain.id) : !ikonOnly || mountain.ikon,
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
      <h1 className="lead">{shown.length > 0 ? title : 'No favorites yet'}</h1>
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
      {!onlyFavorites && <Switch label="Ikon Pass mountains only" checked={ikonOnly} onChange={showIkonOnly} />}
      {shown.length === 0 ? (
        <div className="no-favorites">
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
