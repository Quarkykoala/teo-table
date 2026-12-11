/**
 * "Speak" button under a text box: transcribes on-device (using the browser's
 * local recogniser on eligible desktops, or live-segmented Moonshine WASM
 * otherwise) and hands back the raw transcript plus how long the person talked.
 * Nothing is uploaded.
 */

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Loader2, Mic, Square } from 'lucide-react';
import { createCaptureContext, startCapture, type LiveCapture } from '../dictation/capture';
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
  setDebugAudioSeconds,
  setDebugSampleRate,
  subscribeDebugInfo,
  subscribeModelStatus,
  type TranscriptionSession,
} from '../dictation/dictation';
import {
  canAttemptLocalSpeechSync,
  isLocalSpeechAvailable,
  startLocalSpeech,
  type LocalSpeechSession,
} from '../dictation/localSpeech';
import { AudioSegmenter } from '../dictation/segmenter';

interface MicButtonProps {
  disabled?: boolean;
  onTranscript: (text: string, spokenMs: number) => void;
}

type Phase = 'idle' | 'recording' | 'transcribing';
type Engine = 'model' | 'browser';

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

export function MicButton({ disabled = false, onTranscript }: MicButtonProps) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [engine, setEngine] = useState<Engine | null>(null);
  const model = useSyncExternalStore(subscribeModelStatus, getModelStatus, getModelStatus);
  const debug = useSyncExternalStore(subscribeDebugInfo, getDebugInfo, getDebugInfo);

  const captureRef = useRef<LiveCapture | null>(null);
  const segmenterRef = useRef<AudioSegmenter | null>(null);
  const sessionRef = useRef<TranscriptionSession | null>(null);
  const localSessionRef = useRef<LocalSpeechSession | null>(null);
  const startedAtRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const startingRef = useRef(false);
  const stoppingRef = useRef(false);
  const unmountedRef = useRef(false);
  const onTranscriptRef = useRef(onTranscript);
  onTranscriptRef.current = onTranscript;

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
      localSessionRef.current?.cancel();
      localSessionRef.current = null;
      if (captureRef.current) {
        void captureRef.current.stop();
        captureRef.current = null;
      }
      segmenterRef.current?.reset();
      segmenterRef.current = null;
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
    timerRef.current = window.setInterval(() => {
      const ms = Date.now() - startedAtRef.current;
      setElapsed(ms);
      if (ms >= MAX_RECORDING_MS) {
        void stop();
      }
    }, 250);
  };

  const stop = async (): Promise<void> => {
    if (stoppingRef.current) return;
    const local = localSessionRef.current;
    const capture = captureRef.current;
    const segmenter = segmenterRef.current;
    const session = sessionRef.current;
    if (!local && !capture) return;

    stoppingRef.current = true;
    localSessionRef.current = null;
    captureRef.current = null;
    segmenterRef.current = null;
    sessionRef.current = null;
    clearTimer();

    const spokenMs = Math.min(MAX_RECORDING_MS, Date.now() - startedAtRef.current);
    setPhase('transcribing');

    if (local) {
      try {
        const text = await local.stop();
        if (unmountedRef.current) return;
        setDebugAudioSeconds(spokenMs / 1000);
        if (text) {
          onTranscriptRef.current(text, spokenMs);
        } else {
          setError('Didn’t catch anything. Try again a little closer to the mic.');
        }
      } catch (err) {
        if (unmountedRef.current) return;
        recordDebugError(err);
        setError(dictationErrorMessage(err, getCrashCount()));
      } finally {
        stoppingRef.current = false;
        if (!unmountedRef.current) {
          setPhase('idle');
        }
      }
      return;
    }

    try {
      if (capture) {
        await capture.stop();
      }
      if (segmenter && session) {
        const finalSegment = segmenter.flush();
        if (finalSegment) {
          session.enqueue(finalSegment);
        }
      }
      const text = session ? await session.finish() : '';
      if (unmountedRef.current) return;
      if (text) {
        onTranscriptRef.current(text, spokenMs);
      } else {
        setError('Didn’t catch anything. Try again a little closer to the mic.');
      }
    } catch (err) {
      if (unmountedRef.current) return;
      recordDebugError(err);
      setError(dictationErrorMessage(err, getCrashCount()));
    } finally {
      stoppingRef.current = false;
      if (!unmountedRef.current) {
        setPhase('idle');
      }
    }
  };

  const start = async (): Promise<void> => {
    if (startingRef.current || phase !== 'idle') return;
    startingRef.current = true;
    setError(null);

    // The local-recogniser check below awaits, so create the audio context first while we are
    // still inside the click (Safari only starts audio from a user gesture).
    let audioContext = canAttemptLocalSpeechSync() ? createCaptureContext() : null;
    const releaseAudioContext = (): void => {
      void audioContext?.close().catch(() => {});
      audioContext = null;
    };

    try {
      if (canAttemptLocalSpeechSync() && (await isLocalSpeechAvailable())) {
        releaseAudioContext();
        if (unmountedRef.current) return;
        setEngine('browser');
        try {
          const local = startLocalSpeech((speechErr) => {
            clearTimer();
            localSessionRef.current = null;
            recordDebugError(speechErr);
            if (!unmountedRef.current) {
              setError(dictationErrorMessage(speechErr, getCrashCount()));
              setPhase('idle');
            }
          });
          localSessionRef.current = local;
          startElapsedTimer();
        } catch (err) {
          recordDebugError(err);
          if (!unmountedRef.current) {
            setError(dictationErrorMessage(err, getCrashCount()));
          }
        }
        return;
      }

      if (unmountedRef.current) {
        releaseAudioContext();
        return;
      }
      setEngine('model');

      let session: TranscriptionSession;
      try {
        session = createTranscriptionSession();
      } catch (err) {
        releaseAudioContext();
        recordDebugError(err);
        setError(dictationErrorMessage(err, getCrashCount()));
        return;
      }

      preloadModel(); // download the model while the person talks
      const segmenter = new AudioSegmenter();

      let capture: LiveCapture;
      try {
        const ownedContext = audioContext ?? undefined;
        audioContext = null; // startCapture owns (and on failure closes) it from here
        capture = await startCapture((samples16k) => {
          for (const segment of segmenter.push(samples16k)) {
            session.enqueue(segment);
          }
        }, ownedContext);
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
      segmenterRef.current = segmenter;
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

  const downloading = engine !== 'browser' && model.state === 'downloading';
  let label: string;
  if (phase === 'recording') {
    label = `Done · ${formatElapsed(elapsed)}`;
  } else if (phase === 'transcribing') {
    label = downloading ? `Getting voice model… ${model.percent}%` : 'Transcribing…';
  } else {
    label = 'Speak';
  }

  let debugLine: string | null = null;
  if (isVoiceDebugEnabled()) {
    const activeEngine: Engine = engine ?? (canAttemptLocalSpeechSync() ? 'browser' : 'model');
    debugLine = [
      `engine=${activeEngine}`,
      `model=${debug.modelId ?? 'none'}`,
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
        aria-label={phase === 'recording' ? 'Stop recording and transcribe' : 'Speak instead of typing'}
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
