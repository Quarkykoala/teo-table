/**
 * Guest trial answer panel shown on signed-out prompt cards.
 * Uses HumanTextarea (paste/drop blocked, voice-enabled) and persists drafts in sessionStorage.
 */

import { KeyRound } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { errorMessage, submitTrialAnswer } from '../api';
import { PasskeyCancelled, joinWithTrialToken, passkeysSupported } from '../passkey';
import type { JoinResult, TrialAdmissionMode } from '../types';
import { HumanTextarea } from './HumanTextarea';
import {
  clearTrialDraft,
  getOrCreateDeviceId,
  loadTrialDraft,
  saveTrialDraft,
} from './trialDraftStorage';
import { useComposeStats } from './useComposeStats';

const MIN_ANSWER_LENGTH = 2;
const MAX_ANSWER_LENGTH = 2000;
const MAX_NAME_LENGTH = 40;

type Step = 'compose' | 'claim' | 'queued';

interface TrialAnswerComposerProps {
  promptId: number;
  trialMode: TrialAdmissionMode;
  onJoined: (result: JoinResult) => void;
}

export function TrialAnswerComposer({ promptId, trialMode, onJoined }: TrialAnswerComposerProps) {
  const initialDraft = useRef(loadTrialDraft(promptId));
  const [text, setText] = useState(() => initialDraft.current?.text ?? '');
  const [displayName, setDisplayName] = useState(() => initialDraft.current?.displayName ?? '');
  const [anonymous, setAnonymous] = useState(() => initialDraft.current?.anonymous ?? false);
  const [email, setEmail] = useState(() => initialDraft.current?.email ?? '');
  const [registrationToken, setRegistrationToken] = useState<string | undefined>(
    () => initialDraft.current?.registrationToken,
  );
  const [step, setStep] = useState<Step>('compose');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [queuedMessage, setQueuedMessage] = useState<string | null>(null);

  const tracker = useComposeStats();
  const hydratedRef = useRef(false);
  const webAuthnSupported = passkeysSupported();
  const needsEmailReview = trialMode === 'review' || !webAuthnSupported;

  useEffect(() => {
    if (!hydratedRef.current && initialDraft.current) {
      hydratedRef.current = true;
      tracker.hydrate(initialDraft.current.stats);
    }
  }, [tracker]);

  useEffect(() => {
    if (step === 'queued') {
      return;
    }
    saveTrialDraft({
      promptId,
      text,
      displayName,
      anonymous,
      email,
      stats: tracker.snapshot(),
      registrationToken,
    });
  }, [promptId, text, displayName, anonymous, email, registrationToken, step, tracker]);

  const handleTextChange = (value: string): void => {
    setText(value);
    if (registrationToken) {
      setRegistrationToken(undefined);
    }
    if (error) {
      setError(null);
    }
    if (value.length === 0) {
      tracker.reset();
    }
  };

  const handleContinueToClaim = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const trimmed = text.trim();
    if (trimmed.length < MIN_ANSWER_LENGTH) {
      setError('Write at least 2 characters.');
      return;
    }
    if (trimmed.length > MAX_ANSWER_LENGTH) {
      setError(`Answers can be at most ${MAX_ANSWER_LENGTH} characters.`);
      return;
    }
    setError(null);
    setStep('claim');
  };

  const handleClaimSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();

    const trimmedText = text.trim();
    if (trimmedText.length < MIN_ANSWER_LENGTH) {
      setError('Write at least 2 characters.');
      setStep('compose');
      return;
    }

    const trimmedName = displayName.trim();
    if (trimmedName.length === 0) {
      setError('Type the name people will see.');
      return;
    }
    if (trimmedName.length > MAX_NAME_LENGTH) {
      setError(`Keep your name under ${MAX_NAME_LENGTH} characters.`);
      return;
    }

    const trimmedEmail = email.trim();
    if (needsEmailReview && trimmedEmail.length === 0) {
      setError('Enter your email so we can send your invite link.');
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      // If we already got a registration token for this exact answer (e.g. user cancelled
      // the device passkey prompt and is retrying), reuse it instead of consuming another quota slot.
      if (!needsEmailReview && registrationToken) {
        try {
          const joined = await joinWithTrialToken(registrationToken, trimmedName);
          clearTrialDraft(promptId);
          tracker.reset();
          onJoined(joined);
          return;
        } catch (err) {
          if (err instanceof PasskeyCancelled) {
            return;
          }
          // If the token expired, clear it so the next attempt can request a fresh one.
          setRegistrationToken(undefined);
          setError(errorMessage(err));
          return;
        }
      }

      const stats = tracker.snapshot();
      const response = await submitTrialAnswer({
        promptId,
        text: trimmedText,
        displayName: trimmedName,
        anonymous,
        ...stats,
        email: trimmedEmail.length > 0 ? trimmedEmail : undefined,
        preferReview: !webAuthnSupported,
        deviceId: getOrCreateDeviceId(),
      });

      if (response.mode === 'review') {
        clearTrialDraft(promptId);
        tracker.reset();
        setQueuedMessage(response.message);
        setStep('queued');
        return;
      }

      // Instant passkey handoff: save token in state/sessionStorage in case the visitor cancels.
      setRegistrationToken(response.registrationToken);
      const joined = await joinWithTrialToken(response.registrationToken, trimmedName);
      clearTrialDraft(promptId);
      tracker.reset();
      onJoined(joined);
    } catch (err) {
      if (!(err instanceof PasskeyCancelled)) {
        setError(errorMessage(err));
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (step === 'queued') {
    return (
      <div className="trial-answer-panel" data-purpose="trial-answer-panel">
        <div className="trial-status-card" role="status">
          <p className="trial-status-title">Answer received</p>
          <p className="trial-status-body">
            {queuedMessage ??
              'Your answer is waiting for review. Once approved, we will email your personal join link.'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="trial-answer-panel" data-purpose="trial-answer-panel">
      {step === 'compose' ? (
        <form onSubmit={handleContinueToClaim} noValidate>
          <HumanTextarea
            id={`trial-answer-text-${promptId}`}
            label="Your answer"
            labelHidden
            value={text}
            onChange={handleTextChange}
            maxLength={MAX_ANSWER_LENGTH}
            rows={3}
            placeholder="Write or speak one honest answer to earn your seat…"
            helperText="Typed or spoken by you — pasting is disabled."
            disabled={submitting}
            tracker={tracker}
            action={
              <button type="submit" className="button-primary trial-submit-button" disabled={submitting}>
                Submit answer to join
              </button>
            }
          />
          {error ? (
            <p className="form-error" role="alert">
              {error}
            </p>
          ) : null}
        </form>
      ) : (
        <form className="trial-claim-step" onSubmit={handleClaimSubmit} noValidate>
          <div className="trial-claim-head">
            <span className="trial-claim-title">Claim your seat to publish your answer</span>
            <button
              type="button"
              className="link-button trial-edit-link"
              onClick={() => {
                setError(null);
                setStep('compose');
              }}
              disabled={submitting}
            >
              Edit answer
            </button>
          </div>

          <p className="trial-answer-preview">{text.trim()}</p>

          {!webAuthnSupported ? (
            <div className="form-note trial-fallback-note" role="status">
              This browser cannot create passkeys. Your draft is saved here — enter your email and we
              will send a personal link you can open in Safari, Chrome, Edge, or Firefox.
            </div>
          ) : null}

          <div className="trial-claim-fields">
            <div className="trial-field">
              <label className="field-label" htmlFor={`trial-name-${promptId}`}>
                Your name on the wall
              </label>
              <input
                id={`trial-name-${promptId}`}
                className="wall-input"
                type="text"
                value={displayName}
                maxLength={MAX_NAME_LENGTH}
                autoComplete="nickname"
                placeholder="First name or a nickname"
                disabled={submitting}
                onChange={(event) => {
                  setDisplayName(event.target.value);
                  if (error) setError(null);
                }}
              />
            </div>

            {needsEmailReview ? (
              <div className="trial-field">
                <label className="field-label" htmlFor={`trial-email-${promptId}`}>
                  Your email for your join link
                </label>
                <input
                  id={`trial-email-${promptId}`}
                  className="wall-input"
                  type="email"
                  value={email}
                  autoComplete="email"
                  placeholder="you@example.com"
                  disabled={submitting}
                  onChange={(event) => {
                    setEmail(event.target.value);
                    if (error) setError(null);
                  }}
                />
              </div>
            ) : null}
          </div>

          <p className="field-helper-line">
            {needsEmailReview
              ? 'Your answer stays private until approved, and is published automatically when you redeem your link.'
              : 'No password. Your phone or computer saves a passkey and publishes your answer as soon as you confirm.'}
          </p>

          <div className="form-row">
            <label className="checkbox-label" htmlFor={`trial-anonymous-${promptId}`}>
              <input
                id={`trial-anonymous-${promptId}`}
                type="checkbox"
                checked={anonymous}
                disabled={submitting}
                onChange={(event) => setAnonymous(event.target.checked)}
              />
              Answer anonymously
            </label>
            <button type="submit" className="button-primary" disabled={submitting}>
              {!needsEmailReview ? <KeyRound className="button-icon" aria-hidden="true" /> : null}
              {submitting
                ? needsEmailReview
                  ? 'Sending…'
                  : 'Waiting for your device…'
                : needsEmailReview
                  ? 'Request invite link'
                  : 'Create passkey & publish'}
            </button>
          </div>

          {error ? (
            <p className="form-error" role="alert">
              {error}
            </p>
          ) : null}
        </form>
      )}
    </div>
  );
}
