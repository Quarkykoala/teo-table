/** "Ask the wall something…" box at the top of the wall. */

import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { errorMessage, postPrompt } from '../api';
import type { WallPrompt } from '../types';
import { HumanTextarea } from './HumanTextarea';
import { useComposeStats } from './useComposeStats';

const MIN_PROMPT_LENGTH = 2;
const MAX_PROMPT_LENGTH = 280;

interface ComposerProps {
  onPosted: (prompt: WallPrompt | null) => void;
  expandSignal?: number;
}

export function Composer({ onPosted, expandSignal = 0 }: ComposerProps) {
  const [expanded, setExpanded] = useState(false);
  const [text, setText] = useState('');
  const [anonymous, setAnonymous] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tracker = useComposeStats();
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (expandSignal > 0) {
      setExpanded(true);
    }
  }, [expandSignal]);

  useEffect(() => {
    if (expanded) {
      textareaRef.current?.focus();
    }
  }, [expanded]);

  const handleExpand = (): void => {
    setExpanded(true);
  };

  const handleCollapse = (): void => {
    setExpanded(false);
    setError(null);
  };

  const handleChange = (value: string): void => {
    setText(value);
    if (error) {
      setError(null);
    }
    if (value.length === 0) {
      tracker.reset();
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();

    const trimmed = text.trim();
    if (trimmed.length < MIN_PROMPT_LENGTH) {
      setError('Write at least 2 characters.');
      return;
    }
    if (trimmed.length > MAX_PROMPT_LENGTH) {
      setError(`Prompts can be at most ${MAX_PROMPT_LENGTH} characters.`);
      return;
    }

    setSubmitting(true);
    setError(null);

    const stats = tracker.snapshot();

    try {
      const created = await postPrompt({
        text: trimmed,
        anonymous,
        ...stats,
      });
      setText('');
      setAnonymous(false);
      tracker.reset();
      setExpanded(false);
      onPosted(created);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  if (!expanded) {
    return (
      <section className="box composer-collapsed" aria-label="Ask the wall something">
        <button
          type="button"
          className="composer-collapsed-trigger"
          onClick={handleExpand}
          onFocus={handleExpand}
        >
          <span className="composer-collapsed-label">Ask the wall something…</span>
          <span className="composer-collapsed-btn">Write a prompt</span>
        </button>
      </section>
    );
  }

  return (
    <section className="box" aria-labelledby="composer-heading">
      <div className="composer-expanded-head">
        <h2 className="box-head" id="composer-heading">
          Ask the wall something…
        </h2>
        <button
          type="button"
          className="link-button composer-cancel-btn"
          onClick={handleCollapse}
          disabled={submitting}
        >
          Cancel
        </button>
      </div>
      <form className="box-body" onSubmit={handleSubmit} noValidate>
        <HumanTextarea
          id="composer-text"
          label="Your prompt for the wall"
          labelHidden
          value={text}
          onChange={handleChange}
          maxLength={MAX_PROMPT_LENGTH}
          rows={3}
          placeholder="Type a question for people, not machines…"
          hint="2–280 characters, typed or spoken by you"
          disabled={submitting}
          tracker={tracker}
          textareaRef={textareaRef}
        />
        <div className="form-row">
          <label className="checkbox-label" htmlFor="composer-anonymous">
            <input
              id="composer-anonymous"
              type="checkbox"
              checked={anonymous}
              onChange={(event) => setAnonymous(event.target.checked)}
            />
            Post anonymously
          </label>
          <button type="submit" className="button-primary" disabled={submitting}>
            {submitting ? 'Posting…' : 'Post'}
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
