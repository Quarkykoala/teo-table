/** One prompt on the wall: author, time, text, report link, answers and the answer box. */

import type { WallAnswer, WallPrompt } from '../types';
import { formatCraft, formatFullTime, formatRelativeTime } from '../utils/time';
import { hasNewerActivity } from '../utils/wallState';
import { AnswerComposer } from './AnswerComposer';
import { AnswerList } from './AnswerList';
import { ListenButton } from './ListenButton';
import { ReportLink } from './ReportLink';

interface PromptCardProps {
  prompt: WallPrompt;
  /** Members can answer and report; readers can read and listen. */
  signedIn: boolean;
  sessionExpired?: boolean;
  onReauth?: () => Promise<boolean>;
  onAnswerPosted: (promptId: number, answer: WallAnswer | null) => void;
  /** Called when a report hides this prompt, so the wall can refresh. */
  onHidden: () => void;
  /** Called when a signed-out reader clicks "Answer this prompt" to jump to the join flow. */
  onRequestJoin?: () => void;
}

const noopReauth = async (): Promise<boolean> => false;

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
  sessionExpired = false,
  onReauth = noopReauth,
  onAnswerPosted,
  onHidden,
  onRequestJoin,
}: PromptCardProps) {
  const answers = Array.isArray(prompt.answers) ? prompt.answers : [];
  const answerCount = typeof prompt.answerCount === 'number' ? prompt.answerCount : answers.length;
  const showLatestActivity = hasNewerActivity(prompt);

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
            {showLatestActivity ? (
              <>
                {' · '}
                <time
                  className="prompt-activity"
                  dateTime={prompt.lastActivityAt}
                  title={formatFullTime(prompt.lastActivityAt)}
                >
                  Latest answer {formatRelativeTime(prompt.lastActivityAt)}
                </time>
              </>
            ) : null}
          </span>
        </div>

        <p className="prompt-text">{prompt.text}</p>

        <div className="prompt-foot">
          <span className="answer-count">{answerCountLabel(answerCount)}</span>
          <span className="prompt-actions">
            <ListenButton prompt={prompt} />
            {!signedIn && onRequestJoin ? (
              <button
                type="button"
                className="link-button prompt-join-trigger"
                onClick={onRequestJoin}
              >
                Answer this prompt
              </button>
            ) : null}
            {signedIn ? (
              <ReportLink
                itemType="prompt"
                itemId={prompt.id}
                onHidden={onHidden}
                sessionExpired={sessionExpired}
                onReauth={onReauth}
              />
            ) : null}
          </span>
        </div>
      </div>

      <AnswerList
        answers={answers}
        signedIn={signedIn}
        sessionExpired={sessionExpired}
        onReauth={onReauth}
        onHidden={onHidden}
      />
      {signedIn ? (
        <AnswerComposer
          promptId={prompt.id}
          onPosted={onAnswerPosted}
          sessionExpired={sessionExpired}
          onReauth={onReauth}
        />
      ) : null}
    </article>
  );
}
