/** On My posts: your invite codes, ready to share, and who joined with them. */

import { Check, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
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

interface InvitesPanelProps {
  trustTier?: TrustTier;
}

export function InvitesPanel({ trustTier }: InvitesPanelProps) {
  const [invites, setInvites] = useState<InviteView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    // The server makes any codes you have not been given yet, so they are all here at once.
    listMyInvites()
      .then((result) => {
        if (!cancelled) {
          setInvites(result.invites);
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

        {!loading && invites.length > 0 ? (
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

        <p className="gate-note">
          {loading
            ? 'Loading…'
            : isProbationary
              ? '0 codes left to share (unlocks after probation)'
              : unused === 1
                ? '1 code left to share'
                : `${unused} codes left to share`}
        </p>
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </section>
  );
}
