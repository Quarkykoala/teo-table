/** "Have a code?" on the home page: type an invite code to get to the join page. */

import { type FormEvent, useId, useState } from 'react';
import { parseTypedCode } from './inviteCodeInput';

export function CodeEntry() {
  const inputId = useId();
  const errorId = `${inputId}-error`;
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const code = parseTypedCode(value);
    if (!code) {
      setError('Invite codes are 10 letters and numbers, like ABCDE-FGHJK.');
      return;
    }
    window.location.assign(`/join/${code}`);
  };

  return (
    <form className="code-entry" onSubmit={handleSubmit} noValidate>
      <label className="gate-note" htmlFor={inputId}>
        Have an invite code?
      </label>
      <input
        id={inputId}
        className="wall-input"
        type="text"
        value={value}
        maxLength={16}
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        placeholder="ABCDE-FGHJK"
        required
        aria-required="true"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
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
        <p id={errorId} className="form-error" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}
