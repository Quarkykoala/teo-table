/** #/me — your own prompts and answers, read-only. */

import { useEffect, useState } from 'react';
import { errorMessage, getMyPosts } from '../api';
import type { MePosts, WallUser } from '../types';
import { answerCountLabel } from '../utils/labels';
import { formatCraft, formatFullTime, formatRelativeTime } from '../utils/time';
import { InvitesPanel } from './InvitesPanel';
import { NamePrompt } from './NamePrompt';

type Status = 'loading' | 'ready' | 'error';

interface MePageProps {
  showNamePrompt: boolean;
  signingOut: boolean;
  signOutError: string | null;
  onNameSaved: (user: WallUser) => void;
  onSkipName: () => void;
  onSignOut: () => void;
}

export function MePage({
  showNamePrompt,
  signingOut,
  signOutError,
  onNameSaved,
  onSkipName,
  onSignOut,
}: MePageProps) {
  const [posts, setPosts] = useState<MePosts>({ prompts: [], answers: [] });
  const [status, setStatus] = useState<Status>('loading');
  const [error, setError] = useState<string | null>(null);

  const load = async (): Promise<void> => {
    setStatus('loading');
    setError(null);

    try {
      const result = await getMyPosts();
      setPosts(result);
      setStatus('ready');
    } catch (err) {
      setError(errorMessage(err));
      setStatus('error');
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const isEmpty = posts.prompts.length === 0 && posts.answers.length === 0;

  return (
    <div className="wall-column">
      {showNamePrompt ? (
        <NamePrompt onSaved={onNameSaved} onSkip={onSkipName} />
      ) : null}
      <h1 className="page-title">My posts</h1>
      <p className="page-subtitle">
        Everything you have written on the wall, including anonymous posts. Only you can see this page.
      </p>

      <InvitesPanel />

      {status === 'loading' ? (
        <div className="state-note" role="status">
          Loading your posts…
        </div>
      ) : null}

      {status === 'error' ? (
        <div className="state-note state-error" role="alert">
          <p>Could not load your posts. {error}</p>
          <button type="button" className="button-secondary" onClick={() => void load()}>
            Try again
          </button>
        </div>
      ) : null}

      {status === 'ready' && isEmpty ? (
        <div className="state-note">
          You haven&rsquo;t written anything yet. <a href="#/">Go to the wall</a> and ask something.
        </div>
      ) : null}

      {status === 'ready' && posts.prompts.length > 0 ? (
        <>
          <h2 className="section-head">Your prompts</h2>
          {posts.prompts.map((prompt) => (
            <article className="box me-item" key={`prompt-${prompt.id}`}>
              <div className="box-body">
                <div className="me-item-head">
                  <span className="meta">
                    <time dateTime={prompt.createdAt} title={formatFullTime(prompt.createdAt)}>
                      {formatRelativeTime(prompt.createdAt)}
                    </time>
                  </span>
                  <span className="meta"> · {formatCraft(prompt)}</span>
                  {prompt.anonymous ? (
                    <span className="anon-note"> (posted anonymously)</span>
                  ) : null}
                </div>
                <p className="prompt-text">{prompt.text}</p>
                <p className="meta me-count">{answerCountLabel(prompt.answerCount)}</p>
              </div>
            </article>
          ))}
        </>
      ) : null}

      {status === 'ready' && posts.answers.length > 0 ? (
        <>
          <h2 className="section-head">Your answers</h2>
          {posts.answers.map((answer) => (
            <article className="box me-item" key={`answer-${answer.id}`}>
              <div className="box-body">
                <div className="me-item-head">
                  <span className="meta">
                    <time dateTime={answer.createdAt} title={formatFullTime(answer.createdAt)}>
                      {formatRelativeTime(answer.createdAt)}
                    </time>
                  </span>
                  <span className="meta"> · {formatCraft(answer)}</span>
                  {answer.anonymous ? (
                    <span className="anon-note"> (posted anonymously)</span>
                  ) : null}
                </div>
                <p className="answer-text">{answer.text}</p>
                <p className="me-prompt-ref">Answer to: {answer.promptText}</p>
              </div>
            </article>
          ))}
        </>
      ) : null}
      <div className="signout-row">
        <button
          type="button"
          className="link-button"
          onClick={onSignOut}
          disabled={signingOut}
        >
          {signingOut ? 'Signing out…' : 'Sign out on this device'}
        </button>
      </div>

      {signOutError ? (
        <div className="state-note state-error" role="alert">
          <p>Could not sign out. {signOutError}</p>
          <button
            type="button"
            className="button-secondary"
            onClick={onSignOut}
            disabled={signingOut}
          >
            Try again
          </button>
        </div>
      ) : null}
    </div>
  );
}
