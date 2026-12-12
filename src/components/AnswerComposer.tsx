/** Answer box that sits under every prompt. */

import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { errorMessage, isUnauthorizedError, postAnswer } from '../api';
import type { WallAnswer } from '../types';
import { clearDraft, loadDraft, saveDraft } from '../utils/draftVault';
import { HumanTextarea } from './HumanTextarea';
import { SessionRecoveryBar } from './SessionRecoveryBar';
import { useComposeStats, type ComposeStats } from './useComposeStats';

const MIN_ANSWER_LENGTH = 2;
const MAX_ANSWER_LENGTH = 2000;

type DraftStatus = 'idle' | 'restored' | 'saved';

interface AnswerComposerProps {
  promptId: number;
  onPosted: (promptId: number, answer: WallAnswer | null) => void;
  sessionExpired: boolean;
  onReauth: () => Promise<boolean>;
}

export function AnswerComposer({
  promptId,
  onPosted,
  sessionExpired,
  onReauth,
}: AnswerComposerProps) {
  const draftId = `answer:${promptId}`;
  const [initialDraft] = useState(() => loadDraft(draftId));
  const [text, setText] = useState(() => initialDraft?.text ?? '');
  const [anonymous, setAnonymous] = useState(() => initialDraft?.anonymous ?? false);
  const [draftStatus, setDraftStatus] = useState<DraftStatus>(() =>
    initialDraft ? 'restored' : 'idle',
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsReauth, setNeedsReauth] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [reauthError, setReauthError] = useState<string | null>(null);
  const tracker = useComposeStats(initialDraft);
  const pendingStatsRef = useRef<ComposeStats | null>(null);

  useEffect(() => {
    if (text.length === 0) {
      clearDraft(draftId);
      return;
    }
    saveDraft(draftId, {
      text,
      anonymous,
      ...tracker.snapshot(),
    });
  }, [draftId, text, anonymous]);

  useEffect(() => {
    if (!sessionExpired && needsReauth) {
      setNeedsReauth(false);
      setReauthError(null);
    }
  }, [sessionExpired, needsReauth]);

  const handleChange = (value: string): void => {
    setText(value);
    pendingStatsRef.current = null;
    if (error) {
      setError(null);
    }
    if (value.length === 0) {
      tracker.reset();
      clearDraft(draftId);
      setDraftStatus('idle');
    } else {
      setDraftStatus('saved');
    }
  };

  const submitAnswer = async (statsOverride?: ComposeStats): Promise<void> => {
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
    setReauthError(null);

    const stats = statsOverride ?? tracker.snapshot();

    try {
      const created = await postAnswer(promptId, {
        text: trimmed,
        anonymous,
        ...stats,
      });
      setText('');
      setAnonymous(false);
      setDraftStatus('idle');
      setNeedsReauth(false);
      pendingStatsRef.current = null;
      tracker.reset();
      clearDraft(draftId);
      onPosted(promptId, created);
    } catch (err) {
      if (isUnauthorizedError(err)) {
        pendingStatsRef.current = stats;
        setNeedsReauth(true);
        setError(null);
      } else {
        setError(errorMessage(err));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    await submitAnswer();
  };

  const handleReauthAndRetry = async (): Promise<void> => {
    if (retrying || submitting) {
      return;
    }
    setRetrying(true);
    setReauthError(null);
    try {
      const signedIn = await onReauth();
      if (signedIn) {
        setNeedsReauth(false);
        await submitAnswer(pendingStatsRef.current ?? undefined);
      }
    } catch (err) {
      setReauthError(errorMessage(err));
    } finally {
      setRetrying(false);
    }
  };

  const draftNote =
    draftStatus === 'restored'
      ? 'Draft restored'
      : draftStatus === 'saved'
        ? 'Draft saved in this tab'
        : null;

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
          draftNote={draftNote}
          disabled={submitting || retrying}
          tracker={tracker}
        />
        <div className="form-row">
          <label className="checkbox-label" htmlFor={`answer-anonymous-${promptId}`}>
            <input
              id={`answer-anonymous-${promptId}`}
              type="checkbox"
              checked={anonymous}
              disabled={submitting || retrying}
              onChange={(event) => setAnonymous(event.target.checked)}
            />
            Answer anonymously
          </label>
          <button type="submit" className="button-primary" disabled={submitting || retrying}>
            {submitting ? 'Posting…' : 'Answer'}
          </button>
        </div>
        {needsReauth ? (
          <SessionRecoveryBar
            retrying={retrying}
            error={reauthError}
            onRetry={() => void handleReauthAndRetry()}
          />
        ) : null}
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
      </form>
    </div>
  );
}
