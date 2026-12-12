/** Answers under a prompt, oldest first, laid out like comments. */

import { useEffect, useRef, useState } from 'react';
import type { WallAnswer } from '../types';
import { formatCraft, formatFullTime, formatRelativeTime } from '../utils/time';
import { ReportLink } from './ReportLink';
import { answerPermalink, copyText } from './ShareButton';

interface AnswerListProps {
  promptId: number;
  answers: WallAnswer[];
  /** Readers see answers and can copy links; only members can report them. */
  signedIn: boolean;
  /** Optional answer ID targeted via #answer-:answerId to highlight and scroll into view. */
  highlightAnswerId?: number | null;
  sessionExpired: boolean;
  onReauth: () => Promise<boolean>;
  /** Called when a report hides an answer (or its prompt), so the wall can refresh. */
  onHidden: () => void;
}

function AnswerCopyLink({ promptId, answerId }: { promptId: number; answerId: number }) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    },
    [],
  );

  const handleCopy = async (): Promise<void> => {
    const ok = await copyText(answerPermalink(promptId, answerId));
    if (ok) {
      setCopied(true);
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => {
        setCopied(false);
        timerRef.current = null;
      }, 2000);
    }
  };

  return (
    <button
      type="button"
      className="answer-copy-link"
      onClick={() => void handleCopy()}
      aria-label={copied ? 'Answer link copied' : 'Copy link to this answer'}
    >
      {copied ? 'Copied' : 'Copy link'}
    </button>
  );
}

export function AnswerList({
  promptId,
  answers,
  signedIn,
  highlightAnswerId,
  sessionExpired,
  onReauth,
  onHidden,
}: AnswerListProps) {
  useEffect(() => {
    if (typeof highlightAnswerId !== 'number') {
      return;
    }
    const target = document.getElementById(`answer-${highlightAnswerId}`);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [highlightAnswerId, answers.length]);

  if (answers.length === 0) {
    return null;
  }

  return (
    <ul className="answer-list">
      {answers.map((answer) => {
        const isHighlighted = highlightAnswerId === answer.id;
        return (
          <li
            className={isHighlighted ? 'answer is-highlighted' : 'answer'}
            id={`answer-${answer.id}`}
            key={answer.id}
          >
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
            <div className="answer-foot">
              <AnswerCopyLink promptId={promptId} answerId={answer.id} />
              {signedIn ? (
                <ReportLink
                  itemType="answer"
                  itemId={answer.id}
                  onHidden={onHidden}
                  sessionExpired={sessionExpired}
                  onReauth={onReauth}
                />
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
