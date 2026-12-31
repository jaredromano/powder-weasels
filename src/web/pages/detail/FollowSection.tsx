import { type FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  type Band,
  type Follow,
  type Me,
  type Mountain,
  type MountainDetail,
  type WindowHours,
  WINDOWS,
} from '../../../shared/types.ts';
import { ActionError, Button, buttonClass, Field, Notice, Segmented, Sheet } from '../../components/ui.tsx';
import { request } from '../../lib/api.ts';
import { alertOutlook, followText, parseThreshold, stepThreshold } from '../../lib/follow.ts';
import { useMe } from '../../lib/me.tsx';
import { useNotifications } from '../../lib/notifications.tsx';
import { useAction } from '../../lib/use-action.ts';

type NextByBand = MountainDetail['nextByBand'];

export function FollowSection({ mountain, nextByBand }: { mountain: Mountain; nextByBand: NextByBand }) {
  const { me, status } = useMe();
  const { cantReach } = useNotifications();
  const [editing, setEditing] = useState(false);

  if (!me) {
    if (status === 'loading') return <div className="follow follow-loading" />;
    if (status === 'error') return null;
    return (
      <div className="follow">
        <Link to="/settings" className={buttonClass()}>
          Join to get storm alerts
        </Link>
      </div>
    );
  }

  const follow = me.follows.find((f) => f.mountainId === mountain.id);
  return (
    <div className="follow">
      {follow && <p>{followText(follow)}</p>}
      <Button look={follow ? 'quiet' : 'primary'} onClick={() => setEditing(true)}>
        {follow ? 'Change alert' : 'Follow'}
      </Button>
      {follow && cantReach && <NoDeviceNotice />}
      {editing && (
        <AlertEditor mountain={mountain} follow={follow} nextByBand={nextByBand} onClose={() => setEditing(false)} />
      )}
    </div>
  );
}

function NoDeviceNotice() {
  const { status, busy, error, turnOn } = useNotifications();
  // Shown while still checking too, so it doesn't push the page down a moment later.
  const canTurnOn = status === 'loading' || status === 'off' || status === 'failed';
  return (
    <Notice tone="warning">
      <p>Notifications are off, so this alert can't reach you.</p>
      <ActionError error={error} />
      {canTurnOn ? (
        <Button onClick={turnOn} busy={busy}>
          Turn on notifications
        </Button>
      ) : (
        <Link to="/settings">See how to turn them on</Link>
      )}
    </Notice>
  );
}

const DEFAULT_ALERT: Omit<Follow, 'mountainId'> = { thresholdIn: 6, windowHours: 48, band: 'summit' };

function AlertEditor({
  mountain,
  follow,
  nextByBand,
  onClose,
}: {
  mountain: Mountain;
  follow: Follow | undefined;
  nextByBand: NextByBand;
  onClose: () => void;
}) {
  const { setMe } = useMe();
  const { busy, error, run } = useAction();
  const start = follow ?? DEFAULT_ALERT;
  const [amount, setAmount] = useState(String(start.thresholdIn));
  const [windowHours, setWindowHours] = useState<WindowHours>(start.windowHours);
  const [band, setBand] = useState<Band>(start.band);
  const thresholdIn = parseThreshold(amount);
  const path = `/me/follows/${mountain.id}`;

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (thresholdIn === null) return;
    if (await run(async () => setMe(await request<Me>('PUT', path, { thresholdIn, windowHours, band })))) onClose();
  };
  const stop = async () => {
    if (await run(async () => setMe(await request<Me>('DELETE', path)))) onClose();
  };
  const step = (by: number) => setAmount(String(stepThreshold(amount, by, start.thresholdIn)));

  return (
    <Sheet title={`Storm alert for ${mountain.name}`} onClose={onClose}>
      <form className="stack" onSubmit={save} noValidate>
        <Field label="Inches of snow" error={thresholdIn === null ? 'Enter a whole number from 1 to 48.' : null}>
          {(control) => (
            <div className="stepper">
              <Button look="quiet" aria-label="One inch less" onClick={() => step(-1)}>
                −
              </Button>
              <input {...control} inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} />
              <Button look="quiet" aria-label="One inch more" onClick={() => step(1)}>
                +
              </Button>
            </div>
          )}
        </Field>
        <Segmented
          legend="Within the next"
          options={WINDOWS.map((w) => ({ value: w, label: `${w} h` }))}
          value={windowHours}
          onChange={setWindowHours}
        />
        <Segmented
          legend="At this elevation"
          options={[
            { value: 'summit', label: 'Summit' },
            { value: 'mid', label: 'Mid' },
            { value: 'base', label: 'Base' },
          ]}
          value={band}
          onChange={setBand}
        />
        <p className="hint">
          {thresholdIn !== null && alertOutlook(nextByBand?.[band][windowHours], thresholdIn)} You get an alert when at
          least two forecasts reach your amount, between 6 am and 10 pm.
        </p>
        <ActionError error={error} />
        <div className="actions">
          <Button type="submit" busy={busy}>
            {follow ? 'Save' : 'Follow'}
          </Button>
          {follow && (
            <Button look="danger" busy={busy} onClick={stop}>
              Stop following
            </Button>
          )}
        </div>
      </form>
    </Sheet>
  );
}
