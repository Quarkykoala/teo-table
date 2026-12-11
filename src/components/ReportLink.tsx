/** Small "Report" link for prompts and answers. Shows "Reported" once accepted. */

import { useEffect, useState } from 'react';
import { errorMessage, isUnauthorizedError, reportItem } from '../api';
import type { ReportItemType } from '../types';
import { SessionRecoveryBar } from './SessionRecoveryBar';

type ReportState = 'idle' | 'sending' | 'reported';

interface ReportLinkProps {
  itemType: ReportItemType;
  itemId: number;
  /** Called when the report pushed the item over the hide threshold. */
  onHidden: () => void;
  sessionExpired: boolean;
  onReauth: () => Promise<boolean>;
}

export function ReportLink({
  itemType,
  itemId,
  onHidden,
  sessionExpired,
  onReauth,
}: ReportLinkProps) {
  const [state, setState] = useState<ReportState>('idle');
  const [error, setError] = useState<string | null>(null);
  const [needsReauth, setNeedsReauth] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [reauthError, setReauthError] = useState<string | null>(null);

  useEffect(() => {
    if (!sessionExpired && needsReauth) {
      setNeedsReauth(false);
      setReauthError(null);
    }
  }, [sessionExpired, needsReauth]);

  const submitReport = async (): Promise<void> => {
    setState('sending');
    setError(null);
    setReauthError(null);

    try {
      const result = await reportItem(itemType, itemId);
      setState('reported');
      setNeedsReauth(false);
      if (result && result.hidden) {
        onHidden();
      }
    } catch (err) {
      setState('idle');
      if (isUnauthorizedError(err)) {
        setNeedsReauth(true);
        setError(null);
      } else {
        setError(errorMessage(err));
      }
    }
  };

  const handleClick = async (): Promise<void> => {
    if (state !== 'idle' || retrying) {
      return;
    }
    await submitReport();
  };

  const handleReauthAndRetry = async (): Promise<void> => {
    if (retrying || state !== 'idle') {
      return;
    }
    setRetrying(true);
    setReauthError(null);
    try {
      const signedIn = await onReauth();
      if (signedIn) {
        setNeedsReauth(false);
        await submitReport();
      }
    } catch (err) {
      setReauthError(errorMessage(err));
    } finally {
      setRetrying(false);
    }
  };

  return (
    <span className="report-wrap">
      <button
        type="button"
        className="report-link"
        onClick={() => void handleClick()}
        disabled={state !== 'idle' || retrying}
        title="Report this to the wall keeper"
      >
        {state === 'reported' ? 'Reported' : state === 'sending' ? 'Reporting…' : 'Report'}
      </button>
      {needsReauth ? (
        <SessionRecoveryBar
          compact
          message="Session expired."
          retrying={retrying}
          error={reauthError}
          onRetry={() => void handleReauthAndRetry()}
        />
      ) : null}
      {error ? (
        <span className="inline-error" role="alert">
          {error}
        </span>
      ) : null}
    </span>
  );
}
