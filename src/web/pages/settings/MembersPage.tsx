import { type FormEvent, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Me, MemberInfo } from '../../../shared/types.ts';
import { ActionError, Button, ErrorState, Field, Loading, Notice, Sheet } from '../../components/ui.tsx';
import { type ApiFailure, request } from '../../lib/api.ts';
import { useMe } from '../../lib/me.tsx';
import { useAction } from '../../lib/use-action.ts';
import { forget, useApi } from '../../lib/use-api.ts';
import { useTitle } from '../../lib/use-title.ts';

export function MembersPage() {
  const { me, status, reload } = useMe();
  useTitle('Members');
  return (
    <div className="settings">
      <header>
        <Link to="/settings" className="back">
          Settings
        </Link>
        <h1 className="lead">Members</h1>
      </header>
      {me ? (
        me.admin ? <MemberList me={me} /> : <AdminCodeForm />
      ) : status === 'loading' ? (
        <Loading label="Loading members" />
      ) : status === 'error' ? (
        <div className="state" role="alert">
          <p>Members didn't load. Check your signal and try again.</p>
          <Button onClick={reload}>Try again</Button>
        </div>
      ) : (
        <p>
          <Link to="/settings">Join</Link> first, then come back here.
        </p>
      )}
    </div>
  );
}

function AdminCodeForm() {
  const { setMe } = useMe();
  const { busy, error, run } = useAction();
  const [adminCode, setAdminCode] = useState('');
  const wrongCode = error?.code === 'bad_code';

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => setMe(await request<Me>('POST', '/admin', { adminCode })));
  };

  return (
    <form className="stack" onSubmit={submit}>
      <p>Whoever runs this group can remove people here.</p>
      <Field label="Admin code" error={wrongCode ? error.message : null} hint="This is not the invite code.">
        {(control) => (
          <input
            {...control}
            value={adminCode}
            onChange={(e) => setAdminCode(e.target.value)}
            required
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
          />
        )}
      </Field>
      {!wrongCode && <ActionError error={error} />}
      <Button type="submit" busy={busy}>
        Continue
      </Button>
    </form>
  );
}

function useLostAccess(me: Me, error: ApiFailure | null) {
  const { setMe } = useMe();
  useEffect(() => {
    if (error?.status === 401) setMe(null);
    else if (error?.code === 'not_admin' && me.admin) setMe({ ...me, admin: false });
  }, [me, error, setMe]);
}

function MemberList({ me }: { me: Me }) {
  const { data: members, error, reload, update } = useApi<MemberInfo[]>('/admin/members');
  const [removing, setRemoving] = useState<MemberInfo | null>(null);
  useLostAccess(me, error);

  if (!members) return error ? <ErrorState error={error} onRetry={reload} /> : <Loading label="Loading members" />;
  return (
    <>
      {error && <Notice tone="warning">Couldn't refresh. {error.message}</Notice>}
      <p className="hint">Someone who joined on two devices is listed twice.</p>
      <ul>
        {members.map((member) => (
          <li key={member.id} className="list-row">
            <div>
              <strong>{member.displayName}</strong>
              <p className="hint" id={`details-${member.id}`}>
                {memberDetails(member)}
              </p>
            </div>
            {member.id === me.id ? (
              <span>You</span>
            ) : (
              <Button
                look="quiet"
                aria-label={`Remove ${member.displayName}`}
                aria-describedby={`details-${member.id}`}
                onClick={() => setRemoving(member)}
              >
                Remove
              </Button>
            )}
          </li>
        ))}
      </ul>
      {removing && (
        <RemoveSheet
          me={me}
          member={removing}
          onClose={() => setRemoving(null)}
          onRemoved={() => {
            update((all) => all.filter((m) => m.id !== removing.id));
            forget('/ski-days');
            setRemoving(null);
          }}
        />
      )}
    </>
  );
}

function RemoveSheet({
  me,
  member,
  onClose,
  onRemoved,
}: {
  me: Me;
  member: MemberInfo;
  onClose: () => void;
  onRemoved: () => void;
}) {
  const { busy, error, run } = useAction();
  useLostAccess(me, error);
  const remove = () =>
    void run(async () => {
      await request('DELETE', `/admin/members/${member.id}`);
      onRemoved();
    });
  return (
    <Sheet title={`Remove ${member.displayName}?`} onClose={onClose}>
      <p className="hint">{memberDetails(member)}</p>
      <p>
        This deletes their name, alerts and ski days, and stops their notifications. It can't be undone. They can join
        again with the invite code, so change it if they shouldn't.
      </p>
      <ActionError error={error} />
      <Button look="danger" busy={busy} onClick={remove}>
        Remove {member.displayName}
      </Button>
    </Sheet>
  );
}

function memberDetails({ joinedAt, pushDevices }: MemberInfo): string {
  const joined = new Date(joinedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  return `Joined ${joined}. Notifications ${pushDevices > 0 ? 'on' : 'off'}.`;
}
