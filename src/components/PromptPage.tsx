/** Single-prompt permalink page (/prompts/:id): back link, prompt card, answers, and guest/member actions. */

import { KeyRound } from 'lucide-react';
import { type MouseEvent, useCallback, useEffect, useState } from 'react';
import { ApiError, errorMessage, getPrompt } from '../api';
import type { WallAnswer, WallPrompt, WallUser } from '../types';
import { CodeEntry } from './CodeEntry';
import { PromptCard } from './PromptCard';

const DEFAULT_DOCUMENT_TITLE = 'TwoTable — Written by people. Read by people.';

type LoadStatus = 'loading' | 'ready' | 'not-found' | 'error';

interface PromptPageProps {
  promptId: number | null;
  answerId: number | null;
  me: WallUser | null;
  signedIn: boolean;
  /** Session lapsed mid-visit: keep member UI mounted and offer inline passkey re-auth. */
  sessionExpired?: boolean;
  onReauth?: () => Promise<boolean>;
  signingIn: boolean;
  signInError: string | null;
  onSignIn: () => void;
  onNavigateToJoin: (code: string) => void;
  onBackToWall: () => void;
  onAnswerPosted?: (promptId: number, answer: WallAnswer | null) => void;
}

function withAnswer(prompt: WallPrompt, answer: WallAnswer): WallPrompt {
  const answers = Array.isArray(prompt.answers) ? prompt.answers : [];
  if (answers.some((existing) => existing.id === answer.id)) {
    return prompt;
  }
  const answerCount = typeof prompt.answerCount === 'number' ? prompt.answerCount : answers.length;
  return { ...prompt, answers: [...answers, answer], answerCount: answerCount + 1 };
}

export function PromptPage({
  promptId,
  answerId,
  me,
  signedIn,
  sessionExpired,
  onReauth,
  signingIn,
  signInError,
  onSignIn,
  onNavigateToJoin,
  onBackToWall,
  onAnswerPosted,
}: PromptPageProps) {
  const [prompt, setPrompt] = useState<WallPrompt | null>(null);
  const [status, setStatus] = useState<LoadStatus>(promptId === null ? 'not-found' : 'loading');
  const [error, setError] = useState<string | null>(null);

  const loadPrompt = useCallback(async (id: number, showLoading: boolean): Promise<void> => {
    if (showLoading) {
      setStatus('loading');
    }
    setError(null);

    try {
      const loaded = await getPrompt(id);
      setPrompt(loaded);
      setStatus('ready');
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setPrompt(null);
        setStatus('not-found');
        return;
      }
      setError(errorMessage(err));
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    if (promptId === null) {
      setPrompt(null);
      setStatus('not-found');
      setError(null);
      return;
    }
    void loadPrompt(promptId, true);
  }, [promptId, loadPrompt]);

  useEffect(() => {
    if (status === 'ready' && prompt) {
      document.title = `${prompt.text} — TwoTable`;
    } else if (status === 'not-found') {
      document.title = 'Prompt not found — TwoTable';
    }
    return () => {
      document.title = DEFAULT_DOCUMENT_TITLE;
    };
  }, [status, prompt]);

  const handleBackClick = (event: MouseEvent<HTMLAnchorElement>): void => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    onBackToWall();
  };

  const handleAnswerPosted = (id: number, answer: WallAnswer | null): void => {
    if (answer && typeof answer.id === 'number' && typeof answer.text === 'string') {
      setPrompt((previous) => (previous && previous.id === id ? withAnswer(previous, answer) : previous));
    } else if (promptId !== null) {
      void loadPrompt(promptId, false);
    }
    onAnswerPosted?.(id, answer);
  };

  const handleHidden = (): void => {
    if (promptId !== null) {
      void loadPrompt(promptId, false);
    }
  };

  return (
    <div className="wall-column">
      <div className="prompt-back-row">
        <a className="back-link" href="/" onClick={handleBackClick}>
          ← Back to the wall
        </a>
      </div>

      {status === 'loading' ? (
        <div className="state-note" role="status">
          Loading prompt…
        </div>
      ) : null}

      {status === 'not-found' ? (
        <div className="state-note" role="status">
          <p>This prompt could not be found. It may have been removed or the link may be incorrect.</p>
          <a className="button-secondary" href="/" onClick={handleBackClick}>
            Back to the wall
          </a>
        </div>
      ) : null}

      {status === 'error' ? (
        <div className="state-note state-error" role="alert">
          <p>Could not load this prompt. {error}</p>
          {promptId !== null ? (
            <button
              type="button"
              className="button-secondary"
              onClick={() => void loadPrompt(promptId, true)}
            >
              Try again
            </button>
          ) : null}
        </div>
      ) : null}

      {status === 'ready' && prompt ? (
        <>
          <PromptCard
            prompt={prompt}
            signedIn={signedIn}
            sessionExpired={sessionExpired}
            onReauth={onReauth}
            asHeading
            highlightAnswerId={answerId}
            onAnswerPosted={handleAnswerPosted}
            onHidden={handleHidden}
          />

          {me !== null && !signedIn ? (
            <section className="box prompt-guest-callout" aria-label="Join or sign in to answer">
              <div className="box-body">
                <p className="prompt-guest-copy">Have an invite? Join the table to add your answer.</p>
                <div className="prompt-guest-actions">
                  <button
                    type="button"
                    className="button-primary"
                    onClick={onSignIn}
                    disabled={signingIn}
                  >
                    <KeyRound className="button-icon" aria-hidden="true" />
                    {signingIn ? 'Waiting for your passkey…' : 'Sign in with passkey'}
                  </button>
                  <CodeEntry onNavigate={onNavigateToJoin} />
                </div>
                {signInError ? (
                  <p className="form-error" role="alert">
                    {signInError}
                  </p>
                ) : null}
              </div>
            </section>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
