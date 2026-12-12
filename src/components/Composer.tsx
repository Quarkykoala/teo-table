/** "Ask the wall something…" box at the top of the wall. */

import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { errorMessage, isUnauthorizedError, postPrompt } from '../api';
import type { WallPrompt } from '../types';
import { clearDraft, loadDraft, saveDraft } from '../utils/draftVault';
import { HumanTextarea } from './HumanTextarea';
import { SessionRecoveryBar } from './SessionRecoveryBar';
import { useComposeStats, type ComposeStats } from './useComposeStats';

const MIN_PROMPT_LENGTH = 2;
const MAX_PROMPT_LENGTH = 280;
const COMPOSER_DRAFT_ID = 'prompt';

type DraftStatus = 'idle' | 'restored' | 'saved';

interface ComposerProps {
  onPosted: (prompt: WallPrompt | null) => void;
  sessionExpired: boolean;
  onReauth: () => Promise<boolean>;
  expandSignal?: number;
}

export function Composer({
  onPosted,
  sessionExpired,
  onReauth,
  expandSignal = 0,
}: ComposerProps) {
  const [initialDraft] = useState(() => loadDraft(COMPOSER_DRAFT_ID));
  const [expanded, setExpanded] = useState(() => initialDraft !== null);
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

  useEffect(() => {
    if (text.length === 0) {
      clearDraft(COMPOSER_DRAFT_ID);
      return;
    }
    saveDraft(COMPOSER_DRAFT_ID, {
      text,
      anonymous,
      ...tracker.snapshot(),
    });
  }, [text, anonymous]);

  useEffect(() => {
    if (!sessionExpired && needsReauth) {
      setNeedsReauth(false);
      setReauthError(null);
    }
  }, [sessionExpired, needsReauth]);

  const handleExpand = (): void => {
    setExpanded(true);
  };

  const handleCollapse = (): void => {
    setExpanded(false);
    setError(null);
  };

  const handleChange = (value: string): void => {
    setText(value);
    pendingStatsRef.current = null;
    if (error) {
      setError(null);
    }
    if (value.length === 0) {
      tracker.reset();
      clearDraft(COMPOSER_DRAFT_ID);
      setDraftStatus('idle');
    } else {
      setDraftStatus('saved');
    }
  };

  const submitPrompt = async (statsOverride?: ComposeStats): Promise<void> => {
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
    setReauthError(null);

    const stats = statsOverride ?? tracker.snapshot();

    try {
      const created = await postPrompt({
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
      clearDraft(COMPOSER_DRAFT_ID);
      setExpanded(false);
      onPosted(created);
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
    await submitPrompt();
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
        await submitPrompt(pendingStatsRef.current ?? undefined);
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
          draftNote={draftNote}
          disabled={submitting || retrying}
          tracker={tracker}
          textareaRef={textareaRef}
        />
        <div className="form-row">
          <label className="checkbox-label" htmlFor="composer-anonymous">
            <input
              id="composer-anonymous"
              type="checkbox"
              checked={anonymous}
              disabled={submitting || retrying}
              onChange={(event) => setAnonymous(event.target.checked)}
            />
            Post anonymously
          </label>
          <button type="submit" className="button-primary" disabled={submitting || retrying}>
            {submitting ? 'Posting…' : 'Post'}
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
    </section>
  );
}
