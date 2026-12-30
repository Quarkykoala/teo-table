/** /join/CODE — accept an invite: pick a name, create a passkey, and you are in. */

import { Check, Copy, KeyRound } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent, MouseEvent } from 'react';
import { errorMessage, lookupInvite, regenerateRecoveryCodes } from '../api';
import {
  PASSKEY_CREATE_CANCELLED_NOTE,
  PasskeyCancelled,
  joinWithPasskey,
  passkeysSupported,
} from '../passkey';
import type { InviteLookup, WallUser } from '../types';
import { AGREEMENT_MISSING, AgreementFields } from './AgreementFields';
import { FormField, focusFirstInvalidField } from './FormField';
import { displayInviteCode, inviteLink } from './InvitesPanel';
import { parseTypedCode } from './inviteCodeInput';
import { RecoveryCodesModal } from './RecoveryCodesModal';
import { SketchHero } from './SketchHero';
import { WaitlistForm } from './WaitlistForm';

const MAX_NAME_LENGTH = 40;

type Status = 'checking' | 'valid' | 'invalid' | 'error';

interface JoinPageProps {
  code: string | null;
  me: WallUser | null;
  signInError?: string | null;
  signInNotice?: string | null;
  onClearSignInError?: () => void;
  onJoined: (user: WallUser) => void;
  onReplaceCode: (code: string) => void;
  onGoToWall?: () => void;
}

