/** On My posts: your invite codes, ready to share, and who joined with them. */

import { Check, Copy, Share2 } from 'lucide-react';
import { useEffect, useState } from 'react';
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

interface InvitesPanelProps {
  displayName?: string | null;
}

export function InvitesPanel({ displayName = null }: InvitesPanelProps) {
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

        {!loading && invites.length > 0 ? (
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

        <p className="gate-note">
          {loading ? 'Loading…' : unused === 1 ? '1 code left to share' : `${unused} codes left to share`}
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
