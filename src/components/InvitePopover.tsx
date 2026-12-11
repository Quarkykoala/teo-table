/** Lightweight header invite popover listing unused codes and joined invitees. */

import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { errorMessage, listMyInvites } from '../api';
import type { InviteView } from '../types';
import { formatRelativeTime } from '../utils/time';
import { CopyButton, displayInviteCode, inviteLink } from './InvitesPanel';

interface InvitePopoverProps {
  invitesLeft: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onInvitesLeftChange: (invitesLeft: number) => void;
}

export function InvitePopover({
  invitesLeft,
  open,
  onOpenChange,
  onInvitesLeftChange,
}: InvitePopoverProps) {
  const [invites, setInvites] = useState<InviteView[]>([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const wrapperRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const closeAndReturnFocus = (): void => {
    onOpenChange(false);
    triggerRef.current?.focus();
  };

  useEffect(() => {
    if (!open) {
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    listMyInvites()
      .then((result) => {
        if (!cancelled) {
          setInvites(result.invites);
          setLoaded(true);
          onInvitesLeftChange(result.invitesLeft);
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
  }, [open, onInvitesLeftChange]);

  useEffect(() => {
    if (!open) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onOpenChange(false);
        triggerRef.current?.focus();
      }
    };

    const handlePointerDown = (event: MouseEvent): void => {
      const target = event.target as HTMLElement | null;
      if (!target) {
        return;
      }
      if (wrapperRef.current?.contains(target)) {
        return;
      }
      if (target.closest('[data-invites-trigger="true"]')) {
        return;
      }
      const focusWasInside =
        document.activeElement instanceof Node &&
        Boolean(wrapperRef.current?.contains(document.activeElement));
      onOpenChange(false);
      const clickedInteractive = Boolean(
        target.closest('a, button, input, textarea, select, [tabindex]'),
      );
      if (focusWasInside || !clickedInteractive) {
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handlePointerDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [open, onOpenChange]);

  const unusedInvites = invites.filter((invite) => invite.joinedName === null);
  const joinedInvites = invites.filter((invite) => invite.joinedName !== null);
  const remainingCount = loaded ? unusedInvites.length : invitesLeft;

  return (
    <div className="header-invites" ref={wrapperRef}>
      <button
        ref={triggerRef}
        type="button"
        className={open ? 'wall-invites-button is-open' : 'wall-invites-button'}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls="header-invites-popover"
        onClick={() => onOpenChange(!open)}
      >
        Invites ({remainingCount})
      </button>

      {open ? (
        <div
          id="header-invites-popover"
          className="invites-popover"
          role="dialog"
          aria-label="Invite people"
        >
          <div className="invites-popover-head">
            <h2 className="invites-popover-title">Invite people</h2>
            <button
              type="button"
              className="invites-popover-close"
              aria-label="Close invites"
              onClick={closeAndReturnFocus}
            >
              <X className="invites-popover-close-icon" aria-hidden="true" />
            </button>
          </div>

          <div className="invites-popover-body">
            <p className="invites-popover-note">
              Share a code or link with someone you know is real. Each code lets one person in.
            </p>

            {loading && !loaded ? (
              <p className="gate-note" role="status">
                Loading invites…
              </p>
            ) : null}

            {error ? (
              <p className="form-error" role="alert">
                {error}
              </p>
            ) : null}

            {loaded && unusedInvites.length > 0 ? (
              <ul className="invite-list invites-popover-list">
                {unusedInvites.map((invite) => (
                  <li className="invite-row" key={invite.code}>
                    <code className="invite-code">{displayInviteCode(invite.code)}</code>
                    <span className="invite-actions">
                      <CopyButton text={displayInviteCode(invite.code)} label="Copy code" />
                      <CopyButton text={inviteLink(invite.code)} label="Copy link" />
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}

            {loaded && joinedInvites.length > 0 ? (
              <ul className="invite-list invites-popover-joined">
                {joinedInvites.map((invite) => (
                  <li className="invite-row" key={invite.code}>
                    <span className="invite-joined">{invite.joinedName} joined</span>
                    <span className="meta">
                      {invite.joinedAt ? formatRelativeTime(invite.joinedAt) : ''}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}

            {loaded ? (
              <p className="gate-note invites-popover-foot">
                {remainingCount === 1
                  ? '1 code left to share'
                  : `${remainingCount} codes left to share`}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