export function JoinPage({
  code,
  me,
  signInError = null,
  signInNotice = null,
  onClearSignInError,
  onJoined,
  onReplaceCode,
  onGoToWall,
}: JoinPageProps) {
  const [status, setStatus] = useState<Status>(code ? 'checking' : 'invalid');
  const [invite, setInvite] = useState<InviteLookup | null>(null);
  const [name, setName] = useState('');
  const [adult, setAdult] = useState(false);
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [agreementError, setAgreementError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryInput, setRetryInput] = useState('');
  const [retryError, setRetryError] = useState<string | null>(null);
  const [joinedUser, setJoinedUser] = useState<WallUser | null>(null);
  const [initialCodes, setInitialCodes] = useState<string[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'manual'>('idle');
  const urlInputRef = useRef<HTMLInputElement | null>(null);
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
    onClearSignInError?.();
    if (!code) {
      setStatus('invalid');
      return;
    }
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      setError('Type the name people will see.');
      setNotice(null);
      focusFirstInvalidField(event.currentTarget, nameInputRef.current);
      return;
    }
    if (trimmed.length > MAX_NAME_LENGTH) {
      setError(`Keep your name under ${MAX_NAME_LENGTH} characters.`);
      setNotice(null);
      focusFirstInvalidField(event.currentTarget, nameInputRef.current);
      return;
    }
    if (!adult || !acceptTerms) {
      setAgreementError(AGREEMENT_MISSING);
      setError(null);
      setNotice(null);
      document.getElementById(adult ? 'join-terms' : 'join-adult')?.focus();
      return;
    }
    setJoining(true);
    setError(null);
    setNotice(null);
    try {
      const user = await joinWithPasskey(code, trimmed, { adult, acceptTerms });
      try {
        const generated = await regenerateRecoveryCodes();
        setJoinedUser(user);
        setInitialCodes(generated.codes);
      } catch {
        // If code generation fails, still let the member enter the wall; they can generate on /#/me.
        onJoined(user);
      }
    } catch (err) {
      if (err instanceof PasskeyCancelled) {
        setNotice(PASSKEY_CREATE_CANCELLED_NOTE);
      } else {
        setError(errorMessage(err));
      }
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

  const formattedCode = code ? displayInviteCode(code) : '';
  const shareUrl = code ? inviteLink(code) : '';

  const handleCopyLink = async (): Promise<void> => {
    let didCopy = false;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(shareUrl);
        didCopy = true;
      } catch {
        didCopy = false;
      }
    }
    if (!didCopy && urlInputRef.current) {
      try {
        urlInputRef.current.focus();
        urlInputRef.current.select();
        urlInputRef.current.setSelectionRange(0, shareUrl.length);
        didCopy = document.execCommand('copy');
      } catch {
        didCopy = false;
      }
    }
    if (didCopy) {
      setCopyState('copied');
      window.setTimeout(() => setCopyState('idle'), 2400);
    } else {
      urlInputRef.current?.focus();
      urlInputRef.current?.select();
      setCopyState('manual');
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

      {signInNotice ? (
        <p className="form-note" role="status">
          {signInNotice}
        </p>
      ) : null}

      {signInError ? (
        <p className="form-error" role="alert">
          {signInError}
        </p>
      ) : null}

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
        <section
          className="box handoff-card animate-editorial-up stagger-4"
          aria-labelledby="join-handoff-heading"
        >
          <h2 className="box-head" id="join-handoff-heading">
            Join TwoTable
          </h2>
          <div className="box-body">
            <p className="handoff-subtitle">
              Open this invite in Safari or Chrome to create your passkey.
            </p>
            <div className="handoff-callout" role="status">
              <p>
                In-app browsers block passkeys. Copy your invite link below and paste it into your
                main browser to finish joining.
              </p>
            </div>
            <div className="handoff-code-box">
              <span className="handoff-code-label">Your invite code</span>
              <code className="handoff-code-value" id="handoff-invite-code">
                {formattedCode}
              </code>
            </div>
            <button
              type="button"
              className="button-primary handoff-copy-btn"
              onClick={() => void handleCopyLink()}
            >
              {copyState === 'copied' ? (
                <Check className="button-icon" aria-hidden="true" />
              ) : (
                <Copy className="button-icon" aria-hidden="true" />
              )}
              <span>{copyState === 'copied' ? 'Invite link copied!' : 'Copy invite link'}</span>
            </button>
            <ol className="handoff-steps">
              <li>Tap Copy invite link above.</li>
              <li>Open Safari, Chrome, Edge, or Firefox and paste the link.</li>
            </ol>
            <div className="handoff-url-field">
              <label className="handoff-url-label" htmlFor="handoff-invite-url">
                Or copy this link directly
              </label>
              <input
                ref={urlInputRef}
                id="handoff-invite-url"
                className="wall-input handoff-url-input"
                type="url"
                readOnly
                value={shareUrl}
                onFocus={(event) => event.currentTarget.select()}
                onClick={(event) => event.currentTarget.select()}
              />
            </div>
            {copyState === 'manual' ? (
              <p className="form-note" role="status">
                Automatic copy is blocked in this browser. The invite link above is selected—press
                and hold (or use Ctrl/Cmd+C) to copy it.
              </p>
            ) : null}
          </div>
        </section>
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
              helperText="No password or email needed. Your passkey uses your device’s face, fingerprint, or screen lock and stays local to your device—TwoTable never sees your biometric data. You can still post anonymously any time."
              helperClassName="help-text join-help passkey-disclosure"
              maxLength={MAX_NAME_LENGTH}
              autoComplete="nickname"
              placeholder="First name or a nickname"
              inputRef={nameInputRef}
              onChange={(nextName) => {
                setName(nextName);
                if (error) {
                  setError(null);
                }
                if (signInError || signInNotice) {
                  onClearSignInError?.();
                }
                if (notice) {
                  setNotice(null);
                }
              }}
            />
            <AgreementFields
              idPrefix="join"
              adult={adult}
              acceptTerms={acceptTerms}
              disabled={joining}
              error={agreementError}
              onAdultChange={(value) => {
                setAdult(value);
                setAgreementError(null);
              }}
              onAcceptTermsChange={(value) => {
                setAcceptTerms(value);
                setAgreementError(null);
              }}
            />
            <div className="form-row form-row-end join-actions">
              <button type="submit" className="button-primary" disabled={joining}>
                <KeyRound className="button-icon" aria-hidden="true" />
                {joining ? 'Waiting for your device…' : 'Create passkey and join'}
              </button>
            </div>
            {notice ? (
              <p className="form-note" role="status">
                {notice}
              </p>
            ) : null}
          </form>
        </section>
      ) : null}
    </SketchHero>
  );
}
