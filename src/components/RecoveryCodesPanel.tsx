/** Backup recovery codes: generate and copy single-use codes to add a new passkey later. */

import { Check, Copy, RefreshCw, ShieldCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { errorMessage, generateRecoveryCodes, getRecoveryCodeStatus } from '../api';
import type { RecoveryCodeStatus } from '../types';
import { formatRelativeTime } from '../utils/time';

interface RecoveryCodesPanelProps {
  /** Optional dismiss handler when shown right after signup. */
  onDismiss?: () => void;
  /** Optional heading override. */
  heading?: string;
}

export function RecoveryCodesPanel({ onDismiss, heading = 'Backup recovery codes' }: RecoveryCodesPanelProps) {
  const [status, setStatus] = useState<RecoveryCodeStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'manual'>('idle');
  const [error, setError] = useState<string | null>(null);
  const fallbackRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    getRecoveryCodeStatus()
      .then((result) => {
        if (!cancelled) {
          setStatus(result);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(errorMessage(err));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleGenerate = async (): Promise<void> => {
    if (generating) {
      return;
    }
    setGenerating(true);
    setError(null);
    setCopyState('idle');
    try {
      const generated = await generateRecoveryCodes();
      setCodes(generated.codes);
      setStatus({ remaining: generated.remaining, createdAt: generated.createdAt });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setGenerating(false);
    }
  };

  const formattedBlock = codes ? codes.join('\n') : '';

  const handleCopyAll = async (): Promise<void> => {
    if (!formattedBlock) {
      return;
    }
    let didCopy = false;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(formattedBlock);
        didCopy = true;
      } catch {
        didCopy = false;
      }
    }
    if (!didCopy && fallbackRef.current) {
      try {
        fallbackRef.current.focus();
        fallbackRef.current.select();
        didCopy = document.execCommand('copy');
      } catch {
        didCopy = false;
      }
    }
    if (didCopy) {
      setCopyState('copied');
      window.setTimeout(() => setCopyState('idle'), 2400);
    } else {
      fallbackRef.current?.focus();
      fallbackRef.current?.select();
      setCopyState('manual');
    }
  };

  const hasExisting = (status?.remaining ?? 0) > 0;

  return (
    <section className="box recovery-panel" aria-labelledby="recovery-codes-heading">
      <h2 className="box-head" id="recovery-codes-heading">
        {heading}
      </h2>
      <div className="box-body">
        <p className="help-text">
          TwoTable never collects your email or phone number. Save a set of single-use recovery
          codes so you can add a new passkey if you lose or switch your device.
        </p>

        {!loading && status && !codes ? (
          <p className="gate-note recovery-status">
            {status.remaining === 0
              ? 'No backup recovery codes saved yet.'
              : `${status.remaining} unused ${status.remaining === 1 ? 'code' : 'codes'} active${status.createdAt ? ` (generated ${formatRelativeTime(status.createdAt)})` : ''}.`}
          </p>
        ) : null}

        {codes ? (
          <div className="recovery-reveal">
            <div className="handoff-callout" role="status">
              <p>
                Save these codes somewhere safe now. Each code works once to add a new passkey, and
                they will not be shown again.
              </p>
            </div>
            <ul className="recovery-grid" aria-label="Recovery codes">
              {codes.map((code) => (
                <li className="recovery-code" key={code}>
                  <code>{code}</code>
                </li>
              ))}
            </ul>
            <div className="recovery-actions">
              <button type="button" className="button-primary" onClick={() => void handleCopyAll()}>
                {copyState === 'copied' ? (
                  <Check className="button-icon" aria-hidden="true" />
                ) : (
                  <Copy className="button-icon" aria-hidden="true" />
                )}
                {copyState === 'copied' ? 'Recovery codes copied!' : 'Copy all codes'}
              </button>
              {onDismiss ? (
                <button type="button" className="button-secondary" onClick={onDismiss}>
                  I’ve saved them
                </button>
              ) : null}
            </div>
            {copyState === 'manual' ? (
              <div className="recovery-fallback">
                <label className="field-label" htmlFor="recovery-codes-fallback">
                  Select and copy your recovery codes
                </label>
                <textarea
                  ref={fallbackRef}
                  id="recovery-codes-fallback"
                  className="wall-textarea recovery-fallback-textarea"
                  readOnly
                  rows={codes.length}
                  value={formattedBlock}
                  onFocus={(event) => event.currentTarget.select()}
                />
              </div>
            ) : (
              <textarea
                ref={fallbackRef}
                className="visually-hidden"
                aria-hidden="true"
                tabIndex={-1}
                readOnly
                value={formattedBlock}
              />
            )}
          </div>
        ) : (
          <div className="recovery-actions">
            <button
              type="button"
              className={onDismiss ? 'button-primary' : 'button-secondary'}
              onClick={() => void handleGenerate()}
              disabled={generating || loading}
            >
              {hasExisting ? (
                <RefreshCw className="button-icon" aria-hidden="true" />
              ) : (
                <ShieldCheck className="button-icon" aria-hidden="true" />
              )}
              {generating
                ? 'Generating codes…'
                : hasExisting
                  ? 'Generate new codes'
                  : 'Generate recovery codes'}
            </button>
            {onDismiss ? (
              <button type="button" className="link-button" onClick={onDismiss}>
                Skip for now
              </button>
            ) : null}
          </div>
        )}

        {codes && hasExisting ? (
          <p className="gate-note recovery-regenerate-note">
            <button
              type="button"
              className="link-button"
              onClick={() => void handleGenerate()}
              disabled={generating}
            >
              {generating ? 'Generating…' : 'Generate a fresh set (replaces previous codes)'}
            </button>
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
