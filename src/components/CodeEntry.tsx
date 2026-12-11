/** "Have a code?" on the home page: type or paste an invite code or link to get to the join page. */

import { type FormEvent, useState } from 'react';
import { parseTypedCode } from './inviteCodeInput';

interface CodeEntryProps {
  onNavigate: (code: string) => void;
}

export function CodeEntry({ onNavigate }: CodeEntryProps) {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const code = parseTypedCode(value);
    if (!code) {
      setError('Invite codes are 10 letters and numbers, like ABCDE-FGHJK, or a full invite link.');
      return;
    }
    onNavigate(code);
  };

  return (
    <form className="code-entry" onSubmit={handleSubmit} noValidate>
      <label className="gate-note" htmlFor="invite-code-input">
        Have an invite code?
      </label>
      <input
        id="invite-code-input"
        className="wall-input"
        type="text"
        value={value}
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        placeholder="ABCDE-FGHJK"
        required
        aria-required="true"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? 'invite-code-error' : undefined}
        onChange={(event) => {
          setValue(event.target.value);
          if (error) {
            setError(null);
          }
        }}
      />
      <button type="submit" className="listen-button">
        Join
      </button>
      {error ? (
        <p id="invite-code-error" className="form-error" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}
