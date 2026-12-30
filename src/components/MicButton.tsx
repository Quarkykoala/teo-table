/**
 * "Speak" button under a text box: transcribes on-device with TinyASR and hands
 * back the raw text while the person talks, plus how long they have talked.
 * Nothing is uploaded.
 */

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Loader2, Mic, Square } from 'lucide-react';
import { startCapture, type LiveCapture } from '../dictation/capture';
import {
  createTranscriptionSession,
  DictationError,
  dictationErrorMessage,
  getCrashCount,
  getDebugInfo,
  getModelStatus,
  isDictationSupported,
  MAX_RECORDING_MS,
  MODEL_APPROX_MB,
  preloadModel,
  recordDebugError,
  resetDictationCrashes,
  setDebugSampleRate,
  subscribeDebugInfo,
  subscribeModelStatus,
  type TranscriptionSession,
} from '../dictation/dictation';

interface MicButtonProps {
  disabled?: boolean;
  /** The microphone is on: text will follow. */
  onStart: () => void;
  /** All text heard since `onStart`; replaces the previous call's text. */
  onText: (text: string, spokenMs: number) => void;
  /** Dictation is over, whether or not any text arrived. */
  onEnd: () => void;
}

type Phase = 'idle' | 'recording' | 'transcribing';

function formatElapsed(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function micErrorMessage(error: unknown): string {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Microphone access is blocked. Allow it in your browser to speak your answer.';
  }
  if (name === 'NotFoundError') {
    return 'No microphone found.';
  }
  return 'Could not use the microphone. Try again, or type instead.';
}

function isVoiceDebugEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.localStorage.getItem('tt-voice-debug') === '1') return true;
  } catch {
    // Ignore storage errors.
  }
  return new URLSearchParams(window.location.search).has('voicedebug');
}

