/** One-tap Share control for a prompt card: uses Web Share API when available, else copies permalink. */

import { Check, Share2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { WallPrompt } from '../types';

export function promptPermalink(promptId: number): string {
  return `${window.location.origin}/prompts/${promptId}`;
}

export function answerPermalink(promptId: number, answerId: number): string {
  return `${window.location.origin}/prompts/${promptId}#answer-${answerId}`;
}

/** Copies text to the clipboard, falling back to a temporary textarea when navigator.clipboard is unavailable. */
export async function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy copy path.
    }
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

interface ShareButtonProps {
  prompt: WallPrompt;
}

export function ShareButton({ prompt }: ShareButtonProps) {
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

  const showCopied = (): void => {
    setCopied(true);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      setCopied(false);
      timerRef.current = null;
    }, 2000);
  };

  const handleClick = async (): Promise<void> => {
    const url = promptPermalink(prompt.id);

    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: 'TwoTable',
          text: prompt.text,
          url,
        });
        return;
      } catch (err) {
        // User dismissed the native share sheet: do not overwrite their clipboard.
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        // Any other error (unsupported context): fall back to clipboard copy.
      }
    }

    const ok = await copyText(url);
    if (ok) {
      showCopied();
    }
  };

  return (
    <button
      type="button"
      className="listen-button"
      onClick={() => void handleClick()}
      aria-label={copied ? 'Prompt link copied' : 'Share this prompt'}
    >
      {copied ? (
        <Check className="listen-icon" aria-hidden="true" />
      ) : (
        <Share2 className="listen-icon" aria-hidden="true" />
      )}
      <span>{copied ? 'Copied' : 'Share'}</span>
    </button>
  );
}
