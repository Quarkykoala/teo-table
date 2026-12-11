/**
 * Read-aloud for the wall, using the browser's built-in speech synthesis.
 * It only voices words people wrote; nothing is generated, and nothing leaves
 * the device. One thing speaks at a time across the whole page.
 */

import type { WallPrompt } from '../types';

export interface SpeechSegment {
  /** Spoken text. */
  text: string;
}

/** What a prompt card reads: the prompt, then each answer with who wrote it. */
export function buildPromptScript(prompt: Pick<WallPrompt, 'author' | 'text' | 'answers'>): SpeechSegment[] {
  const author = prompt.author?.trim() || 'Anonymous';
  const segments: SpeechSegment[] = [{ text: `${author} asks: ${prompt.text.trim()}` }];
  const answers = Array.isArray(prompt.answers) ? prompt.answers : [];

  if (answers.length === 0) {
    segments.push({ text: 'No answers yet.' });
    return segments;
  }

  answers.forEach((answer) => {
    const name = answer.author?.trim() || 'Anonymous';
    segments.push({ text: `${name} answered: ${answer.text.trim()}` });
  });
  return segments;
}

export function isSpeechSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
}

/* ---- page-wide "who is speaking" store (for useSyncExternalStore) -------- */

let speakingId: string | null = null;
let playbackSession = 0;
const activeUtterances = new Set<SpeechSynthesisUtterance>();
let unloadListenersAttached = false;
const listeners = new Set<() => void>();

function handlePageUnload(): void {
  stopSpeaking();
}

function attachUnloadListeners(): void {
  if (unloadListenersAttached || typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return;
  }
  window.addEventListener('pagehide', handlePageUnload);
  window.addEventListener('beforeunload', handlePageUnload);
  unloadListenersAttached = true;
}

function removeUnloadListeners(): void {
  if (!unloadListenersAttached || typeof window === 'undefined' || typeof window.removeEventListener !== 'function') {
    return;
  }
  window.removeEventListener('pagehide', handlePageUnload);
  window.removeEventListener('beforeunload', handlePageUnload);
  unloadListenersAttached = false;
}

function setSpeakingId(next: string | null): void {
  if (speakingId === next) return;
  speakingId = next;
  listeners.forEach((listener) => listener());
}

export function subscribeSpeaking(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getSpeakingId(): string | null {
  return speakingId;
}

/** Number of utterances currently retained for the active playback session. */
export function getActiveUtteranceCount(): number {
  return activeUtterances.size;
}

/** Stops whatever is being read. */
export function stopSpeaking(): void {
  playbackSession += 1;
  activeUtterances.clear();
  removeUnloadListeners();
  if (isSpeechSupported()) {
    window.speechSynthesis.cancel();
  }
  setSpeakingId(null);
}

/** Reads the segments aloud under `id`, replacing anything already playing. */
export function speak(id: string, segments: SpeechSegment[]): void {
  if (!isSpeechSupported() || segments.length === 0) return;

  const token = ++playbackSession;
  activeUtterances.clear();

  const synth = window.speechSynthesis;
  synth.cancel();
  attachUnloadListeners();
  setSpeakingId(id);

  const utterances = segments.map((segment, index) => {
    const utterance = new SpeechSynthesisUtterance(segment.text);
    utterance.rate = 0.95;
    activeUtterances.add(utterance);

    utterance.onend = () => {
      if (token !== playbackSession) return;
      activeUtterances.delete(utterance);
      if (index === segments.length - 1 || activeUtterances.size === 0) {
        activeUtterances.clear();
        removeUnloadListeners();
        setSpeakingId(null);
      }
    };

    utterance.onerror = () => {
      if (token !== playbackSession) return;
      stopSpeaking();
    };

    return utterance;
  });

  for (const utterance of utterances) {
    if (token !== playbackSession) break;
    synth.speak(utterance);
  }
}
