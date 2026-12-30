/** The microphone pop-up: asks before the browser does, and helps when the answer was no. */

import { useState } from 'react';
import { createPortal } from 'react-dom';
import { micHelp } from '../dictation/micHelp';
import { Dialog } from './Dialog';

/**
 * `ask`: not asked yet. `closed`: the browser's question was closed without an answer.
 * `blocked`: the answer is no until it is changed in settings. `unsupported`: no microphone in this browser.
 */
export type MicPopupView = 'ask' | 'closed' | 'blocked' | 'unsupported';

interface MicPopupProps {
  view: MicPopupView;
  /** The browser is showing its own question right now. */
  waiting: boolean;
  onAllow: () => void;
  onClose: () => void;
}

export function MicPopup({ view, waiting, onAllow, onClose }: MicPopupProps) {
  const [copied, setCopied] = useState(false);
  const help = micHelp(navigator.userAgent, navigator.maxTouchPoints);
  const asking = view === 'ask' || view === 'closed';
  const moveBrowser = !asking && (help.inApp || view === 'unsupported');

  const copyLink = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
    } catch {
      // Copying is blocked in some apps; the address is on screen to select.
    }
  };

  let title = 'Speak your answer?';
  if (moveBrowser) title = `Open this page in ${help.openIn}`;
  else if (view === 'blocked') title = 'Your microphone is blocked';

  // Outside the form it belongs to, so its buttons can't submit or be disabled by it.
  return createPortal(
    <Dialog labelledBy="mic-popup-title" describedBy="mic-popup-copy" onClose={onClose}>
      <h2 className="box-head" id="mic-popup-title">
        {title}
      </h2>
      <div className="box-body">
        <div id="mic-popup-copy">
          {asking ? (
            <p className="help-text" role="status">
              {waiting
                ? 'Your browser is asking now. Tap Allow.'
                : view === 'closed'
                  ? 'The question closed before you answered. Tap below and your browser will ask again. Choose Allow.'
                  : 'Your browser will ask to use the microphone. Choose Allow. Your voice is turned into text on your device, and the recording never leaves it.'}
            </p>
          ) : moveBrowser ? (
            <>
              <p className="help-text">
                {help.inApp
                  ? 'This page is open inside another app, which isn’t letting us use the microphone.'
                  : 'This browser can’t turn speech into text.'}{' '}
                Copy the link and paste it into {help.openIn}. You can also stay here and type.
              </p>
              <p className="mic-popup-link">{window.location.href}</p>
            </>
          ) : (
            <>
              <p className="help-text">Your browser or phone is set to say no, so we can’t ask again from here. To turn it on:</p>
              <ol className="mic-popup-steps">
                {help.steps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            </>
          )}
        </div>
        <div className="form-row form-row-end room-dialog-actions">
          <button type="button" className="button-secondary" onClick={onClose}>
            I’ll type
          </button>
          {moveBrowser ? (
            <button type="button" className="button-primary" onClick={() => void copyLink()} data-autofocus>
              {copied ? 'Copied' : 'Copy link'}
            </button>
          ) : (
            <button type="button" className="button-primary" onClick={onAllow} aria-disabled={waiting} data-autofocus>
              {waiting ? 'Waiting…' : asking ? 'Allow microphone' : 'Try again'}
            </button>
          )}
        </div>
      </div>
    </Dialog>,
    document.body,
  );
}
