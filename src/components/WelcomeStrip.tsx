/** Compact, dismissible welcome strip shown on the wall right after passkey registration. */

import { X } from 'lucide-react';
import { welcomeSubtitle } from './welcomeState';

interface WelcomeStripProps {
  displayName: string;
  invitesLeft: number;
  hasPrompts: boolean;
  onAnswerQuestion: () => void;
  onShareInvite: () => void;
  onDismiss: () => void;
}

export function WelcomeStrip({
  displayName,
  invitesLeft,
  hasPrompts,
  onAnswerQuestion,
  onShareInvite,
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
      <p className="welcome-strip-copy">{welcomeSubtitle(invitesLeft)}</p>

      <div className="welcome-strip-actions">
        <button
          type="button"
          className="button-primary welcome-strip-cta"
          onClick={onAnswerQuestion}
        >
          {hasPrompts ? 'Answer a question' : 'Ask a question'}
        </button>
        <button
          type="button"
          className="button-secondary welcome-strip-cta"
          data-invites-trigger="true"
          onClick={onShareInvite}
        >
          Share an invite
        </button>
      </div>
    </section>
  );
}
