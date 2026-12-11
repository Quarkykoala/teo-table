/** Redeem a single-use recovery code on a second device to enroll a new passkey. */

import { KeyRound } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { errorMessage } from '../api';
import {
  PASSKEY_CREATE_CANCELLED_NOTE,
  PasskeyCancelled,
  passkeysSupported,
  recoverWithPasskey,
} from '../passkey';
import type { WallUser } from '../types';

interface RecoveryEntryProps {
  onRecovered: (user: WallUser) => void;
  onClose: () => void;
}

export function RecoveryEntry({ onRecovered, onClose }: RecoveryEntryProps) {
  const [code, setCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const supported = passkeysSupported();

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const cleaned = code.trim().toUpperCase().replace(/[\s-]/g, '');
    if (cleaned.length !== 16) {
      setError('Recovery codes are 16 letters and numbers, like ABCD-EFGH-JKMN-PQRS.');
      setNotice(null);
      return;
    }
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const user = await recoverWithPasskey(cleaned);
      onRecovered(user);
    } catch (err) {
      if (err instanceof PasskeyCancelled) {
        setNotice(PASSKEY_CREATE_CANCELLED_NOTE);
      } else {
        setError(errorMessage(err));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="box recovery-entry" aria-labelledby="recovery-entry-heading">
      <h2 className="box-head" id="recovery-entry-heading">
        Add a passkey with a recovery code
      </h2>
      <div className="box-body">
        {!supported ? (
          <>
            <p className="help-text">
              This browser cannot create passkeys. Open TwoTable in Safari, Chrome, Edge, or Firefox
              to use your recovery code and add a new passkey.
            </p>
            <button type="button" className="link-button" onClick={onClose}>
              Cancel
            </button>
          </>
        ) : (
          <form onSubmit={handleSubmit} noValidate>
            <label className="field-label" htmlFor="recovery-code-input">
              Enter one of your saved recovery codes
            </label>
            <input
              id="recovery-code-input"
              className="wall-input recovery-code-input"
              type="text"
              value={code}
              maxLength={24}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              placeholder="ABCD-EFGH-JKMN-PQRS"
              onChange={(event) => {
                setCode(event.target.value);
                if (error) {
                  setError(null);
                }
                if (notice) {
                  setNotice(null);
                }
              }}
            />
            <p className="help-text join-help">
              Each recovery code works once. Your new passkey stays local to this device using its
              face, fingerprint, or screen lock.
            </p>
            <div className="form-row">
              <button type="button" className="link-button" onClick={onClose} disabled={submitting}>
                Cancel
              </button>
              <button type="submit" className="button-primary" disabled={submitting}>
                <KeyRound className="button-icon" aria-hidden="true" />
                {submitting ? 'Waiting for your device…' : 'Create new passkey'}
              </button>
            </div>
            {notice ? (
              <p className="form-note" role="status">
                {notice}
              </p>
            ) : null}
            {error ? (
              <p className="form-error" role="alert">
                {error}
              </p>
            ) : null}
          </form>
        )}
      </div>
    </section>
  );
}
