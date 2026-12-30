import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { type Band, BANDS, type MountainDetail, WINDOWS } from '../../../shared/types.ts';
import { PileKey, SavedNotice, SnowRow } from '../../components/snow.tsx';
import { buttonClass, Card, EmptyState, ErrorState, Loading, Notice, Segmented } from '../../components/ui.tsx';
import { age, feet, inches, isStale, modelsSentence } from '../../lib/format.ts';
import { scaleMax } from '../../lib/scale.ts';
import { useApi } from '../../lib/use-api.ts';
import { useTitle } from '../../lib/use-title.ts';
import { AboutNumbers } from './AboutNumbers.tsx';
import { ConditionsCard } from './ConditionsCard.tsx';
import { DailyWeather, ModelTable, PastSnow } from './DayTables.tsx';
import { FollowSection } from './FollowSection.tsx';
import { WeekChart } from './WeekChart.tsx';
import { WhosInSection } from './WhosInSection.tsx';

const BANDS_TOP_DOWN: { value: Band; label: string }[] = [
  { value: 'summit', label: 'Summit' },
  { value: 'mid', label: 'Mid' },
  { value: 'base', label: 'Base' },
];

export function DetailPage() {
  const { id = '' } = useParams();
  return <Detail key={id} id={id} />;
}

function Detail({ id }: { id: string }) {
  const { data, savedAt, error, reload } = useApi<MountainDetail>(`/mountains/${encodeURIComponent(id)}`);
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
    return <Loading label="Loading forecast" />;
  }

  const { mountain, nextByBand, days, digest, forecastAt } = data;
  const summit24 = nextByBand?.summit[24];
  const windowMax = scaleMax(BANDS.flatMap((b) => WINDOWS.map((w) => nextByBand?.[b][w])));

  return (
    <div className="detail">
      <div className="detail-main">
        <header className="detail-head">
          <Link to="/" className="back">
            All mountains
          </Link>
          <h1>{mountain.name}</h1>
          <p className="hint">
            {mountain.region}. {forecastAt ? `Forecast updated ${age(forecastAt)}.` : 'No forecast yet.'}
          </p>
          <FollowSection mountain={mountain} nextByBand={savedAt || isStale(data) ? null : nextByBand} />
        </header>

        {savedAt && <SavedNotice savedAt={savedAt} />}
        {error && <Notice tone="warning">Couldn't refresh. {error.message}</Notice>}
        {forecastAt && isStale(data) && (
          <Notice tone="warning">
            This forecast is from {age(forecastAt)}. Check the resort's report before you drive.
          </Notice>
        )}

        {nextByBand && summit24 ? (
          <section aria-label="Snow by elevation">
            <p className="lead">
              {summit24.agreed === null
                ? 'No agreed amount for the next 24 hours'
                : `${inches(summit24.agreed)} at the summit in the next 24 hours`}
            </p>
            <p className="lead-detail">{modelsSentence(summit24)}</p>
            <PileKey />
            <div className="column-heads">
              <span>Elevation</span>
              <div>
                {WINDOWS.map((w) => (
                  <span key={w}>{w} h</span>
                ))}
              </div>
            </div>
            <ul className="snow-rows">
              {BANDS_TOP_DOWN.map((b) => (
                <SnowRow
                  key={b.value}
                  next={nextByBand[b.value]}
                  max={windowMax}
                  label={
                    <>
                      <strong>{b.label}</strong>
                      <span>{feet(mountain.elevationFt[b.value])}</span>
                    </>
                  }
                />
              ))}
            </ul>
          </section>
        ) : (
          <Notice>We don't have a forecast for {mountain.name} yet. New forecasts load through the day.</Notice>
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
          <section aria-labelledby="week-title">
            <h2 id="week-title">Next 7 days</h2>
            <Segmented legend="Elevation" options={BANDS_TOP_DOWN} value={band} onChange={setBand} />
            <WeekChart days={days} band={band} timezone={mountain.timezone} />
            <ModelTable days={days} band={band} timezone={mountain.timezone} />
            <DailyWeather days={days} mountain={mountain} />
          </section>
        )}
        <PastSnow days={data.pastDays} band={band} mountain={mountain} />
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
