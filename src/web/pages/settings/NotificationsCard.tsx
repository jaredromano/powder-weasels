import { useState } from 'react';
import { IphoneInstallSteps } from '../../components/install.tsx';
import { ActionError, Button, Card, Notice } from '../../components/ui.tsx';
import { useNotifications } from '../../lib/notifications.tsx';
import { currentPlatform } from '../../lib/platform.ts';

export function NotificationsCard() {
  return (
    <Card title="Notifications">
      <NotificationsControl />
    </Card>
  );
}

function NotificationsControl() {
  const { status, busy, error, turnOn, turnOff, sendTest } = useNotifications();
  const [tested, setTested] = useState(false);

  switch (status) {
    case 'loading':
      return <p className="hint">Checking this device</p>;
    case 'needs-install':
      return (
        <>
          <p>On an iPhone or iPad, notifications only work in the home screen app.</p>
          <IphoneInstallSteps last="Open it from your home screen and join there. It doesn't share your sign-in here." />
        </>
      );
    case 'update-ios':
      return (
        <p>
          Notifications need iOS 16.4 or later. Update in <strong>Settings, General, Software Update</strong>.
        </p>
      );
    case 'unsupported':
      return <p>This browser can't show notifications. On Android, open Powder Weasels in Chrome.</p>;
    case 'not-configured':
      return <p>Notifications aren't set up on the Powder Weasels server yet.</p>;
    case 'denied':
      return (
        <Notice tone="warning">
          Notifications are blocked.{' '}
          {currentPlatform().installed
            ? "Allow them for Powder Weasels in your phone's notification settings, then come back."
            : "Allow them in your browser's settings for this site, then come back."}
        </Notice>
      );
    case 'off':
    case 'failed':
      return (
        <>
          <p>
            {status === 'off'
              ? 'Turn these on to get storm alerts and the morning digest on this device.'
              : "This device isn't set up for notifications."}
          </p>
          <ActionError error={error} />
          <Button onClick={turnOn} busy={busy}>
            {status === 'off' ? 'Turn on notifications' : 'Try again'}
          </Button>
        </>
      );
    case 'on':
      return (
        <>
          <p>On for this device. Follow a mountain to choose when you get an alert.</p>
          {tested && !error && <p role="status">Test sent. It should show up within a minute.</p>}
          <ActionError error={error} />
          <div className="actions">
            <Button look="quiet" busy={busy} onClick={async () => setTested(await sendTest())}>
              Send a test
            </Button>
            <Button look="quiet" busy={busy} onClick={turnOff}>
              Turn off
            </Button>
          </div>
        </>
      );
  }
}