export function MicButton({ disabled = false, onStart, onText, onEnd }: MicButtonProps) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const model = useSyncExternalStore(subscribeModelStatus, getModelStatus, getModelStatus);
  const debug = useSyncExternalStore(subscribeDebugInfo, getDebugInfo, getDebugInfo);

  const captureRef = useRef<LiveCapture | null>(null);
  const sessionRef = useRef<TranscriptionSession | null>(null);
  const startedAtRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const startingRef = useRef(false);
  const stoppingRef = useRef(false);
  const unmountedRef = useRef(false);
  const handlersRef = useRef({ onStart, onText, onEnd });
  handlersRef.current = { onStart, onText, onEnd };

  const clearTimer = (): void => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  // Never leave the mic or transcription session running if the box disappears mid-recording.
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      clearTimer();
      if (captureRef.current) {
        void captureRef.current.stop();
        captureRef.current = null;
      }
      sessionRef.current?.cancel();
      sessionRef.current = null;
    };
  }, []);

  if (!isDictationSupported()) {
    return null;
  }

  const startElapsedTimer = (): void => {
    startedAtRef.current = Date.now();
    setElapsed(0);
    setPhase('recording');
    handlersRef.current.onStart();
    timerRef.current = window.setInterval(() => {
      const ms = Date.now() - startedAtRef.current;
      setElapsed(ms);
      if (ms >= MAX_RECORDING_MS) {
        void stop();
      }
    }, 250);
  };

  const spokenSoFar = (): number => Math.min(MAX_RECORDING_MS, Date.now() - startedAtRef.current);

  const stop = async (): Promise<void> => {
    const capture = captureRef.current;
    const session = sessionRef.current;
    if (stoppingRef.current || !capture || !session) return;

    stoppingRef.current = true;
    captureRef.current = null;
    clearTimer();
    const spokenMs = spokenSoFar();
    setPhase('transcribing');

    try {
      await capture.stop();
      const text = await session.finish();
      if (unmountedRef.current) return;
      if (text) {
        handlersRef.current.onText(text, spokenMs);
      } else {
        setError('Didn’t catch anything. Try again a little closer to the mic.');
      }
    } catch (err) {
      if (unmountedRef.current) return;
      recordDebugError(err);
      setError(dictationErrorMessage(err, getCrashCount()));
    } finally {
      sessionRef.current = null;
      stoppingRef.current = false;
      if (!unmountedRef.current) {
        setPhase('idle');
        handlersRef.current.onEnd();
      }
    }
  };

  const start = async (): Promise<void> => {
    if (startingRef.current || phase !== 'idle') return;
    startingRef.current = true;
    setError(null);

    try {
      let session: TranscriptionSession;
      try {
        session = createTranscriptionSession({
          onPartial: (text) => {
            // After stop, only the final text counts.
            if (captureRef.current) handlersRef.current.onText(text, spokenSoFar());
          },
          onError: () => void stop(), // finish() then reports what went wrong
        });
      } catch (err) {
        recordDebugError(err);
        setError(dictationErrorMessage(err, getCrashCount()));
        return;
      }

      preloadModel(); // download the model while the person talks

      let capture: LiveCapture;
      try {
        // No await before this: Safari only starts audio from inside the click.
        capture = await startCapture((samples16k) => session.push(samples16k));
      } catch (err) {
        session.cancel();
        if (unmountedRef.current) return;
        if (err instanceof DictationError) {
          recordDebugError(err);
          setError(dictationErrorMessage(err, getCrashCount()));
        } else {
          setError(micErrorMessage(err));
        }
        return;
      }

      if (unmountedRef.current) {
        await capture.stop();
        session.cancel();
        return;
      }

      setDebugSampleRate(capture.sampleRate);
      captureRef.current = capture;
      sessionRef.current = session;
      startElapsedTimer();
    } finally {
      startingRef.current = false;
    }
  };

  const handleResetAndRetry = (): void => {
    resetDictationCrashes();
    setError(null);
    void start();
  };

  const downloading = model.state === 'downloading';
  let label: string;
  if (phase === 'recording') {
    label = `Done · ${formatElapsed(elapsed)}`;
  } else if (phase === 'transcribing') {
    label = downloading ? `Getting voice model… ${model.percent}%` : 'Finishing…';
  } else {
    label = 'Speak';
  }

  let debugLine: string | null = null;
  if (isVoiceDebugEnabled()) {
    debugLine = [
      `model=${debug.disabled ? 'off' : 'tinyasr'}`,
      `threads=${debug.threads}`,
      `isolated=${debug.isolated}`,
      `rate=${debug.sampleRate ?? '-'}`,
      `load=${debug.loadSeconds !== null ? `${debug.loadSeconds.toFixed(2)}s` : '-'}`,
      `proc=${debug.lastProcessSeconds !== null ? `${debug.lastProcessSeconds.toFixed(2)}s` : '-'}`,
      `audio=${debug.lastAudioSeconds !== null ? `${debug.lastAudioSeconds.toFixed(2)}s` : '-'}`,
      `err=${debug.lastErrorKind ?? 'none'}`,
    ].join(' · ');
  }

  return (
    <span className="mic-wrap">
      <button
        type="button"
        className={`mic-button${phase === 'recording' ? ' is-recording' : ''}`}
        onClick={() => (phase === 'recording' ? void stop() : void start())}
        disabled={disabled || phase === 'transcribing'}
        aria-pressed={phase === 'recording'}
        aria-label={phase === 'recording' ? 'Stop dictating' : 'Speak instead of typing'}
      >
        {phase === 'recording' ? (
          <Square className="mic-icon" aria-hidden="true" />
        ) : phase === 'transcribing' ? (
          <Loader2 className="mic-icon mic-spin" aria-hidden="true" />
        ) : (
          <Mic className="mic-icon" aria-hidden="true" />
        )}
        <span aria-live="polite">{label}</span>
      </button>
      {phase === 'recording' && downloading ? (
        <span className="mic-hint">
          {`Downloading voice model (${model.percent}% of ~${model.approxMb ?? MODEL_APPROX_MB} MB), one time only`}
        </span>
      ) : null}
      {debugLine ? <span className="mic-hint">{debugLine}</span> : null}
      {error ? (
        <span className="mic-error" role="alert">
          {error}
        </span>
      ) : null}
      {error && getCrashCount() >= 2 ? (
        <button
          type="button"
          className="mic-reset"
          onClick={handleResetAndRetry}
          disabled={disabled || phase !== 'idle'}
        >
          Reset and try again
        </button>
      ) : null}
    </span>
  );
}
