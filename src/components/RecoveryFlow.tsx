/** Signed-out account recovery: submit display name + one unused recovery code, then enroll a new passkey. */

import { KeyRound } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { ApiError, beginRecovery, errorMessage } from '../api';
import { isPasskeyCancelled, passkeysSupported } from '../utils/passkeySupport';
import type { WallUser } from '../types';

const UNSUPPORTED_BROWSER_MESSAGE =
  'This browser cannot create passkeys. Open TwoTable in an up-to-date Safari, Chrome, Edge or Firefox.';

interface RecoveryFlowProps {
  onRecovered: (user: WallUser) => void;
  onCancel: () => void;
}

interface PendingRecovery {
  ceremonyId: string;
  options: unknown;
  remainingCodes: number;
}

export function RecoveryFlow({ onRecovered, onCancel }: RecoveryFlowProps) {
  const [displayName, setDisplayName] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingRecovery | null>(null);
  const supported = passkeysSupported();

  const handleVerifyCode = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!passkeysSupported()) {
      setError(UNSUPPORTED_BROWSER_MESSAGE);
      return;
    }
    const trimmedName = displayName.trim();
    const trimmedCode = recoveryCode.trim();
    if (!trimmedName) {
      setError('Enter the name you use on TwoTable.');
      return;
    }
    if (!trimmedCode) {
      setError('Enter one unused recovery code.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const result = await beginRecovery(trimmedName, trimmedCode);
      setPending(result);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleEnrollPasskey = async (): Promise<void> => {
    if (!pending || submitting) {
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const { completeRecoveryWithPasskey } = await import('../passkey');
      const user = await completeRecoveryWithPasskey(pending.ceremonyId, pending.options);
      onRecovered(user);
    } catch (err) {
      if (isPasskeyCancelled(err)) {
        setError(null);
      } else if (err instanceof ApiError && err.code === 'CEREMONY_EXPIRED') {
        setPending(null);
        setError(errorMessage(err));
      } else {
        setError(errorMessage(err));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleStartOver = (): void => {
    setPending(null);
    setError(null);
  };

  return (
    <section className="box recovery-card animate-editorial-up" aria-labelledby="recovery-heading">
      <h2 className="box-head" id="recovery-heading">
        Recover your account
      </h2>
      <div className="box-body">
        {!supported ? (
          <div>
            <p className="form-error" role="alert">
              {UNSUPPORTED_BROWSER_MESSAGE}
            </p>
            <div className="form-row">
              <button type="button" className="link-button" onClick={onCancel}>
                Cancel
              </button>
            </div>
          </div>
        ) : !pending ? (
          <form onSubmit={(event) => void handleVerifyCode(event)} noValidate>
            <p className="help-text">
              Enter the name you use on the wall and one of your saved recovery codes. Each code works once.
            </p>
            <div className="field">
              <label className="field-label" htmlFor="recovery-name-input">
                Your name on the wall
              </label>
              <input
                id="recovery-name-input"
                className="wall-input"
                type="text"
                value={displayName}
                maxLength={40}
                autoComplete="nickname"
                placeholder="First name or nickname"
                onChange={(event) => {
                  setDisplayName(event.target.value);
                  if (error) setError(null);
                }}
              />
            </div>
            <div className="field recovery-code-field">
              <label className="field-label" htmlFor="recovery-code-input">
                Recovery code
              </label>
              <input
                id="recovery-code-input"
                className="wall-input recovery-code-input"
                type="text"
                value={recoveryCode}
                maxLength={16}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                placeholder="ABCDE-FGHJK"
                onChange={(event) => {
                  setRecoveryCode(event.target.value);
                  if (error) setError(null);
                }}
              />
            </div>
            <div className="form-row">
              <button type="button" className="link-button" onClick={onCancel} disabled={submitting}>
                Cancel
              </button>
              <button type="submit" className="button-primary" disabled={submitting}>
                {submitting ? 'Checking code…' : 'Continue'}
              </button>
            </div>
            {error ? (
              <p className="form-error" role="alert">
                {error}
              </p>
            ) : null}
          </form>
        ) : (
          <div>
            <p className="form-note" role="status">
              Recovery code verified. It won’t be used until your new passkey is saved.{' '}
              {pending.remainingCodes === 0
                ? 'This will be your last recovery code — generate new ones on My posts once you are in.'
                : `You will have ${pending.remainingCodes} unused ${pending.remainingCodes === 1 ? 'code' : 'codes'} left after creating your passkey.`}
            </p>
            <p className="help-text recovery-step-copy">
              Create a new passkey on this device to finish signing in to your account.
            </p>
            <div className="form-row">
              <button type="button" className="link-button" onClick={handleStartOver} disabled={submitting}>
                Start over
              </button>
              <button
                type="button"
                className="button-primary"
                onClick={() => void handleEnrollPasskey()}
                disabled={submitting}
              >
                <KeyRound className="button-icon" aria-hidden="true" />
                {submitting ? 'Waiting for your device…' : 'Create new passkey'}
              </button>
            </div>
            {error ? (
              <p className="form-error" role="alert">
                {error}
              </p>
            ) : null}
          </div>
        )}
      </div>
    </section>
  );
}
