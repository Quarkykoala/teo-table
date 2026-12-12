/** "Choose a name" box shown while the server has no display name for you. */

import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { errorMessage, isUnauthorizedError, updateDisplayName } from '../api';
import type { WallUser } from '../types';
import { FormField, focusFirstInvalidField } from './FormField';
import { SessionRecoveryBar } from './SessionRecoveryBar';

const MAX_NAME_LENGTH = 40;

interface NamePromptProps {
  onSaved: (user: WallUser) => void;
  onSkip: () => void;
  sessionExpired: boolean;
  onReauth: () => Promise<boolean>;
}

export function NamePrompt({ onSaved, onSkip, sessionExpired, onReauth }: NamePromptProps) {
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsReauth, setNeedsReauth] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [reauthError, setReauthError] = useState<string | null>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!sessionExpired && needsReauth) {
      setNeedsReauth(false);
      setReauthError(null);
    }
  }, [sessionExpired, needsReauth]);

  const submitName = async (form?: HTMLFormElement | null): Promise<void> => {
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      setError('Type a name first.');
      focusFirstInvalidField(form ?? null, nameInputRef.current);
      return;
    }
    if (trimmed.length > MAX_NAME_LENGTH) {
      setError(`Keep your name under ${MAX_NAME_LENGTH} characters.`);
      focusFirstInvalidField(form ?? null, nameInputRef.current);
      return;
    }

    setSaving(true);
    setError(null);
    setReauthError(null);

    try {
      const saved = await updateDisplayName(trimmed);
      setNeedsReauth(false);
      onSaved({
        ...saved,
        displayName:
          saved && typeof saved.displayName === 'string' && saved.displayName.trim().length > 0
            ? saved.displayName
            : trimmed,
      });
    } catch (err) {
      if (isUnauthorizedError(err)) {
        setNeedsReauth(true);
        setError(null);
      } else {
        setError(errorMessage(err));
      }
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    await submitName(event.currentTarget);
  };

  const handleReauthAndRetry = async (): Promise<void> => {
    if (retrying || saving) {
      return;
    }
    setRetrying(true);
    setReauthError(null);
    try {
      const signedIn = await onReauth();
      if (signedIn) {
        setNeedsReauth(false);
        await submitName();
      }
    } catch (err) {
      setReauthError(errorMessage(err));
    } finally {
      setRetrying(false);
    }
  };

  return (
    <section className="box" aria-labelledby="name-prompt-heading">
      <h2 className="box-head" id="name-prompt-heading">
        Choose a name
      </h2>
      <form className="box-body" onSubmit={handleSubmit} noValidate>
        <FormField
          id="display-name-input"
          label="Your display name"
          value={name}
          required
          error={error}
          helperText="This is the name your posts appear under. You can still post anonymously at any time."
          helperClassName="help-text join-help"
          maxLength={MAX_NAME_LENGTH}
          autoComplete="nickname"
          disabled={saving || retrying}
          inputRef={nameInputRef}
          onChange={(nextName) => {
            setName(nextName);
            if (error) {
              setError(null);
            }
          }}
        />
        <div className="form-row">
          <button type="button" className="link-button" onClick={onSkip} disabled={saving || retrying}>
            Skip for now
          </button>
          <button type="submit" className="button-primary" disabled={saving || retrying}>
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
        {needsReauth ? (
          <SessionRecoveryBar
            message="Your session expired. Your name is safe."
            retrying={retrying}
            error={reauthError}
            onRetry={() => void handleReauthAndRetry()}
          />
        ) : null}
      </form>
    </section>
  );
}
