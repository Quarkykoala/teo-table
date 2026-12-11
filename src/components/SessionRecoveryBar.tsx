/** Inline recovery bar shown when a write fails with HTTP 401. */

interface SessionRecoveryBarProps {
  message?: string;
  retrying: boolean;
  error?: string | null;
  compact?: boolean;
  onRetry: () => void;
}

export function SessionRecoveryBar({
  message = 'Your session expired. Your draft is safe.',
  retrying,
  error = null,
  compact = false,
  onRetry,
}: SessionRecoveryBarProps) {
  if (compact) {
    return (
      <span className="session-recovery-compact" role="status">
        <span className="session-recovery-text">{message}</span>
        <button
          type="button"
          className="session-recovery-button session-recovery-button-compact"
          onClick={onRetry}
          disabled={retrying}
        >
          {retrying ? 'Signing in…' : 'Sign in with passkey & retry'}
        </button>
        {error ? (
          <span className="inline-error" role="alert">
            {error}
          </span>
        ) : null}
      </span>
    );
  }

  return (
    <div className="session-recovery-wrap">
      <div className="session-recovery-bar" role="status">
        <p className="session-recovery-text">{message}</p>
        <button
          type="button"
          className="session-recovery-button"
          onClick={onRetry}
          disabled={retrying}
        >
          {retrying ? 'Signing in…' : 'Sign in with passkey & retry'}
        </button>
      </div>
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
