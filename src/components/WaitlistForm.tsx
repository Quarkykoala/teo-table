/** Compact inline email waitlist form for the signed-out hero and invalid invite page. */

import { type FormEvent, useId, useState } from 'react';
import { errorMessage, joinWaitlist } from '../api';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MAX_EMAIL_LENGTH = 254;
const MAX_NOTE_LENGTH = 280;

export function isValidWaitlistEmail(raw: string): boolean {
  const email = raw.trim().toLowerCase();
  if (email.length === 0 || email.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(email)) {
    return false;
  }
  const [local, domain] = email.split('@');
  return Boolean(
    local &&
      domain &&
      local.length <= 64 &&
      !domain.startsWith('.') &&
      !domain.endsWith('.') &&
      !domain.includes('..'),
  );
}

interface WaitlistFormProps {
  /** Renders a subtle horizontal hairline divider above the waitlist block (used in the homepage hero). */
  showDivider?: boolean;
  /** Optional custom heading copy above the email input. */
  heading?: string;
}

export function WaitlistForm({
  showDivider = false,
  heading = 'No invite yet? Join the waitlist for the next open seat.',
}: WaitlistFormProps) {
  const emailId = useId();
  const noteId = useId();
  const trapId = useId();

  const [email, setEmail] = useState('');
  const [note, setNote] = useState('');
  const [showNote, setShowNote] = useState(false);
  const [website, setWebsite] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (submitting) {
      return;
    }

    const trimmed = email.trim();
    if (!isValidWaitlistEmail(trimmed)) {
      setError('Enter a valid email address.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const response = await joinWaitlist(trimmed, note, website);
      setConfirmation(response.message);
      setEmail('');
      setNote('');
      setShowNote(false);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="waitlist-block">
      {showDivider ? <hr className="waitlist-divider" /> : null}
      <form className="waitlist-form" onSubmit={(event) => void handleSubmit(event)} noValidate>
        <label className="waitlist-label" htmlFor={emailId}>
          {heading}
        </label>

        {confirmation ? (
          <p className="form-note waitlist-confirmation" role="status">
            {confirmation}
          </p>
        ) : (
          <>
            <div className="waitlist-row">
              <input
                id={emailId}
                className="wall-input waitlist-email-input"
                type="email"
                value={email}
                maxLength={MAX_EMAIL_LENGTH}
                autoComplete="email"
                inputMode="email"
                placeholder="you@example.com"
                disabled={submitting}
                aria-invalid={error ? 'true' : undefined}
                onChange={(event) => {
                  setEmail(event.target.value);
                  if (error) {
                    setError(null);
                  }
                }}
              />
              <button type="submit" className="listen-button waitlist-submit" disabled={submitting}>
                {submitting ? 'Requesting…' : 'Request invite'}
              </button>
            </div>

            {showNote ? (
              <div className="waitlist-note-wrap">
                <label className="visually-hidden" htmlFor={noteId}>
                  Optional short note
                </label>
                <input
                  id={noteId}
                  className="wall-input waitlist-note-input"
                  type="text"
                  value={note}
                  maxLength={MAX_NOTE_LENGTH}
                  placeholder="Optional note: how you found TwoTable"
                  disabled={submitting}
                  onChange={(event) => setNote(event.target.value)}
                />
              </div>
            ) : null}

            {/* Lightweight honeypot field to catch automated queue flooding */}
            <div className="visually-hidden" aria-hidden="true">
              <label htmlFor={trapId}>Leave this field blank</label>
              <input
                id={trapId}
                name="website"
                type="text"
                tabIndex={-1}
                autoComplete="off"
                value={website}
                onChange={(event) => setWebsite(event.target.value)}
              />
            </div>

            <div className="waitlist-meta-row">
              <p className="waitlist-hint">We send a few invites each week. No spam, no newsletters. For adults (18+).{' '}
                <a className="text-link" href="/privacy">
                  How we use your email
                </a>
              </p>
              {!showNote ? (
                <button
                  type="button"
                  className="waitlist-note-toggle"
                  onClick={() => setShowNote(true)}
                  disabled={submitting}
                >
                  Add a note
                </button>
              ) : null}
            </div>
          </>
        )}

        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
      </form>
    </div>
  );
}
