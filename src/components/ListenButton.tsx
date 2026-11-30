/** "Listen" on a prompt card: reads the prompt and its answers aloud with the device's voice. */

import { useEffect, useSyncExternalStore } from 'react';
import { Square, Volume2 } from 'lucide-react';
import type { WallPrompt } from '../types';
import {
  buildPromptScript,
  getSpeakingId,
  isSpeechSupported,
  speak,
  stopSpeaking,
  subscribeSpeaking,
} from '../utils/speech';

interface ListenButtonProps {
  prompt: WallPrompt;
}

export function ListenButton({ prompt }: ListenButtonProps) {
  const speakingId = useSyncExternalStore(subscribeSpeaking, getSpeakingId, () => null);
  const id = `prompt-${prompt.id}`;
  const isSpeaking = speakingId === id;

  // Stop reading if this card leaves the page (route change, report hides it).
  useEffect(
    () => () => {
      if (getSpeakingId() === id) stopSpeaking();
    },
    [id],
  );

  if (!isSpeechSupported()) {
    return null;
  }

  const handleClick = (): void => {
    if (isSpeaking) {
      stopSpeaking();
    } else {
      speak(id, buildPromptScript(prompt));
    }
  };

  return (
    <button
      type="button"
      className={isSpeaking ? 'listen-button is-speaking' : 'listen-button'}
      onClick={handleClick}
      aria-pressed={isSpeaking}
      aria-label={isSpeaking ? 'Stop reading aloud' : 'Listen to this prompt and its answers'}
    >
      {isSpeaking ? (
        <Square className="listen-icon" aria-hidden="true" />
      ) : (
        <Volume2 className="listen-icon" aria-hidden="true" />
      )}
      <span>{isSpeaking ? 'Stop' : 'Listen'}</span>
    </button>
  );
}
