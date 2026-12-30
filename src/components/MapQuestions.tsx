/** Asks the map questions one at a time and draws the map as the answers come in (spec 009). */

import { useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { errorMessage, isUnauthorizedError } from '../api';
import { extractNodes, MIN_NODES } from '../lovemap/nodeExtractor';
import { CORE_QUESTIONS, MAP_ANSWER_MAX_LENGTH, MAP_QUESTIONS, MIN_MAP_NODES } from '../lovemap/questions';
import type { LoveNode } from '../lovemap/types';
import type { MapAnswerInput } from '../types';
import { HumanTextarea } from './HumanTextarea';
import { Constellation, type Star } from './MapDrawing';
import { useComposeStats, type ComposeStats } from './useComposeStats';

interface QuestionProps {
  index: number;
  total: number;
  initialText: string;
  initialStats: ComposeStats | null;
  onChange: (text: string, stats: ComposeStats) => void;
}

/** Remounted per question, so each answer keeps its own typing and speaking counts. */
function QuestionField({ index, total, initialText, initialStats, onChange }: QuestionProps) {
  const [text, setText] = useState(initialText);
  const tracker = useComposeStats(initialStats);
  const question = MAP_QUESTIONS[index];
  return (
    <>
      <p className="meta">
        Question {index + 1} of {total}
      </p>
      <h2 className="map-question" id="map-question">
        {question.text}
      </h2>
      <HumanTextarea
        id={`map-answer-${question.id}`}
        label={question.text}
        labelHidden
        value={text}
        onChange={(value) => {
          setText(value);
          onChange(value, tracker.snapshot());
        }}
        maxLength={MAP_ANSWER_MAX_LENGTH}
        rows={4}
        placeholder="Press Speak and talk for 20 seconds or so, or type"
        tracker={tracker}
      />
    </>
  );
}

const toStars = (nodes: readonly LoveNode[]): Star[] =>
  nodes.map(({ id, quote, category }) => ({ id, quote, category, rarity: 1 }));

interface MapQuestionsProps {
  submitLabel: string;
  busyLabel: string;
  onSubmit: (answers: MapAnswerInput[]) => Promise<void>;
  onCancel?: () => void;
}

export function MapQuestions({ submitLabel, busyLabel, onSubmit, onCancel }: MapQuestionsProps) {
  const [step, setStep] = useState(0);
  const [texts, setTexts] = useState<string[]>([]);
  const statsRef = useRef<Array<ComposeStats | undefined>>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const nodes = useMemo(
    () => extractNodes(texts.map((text, i) => ({ text: text ?? '', defaultCategory: MAP_QUESTIONS[i].category }))),
    [texts],
  );
  // The extra questions appear only while the map is short, and stay once someone has reached them.
  const total = step >= CORE_QUESTIONS || (step === CORE_QUESTIONS - 1 && nodes.length < MIN_NODES) ? MAP_QUESTIONS.length : CORE_QUESTIONS;
  const answered = (texts[step] ?? '').trim().length >= 2;
  const canFinish = step >= CORE_QUESTIONS - 1 && nodes.length >= MIN_MAP_NODES;
  const hasNext = step < total - 1;

  const move = (to: number): void => {
    setError(null);
    setStep(to);
    requestAnimationFrame(() => document.getElementById(`map-answer-${MAP_QUESTIONS[to].id}`)?.focus());
  };

  const finish = async (): Promise<void> => {
    if (busy) return;
    if (nodes.length < MIN_MAP_NODES) {
      setError('That isn’t quite enough to draw a map. Say a little more about the things you love, and why.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSubmit(
        MAP_QUESTIONS.flatMap((question, i) => {
          const text = (texts[i] ?? '').trim();
          const stats = statsRef.current[i];
          return text.length >= 2 && stats ? [{ question: question.id, text, ...stats }] : [];
        }),
      );
    } catch (err) {
      setError(isUnauthorizedError(err) ? 'Your session expired. Sign in again to save your map.' : errorMessage(err));
      setBusy(false);
    }
  };

  const handleSubmit = (event: FormEvent): void => {
    event.preventDefault();
    if (hasNext && !(canFinish && step >= CORE_QUESTIONS)) move(step + 1);
    else void finish();
  };

  return (
    <form className="map-questions" onSubmit={handleSubmit} noValidate>
      <fieldset disabled={busy}>
        <QuestionField
          key={step}
          index={step}
          total={total}
          initialText={texts[step] ?? ''}
          initialStats={statsRef.current[step] ?? null}
          onChange={(text, stats) => {
            statsRef.current[step] = stats;
            setTexts((previous) => {
              const next = [...previous];
              for (let i = 0; i < step; i += 1) next[i] ??= '';
              next[step] = text;
              return next;
            });
            if (error) setError(null);
          }}
        />
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="form-row map-question-actions">
          {step > 0 ? (
            <button type="button" className="link-button" onClick={() => move(step - 1)}>
              Back
            </button>
          ) : onCancel ? (
            <button type="button" className="link-button" onClick={onCancel}>
              Cancel
            </button>
          ) : (
            <span />
          )}
          <div className="map-question-forward">
            {canFinish && hasNext ? (
              <button type="button" className={step >= CORE_QUESTIONS ? 'button-secondary' : 'link-button'} onClick={() => (step >= CORE_QUESTIONS ? move(step + 1) : void finish())}>
                {step >= CORE_QUESTIONS ? 'One more' : 'That’s enough'}
              </button>
            ) : null}
            <button type="submit" className="button-primary" disabled={busy || !answered}>
              {busy ? busyLabel : hasNext && !(canFinish && step >= CORE_QUESTIONS) ? 'Next' : submitLabel}
            </button>
          </div>
        </div>
      </fieldset>
      <div className="map-preview">
        {nodes.length > 0 ? (
          <>
            <p className="meta" role="status">
              {nodes.length === 1 ? '1 thing' : `${nodes.length} things`} on your map so far
            </p>
            <Constellation stars={toStars(nodes)} title="Your map so far" />
          </>
        ) : (
          <p className="help-text">Your map appears here, in your own words, as you answer.</p>
        )}
      </div>
    </form>
  );
}
