/** Answer box that sits under every prompt. */

import { useState } from 'react';
import type { FormEvent } from 'react';
import { errorMessage, postAnswer } from '../api';
import type { WallAnswer } from '../types';
import { HumanTextarea } from './HumanTextarea';
import { useComposeStats } from './useComposeStats';

const MIN_ANSWER_LENGTH = 2;
const MAX_ANSWER_LENGTH = 2000;

interface AnswerComposerProps {
  promptId: number;
  onPosted: (promptId: number, answer: WallAnswer | null) => void;
}

export function AnswerComposer({ promptId, onPosted }: AnswerComposerProps) {
  const [text, setText] = useState('');
  const [anonymous, setAnonymous] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tracker = useComposeStats();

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
    if (trimmed.length < MIN_ANSWER_LENGTH) {
      setError('Write at least 2 characters.');
      return;
    }
    if (trimmed.length > MAX_ANSWER_LENGTH) {
      setError(`Answers can be at most ${MAX_ANSWER_LENGTH} characters.`);
      return;
    }

    setSubmitting(true);
    setError(null);

    const stats = tracker.snapshot();

    try {
      const created = await postAnswer(promptId, {
        text: trimmed,
        anonymous,
        ...stats,
      });
      setText('');
      setAnonymous(false);
      tracker.reset();
      onPosted(promptId, created);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="answer-composer">
      <form onSubmit={handleSubmit} noValidate>
        <HumanTextarea
          id={`answer-text-${promptId}`}
          label="Your answer"
          labelHidden
          value={text}
          onChange={handleChange}
          maxLength={MAX_ANSWER_LENGTH}
          rows={2}
          placeholder="Write an answer…"
          disabled={submitting}
          tracker={tracker}
        />
        <div className="form-row">
          <label className="checkbox-label" htmlFor={`answer-anonymous-${promptId}`}>
            <input
              id={`answer-anonymous-${promptId}`}
              type="checkbox"
              checked={anonymous}
              onChange={(event) => setAnonymous(event.target.checked)}
            />
            Answer anonymously
          </label>
          <button type="submit" className="button-primary" disabled={submitting}>
            {submitting ? 'Posting…' : 'Answer'}
          </button>
        </div>
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
      </form>
    </div>
  );
}
