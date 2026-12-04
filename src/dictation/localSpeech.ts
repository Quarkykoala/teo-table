/**
 * Optional desktop-only on-device browser speech recognition (Web Speech API
 * with `processLocally = true`). Never downloads language packs (`install()` is
 * never called) and falls back to Moonshine on any error.
 */

import { DictationError, type DictationErrorKind } from './errors';
import { isIOSDevice } from './threads';

export const ENGINE_OVERRIDE_KEY = 'tt-dictation-engine';
export const LOCAL_SPEECH_FAILED_KEY = 'tt-local-speech-failed';

interface WebSpeechAlternative {
  readonly transcript: string;
}

interface WebSpeechResult {
  readonly isFinal: boolean;
  readonly length: number;
  readonly [index: number]: WebSpeechAlternative | undefined;
}

interface WebSpeechResultList {
  readonly length: number;
  readonly [index: number]: WebSpeechResult | undefined;
}

interface WebSpeechRecognitionEvent {
  readonly resultIndex?: number;
  readonly results: WebSpeechResultList;
}

interface WebSpeechRecognitionErrorEvent {
  readonly error?: string;
  readonly message?: string;
}

interface WebSpeechRecognition {
  processLocally: boolean;
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: WebSpeechRecognitionEvent) => void) | null;
  onerror: ((event: WebSpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

interface WebSpeechAvailabilityOptions {
  langs: string[];
  processLocally: boolean;
}

interface WebSpeechRecognitionConstructor {
  new (): WebSpeechRecognition;
  prototype?: object;
  available?: (options: WebSpeechAvailabilityOptions) => Promise<string>;
}

type WebSpeechWindow = Window & {
  SpeechRecognition?: WebSpeechRecognitionConstructor;
  webkitSpeechRecognition?: WebSpeechRecognitionConstructor;
};

export interface LocalSpeechEligibilityInput {
  ua: string;
  maxTouchPoints: number;
  engineOverride: string | null;
  availability: string | null;
  sessionDisabled?: boolean;
}

export interface LocalSpeechSession {
  stop: () => Promise<string>;
  cancel: () => void;
}

function safeLocalGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSessionGet(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSessionSet(key: string, value: string): void {
  try {
    window.sessionStorage.setItem(key, value);
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

function getSpeechRecognitionConstructor(): WebSpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as WebSpeechWindow;
  const SR = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  if (typeof SR !== 'function' || typeof SR.available !== 'function') {
    return null;
  }
  if (SR.prototype && 'processLocally' in SR.prototype) {
    return SR;
  }
  try {
    const probe = new SR();
    return 'processLocally' in probe ? SR : null;
  } catch {
    return null;
  }
}

export function isLocalSpeechEligible({
  ua,
  maxTouchPoints,
  engineOverride,
  availability,
  sessionDisabled = false,
}: LocalSpeechEligibilityInput): boolean {
  if (isIOSDevice(ua, maxTouchPoints) || /Android|Mobi/.test(ua)) {
    return false;
  }
  if (engineOverride === 'model' || sessionDisabled) {
    return false;
  }
  return availability === 'available';
}

export function canAttemptLocalSpeechSync(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false;
  }
  const ua = navigator.userAgent ?? '';
  const maxTouchPoints = navigator.maxTouchPoints ?? 0;
  if (isIOSDevice(ua, maxTouchPoints) || /Android|Mobi/.test(ua)) {
    return false;
  }
  if (safeLocalGet(ENGINE_OVERRIDE_KEY) === 'model') {
    return false;
  }
  if (safeSessionGet(LOCAL_SPEECH_FAILED_KEY) !== null) {
    return false;
  }
  return getSpeechRecognitionConstructor() !== null;
}

export async function isLocalSpeechAvailable(): Promise<boolean> {
  if (!canAttemptLocalSpeechSync()) {
    return false;
  }
  const SR = getSpeechRecognitionConstructor();
  if (!SR?.available) {
    return false;
  }
  const lang = navigator.language || 'en-US';
  try {
    const availability = await SR.available({ langs: [lang], processLocally: true });
    return isLocalSpeechEligible({
      ua: navigator.userAgent ?? '',
      maxTouchPoints: navigator.maxTouchPoints ?? 0,
      engineOverride: safeLocalGet(ENGINE_OVERRIDE_KEY),
      availability,
      sessionDisabled: safeSessionGet(LOCAL_SPEECH_FAILED_KEY) !== null,
    });
  } catch {
    return false;
  }
}

function mapSpeechError(code: string | undefined, message: string | undefined): DictationError {
  const kind: DictationErrorKind =
    code === 'language-not-supported' || code === 'service-not-allowed' ? 'unsupported' : 'crash';
  return new DictationError(kind, message || code || 'Local speech recognition failed.');
}

export function startLocalSpeech(onError?: (error: DictationError) => void): LocalSpeechSession {
  const SR = getSpeechRecognitionConstructor();
  if (!SR) {
    throw new DictationError('unsupported', 'On-device speech recognition is not supported.');
  }

  const r = new SR();
  r.processLocally = true;
  r.lang = navigator.language || 'en-US';
  r.continuous = true;
  r.interimResults = false;

  const parts: string[] = [];
  let processedIndex = 0;
  let ended = false;
  let cancelled = false;
  let failure: DictationError | null = null;
  let resolveStop: ((text: string) => void) | null = null;
  let rejectStop: ((error: Error) => void) | null = null;

  const joinedText = (): string => parts.join(' ').replace(/\s+/g, ' ').trim();

  r.onresult = (event: WebSpeechRecognitionEvent) => {
    if (cancelled) return;
    const startIdx = Math.max(processedIndex, event.resultIndex ?? 0);
    for (let i = startIdx; i < event.results.length; i += 1) {
      const result = event.results[i];
      if (result?.isFinal) {
        const transcript = result[0]?.transcript?.trim();
        if (transcript) {
          parts.push(transcript);
        }
        processedIndex = i + 1;
      }
    }
  };

  r.onerror = (event: WebSpeechRecognitionErrorEvent) => {
    if (cancelled) return;
    safeSessionSet(LOCAL_SPEECH_FAILED_KEY, '1');
    const err = mapSpeechError(event.error, event.message);
    failure = err;
    if (rejectStop) {
      const reject = rejectStop;
      resolveStop = null;
      rejectStop = null;
      reject(err);
    } else {
      onError?.(err);
    }
  };

  r.onend = () => {
    ended = true;
    if (cancelled) return;
    if (failure) {
      if (rejectStop) {
        const reject = rejectStop;
        resolveStop = null;
        rejectStop = null;
        reject(failure);
      }
      return;
    }
    if (resolveStop) {
      const resolve = resolveStop;
      resolveStop = null;
      rejectStop = null;
      resolve(joinedText());
    }
  };

  try {
    r.start();
  } catch (error) {
    safeSessionSet(LOCAL_SPEECH_FAILED_KEY, '1');
    throw new DictationError('crash', error instanceof Error ? error.message : String(error));
  }

  return {
    stop: () => {
      if (failure) {
        return Promise.reject(failure);
      }
      if (ended) {
        return Promise.resolve(joinedText());
      }
      return new Promise<string>((resolve, reject) => {
        resolveStop = resolve;
        rejectStop = reject;
        try {
          r.stop();
        } catch (error) {
          resolveStop = null;
          rejectStop = null;
          safeSessionSet(LOCAL_SPEECH_FAILED_KEY, '1');
          reject(new DictationError('crash', error instanceof Error ? error.message : String(error)));
        }
      });
    },
    cancel: () => {
      cancelled = true;
      resolveStop = null;
      rejectStop = null;
      r.onresult = null;
      r.onerror = null;
      r.onend = null;
      try {
        r.abort();
      } catch {
        // Ignore errors on cancel.
      }
    },
  };
}
