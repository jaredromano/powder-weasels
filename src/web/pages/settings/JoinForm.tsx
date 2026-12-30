import { type FormEvent, useState } from 'react';
import type { Me } from '../../../shared/types.ts';
import { ActionError, Button, Field } from '../../components/ui.tsx';
import { request } from '../../lib/api.ts';
import { useMe } from '../../lib/me.tsx';
import { useAction } from '../../lib/use-action.ts';

export function JoinForm() {
  const { setMe } = useMe();
  const { busy, error, run } = useAction();
  const [inviteCode, setInviteCode] = useState('');
  const [displayName, setDisplayName] = useState('');
  const wrongCode = error?.code === 'bad_code';

  const join = (event: FormEvent) => {
    event.preventDefault();
    const { timeZone: timezone } = Intl.DateTimeFormat().resolvedOptions();
    void run(async () => setMe(await request<Me>('POST', '/join', { inviteCode, displayName, timezone })));
  };

  return (
    <form className="stack" onSubmit={join}>
      <Field label="Invite code" error={wrongCode ? error.message : null} hint="Ask a friend who is already in.">
        {(control) => (
          <input
            {...control}
            value={inviteCode}
            onChange={(e) => setInviteCode(e.target.value)}
            required
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="next"
          />
        )}
      </Field>
      <Field label="Your name" hint="Friends see this in who's in.">
        {(control) => (
          <input
            {...control}
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            required
            maxLength={30}
            autoComplete="given-name"
            enterKeyHint="go"
          />
        )}
      </Field>
      {!wrongCode && <ActionError error={error} />}
      <Button type="submit" busy={busy}>
        {busy ? 'Joining' : 'Join'}
      </Button>
    </form>
  );
}
