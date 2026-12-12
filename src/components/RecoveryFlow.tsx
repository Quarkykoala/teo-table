/** Signed-out account recovery: submit display name + one unused recovery code, then enroll a new passkey. */

import { KeyRound } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { beginRecovery, errorMessage } from '../api';
import { PasskeyCancelled, completeRecoveryWithPasskey, passkeysSupported } from '../passkey';
import type { WallUser } from '../types';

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

  const handleVerifyCode = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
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
      const user = await completeRecoveryWithPasskey(pending.ceremonyId, pending.options);
      onRecovered(user);
    } catch (err) {
      setError(err instanceof PasskeyCancelled ? null : errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="box recovery-card animate-editorial-up" aria-labelledby="recovery-heading">
      <h2 className="box-head" id="recovery-heading">
        Recover your account
      </h2>
      <div className="box-body">
        {!pending ? (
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
              Recovery code accepted.{' '}
              {pending.remainingCodes === 0
                ? 'That was your last recovery code — generate new ones on My posts once you are in.'
                : `${pending.remainingCodes} unused ${pending.remainingCodes === 1 ? 'code' : 'codes'} left.`}
            </p>
            <p className="help-text recovery-step-copy">
              Create a new passkey on this device to finish signing in to your account.
            </p>
            {!passkeysSupported() ? (
              <p className="form-error" role="alert">
                This browser cannot create passkeys. Open TwoTable in an up-to-date Safari, Chrome, Edge or Firefox.
              </p>
            ) : (
              <div className="form-row form-row-end">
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
            )}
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
