/** On My posts: your invite codes, ready to share, and who joined with them. */

import { Check, Copy } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage, listMyInvites } from '../api';
import type { InviteView, TrustTier } from '../types';
import { formatRelativeTime } from '../utils/time';

export function inviteLink(code: string): string {
  return `${window.location.origin}/join/${code}`;
}

/** ABCDEFGHJK -> ABCDE-FGHJK: easier to read out and type. The dash is optional when joining. */
export function displayInviteCode(code: string): string {
  return code.length === 10 ? `${code.slice(0, 5)}-${code.slice(5)}` : code;
}

function CopyButton({ text, label }: { text: string; label: string }) {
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

type Status = 'loading' | 'ready' | 'error';

interface InvitesPanelProps {
  trustTier?: TrustTier;
}

export function InvitesPanel({ trustTier }: InvitesPanelProps) {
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
  const isProbationary = trustTier === 'probationary' && invites.length === 0;

  return (
    <section className="box invites" aria-labelledby="invites-heading">
      <h2 className="box-head" id="invites-heading">
        Invite people
      </h2>
      <div className="box-body">
        {isProbationary ? (
          <p className="help-text">
            Anyone can join TwoTable by verifying their email, while member invites let friends skip
            email verification and start with full posting privileges. You&rsquo;ll receive 5
            vouched invite codes once your account completes its probationary period.
          </p>
        ) : (
          <p className="help-text">
            Anyone can join with email verification, or you can share a vouched code with someone
            you know is real so they skip email verification and start with full posting privileges.
            Each code lets one person in. If someone you vouch for spams the wall, the people they
            invited can be removed too.
          </p>
        )}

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
              <li className="invite-row" key={invite.code}>
                {invite.joinedName ? (
                  <>
                    <span className="invite-joined">{invite.joinedName} joined</span>
                    <span className="meta">{invite.joinedAt ? formatRelativeTime(invite.joinedAt) : ''}</span>
                  </>
                ) : (
                  <>
                    <code className="invite-code">{displayInviteCode(invite.code)}</code>
                    <span className="invite-actions">
                      <CopyButton text={displayInviteCode(invite.code)} label="Copy code" />
                      <CopyButton text={inviteLink(invite.code)} label="Copy link" />
                    </span>
                  </>
                )}
              </li>
            ))}
          </ul>
        ) : null}

        {status === 'ready' ? (
          <p className="gate-note">
            {isProbationary
              ? '0 codes left to share (unlocks after probation)'
              : unused === 1
                ? '1 code left to share'
                : `${unused} codes left to share`}
          </p>
        ) : null}
      </div>
    </section>
  );
}
