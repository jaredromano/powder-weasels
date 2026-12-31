import { type FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Me } from '../../../shared/types.ts';
import { IphoneInstallSteps } from '../../components/install.tsx';
import { ActionError, Button, buttonClass, Card, Field, Loading, Sheet, Switch } from '../../components/ui.tsx';
import { request } from '../../lib/api.ts';
import { useInstallPrompt } from '../../lib/install-prompt.ts';
import { useMe } from '../../lib/me.tsx';
import { useNotifications } from '../../lib/notifications.tsx';
import { currentPlatform, mustInstallFirst } from '../../lib/platform.ts';
import { dropSubscription } from '../../lib/push.ts';
import { useAction } from '../../lib/use-action.ts';
import { forget } from '../../lib/use-api.ts';
import { useTitle } from '../../lib/use-title.ts';
import { JoinForm } from './JoinForm.tsx';
import { NotificationsCard } from './NotificationsCard.tsx';

export function SettingsPage() {
  const { me, status, reload } = useMe();
  useTitle(status === 'ready' && !me ? 'Join' : 'Settings');

  if (me) return <MemberSettings me={me} />;
  if (status === 'loading') return <Loading label="Loading settings" />;
  if (status === 'error') {
    return (
      <div className="state" role="alert">
        <p>Your settings didn't load. Check your signal and try again.</p>
        <Button onClick={reload}>Try again</Button>
      </div>
    );
  }
  return <Join />;
}

function Join() {
  const installFirst = mustInstallFirst(currentPlatform());
  return (
    <div className="settings">
      <header>
        <h1 className="lead">{installFirst ? 'Add Powder Weasels to your home screen' : 'Join Powder Weasels'}</h1>
        <p className="lead-detail">
          {installFirst
            ? 'On an iPhone or iPad, storm alerts only work in the home screen app, so join from there.'
            : "Get storm alerts for the mountains you follow, a morning digest, and see who's in."}
        </p>
      </header>
      {installFirst ? (
        <>
          <IphoneInstallSteps last="Open Powder Weasels from your home screen and enter your invite code there." />
          <p className="hint">
            Just looking? <Link to="/">The forecasts</Link> work here without joining.
          </p>
        </>
      ) : (
        <>
          <JoinForm />
          <InstallCard />
        </>
      )}
    </div>
  );
}

function MemberSettings({ me }: { me: Me }) {
  return (
    <div className="settings">
      <header>
        <h1 className="lead">Settings</h1>
        <p className="lead-detail">You're in as {me.displayName}.</p>
      </header>
      <NameSection me={me} />
      <NotificationsCard />
      <DigestCard me={me} />
      <InstallCard />
      <div className="actions">
        <Link to="/settings/members" className={buttonClass('quiet')}>
          Manage members
        </Link>
        <LeaveSection />
      </div>
    </div>
  );
}

function NameSection({ me }: { me: Me }) {
  const [editing, setEditing] = useState(false);
  return (
    <section>
      <Button look="quiet" onClick={() => setEditing(true)}>
        Change your name
      </Button>
      {editing && <NameSheet me={me} onClose={() => setEditing(false)} />}
    </section>
  );
}

function NameSheet({ me, onClose }: { me: Me; onClose: () => void }) {
  const { setMe } = useMe();
  const { busy, error, run } = useAction();
  const [displayName, setDisplayName] = useState(me.displayName);

  const save = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      setMe(await request<Me>('PATCH', '/me', { displayName }));
      forget('/ski-days');
      onClose();
    });
  };

  return (
    <Sheet title="Change your name" onClose={onClose}>
      <form className="stack" onSubmit={save}>
        <Field label="Your name" hint="Friends see this in who's in.">
          {(control) => (
            <input
              {...control}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              required
              maxLength={30}
              autoComplete="given-name"
              enterKeyHint="done"
            />
          )}
        </Field>
        <ActionError error={error} />
        <Button type="submit" busy={busy}>
          Save
        </Button>
      </form>
    </Sheet>
  );
}

function DigestCard({ me }: { me: Me }) {
  const { setMe } = useMe();
  const { cantReach } = useNotifications();
  const { busy, error, run } = useAction();
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const save = (changes: Partial<Pick<Me, 'digestEnabled' | 'timezone'>>) =>
    void run(async () => setMe(await request<Me>('PATCH', '/me', changes)));

  let missing = null;
  if (me.follows.length === 0) missing = <Link to="/">Pick a mountain to follow</Link>;
  else if (cantReach) missing = 'Turn on notifications above';

  return (
    <Card title="Morning digest">
      <Switch
        label="Send me the digest"
        checked={me.digestEnabled}
        disabled={busy}
        onChange={(digestEnabled) => save({ digestEnabled })}
      />
      <p className="hint">One notification between 6 and 10 am about the mountains you follow.</p>
      {me.digestEnabled && missing && <p>{missing} to start getting it.</p>}
      {me.timezone !== here && (
        <>
          <p>
            Your alerts and digest follow {zoneName(me.timezone)} time. This device is on {zoneName(here)} time.
          </p>
          <Button look="quiet" busy={busy} onClick={() => save({ timezone: here })}>
            Use {zoneName(here)} time
          </Button>
        </>
      )}
      <ActionError error={error} />
    </Card>
  );
}

const zoneName = (timezone: string) => timezone.split('/').at(-1)!.replaceAll('_', ' ');

/** iPhones get their steps where they matter: before joining, or under notifications. */
function InstallCard() {
  const install = useInstallPrompt();
  const { ios, installed } = currentPlatform();
  const android = /Android/.test(navigator.userAgent);
  if (ios || installed || (!install && !android)) return null;
  return (
    <Card title="Install the app">
      <p>Opens from your home screen like any other app, and keeps your sign-in.</p>
      {install ? (
        <Button look="quiet" onClick={install}>
          Install Powder Weasels
        </Button>
      ) : (
        <p>
          Open the browser menu and tap <strong>Add to Home screen</strong> or <strong>Install app</strong>.
        </p>
      )}
    </Card>
  );
}

function LeaveSection() {
  const { setMe } = useMe();
  const { busy, error, run } = useAction();
  const [confirming, setConfirming] = useState(false);

  const leave = () =>
    void run(async () => {
      await request('DELETE', '/me');
      // The server has already forgotten this device, so a failure here changes nothing for the member.
      await dropSubscription().catch((e) => console.warn('unsubscribe failed', e));
      setMe(null);
    });

  return (
    <section>
      <Button look="danger" onClick={() => setConfirming(true)}>
        Leave Powder Weasels
      </Button>
      {confirming && (
        <Sheet title="Leave Powder Weasels?" onClose={() => setConfirming(false)}>
          <p>
            This deletes your name, alerts and ski days, and turns off notifications. It can't be undone. You can join
            again with the invite code.
          </p>
          <ActionError error={error} />
          <Button look="danger" busy={busy} onClick={leave}>
            Leave and delete my data
          </Button>
        </Sheet>
      )}
    </section>
  );
}
