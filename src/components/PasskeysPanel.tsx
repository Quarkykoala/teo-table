/** On My posts: manage enrolled passkeys and one-time recovery codes. */

import { Pencil } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import {
  ApiError,
  deletePasskey,
  errorMessage,
  getRecoveryCodesStatus,
  listMyPasskeys,
  regenerateRecoveryCodes,
  renamePasskey,
} from '../api';
import { isPasskeyCancelled, passkeysSupported } from '../utils/passkeySupport';
import type { PasskeyView, RecoveryCodesStatus } from '../types';
import { RecoveryCodesModal } from './RecoveryCodesModal';

function formatShortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

interface PasskeysPanelProps {
  onSignedOut?: () => void;
}

export function PasskeysPanel({ onSignedOut }: PasskeysPanelProps) {
  const [passkeys, setPasskeys] = useState<PasskeyView[]>([]);
  const [recoveryStatus, setRecoveryStatus] = useState<RecoveryCodesStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [adding, setAdding] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState('');
  const [savingLabel, setSavingLabel] = useState(false);
  const [generatedCodes, setGeneratedCodes] = useState<string[] | null>(null);

  const loadAll = async (): Promise<void> => {
    try {
      const [pkResult, rcResult] = await Promise.all([listMyPasskeys(), getRecoveryCodesStatus()]);
      setPasskeys(pkResult.passkeys);
      setRecoveryStatus(rcResult);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const runWithReauth = async <T,>(action: () => Promise<T>): Promise<T> => {
    try {
      return await action();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'REAUTH_REQUIRED') {
        const { reauthenticateWithPasskey } = await import('../passkey');
        await reauthenticateWithPasskey();
        return await action();
      }
      throw err;
    }
  };

  const handleAddPasskey = async (): Promise<void> => {
    if (adding) return;
    if (!passkeysSupported()) {
      setError('This browser cannot create passkeys. Try an up-to-date Safari, Chrome, Edge or Firefox.');
      return;
    }
    setAdding(true);
    setError(null);
    setNotice(null);
    try {
      const { addPasskey } = await import('../passkey');
      const created = await runWithReauth(() => addPasskey());
      setPasskeys((prev) => [...prev, created]);
      setNotice('New passkey added. You can rename it so you remember which device it belongs to.');
    } catch (err) {
      if (!isPasskeyCancelled(err)) {
        setError(errorMessage(err));
      }
    } finally {
      setAdding(false);
    }
  };

  const handleRemove = async (id: string): Promise<void> => {
    if (removingId) return;
    setRemovingId(id);
    setError(null);
    setNotice(null);
    try {
      const result = await runWithReauth(() => deletePasskey(id));
      setPasskeys((prev) => prev.filter((item) => item.id !== id));
      if (result.signedOutCurrent && onSignedOut) {
        onSignedOut();
      } else {
        setNotice('Passkey removed and any sessions signed in with it have been ended.');
      }
    } catch (err) {
      if (!isPasskeyCancelled(err)) {
        setError(errorMessage(err));
      }
    } finally {
      setRemovingId(null);
    }
  };

  const startEditing = (passkey: PasskeyView): void => {
    setEditingId(passkey.id);
    setEditLabel(passkey.label);
    setError(null);
  };

  const handleSaveLabel = async (event: FormEvent<HTMLFormElement>, id: string): Promise<void> => {
    event.preventDefault();
    const trimmed = editLabel.trim();
    if (!trimmed) {
      setError('Enter a name for this passkey.');
      return;
    }
    setSavingLabel(true);
    setError(null);
    try {
      const { passkey } = await renamePasskey(id, trimmed);
      setPasskeys((prev) => prev.map((item) => (item.id === id ? passkey : item)));
      setEditingId(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSavingLabel(false);
    }
  };

  const handleGenerateCodes = async (): Promise<void> => {
    if (generating) return;
    setGenerating(true);
    setError(null);
    setNotice(null);
    try {
      const result = await runWithReauth(() => regenerateRecoveryCodes());
      setGeneratedCodes(result.codes);
      setRecoveryStatus({
        remaining: result.remaining,
        total: result.remaining,
        generatedAt: result.generatedAt,
        needsReauth: false,
      });
    } catch (err) {
      if (!isPasskeyCancelled(err)) {
        setError(errorMessage(err));
      }
    } finally {
      setGenerating(false);
    }
  };

  const remaining = recoveryStatus?.remaining ?? 0;
  const total = recoveryStatus?.total ?? 0;
  const recoverySummary = loading
    ? 'Recovery codes · Loading…'
    : total === 0
      ? 'Recovery codes · None saved yet'
      : remaining === 0
        ? 'Recovery codes · All codes used'
        : remaining === 1
          ? 'Recovery codes · 1 unused code saved'
          : `Recovery codes · ${remaining} unused codes saved`;

  return (
    <>
      <section className="box passkeys-card" aria-labelledby="passkeys-heading">
        <h2 className="box-head" id="passkeys-heading">
          Passkeys and recovery
        </h2>
        <div className="box-body">
          <p className="help-text">
            Add a second passkey on another device and keep one-time recovery codes somewhere safe so
            you never lose access to your posts.
          </p>

          {!loading && passkeys.length > 0 ? (
            <ul className="passkey-list">
              {passkeys.map((passkey) => {
                const isEditing = editingId === passkey.id;
                const addedDate = formatShortDate(passkey.createdAt);
                const lastUsedDate = passkey.lastUsedAt ? formatShortDate(passkey.lastUsedAt) : null;
                const showActiveOnly = passkey.current && passkeys.length > 1;
                return (
                  <li className="passkey-row" key={passkey.id}>
                    {isEditing ? (
                      <form
                        className="passkey-edit-form"
                        onSubmit={(event) => void handleSaveLabel(event, passkey.id)}
                      >
                        <label className="visually-hidden" htmlFor={`passkey-label-${passkey.id}`}>
                          Passkey device name
                        </label>
                        <input
                          id={`passkey-label-${passkey.id}`}
                          className="wall-input passkey-edit-input"
                          type="text"
                          value={editLabel}
                          maxLength={60}
                          onChange={(event) => setEditLabel(event.target.value)}
                          autoFocus
                        />
                        <button type="submit" className="passkey-pill-button" disabled={savingLabel}>
                          {savingLabel ? 'Saving…' : 'Save'}
                        </button>
                        <button
                          type="button"
                          className="link-button passkey-cancel-btn"
                          onClick={() => setEditingId(null)}
                          disabled={savingLabel}
                        >
                          Cancel
                        </button>
                      </form>
                    ) : (
                      <>
                        <div className="passkey-info">
                          <span className="passkey-summary">
                            {passkey.label}
                            {addedDate ? ` · Added ${addedDate}` : ''}
                            {passkey.current
                              ? ' · Current device'
                              : lastUsedDate
                                ? ` · Last used ${lastUsedDate}`
                                : ''}
                          </span>
                          <button
                            type="button"
                            className="passkey-rename-trigger"
                            onClick={() => startEditing(passkey)}
                            aria-label={`Rename ${passkey.label}`}
                            title="Rename passkey"
                          >
                            <Pencil className="passkey-rename-icon" aria-hidden="true" />
                          </button>
                        </div>

                        <div className="passkey-row-actions">
                          {showActiveOnly ? (
                            <span className="meta passkey-active-badge">Active</span>
                          ) : (
                            <button
                              type="button"
                              className="passkey-pill-button"
                              onClick={() => void handleRemove(passkey.id)}
                              disabled={removingId === passkey.id}
                            >
                              {removingId === passkey.id ? 'Removing…' : 'Remove'}
                            </button>
                          )}
                        </div>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : null}

          <div className="passkey-add-row">
            <button
              type="button"
              className="button-ink-pill"
              onClick={() => void handleAddPasskey()}
              disabled={adding || loading}
            >
              {adding ? 'Waiting for your device…' : 'Add a passkey'}
            </button>
          </div>

          <div className="recovery-strip">
            <span className="recovery-strip-text">{recoverySummary}</span>
            <button
              type="button"
              className="passkey-pill-button"
              onClick={() => void handleGenerateCodes()}
              disabled={generating || loading}
            >
              {generating ? 'Generating…' : 'Generate new codes'}
            </button>
          </div>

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

      {generatedCodes ? (
        <RecoveryCodesModal
          codes={generatedCodes}
          onDone={() => setGeneratedCodes(null)}
        />
      ) : null}
    </>
  );
}
