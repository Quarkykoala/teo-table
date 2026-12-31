/** Up to three wall questions close to a member's map (spec 010). Only for members who let AI read what they write. */

import { useEffect, useState, type MouseEvent } from 'react';
import { getSuggestedPrompts } from '../api';
import type { WallPrompt } from '../types';

interface SuggestionsProps {
  onOpenPrompt: (promptId: number) => void;
  onOpenMap: () => void;
}

/** Leaves new tabs and windows to the browser. */
const plainClick = (event: MouseEvent): boolean =>
  event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

export function Suggestions({ onOpenPrompt, onOpenMap }: SuggestionsProps) {
  const [prompts, setPrompts] = useState<WallPrompt[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    getSuggestedPrompts().then(
      (reply) => !cancelled && setPrompts(reply.prompts),
      () => !cancelled && setPrompts([]),
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const follow = (go: () => void) => (event: MouseEvent): void => {
    if (!plainClick(event)) return;
    event.preventDefault();
    go();
  };

  return (
    <section className="suggestions" aria-labelledby="suggestions-heading">
      <h2 className="suggestions-head" id="suggestions-heading">
        Close to your map
      </h2>
      <div aria-live="polite">
        {prompts?.length ? (
          <ul>
            {prompts.map((prompt) => (
              <li key={prompt.id}>
                <a href={`/prompts/${prompt.id}`} onClick={follow(() => onOpenPrompt(prompt.id))}>
                  {prompt.text}
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <p className="help-text">{prompts ? 'No suggestions right now.' : 'Looking for questions you might like…'}</p>
        )}
      </div>
      <p className="meta">
        Picked by AI from your map.{' '}
        <a className="text-link" href="/map" onClick={follow(onOpenMap)}>
          Change this
        </a>
      </p>
    </section>
  );
}
