/**
 * "Speak" button under a text box: records the mic, transcribes on-device with a
 * small open-source model, and hands back the raw transcript plus how long the
 * person talked. Nothing is uploaded.
 */

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Loader2, Mic, Square } from 'lucide-react';
import {
  decodeToMono16k,
  getModelStatus,
  isDictationSupported,
  MAX_RECORDING_MS,
  preloadModel,
  subscribeModelStatus,
  transcribe,
} from '../dictation/dictation';

interface MicButtonProps {
  disabled?: boolean;
  onTranscript: (text: string, spokenMs: number) => void;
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

export function MicButton({ disabled = false, onTranscript }: MicButtonProps) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const model = useSyncExternalStore(subscribeModelStatus, getModelStatus, getModelStatus);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const startedAtRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const onTranscriptRef = useRef(onTranscript);
  onTranscriptRef.current = onTranscript;

  const clearTimer = (): void => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  const releaseMic = (): void => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  };

  // Never leave the mic on if the box disappears mid-recording.
  useEffect(
    () => () => {
      clearTimer();
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== 'inactive') {
        recorder.onstop = null;
        recorder.stop();
      }
      releaseMic();
    },
    [],
  );

  if (!isDictationSupported()) {
    return null;
  }

  const stop = (): void => {
    clearTimer();
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop();
    }
  };

  const start = async (): Promise<void> => {
    setError(null);
    preloadModel(); // download the model while the person talks
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      });
    } catch (err) {
      setError(micErrorMessage(err));
      return;
    }

    streamRef.current = stream;
    const chunks: Blob[] = [];
    const recorder = new MediaRecorder(stream);
    recorderRef.current = recorder;

    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    };
    recorder.onstop = async () => {
      const spokenMs = Math.min(MAX_RECORDING_MS, Date.now() - startedAtRef.current);
      releaseMic();
      recorderRef.current = null;
      setPhase('transcribing');
      try {
        const audio = await decodeToMono16k(new Blob(chunks, { type: recorder.mimeType }));
        const text = await transcribe(audio);
        if (text) {
          onTranscriptRef.current(text, spokenMs);
        } else {
          setError('Didn’t catch anything. Try again a little closer to the mic.');
        }
      } catch {
        setError('Could not transcribe that. Try again, or type instead.');
      } finally {
        setPhase('idle');
      }
    };

    startedAtRef.current = Date.now();
    setElapsed(0);
    recorder.start();
    setPhase('recording');
    timerRef.current = window.setInterval(() => {
      const ms = Date.now() - startedAtRef.current;
      setElapsed(ms);
      if (ms >= MAX_RECORDING_MS) stop();
    }, 250);
  };

  const downloading = model.state === 'downloading';
  let label: string;
  if (phase === 'recording') {
    label = `Done · ${formatElapsed(elapsed)}`;
  } else if (phase === 'transcribing') {
    label = downloading ? `Getting voice model… ${model.percent}%` : 'Transcribing…';
  } else {
    label = 'Speak';
  }

  return (
    <span className="mic-wrap">
      <button
        type="button"
        className={`mic-button${phase === 'recording' ? ' is-recording' : ''}`}
        onClick={() => (phase === 'recording' ? stop() : void start())}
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
        <span className="mic-hint">Downloading voice model ({model.percent}%), one time only</span>
      ) : null}
      {error ? (
        <span className="mic-error" role="alert">
          {error}
        </span>
      ) : null}
    </span>
  );
}
