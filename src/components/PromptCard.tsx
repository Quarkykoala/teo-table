/** One prompt on the wall: author, time, text, report link, answers and the answer box. */

import { useState } from 'react';
import type { JoinResult, TrialAdmissionMode, WallAnswer, WallPrompt } from '../types';
import { formatCraft, formatFullTime, formatRelativeTime } from '../utils/time';
import { AnswerComposer } from './AnswerComposer';
import { AnswerList } from './AnswerList';
import { ListenButton } from './ListenButton';
import { ReportLink } from './ReportLink';
import { TrialAnswerComposer } from './TrialAnswerComposer';
import { getSavedDraftPromptId } from './trialDraftStorage';

interface PromptCardProps {
  prompt: WallPrompt;
  /** Members can answer and report; readers can read, listen, and submit a trial answer to join. */
  signedIn: boolean;
  /** Expand the guest trial composer by default (e.g. on the first prompt card). */
  defaultTrialOpen?: boolean;
  trialMode?: TrialAdmissionMode;
  onAnswerPosted: (promptId: number, answer: WallAnswer | null) => void;
  onTrialJoined?: (result: JoinResult) => void;
  /** Called when a report hides this prompt, so the wall can refresh. */
  onHidden: () => void;
}

export function answerCountLabel(count: number): string {
  const safeCount = typeof count === 'number' && count > 0 ? Math.floor(count) : 0;
  if (safeCount === 0) {
    return 'No answers yet';
  }
  if (safeCount === 1) {
    return '1 answer';
  }
  return `${safeCount} answers`;
}

export function PromptCard({
  prompt,
  signedIn,
  defaultTrialOpen = false,
  trialMode = 'instant',
  onAnswerPosted,
  onTrialJoined,
  onHidden,
}: PromptCardProps) {
  const answers = Array.isArray(prompt.answers) ? prompt.answers : [];
  const answerCount = typeof prompt.answerCount === 'number' ? prompt.answerCount : answers.length;
  const [trialOpen, setTrialOpen] = useState<boolean>(
    () => defaultTrialOpen || getSavedDraftPromptId() === prompt.id,
  );

  return (
    <article className="prompt-card">
      <div className="prompt-body">
        <div className="prompt-head">
          <span className="author-name">{prompt.author || 'Anonymous'}</span>
          <span className="meta">
            {' · '}
            <time dateTime={prompt.createdAt} title={formatFullTime(prompt.createdAt)}>
              {formatRelativeTime(prompt.createdAt)}
            </time>
            {' · '}
            {formatCraft(prompt)}
          </span>
        </div>

        <p className="prompt-text">{prompt.text}</p>

        <div className="prompt-foot">
          <span className="answer-count">{answerCountLabel(answerCount)}</span>
          <span className="prompt-actions">
            {!signedIn && !trialOpen ? (
              <button
                type="button"
                className="trial-toggle-button"
                onClick={() => setTrialOpen(true)}
                aria-expanded={trialOpen}
              >
                Answer to join
              </button>
            ) : null}
            <ListenButton prompt={prompt} />
            {signedIn ? <ReportLink itemType="prompt" itemId={prompt.id} onHidden={onHidden} /> : null}
          </span>
        </div>
      </div>

      <AnswerList answers={answers} signedIn={signedIn} onHidden={onHidden} />
      {signedIn ? <AnswerComposer promptId={prompt.id} onPosted={onAnswerPosted} /> : null}
      {!signedIn && trialOpen && onTrialJoined ? (
        <TrialAnswerComposer
          promptId={prompt.id}
          trialMode={trialMode}
          onJoined={onTrialJoined}
        />
      ) : null}
    </article>
  );
}
