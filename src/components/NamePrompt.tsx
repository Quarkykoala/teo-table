/** "Choose a name" box shown while the server has no display name for you. */

import { useState } from 'react';
import type { FormEvent } from 'react';
import { errorMessage, updateDisplayName } from '../api';
import type { WallUser } from '../types';

const MAX_NAME_LENGTH = 40;

interface NamePromptProps {
  onSaved: (user: WallUser) => void;
  onSkip: () => void;
}

export function NamePrompt({ onSaved, onSkip }: NamePromptProps) {
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();

    const trimmed = name.trim();
    if (trimmed.length === 0) {
      setError('Type a name first.');
      return;
    }
    if (trimmed.length > MAX_NAME_LENGTH) {
      setError(`Keep your name under ${MAX_NAME_LENGTH} characters.`);
      return;
    }

    setSaving(true);
    setError(null);

    try {
      const saved = await updateDisplayName(trimmed);
      onSaved({
        ...saved,
        displayName:
          saved && typeof saved.displayName === 'string' && saved.displayName.trim().length > 0
            ? saved.displayName
            : trimmed,
      });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="box" aria-labelledby="name-prompt-heading">
      <h2 className="box-head" id="name-prompt-heading">
        Choose a name
      </h2>
      <form className="box-body" onSubmit={handleSubmit} noValidate>
        <p className="help-text">
          This is the name your posts appear under. You can still post anonymously at any time.
        </p>
        <label className="field-label" htmlFor="display-name-input">
          Your display name
        </label>
        <input
          id="display-name-input"
          className="wall-input"
          type="text"
          value={name}
          maxLength={MAX_NAME_LENGTH}
          autoComplete="nickname"
          onChange={(event) => {
            setName(event.target.value);
            if (error) {
              setError(null);
            }
          }}
        />
        <div className="form-row">
          <button type="button" className="link-button" onClick={onSkip}>
            Skip for now
          </button>
          <button type="submit" className="button-primary" disabled={saving}>
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
      </form>
    </section>
  );
}
