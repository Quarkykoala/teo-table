/** One new question a day. The answer adds to the map instead of replacing it (spec 009). */

import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { errorMessage, growLoveMap, isUnauthorizedError } from '../api';
import { GROW_QUESTIONS } from '../lovemap/questions';
import type { GrowResult, LoveMapView } from '../types';
import { QuestionField } from './MapQuestions';
import type { ComposeStats } from './useComposeStats';

interface GrowMapProps {
  growth: LoveMapView['growth'];
  /** The next question has just opened. */
  onDue: () => void;
  onGrown: (result: GrowResult) => void;
}

const whenOpens = (at: number): string => {
  const day = new Date(at).toDateString() === new Date().toDateString() ? 'today' : 'tomorrow';
  return `${day} at ${new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
};

export function GrowMap({ growth, onDue, onGrown }: GrowMapProps) {
  const [selection, setSelection] = useState<{ id: string; refreshAt: number } | null>(null);
  const [text, setText] = useState('');
  const statsRef = useRef<ComposeStats | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { opensAt, full, questions, refreshAt } = growth;
  // A new day can change the suggestion, never the question someone is answering.
  const id = selection && (text || selection.refreshAt === refreshAt) ? selection.id : questions[0];
  const question = GROW_QUESTIONS.find((entry) => entry.id === id) ?? GROW_QUESTIONS[0];

  const dueRef = useRef(onDue);
  dueRef.current = onDue;
  const dueAt = full || text || busy ? null : opensAt ?? refreshAt;
  useEffect(() => {
    if (dueAt == null) return;
    const timer = window.setTimeout(() => dueRef.current(), Math.max(1000, dueAt - Date.now() + 500));
    return () => window.clearTimeout(timer);
  }, [dueAt]);

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (busy || !statsRef.current) return;
    setBusy(true);
    setError(null);
    try {
      onGrown(await growLoveMap({ question: question.id, text: text.trim(), ...statsRef.current }));
    } catch (err) {
      setError(isUnauthorizedError(err) ? 'Your session expired. Sign in again to add this.' : errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <section className="box" aria-labelledby="map-grow-heading">
      <h2 className="box-head" id="map-grow-heading">
        Grow your map
      </h2>
      <div className="box-body">
        {full ? (
          <p className="help-text">Your map is full. Take something off it to make room for something new.</p>
        ) : opensAt !== null ? (
          <p className="help-text">You get one new question a day. Your next one opens {whenOpens(opensAt)}.</p>
        ) : (
          <form onSubmit={(event) => void submit(event)} noValidate>
            <fieldset disabled={busy} className="map-grow-fields">
              <QuestionField
                key={question.id}
                question={question}
                meta="Today’s question. Your answer adds to your map."
                initialText=""
                initialStats={null}
                onChange={(value, stats) => {
                  statsRef.current = stats;
                  setSelection({ id: question.id, refreshAt });
                  setText(value);
                  if (error) setError(null);
                }}
              />
              {error ? (
                <p className="form-error" role="alert">
                  {error}
                </p>
              ) : null}
              <div className="form-row map-question-actions">
                <button
                  type="button"
                  className="link-button"
                  onClick={() => {
                    statsRef.current = null;
                    setText('');
                    setError(null);
                    setSelection({ id: questions[(questions.indexOf(id) + 1) % questions.length], refreshAt });
                  }}
                >
                  Ask me something else
                </button>
                <button type="submit" className="button-primary" disabled={busy || text.trim().length < 2}>
                  {busy ? 'Adding…' : 'Add to my map'}
                </button>
              </div>
            </fieldset>
          </form>
        )}
        {full ? null : (
          <p className="help-text">
            Questions and answers you post on the wall under your name join your map too. Anonymous posts, tables and chats
            never do.
          </p>
        )}
      </div>
    </section>
  );
}
