/** "Choose a name" box shown while the server has no display name for you. */

import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { errorMessage, updateDisplayName } from '../api';
import type { WallUser } from '../types';
import { FormField, focusFirstInvalidField } from './FormField';

const MAX_NAME_LENGTH = 40;

interface NamePromptProps {
  onSaved: (user: WallUser) => void;
  onSkip: () => void;
}

export function NamePrompt({ onSaved, onSkip }: NamePromptProps) {
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();

    const trimmed = name.trim();
    if (trimmed.length === 0) {
      setError('Type a name first.');
      focusFirstInvalidField(event.currentTarget, nameInputRef.current);
      return;
    }
    if (trimmed.length > MAX_NAME_LENGTH) {
      setError(`Keep your name under ${MAX_NAME_LENGTH} characters.`);
      focusFirstInvalidField(event.currentTarget, nameInputRef.current);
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
          inputRef={nameInputRef}
          onChange={(nextName) => {
            setName(nextName);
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
      </form>
    </section>
  );
}
