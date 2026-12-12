/** #/me — your own prompts and answers, which you can delete. */

import { useEffect, useState } from 'react';
import { deleteMyAnswer, deleteMyPrompt, errorMessage, getMyPosts } from '../api';
import type { MePosts, WallUser } from '../types';
import { answerCountLabel } from '../utils/labels';
import { formatCraft, formatFullTime, formatRelativeTime } from '../utils/time';
import { InvitesPanel } from './InvitesPanel';
import { NamePrompt } from './NamePrompt';
import { PasskeysPanel } from './PasskeysPanel';

type Status = 'loading' | 'ready' | 'error';

type DeleteTarget = { kind: 'prompt' | 'answer'; id: number };

interface DeleteControlProps {
  kind: 'prompt' | 'answer';
  id: number;
  /** Only for prompts: how many answers go with it. */
  answerCount?: number;
  confirming: boolean;
  busy: boolean;
  disabled: boolean;
  onAsk: () => void;
  onCancel: () => void;
  onConfirm: () => void;
}

function confirmText(kind: 'prompt' | 'answer', answerCount: number): string {
  if (kind === 'answer') {
    return 'Delete this answer? This can\u2019t be undone.';
  }
  if (answerCount === 0) {
    return 'Delete this prompt? This can\u2019t be undone.';
  }
  const answers = answerCount === 1 ? 'its 1 answer' : `all ${answerCount} answers`;
  return `Delete this prompt and ${answers}, including other people\u2019s? This can\u2019t be undone.`;
}

/** A quiet "Delete" link that turns into an inline confirm row, so one stray tap deletes nothing. */
function DeleteControl({
  kind,
  id,
  answerCount = 0,
  confirming,
  busy,
  disabled,
  onAsk,
  onCancel,
  onConfirm,
}: DeleteControlProps) {
  const promptId = `delete-${kind}-${id}`;
  if (!confirming) {
    return (
      <div className="me-delete-row">
        <button type="button" className="link-button me-delete-trigger" onClick={onAsk} disabled={disabled}>
          Delete
          <span className="visually-hidden"> this {kind}</span>
        </button>
      </div>
    );
  }
  return (
    <div className="me-delete-confirm" role="group" aria-labelledby={promptId}>
      <p id={promptId} className="me-delete-question">
        {confirmText(kind, answerCount)}
      </p>
      <div className="me-delete-actions">
        <button type="button" className="me-delete-button" onClick={onConfirm} disabled={busy} autoFocus>
          {busy ? 'Deleting…' : `Delete ${kind}`}
        </button>
        <button type="button" className="link-button" onClick={onCancel} disabled={busy}>
          Keep it
        </button>
      </div>
    </div>
  );
}

interface MePageProps {
  showNamePrompt: boolean;
  displayName?: string | null;
  signingOut: boolean;
  signOutError: string | null;
  onNameSaved: (user: WallUser) => void;
  onSkipName: () => void;
  onSignOut: () => void;
}

export function MePage({
  showNamePrompt,
  displayName = null,
  signingOut,
  signOutError,
  onNameSaved,
  onSkipName,
  onSignOut,
}: MePageProps) {
  const [posts, setPosts] = useState<MePosts>({ prompts: [], answers: [] });
  const [status, setStatus] = useState<Status>('loading');
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<DeleteTarget | null>(null);
  const [deleting, setDeleting] = useState<DeleteTarget | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteNotice, setDeleteNotice] = useState<string | null>(null);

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

  const isConfirming = (kind: DeleteTarget['kind'], id: number): boolean =>
    confirming?.kind === kind && confirming.id === id;

  const askDelete = (kind: DeleteTarget['kind'], id: number): void => {
    setConfirming({ kind, id });
    setDeleteError(null);
    setDeleteNotice(null);
  };

  const handleDelete = async (target: DeleteTarget): Promise<void> => {
    if (deleting) return;
    setDeleting(target);
    setDeleteError(null);
    try {
      if (target.kind === 'prompt') {
        await deleteMyPrompt(target.id);
        setPosts((prev) => ({
          prompts: prev.prompts.filter((item) => item.id !== target.id),
          // Your own answers under that prompt went with it.
          answers: prev.answers.filter((item) => item.promptId !== target.id),
        }));
        setDeleteNotice('Prompt deleted.');
      } else {
        await deleteMyAnswer(target.id);
        setPosts((prev) => ({
          prompts: prev.prompts.map((item) =>
            item.answers.some((answer) => answer.id === target.id)
              ? {
                  ...item,
                  answers: item.answers.filter((answer) => answer.id !== target.id),
                  answerCount: Math.max(0, item.answerCount - 1),
                }
              : item,
          ),
          answers: prev.answers.filter((item) => item.id !== target.id),
        }));
        setDeleteNotice('Answer deleted.');
      }
      setConfirming(null);
    } catch (err) {
      setDeleteError(errorMessage(err));
    } finally {
      setDeleting(null);
    }
  };

  const deleteProps = (kind: DeleteTarget['kind'], id: number) => ({
    kind,
    id,
    confirming: isConfirming(kind, id),
    busy: deleting?.kind === kind && deleting.id === id,
    disabled: deleting !== null,
    onAsk: () => askDelete(kind, id),
    onCancel: () => setConfirming(null),
    onConfirm: () => void handleDelete({ kind, id }),
  });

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

      <InvitesPanel displayName={displayName} />

      <PasskeysPanel onSignedOut={onSignOut} />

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

      <div className="me-delete-status" role="status">
        {deleteNotice}
      </div>
      {deleteError ? (
        <div className="state-note state-error" role="alert">
          <p>Could not delete that. {deleteError}</p>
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
                <DeleteControl {...deleteProps('prompt', prompt.id)} answerCount={prompt.answerCount} />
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
                <DeleteControl {...deleteProps('answer', answer.id)} />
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
