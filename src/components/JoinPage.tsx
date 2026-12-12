/** /join/CODE — accept an invite: pick a name, create a passkey, and you are in. */

import { KeyRound } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { errorMessage, lookupInvite, regenerateRecoveryCodes } from '../api';
import { PasskeyCancelled, joinWithPasskey, passkeysSupported } from '../passkey';
import type { InviteLookup, WallUser } from '../types';
import { FormField, focusFirstInvalidField } from './FormField';
import { RecoveryCodesModal } from './RecoveryCodesModal';
import { SketchHero } from './SketchHero';
import { WaitlistForm } from './WaitlistForm';

const MAX_NAME_LENGTH = 40;

type Status = 'checking' | 'valid' | 'invalid' | 'error';

interface JoinPageProps {
  code: string | null;
  me: WallUser | null;
  onJoined: (user: WallUser) => void;
}

export function JoinPage({ code, me, onJoined }: JoinPageProps) {
  const [status, setStatus] = useState<Status>(code ? 'checking' : 'invalid');
  const [invite, setInvite] = useState<InviteLookup | null>(null);
  const [name, setName] = useState('');
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [joinedUser, setJoinedUser] = useState<WallUser | null>(null);
  const [initialCodes, setInitialCodes] = useState<string[] | null>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    if (!code) {
      setInvite(null);
      setError(null);
      setStatus('invalid');
      return;
    }
    let cancelled = false;
    setStatus('checking');
    setError(null);
    lookupInvite(code)
      .then((result) => {
        if (!cancelled) {
          setInvite(result);
          setStatus(result.valid ? 'valid' : 'invalid');
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(errorMessage(err));
          setStatus('error');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [code, retryCount]);

  const handleRetry = (): void => {
    if (status === 'checking') {
      return;
    }
    setRetryCount((count) => count + 1);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!code) {
      setStatus('invalid');
      return;
    }
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      setError('Type the name people will see.');
      focusFirstInvalidField(event.currentTarget, nameInputRef.current);
      return;
    }
    if (trimmed.length > MAX_NAME_LENGTH) {
      setError(`Keep your name under ${MAX_NAME_LENGTH} characters.`);
      focusFirstInvalidField(event.currentTarget, nameInputRef.current);
      return;
    }
    setJoining(true);
    setError(null);
    try {
      const user = await joinWithPasskey(code, trimmed);
      try {
        const generated = await regenerateRecoveryCodes();
        setJoinedUser(user);
        setInitialCodes(generated.codes);
      } catch {
        // If code generation fails, still let the member enter the wall; they can generate on /#/me.
        onJoined(user);
      }
    } catch (err) {
      setError(err instanceof PasskeyCancelled ? null : errorMessage(err));
    } finally {
      setJoining(false);
    }
  };

  if (initialCodes && joinedUser) {
    return (
      <RecoveryCodesModal
        codes={initialCodes}
        title="Save your recovery codes"
        description="Welcome to TwoTable. Save these 8 one-time recovery codes somewhere safe — if you ever lose this device, one code lets you regain access and create a new passkey."
        doneLabel="Continue to the wall"
        onDone={() => {
          const user = joinedUser;
          setInitialCodes(null);
          setJoinedUser(null);
          onJoined(user);
        }}
      />
    );
  }

  if (me?.signedIn) {
    return (
      <div className="wall-column">
        <div className="state-note">
          You are already a member{me.displayName ? `, ${me.displayName}` : ''}. <a href="/#/">Go to the wall</a>.
          If this invite was meant for someone else, pass the link on.
        </div>
      </div>
    );
  }

  return (
    <SketchHero labelledBy="join-headline">
        <p className="wall-kicker animate-editorial-up stagger-1">You are invited</p>
        <h1 className="wall-headline animate-editorial-up stagger-2" id="join-headline">
          {invite?.inviterName ? (
            <>
              {invite.inviterName} saved you <em>a seat at the table.</em>
            </>
          ) : (
            <>
              Pull up a chair—<em>there is a seat for you.</em>
            </>
          )}
        </h1>
        <p className="wall-lede animate-editorial-up stagger-3">
          TwoTable is a wall of questions answered by real people. Members get in by invitation, so
          everyone here was vouched for by someone.
        </p>

      {status === 'checking' ? (
        <div className="state-note" role="status">
          Checking your invite…
        </div>
      ) : null}

      {status === 'invalid' ? (
        <>
          <div className="state-note state-error" role="alert">
            <p>
              This invite link has already been used or no longer works. Ask whoever sent it for a new
              one. You can still <a href="/#/">read the wall</a>.
            </p>
          </div>
          <div className="join-waitlist-wrap">
            <WaitlistForm heading="Want a fresh invite when the next seat opens?" />
          </div>
        </>
      ) : null}

      {status === 'error' ? (
        <div className="state-note state-error" role="alert">
          <p>Could not check this invite. {error}</p>
          <button type="button" className="button-secondary" onClick={handleRetry}>
            Try again
          </button>
        </div>
      ) : null}

      {status === 'valid' && !passkeysSupported() ? (
        <div className="state-note state-error" role="alert">
          <p>
            This browser cannot create passkeys. Open the link in an up-to-date Safari, Chrome, Edge or
            Firefox, on your phone or computer.
          </p>
        </div>
      ) : null}

      {status === 'valid' && passkeysSupported() ? (
        <section className="box animate-editorial-up stagger-4" aria-labelledby="join-heading">
          <h2 className="box-head" id="join-heading">
            Join TwoTable
          </h2>
          <form className="box-body" onSubmit={handleSubmit} noValidate>
            <FormField
              id="join-name-input"
              label="Your name on the wall"
              value={name}
              required
              showRequiredIndicator
              error={error}
              helperText="No password. Your phone or computer saves a passkey and unlocks it with your face, fingerprint or screen lock. You can still post anonymously any time."
              helperClassName="help-text join-help"
              maxLength={MAX_NAME_LENGTH}
              autoComplete="nickname"
              placeholder="First name or a nickname"
              inputRef={nameInputRef}
              onChange={(nextName) => {
                setName(nextName);
                if (error) {
                  setError(null);
                }
              }}
            />
            <div className="form-row form-row-end join-actions">
              <button type="submit" className="button-primary" disabled={joining}>
                <KeyRound className="button-icon" aria-hidden="true" />
                {joining ? 'Waiting for your device…' : 'Create passkey and join'}
              </button>
            </div>
          </form>
        </section>
      ) : null}
    </SketchHero>
  );
}
