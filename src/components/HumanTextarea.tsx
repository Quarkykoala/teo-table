/** A textarea that refuses pasted text, counts real typing, and accepts on-device dictation. */

import { useState } from 'react';
import type { ChangeEvent, ClipboardEvent, DragEvent, Ref } from 'react';
import { MicButton } from './MicButton';
import type { ComposeStatsTracker } from './useComposeStats';

export const PASTE_BLOCKED_NOTE = 'Type it yourself — this wall is for human words.';

interface HumanTextareaProps {
  id: string;
  label: string;
  labelHidden?: boolean;
  value: string;
  onChange: (value: string) => void;
  maxLength: number;
  rows?: number;
  placeholder?: string;
  hint?: string;
  disabled?: boolean;
  tracker: ComposeStatsTracker;
  textareaRef?: Ref<HTMLTextAreaElement>;
}

export function HumanTextarea({
  id,
  label,
  labelHidden = false,
  value,
  onChange,
  maxLength,
  rows = 3,
  placeholder,
  hint,
  disabled = false,
  tracker,
  textareaRef,
}: HumanTextareaProps) {
  const [pasteBlocked, setPasteBlocked] = useState(false);
  const noteId = `${id}-paste-note`;

  const handleChange = (event: ChangeEvent<HTMLTextAreaElement>): void => {
    if (pasteBlocked) {
      setPasteBlocked(false);
    }
    onChange(event.target.value);
  };

  const handleTranscript = (transcript: string, spokenMs: number): void => {
    const separator = value.length > 0 && !/\s$/.test(value) ? ' ' : '';
    const room = Math.max(0, maxLength - value.length - separator.length);
    const inserted = transcript.slice(0, room);
    if (!inserted) return;
    tracker.addSpoken(inserted.length, spokenMs);
    onChange(value + separator + inserted);
  };

  const handlePaste = (
    event: ClipboardEvent<HTMLTextAreaElement> | DragEvent<HTMLTextAreaElement>,
  ): void => {
    event.preventDefault();
    setPasteBlocked(true);
  };

  return (
    <div className="field">
      <label
        className={labelHidden ? 'field-label visually-hidden' : 'field-label'}
        htmlFor={id}
      >
        {label}
      </label>
      <textarea
        ref={textareaRef}
        id={id}
        className="wall-textarea"
        value={value}
        rows={rows}
        maxLength={maxLength}
        placeholder={placeholder}
        disabled={disabled}
        onChange={handleChange}
        onPaste={handlePaste}
        onDrop={handlePaste}
        onInput={tracker.handleInput}
        aria-describedby={pasteBlocked ? noteId : undefined}
      />
      <div className="field-foot">
        <MicButton disabled={disabled} onTranscript={handleTranscript} />
        <span className="char-count">
          {value.length}/{maxLength}
        </span>
        {hint ? <span className="field-hint">{hint}</span> : null}
      </div>
      {pasteBlocked ? (
        <p className="form-note" id={noteId} role="status">
          {PASTE_BLOCKED_NOTE}
        </p>
      ) : null}
    </div>
  );
}
