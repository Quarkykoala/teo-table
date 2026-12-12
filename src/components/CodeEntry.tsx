/** "Have a code?" on the home page: type or paste an invite code or link to get to the join page. */

import { type FormEvent, useId, useRef, useState } from 'react';
import { FormField, focusFirstInvalidField } from './FormField';
import { parseTypedCode } from './inviteCodeInput';

interface CodeEntryProps {
  id?: string;
  onNavigate: (code: string) => void;
}

export function CodeEntry({ id, onNavigate }: CodeEntryProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const code = parseTypedCode(value);
    if (!code) {
      setError('Invite codes are 10 letters and numbers, like ABCDE-FGHJK, or a full invite link.');
      focusFirstInvalidField(event.currentTarget, inputRef.current);
      return;
    }
    onNavigate(code);
  };

  return (
    <form className="code-entry" onSubmit={handleSubmit} noValidate>
      <FormField
        id={inputId}
        label="Have an invite code?"
        labelClassName="gate-note"
        value={value}
        required
        error={error}
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        placeholder="ABCDE-FGHJK"
        inputRef={inputRef}
        onChange={(nextValue) => {
          setValue(nextValue);
          if (error) {
            setError(null);
          }
        }}
        inlineAction={
          <button type="submit" className="listen-button">
            Join
          </button>
        }
      />
    </form>
  );
}
