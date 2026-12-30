/** A textarea that refuses pasted text, counts real typing, and accepts on-device dictation. */

import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, ClipboardEvent, DragEvent, Ref } from 'react';
import { MicButton } from './MicButton';
import type { ComposeStatsTracker } from './useComposeStats';

export const PASTE_BLOCKED_NOTE = 'Type it yourself — this wall is for human words.';

/** Text being dictated: what the box held before, and what has been counted so far. */
interface LiveDictation {
  before: string;
  creditedChars: number;
  creditedMs: number;
}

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
  draftNote?: string | null;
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
  draftNote = null,
  disabled = false,
  tracker,
  textareaRef,
}: HumanTextareaProps) {
  const [pasteBlocked, setPasteBlocked] = useState(false);
  const [dictating, setDictating] = useState(false);
  const [micKey, setMicKey] = useState(0);
  const liveRef = useRef<LiveDictation | null>(null);
  const noteId = `${id}-paste-note`;

  const handleChange = (event: ChangeEvent<HTMLTextAreaElement>): void => {
    if (pasteBlocked) {
      setPasteBlocked(false);
    }
    onChange(event.target.value);
  };

  const handleDictationStart = (): void => {
    liveRef.current = { before: value, creditedChars: 0, creditedMs: 0 };
    setDictating(true);
  };

  // Each call carries all text heard so far, so it replaces the last one. Only growth is
  // counted as spoken, which keeps the counts right if the person posts while still talking.
  const handleDictationText = (heard: string, spokenMs: number): void => {
    const live = liveRef.current;
    if (!live) return;
    const separator = live.before.length > 0 && !/\s$/.test(live.before) ? ' ' : '';
    const room = Math.max(0, maxLength - live.before.length - separator.length);
    const inserted = heard.slice(0, room);
    if (!inserted) return;
    tracker.addSpoken(inserted.length - live.creditedChars, spokenMs - live.creditedMs);
    live.creditedChars = Math.max(live.creditedChars, inserted.length);
    live.creditedMs = Math.max(live.creditedMs, spokenMs);
    onChange(live.before + separator + inserted);
  };

  const handleDictationEnd = (): void => {
    liveRef.current = null;
    setDictating(false);
  };

  // The box is read-only while dictating, so if its text disappears it was posted or reset.
  // Turn the microphone off (a new key unmounts the button) so late words don't refill it.
  useEffect(() => {
    const live = liveRef.current;
    if (!live) return;
    if (disabled || value === '' || !value.startsWith(live.before)) {
      liveRef.current = null;
      setDictating(false);
      setMicKey((key) => key + 1);
    }
  }, [value, disabled]);

  // Keep the newest dictated words in view.
  useEffect(() => {
    if (!dictating) return;
    const box = document.getElementById(id);
    if (box) box.scrollTop = box.scrollHeight;
  }, [dictating, id, value]);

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
        readOnly={dictating}
        onChange={handleChange}
        onPaste={handlePaste}
        onDrop={handlePaste}
        onInput={tracker.handleInput}
        aria-describedby={pasteBlocked ? noteId : undefined}
      />
      <div className="field-foot">
        <MicButton
          key={micKey}
          disabled={disabled}
          onStart={handleDictationStart}
          onText={handleDictationText}
          onEnd={handleDictationEnd}
        />
        <span className="field-meta">
          <span className="char-count">
            {value.length}/{maxLength}
          </span>
          {draftNote ? (
            <>
              <span className="field-sep" aria-hidden="true">·</span>
              <span className="draft-note" role="status">
                {draftNote}
              </span>
            </>
          ) : null}
          {hint ? (
            <>
              <span className="field-sep field-hint" aria-hidden="true">·</span>
              <span className="field-hint">{hint}</span>
            </>
          ) : null}
        </span>
      </div>
      {pasteBlocked ? (
        <p className="form-note" id={noteId} role="status">
          {PASTE_BLOCKED_NOTE}
        </p>
      ) : null}
    </div>
  );
}
