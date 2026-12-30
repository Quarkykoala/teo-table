/** On My posts: download a copy of your data, or delete your account (spec 008). */

import { useState } from 'react';
import { ApiError, deleteMyAccount, errorMessage, exportMyData } from '../api';
import { PasskeyCancelled, reauthenticateWithPasskey } from '../passkey';

async function withReauth<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (err) {
    if (err instanceof ApiError && err.code === 'REAUTH_REQUIRED') {
      await reauthenticateWithPasskey();
      return action();
    }
    throw err;
  }
}

interface AccountDataPanelProps {
  onDeleted: () => void;
}

export function AccountDataPanel({ onDeleted }: AccountDataPanelProps) {
  const [busy, setBusy] = useState<'export' | 'delete' | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (kind: 'export' | 'delete', action: () => Promise<void>): Promise<void> => {
    if (busy) {
      return;
    }
    setBusy(kind);
    setError(null);
    setNotice(null);
    try {
      await action();
    } catch (err) {
      if (!(err instanceof PasskeyCancelled)) {
        setError(errorMessage(err));
      }
    } finally {
      setBusy(null);
    }
  };

  const handleExport = (): Promise<void> =>
    run('export', async () => {
      const data = await withReauth(exportMyData);
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `twotable-my-data-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setNotice('Your data has been downloaded.');
    });

  const handleDelete = (): Promise<void> =>
    run('delete', async () => {
      await withReauth(deleteMyAccount);
      onDeleted();
    });

  return (
    <section className="box" aria-labelledby="account-data-heading">
      <h2 className="box-head" id="account-data-heading">
        Your data
      </h2>
      <div className="box-body">
        <p className="help-text">
          Get a copy of what TwoTable stores about you, or delete your account. The{' '}
          <a className="text-link" href="/privacy">
            Privacy notice
          </a>{' '}
          explains what is kept and for how long.
        </p>
        {confirming ? (
          <div className="me-delete-confirm" role="group" aria-labelledby="account-delete-question">
            <p id="account-delete-question" className="me-delete-question">
              Delete your account? Your name, passkeys, prompts, answers, table answers and room messages go now,
              along with other people’s answers to your prompts. If you’re in a room, it closes. Anything of yours
              that was reported at a table or in a room is kept for up to 180 days. This can’t be undone.
            </p>
            <div className="me-delete-actions">
              <button
                type="button"
                className="me-delete-button"
                onClick={() => void handleDelete()}
                disabled={busy !== null}
              >
                {busy === 'delete' ? 'Deleting…' : 'Delete my account'}
              </button>
              <button
                type="button"
                className="link-button"
                onClick={() => setConfirming(false)}
                disabled={busy !== null}
                autoFocus
              >
                Keep my account
              </button>
            </div>
          </div>
        ) : (
          <div className="me-delete-actions">
            <button
              type="button"
              className="button-secondary"
              onClick={() => void handleExport()}
              disabled={busy !== null}
            >
              {busy === 'export' ? 'Preparing…' : 'Download my data'}
            </button>
            <button
              type="button"
              className="link-button me-delete-trigger"
              onClick={() => {
                setConfirming(true);
                setNotice(null);
                setError(null);
              }}
              disabled={busy !== null}
            >
              Delete my account
            </button>
          </div>
        )}
        {notice ? (
          <p className="form-note" role="status">
            {notice}
          </p>
        ) : null}
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </section>
  );
}
