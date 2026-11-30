/** On My posts: your invite links, who joined with them, and a button to make another. */

import { Check, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createInvite, errorMessage, listMyInvites } from '../api';
import type { InviteView } from '../types';
import { formatRelativeTime } from '../utils/time';

export function inviteLink(code: string): string {
  return `${window.location.origin}/join/${code}`;
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked: the link is selectable on screen anyway.
    }
  };
  return (
    <button type="button" className="listen-button" onClick={() => void copy()}>
      {copied ? <Check className="listen-icon" aria-hidden="true" /> : <Copy className="listen-icon" aria-hidden="true" />}
      {copied ? 'Copied' : 'Copy link'}
    </button>
  );
}

export function InvitesPanel() {
  const [invites, setInvites] = useState<InviteView[]>([]);
  const [left, setLeft] = useState(0);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    listMyInvites()
      .then((result) => {
        if (!cancelled) {
          setInvites(result.invites);
          setLeft(result.invitesLeft);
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

  const handleCreate = async (): Promise<void> => {
    setCreating(true);
    setError(null);
    try {
      const made = await createInvite();
      setLeft(made.invitesLeft);
      setInvites((previous) => [
        { code: made.code, createdAt: new Date().toISOString(), joinedName: null, joinedAt: null },
        ...previous,
      ]);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setCreating(false);
    }
  };

  return (
    <section className="box invites" aria-labelledby="invites-heading">
      <h2 className="box-head" id="invites-heading">
        Invite people
      </h2>
      <div className="box-body">
        <p className="help-text">
          Each link lets one person join. Invite people you know are real. If someone you invite
          spams the wall, the people they invited can be removed too.
        </p>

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
                    <code className="invite-link">{inviteLink(invite.code)}</code>
                    <CopyButton text={inviteLink(invite.code)} />
                  </>
                )}
              </li>
            ))}
          </ul>
        ) : null}

        <div className="form-row">
          <span className="gate-note">
            {loading ? 'Loading…' : left === 1 ? '1 invite left' : `${left} invites left`}
          </span>
          <button
            type="button"
            className="button-primary"
            onClick={() => void handleCreate()}
            disabled={loading || creating || left <= 0}
          >
            {creating ? 'Making a link…' : 'Create an invite link'}
          </button>
        </div>
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </section>
  );
}
