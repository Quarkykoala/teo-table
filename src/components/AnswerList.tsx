/** Answers under a prompt, oldest first, laid out like comments. */

import type { WallAnswer } from '../types';
import { formatCraft, formatFullTime, formatRelativeTime } from '../utils/time';
import { ReportLink } from './ReportLink';

interface AnswerListProps {
  answers: WallAnswer[];
  /** Readers see answers; only members can report them. */
  signedIn: boolean;
  sessionExpired: boolean;
  onReauth: () => Promise<boolean>;
  /** Called when a report hides an answer (or its prompt), so the wall can refresh. */
  onHidden: () => void;
}

export function AnswerList({
  answers,
  signedIn,
  sessionExpired,
  onReauth,
  onHidden,
}: AnswerListProps) {
  if (answers.length === 0) {
    return null;
  }

  return (
    <ul className="answer-list">
      {answers.map((answer) => (
        <li className="answer" key={answer.id}>
          <div className="answer-head">
            <span className="answer-author">{answer.author || 'Anonymous'}</span>
            <span className="meta">
              {' · '}
              <time dateTime={answer.createdAt} title={formatFullTime(answer.createdAt)}>
                {formatRelativeTime(answer.createdAt)}
              </time>
              {' · '}
              {formatCraft(answer)}
            </span>
          </div>
          <p className="answer-text">{answer.text}</p>
          {signedIn ? (
            <div className="answer-foot">
              <ReportLink
                itemType="answer"
                itemId={answer.id}
                onHidden={onHidden}
                sessionExpired={sessionExpired}
                onReauth={onReauth}
              />
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
