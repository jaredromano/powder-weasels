import { Link } from 'react-router-dom';
import type { Me } from '../../shared/types.ts';
import { AddSkiDay, mountainName, SkiDayRow, useSkiDays } from '../components/ski-days.tsx';
import { Button, buttonClass, EmptyState, ErrorState, Loading, Notice } from '../components/ui.tsx';
import { dayName } from '../lib/format.ts';
import { useMe } from '../lib/me.tsx';
import { groupByDate, skiDates } from '../lib/ski-days.ts';
import { useTitle } from '../lib/use-title.ts';

export function WhosInPage() {
  useTitle("Who's in");
  const { me, status, reload } = useMe();
  if (me) return <WhosIn me={me} />;
  if (status === 'loading') return <Loading label="Loading ski days" />;
  if (status === 'error') {
    return (
      <div className="state" role="alert">
        <p>Ski days didn't load. Check your signal and try again.</p>
        <Button onClick={reload}>Try again</Button>
      </div>
    );
  }
  return (
    <EmptyState title="See who's skiing, and when">
      <p>Join with your invite code to see your friends' ski days and add your own.</p>
      <Link to="/settings" className={buttonClass()}>
        Join Powder Weasels
      </Link>
    </EmptyState>
  );
}

function WhosIn({ me }: { me: Me }) {
  const skiDays = useSkiDays();
  const { days, error, reload } = skiDays;
  if (!days) return error ? <ErrorState error={error} onRetry={reload} /> : <Loading label="Loading ski days" />;

  const today = skiDates(me.timezone)[0]!;
  return (
    <div className="whos-in">
      <h1 className="lead">Who's in</h1>
      {error && <Notice tone="warning">Couldn't refresh. {error.message}</Notice>}
      <section aria-label="Add a ski day" className="card">
        <AddSkiDay me={me} skiDays={skiDays} />
      </section>
      {days.length === 0 && <p>Nobody has added a ski day for the next two weeks. Be the first.</p>}
      {groupByDate(days, mountainName).map(({ date, days: list }) => (
        <section key={date} aria-labelledby={`day-${date}`}>
          <h2 id={`day-${date}`}>
            {date === today && 'Today, '}
            {dayName(date, '', 'long')}
          </h2>
          <ul>
            {list.map((day) => (
              <SkiDayRow
                key={day.mountainId}
                day={day}
                me={me}
                skiDays={skiDays}
                label={<Link to={`/m/${day.mountainId}`}>{mountainName(day.mountainId)}</Link>}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
