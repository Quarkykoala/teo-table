/** /join/CODE — accept an invite: pick a name, create a passkey, and you are in. */

import { KeyRound } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent, MouseEvent } from 'react';
import { errorMessage, lookupInvite } from '../api';
import { PasskeyCancelled, joinWithPasskey, passkeysSupported } from '../passkey';
import type { InviteLookup, WallUser } from '../types';
import { FormField, focusFirstInvalidField } from './FormField';
import { parseTypedCode } from './inviteCodeInput';
import { SketchHero } from './SketchHero';
import { WaitlistForm } from './WaitlistForm';

const MAX_NAME_LENGTH = 40;

type Status = 'checking' | 'valid' | 'invalid' | 'error';

interface JoinPageProps {
  code: string | null;
  me: WallUser | null;
  onJoined: (user: WallUser) => void;
  onReplaceCode: (code: string) => void;
  onGoToWall?: () => void;
}

export function JoinPage({ code, me, onJoined, onReplaceCode, onGoToWall }: JoinPageProps) {
  const [status, setStatus] = useState<Status>(code ? 'checking' : 'invalid');
  const [invite, setInvite] = useState<InviteLookup | null>(null);
  const [name, setName] = useState('');
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryInput, setRetryInput] = useState('');
  const [retryError, setRetryError] = useState<string | null>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const retryInputRef = useRef<HTMLInputElement>(null);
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
    setInvite(null);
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

  const handleRetrySubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const parsed = parseTypedCode(retryInput);
    if (!parsed) {
      setRetryError('Invite codes are 10 letters and numbers, like ABCDE-FGHJK, or a full invite link.');
      focusFirstInvalidField(event.currentTarget, retryInputRef.current);
      return;
    }
    setRetryError(null);
    onReplaceCode(parsed);
    if (parsed === code) {
      setRetryCount((count) => count + 1);
    }
  };

  const handleWallLinkClick = (event: MouseEvent<HTMLAnchorElement>): void => {
    if (
      !onGoToWall ||
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    event.preventDefault();
    onGoToWall();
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
      onJoined(await joinWithPasskey(code, trimmed));
    } catch (err) {
      setError(err instanceof PasskeyCancelled ? null : errorMessage(err));
    } finally {
      setJoining(false);
    }
  };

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
          <section className="box join-recovery animate-editorial-up stagger-4" aria-label="Try another invite code">
            <p className="join-recovery-alert" role="alert">
              This invite link has already been used or no longer works. Check for a typo below, or
              ask whoever sent it for a new one.
            </p>
            <hr className="join-recovery-divider" />
            <form className="join-recovery-form" onSubmit={handleRetrySubmit} noValidate>
              <label className="field-label" htmlFor="join-retry-code-input">
                Try another code or paste an invite link
              </label>
              <div className="join-recovery-row">
                <input
                  id="join-retry-code-input"
                  ref={retryInputRef}
                  className="wall-input"
                  type="text"
                  value={retryInput}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="ABCDE-FGHJK or https://curiousdates.com/join/..."
                  required
                  aria-required="true"
                  aria-invalid={retryError ? true : undefined}
                  aria-describedby={retryError ? 'join-retry-code-error' : undefined}
                  onChange={(event) => {
                    setRetryInput(event.target.value);
                    if (retryError) {
                      setRetryError(null);
                    }
                  }}
                />
                <button type="submit" className="button-primary">
                  Check code
                </button>
              </div>
              {retryError ? (
                <p id="join-retry-code-error" className="form-error" role="alert">
                  {retryError}
                </p>
              ) : null}
            </form>
            <div className="join-recovery-foot">
              <a className="join-recovery-link" href="/#/" onClick={handleWallLinkClick}>
                Or read the wall without an account
              </a>
            </div>
          </section>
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
