/** Compact, dismissible welcome strip shown on the wall right after passkey registration. */

import { X } from 'lucide-react';

interface WelcomeStripProps {
  displayName: string;
  onMakeMap: () => void;
  hasDailyPrompt: boolean;
  hasPrompts: boolean;
  onAnswerQuestion: () => void;
  onDismiss: () => void;
}

export function WelcomeStrip({
  displayName,
  onMakeMap,
  hasDailyPrompt,
  hasPrompts,
  onAnswerQuestion,
  onDismiss,
}: WelcomeStripProps) {
  return (
    <section
      className="box welcome-strip"
      aria-labelledby="welcome-strip-heading"
    >
      <button
        type="button"
        className="welcome-strip-dismiss"
        aria-label="Dismiss welcome message"
        onClick={onDismiss}
      >
        <X className="welcome-strip-dismiss-icon" aria-hidden="true" />
      </button>

      <h1 className="welcome-strip-title" id="welcome-strip-heading">
        Welcome to the table, {displayName}
      </h1>
      <p className="welcome-strip-copy">
        Answer three questions to see what stands out on your map. Then you can save a seat for the nightly drop.
      </p>

      <div className="welcome-strip-actions">
        <button
          type="button"
          className="button-primary welcome-strip-cta"
          onClick={onMakeMap}
        >
          Make my Identity Map
        </button>
        <button
          type="button"
          className="button-secondary welcome-strip-cta"
          onClick={onAnswerQuestion}
        >
          {hasDailyPrompt ? 'Answer today’s prompt' : hasPrompts ? 'Answer a question' : 'Ask a question'}
        </button>
      </div>
    </section>
  );
}
