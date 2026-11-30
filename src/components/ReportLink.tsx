/** Small "Report" link for prompts and answers. Shows "Reported" once accepted. */

import { useState } from 'react';
import { errorMessage, reportItem } from '../api';
import type { ReportItemType } from '../types';

type ReportState = 'idle' | 'sending' | 'reported';

interface ReportLinkProps {
  itemType: ReportItemType;
  itemId: number;
  /** Called when the report pushed the item over the hide threshold. */
  onHidden: () => void;
}

export function ReportLink({ itemType, itemId, onHidden }: ReportLinkProps) {
  const [state, setState] = useState<ReportState>('idle');
  const [error, setError] = useState<string | null>(null);

  const handleClick = async (): Promise<void> => {
    if (state !== 'idle') {
      return;
    }

    setState('sending');
    setError(null);

    try {
      const result = await reportItem(itemType, itemId);
      setState('reported');
      if (result && result.hidden) {
        onHidden();
      }
    } catch (err) {
      setState('idle');
      setError(errorMessage(err));
    }
  };

  return (
    <span className="report-wrap">
      <button
        type="button"
        className="report-link"
        onClick={() => void handleClick()}
        disabled={state !== 'idle'}
        title="Report this to the wall keeper"
      >
        {state === 'reported' ? 'Reported' : state === 'sending' ? 'Reporting…' : 'Report'}
      </button>
      {error ? (
        <span className="inline-error" role="alert">
          {error}
        </span>
      ) : null}
    </span>
  );
}
