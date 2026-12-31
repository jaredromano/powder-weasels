import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { Band, MountainDetail, SnowRange } from '../../../shared/types.ts';
import { PileKey, SavedNotice } from '../../components/snow.tsx';
import { buttonClass, Card, EmptyState, ErrorState, Loading, Notice, Segmented, StarButton } from '../../components/ui.tsx';
import { age, feet, inches, isStale, localDate, modelsSentence } from '../../lib/format.ts';
import { useFavorites } from '../../lib/favorites.ts';
import { useMe } from '../../lib/me.tsx';
import { BAND_NAMES, whenText } from '../../lib/outlook.ts';
import { useApi } from '../../lib/use-api.ts';
import { useTitle } from '../../lib/use-title.ts';
import { AboutNumbers } from './AboutNumbers.tsx';
import { ConditionsCard } from './ConditionsCard.tsx';
import { DailyWeather, ModelTable, PastSnow } from './DayTables.tsx';
import { FollowSection } from './FollowSection.tsx';
import { OutlookChart } from './OutlookChart.tsx';
import { WhosInSection } from './WhosInSection.tsx';

const BANDS_TOP_DOWN: { value: Band; label: string }[] = [
  { value: 'summit', label: 'Summit' },
  { value: 'mid', label: 'Mid' },
  { value: 'base', label: 'Base' },
];

const totalText = ({ agreed }: SnowRange) => (agreed === null ? 'No total' : inches(agreed));

export function DetailPage() {
  const { id = '' } = useParams();
  return <Detail key={id} id={id} />;
}

function Detail({ id }: { id: string }) {
  const { data, savedAt, error, reload } = useApi<MountainDetail>(`/v2/mountains/${encodeURIComponent(id)}`);
  const { settled } = useMe();
  const { favorites, toggle } = useFavorites();
  const [band, setBand] = useState<Band>('summit');
  useTitle(data?.mountain.name);

  if (!data) {
    if (error?.code === 'not_found') {
      return (
        <EmptyState title="We don't track this mountain">
          <Link to="/" className={buttonClass()}>
            See all mountains
          </Link>
        </EmptyState>
      );
    }
    if (error) return <ErrorState error={error} onRetry={reload} />;
  }
  if (!data || !settled) return <Loading label="Loading forecast" />;

  const { mountain, nextByBand, totalsByBand, days, digest, forecastAt } = data;
  const next5 = totalsByBand?.[band].days1to5;

  return (
    <div className="detail">
      <div className="detail-main">
        <header className="detail-head">
          <Link to="/" className="back">
            Mountains
          </Link>
          <div className="title-row">
            <h1>{mountain.name}</h1>
            <StarButton name={mountain.name} on={favorites.includes(id)} onClick={() => toggle(id)} />
          </div>
          <p className="hint">
            {mountain.region}. {forecastAt ? `Forecast updated ${age(forecastAt)}.` : 'No forecast yet.'}
          </p>
        </header>

        {savedAt && <SavedNotice savedAt={savedAt} />}
        {error && <Notice tone="warning">Couldn't refresh. {error.message}</Notice>}
        {forecastAt && isStale(data) && (
          <Notice tone="warning">
            This forecast is from {age(forecastAt)}. Check the resort's report before you drive.
          </Notice>
        )}

        {totalsByBand && next5 ? (
          <div>
            <p className="lead">
              {next5.agreed === null
                ? 'No agreed amount for the next 5 days'
                : `${inches(next5.agreed)} at the ${BAND_NAMES[band]} in the next 5 days`}
            </p>
            <p className="lead-detail">
              {modelsSentence(next5)} {whenText(days, totalsByBand[band], band, localDate(mountain.timezone))}
            </p>
          </div>
        ) : (
          <Notice>We don't have a forecast for {mountain.name} yet. New forecasts load through the day.</Notice>
        )}
        <FollowSection mountain={mountain} nextByBand={savedAt || isStale(data) ? null : nextByBand} />

        {totalsByBand && (
          <section aria-labelledby="outlook-title">
            <h2 id="outlook-title">Next 10 days</h2>
            <Segmented
              legend="Elevation, with its next 5 days"
              options={BANDS_TOP_DOWN.map(({ value, label }) => ({
                value,
                label: (
                  <>
                    <b>{label}</b> <small>{feet(mountain.elevationFt[value])}</small>{' '}
                    <b>{totalText(totalsByBand[value].days1to5)}</b>
                  </>
                ),
              }))}
              value={band}
              onChange={setBand}
            />
            <PileKey />
            <OutlookChart days={days} totals={totalsByBand[band]} band={band} timezone={mountain.timezone} />
            <ModelTable days={days} totals={totalsByBand[band]} band={band} timezone={mountain.timezone} />
          </section>
        )}

        {digest && (
          <section className="digest" aria-label="Forecast summary">
            <p>{digest.text}</p>
            <p className="hint">
              AI-written from the forecast of {age(digest.forecastAt)}. Trust the numbers over the text.
            </p>
          </section>
        )}

        {days.length > 0 && (
          <section aria-labelledby="weather-title">
            <h2 id="weather-title">Weather at the summit</h2>
            <DailyWeather days={days} mountain={mountain} />
          </section>
        )}
        <PastSnow todaySoFar={data.todaySoFar} days={data.pastDays} mountain={mountain} />
      </div>

      <div className="detail-side">
        <ConditionsCard mountain={mountain} conditions={data.conditions} />
        <WhosInSection mountain={mountain} />
        <Card title="Lifts and official totals">
          <p>Lift status and the resort's own snow totals are on its report page.</p>
          <a href={mountain.reportUrl} className={buttonClass('quiet')} target="_blank" rel="noreferrer">
            {mountain.name} snow report
          </a>
        </Card>
        <AboutNumbers />
      </div>
    </div>
  );
}
