/** One-time display of 8 recovery codes with Copy all, Download, and save confirmation. */

import { Check, Copy, Download } from 'lucide-react';
import { useState } from 'react';

interface RecoveryCodesModalProps {
  codes: string[];
  title?: string;
  description?: string;
  doneLabel?: string;
  onDone: () => void;
}

export function formatRecoveryCodesFile(codes: string[]): string {
  return [
    'TwoTable recovery codes',
    '=======================',
    '',
    'Keep these codes somewhere safe. Each code can be used once to regain',
    'access to your account if you lose all of your passkey devices.',
    '',
    ...codes,
    '',
  ].join('\n');
}

export function RecoveryCodesModal({
  codes,
  title = 'Save your recovery codes',
  description = 'These 8 one-time codes are shown only once. Keep them somewhere safe — each code lets you regain access and create a new passkey if you lose your devices.',
  doneLabel = 'Done',
  onDone,
}: RecoveryCodesModalProps) {
  const [copied, setCopied] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  const handleCopyAll = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(codes.join('\n'));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard may be blocked; codes remain selectable on screen.
    }
  };

  const handleDownload = (): void => {
    const blob = new Blob([formatRecoveryCodesFile(codes)], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'twotable-recovery-codes.txt';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="recovery-codes-modal-title">
      <section className="box modal-card">
        <h2 className="box-head" id="recovery-codes-modal-title">
          {title}
        </h2>
        <div className="box-body">
          <p className="help-text">{description}</p>

          <ul className="recovery-code-grid" aria-label="One-time recovery codes">
            {codes.map((code) => (
              <li className="recovery-code-item" key={code}>
                <code>{code}</code>
              </li>
            ))}
          </ul>

          <div className="recovery-modal-actions">
            <button type="button" className="listen-button" onClick={() => void handleCopyAll()}>
              {copied ? (
                <Check className="listen-icon" aria-hidden="true" />
              ) : (
                <Copy className="listen-icon" aria-hidden="true" />
              )}
              {copied ? 'Copied all' : 'Copy all'}
            </button>
            <button type="button" className="listen-button" onClick={handleDownload}>
              <Download className="listen-icon" aria-hidden="true" />
              Download text file
            </button>
          </div>

          <label className="checkbox-label recovery-confirm-check">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(event) => setConfirmed(event.target.checked)}
            />
            <span>I have saved these recovery codes somewhere safe</span>
          </label>

          <div className="form-row form-row-end">
            <button
              type="button"
              className="button-primary"
              disabled={!confirmed}
              onClick={onDone}
            >
              {doneLabel}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
