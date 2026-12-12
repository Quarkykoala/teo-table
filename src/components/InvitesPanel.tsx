/** On My posts: your invite codes, ready to share, and who joined with them. */

import { Check, Copy, Share2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage, listMyInvites } from '../api';
import tableArt from '../assets/images/table-of-three.webp';
import type { InviteView } from '../types';
import { formatRelativeTime } from '../utils/time';
import {
  INVITE_PREVIEW_DESCRIPTION,
  displayInviteCode,
  inviteLink,
  invitePreviewTitle,
  shareOrCopyInvite,
} from './inviteShare';

export { displayInviteCode, inviteLink };

export function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked: the code is selectable on screen anyway.
    }
  };
  return (
    <button type="button" className="listen-button" onClick={() => void copy()}>
      {copied ? <Check className="listen-icon" aria-hidden="true" /> : <Copy className="listen-icon" aria-hidden="true" />}
      {copied ? 'Copied' : label}
    </button>
  );
}

function ShareButton({ code, inviterName }: { code: string; inviterName?: string | null }) {
  const [copied, setCopied] = useState(false);

  const handleShare = async (): Promise<void> => {
    const outcome = await shareOrCopyInvite({ code, inviterName });
    if (outcome === 'copied') {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <button type="button" className="share-button" onClick={() => void handleShare()}>
      {copied ? <Check className="listen-icon" aria-hidden="true" /> : <Share2 className="listen-icon" aria-hidden="true" />}
      {copied ? 'Copied' : 'Share invite'}
    </button>
  );
}

type Status = 'loading' | 'ready' | 'error';

interface InvitesPanelProps {
  displayName?: string | null;
}

export function InvitesPanel({ displayName = null }: InvitesPanelProps) {
  const [invites, setInvites] = useState<InviteView[]>([]);
  const [status, setStatus] = useState<Status>('loading');
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const activeRequestRef = useRef(0);
  const inFlightRef = useRef(false);

  const loadInvites = useCallback(async (): Promise<void> => {
    if (inFlightRef.current) {
      return;
    }

    const requestId = ++activeRequestRef.current;
    inFlightRef.current = true;
    setStatus('loading');
    setError(null);

    try {
      // The server makes any codes you have not been given yet, so they are all here at once.
      const result = await listMyInvites();
      if (!mountedRef.current || activeRequestRef.current !== requestId) {
        return;
      }
      setInvites(result.invites);
      setStatus('ready');
    } catch (err: unknown) {
      if (!mountedRef.current || activeRequestRef.current !== requestId) {
        return;
      }
      setError(errorMessage(err));
      setStatus('error');
    } finally {
      if (activeRequestRef.current === requestId) {
        inFlightRef.current = false;
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void loadInvites();
    return () => {
      mountedRef.current = false;
      activeRequestRef.current += 1;
      inFlightRef.current = false;
    };
  }, [loadInvites]);

  const unused = invites.filter((invite) => invite.joinedName === null).length;

  return (
    <section className="box invites" aria-labelledby="invites-heading">
      <h2 className="box-head" id="invites-heading">
        Invite people
      </h2>
      <div className="box-body">
        <p className="help-text">
          Share a code with someone you know is real. They type it in on the home page (or open the
          link), pick a name and make a passkey. Each code lets one person in. If someone you invite
          spams the wall, the people they invited can be removed too.
        </p>

        <div className="invite-preview" aria-label="Invite link preview">
          <img
            src={tableArt}
            alt="TwoTable café illustration"
            className="invite-preview-thumb"
            width={48}
            height={48}
          />
          <div className="invite-preview-copy">
            <p className="invite-preview-title">{invitePreviewTitle(displayName)}</p>
            <p className="invite-preview-desc">{INVITE_PREVIEW_DESCRIPTION}</p>
          </div>
        </div>

        {status === 'loading' ? (
          <p className="gate-note" role="status">
            Loading…
          </p>
        ) : null}

        {status === 'error' ? (
          <div className="state-note state-error" role="alert">
            <p>Could not load your invite codes. {error}</p>
            <button type="button" className="button-secondary" onClick={() => void loadInvites()}>
              Try again
            </button>
          </div>
        ) : null}

        {status === 'ready' && invites.length > 0 ? (
          <ul className="invite-list">
            {invites.map((invite) => (
              <li
                className={invite.joinedName ? 'invite-row' : 'invite-row invite-row-unused'}
                key={invite.code}
              >
                {invite.joinedName ? (
                  <>
                    <span className="invite-joined">{invite.joinedName} joined</span>
                    <span className="meta">{invite.joinedAt ? formatRelativeTime(invite.joinedAt) : ''}</span>
                  </>
                ) : (
                  <>
                    <code className="invite-code">{displayInviteCode(invite.code)}</code>
                    <span className="invite-actions">
                      <ShareButton code={invite.code} inviterName={displayName} />
                      <CopyButton text={inviteLink(invite.code)} label="Copy link" />
                      <CopyButton text={displayInviteCode(invite.code)} label="Copy code" />
                    </span>
                  </>
                )}
              </li>
            ))}
          </ul>
        ) : null}

        {status === 'ready' ? (
          <p className="gate-note">
            {unused === 1 ? '1 code left to share' : `${unused} codes left to share`}
          </p>
        ) : null}
      </div>
    </section>
  );
}
