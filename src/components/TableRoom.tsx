/**
 * Rooms after a table (spec 007): the opt-in pop-up, the waiting/lapsed notes,
 * the room itself, and the leave and report flows. Nobody is moved into a room
 * without saying yes, and either person can leave at any time.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import { errorMessage, getCurrentRoom, isUnauthorizedError, leaveRoom, reportRoom, sendRoomMessage } from '../api';
import type { RoomClosedReason, RoomInviteState, RoomMessage, RoomView, TableAnswerInput } from '../types';
import { countryName } from '../utils/country';
import { CountryFlag } from './CountryFlag';
import { HumanTextarea } from './HumanTextarea';
import { useComposeStats } from './useComposeStats';

const ROOM_POLL_MS = 3_000;
const MAX_MESSAGE_LENGTH = 1_000;

function Country({ code }: { code: string }): ReactNode {
  return (
    <>
      <CountryFlag code={code} />
      {countryName(code)}
    </>
  );
}

function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

export function formatRoomTimeLeft(ms: number): string {
  const minutes = Math.max(0, Math.ceil(ms / 60_000));
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest > 0 ? `${hours} h ${rest} min left` : `${hours} h left`;
  }
  return `${minutes} min left`;
}

interface DialogProps {
  labelledBy: string;
  describedBy?: string;
  onClose: () => void;
  children: ReactNode;
}

/** A modal dialog: focus moves in, Tab stays inside, Esc and the backdrop close it, focus returns after. */
function Dialog({ labelledBy, describedBy, onClose, children }: DialogProps) {
  const cardRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // The calm choice gets focus (Not now, Stay), so pressing Enter never opts anyone in or out by accident.
    const first =
      cardRef.current?.querySelector<HTMLElement>('[data-autofocus]') ??
      cardRef.current?.querySelector<HTMLElement>('button, [href], input, textarea');
    first?.focus();
    return () => {
      if (previous && document.contains(previous)) {
        previous.focus();
      }
    };
  }, []);

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onCloseRef.current();
      return;
    }
    if (event.key !== 'Tab' || !cardRef.current) {
      return;
    }
    const focusable = [
      ...cardRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled])'),
    ];
    if (focusable.length === 0) {
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      onKeyDown={handleKeyDown}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onCloseRef.current();
        }
      }}
    >
      <section className="box modal-card room-dialog" ref={cardRef}>
        {children}
      </section>
    </div>
  );
}

interface RoomInviteDialogProps {
  partnerCountry: string;
  busy: boolean;
  error: string | null;
  onJoin: () => void;
  onNotNow: () => void;
}

export function RoomInviteDialog({ partnerCountry, busy, error, onJoin, onNotNow }: RoomInviteDialogProps) {
  return (
    <Dialog labelledBy="room-invite-title" describedBy="room-invite-copy" onClose={() => !busy && onNotNow()}>
      <h2 className="box-head" id="room-invite-title">
        Keep talking with <Country code={partnerCountry} />?
      </h2>
      <div className="box-body">
        <p className="help-text" id="room-invite-copy">
          You can open a private room together. They only find out if you both say yes. You can leave
          whenever you like.
        </p>
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="form-row form-row-end room-dialog-actions">
          <button type="button" className="button-secondary" onClick={onNotNow} disabled={busy} data-autofocus>
            Not now
          </button>
          <button type="button" className="button-primary" onClick={onJoin} disabled={busy}>
            {busy ? 'One moment…' : 'Join the room'}
          </button>
        </div>
      </div>
    </Dialog>
  );
}

interface RoomInviteNoteProps {
  invite: RoomInviteState;
  partnerCountry: string;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
}

/** The inline line under the reveal while waiting for the other person, or after the window lapses. */
export function RoomInviteNote({ invite, partnerCountry, busy, error, onCancel }: RoomInviteNoteProps) {
  if (invite.state === 'waiting') {
    return (
      <div className="room-invite-note" role="status">
        <p>
          Waiting for <Country code={partnerCountry} />… If they join too, the room opens here.
        </p>
        <button type="button" className="link-button" onClick={onCancel} disabled={busy}>
          {busy ? 'Cancelling…' : 'Cancel'}
        </button>
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    );
  }
  if (invite.state === 'lapsed') {
    return (
      <p className="room-invite-note" role="status">
        The room didn’t open this time.
      </p>
    );
  }
  return null;
}

interface LeaveDialogProps {
  busy: boolean;
  error: string | null;
  onLeave: (block: boolean) => void;
  onStay: () => void;
}

function LeaveDialog({ busy, error, onLeave, onStay }: LeaveDialogProps) {
  const [block, setBlock] = useState(false);
  return (
    <Dialog labelledBy="room-leave-title" describedBy="room-leave-copy" onClose={() => !busy && onStay()}>
      <h2 className="box-head" id="room-leave-title">
        Leave this room?
      </h2>
      <div className="box-body">
        <p className="help-text" id="room-leave-copy">
          The conversation ends for both of you. You don’t need to give a reason.
        </p>
        <label className="room-block-check">
          <input type="checkbox" checked={block} onChange={(event) => setBlock(event.target.checked)} disabled={busy} />
          Don’t pair me with them again
        </label>
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="form-row form-row-end room-dialog-actions">
          <button type="button" className="button-secondary" onClick={onStay} disabled={busy} data-autofocus>
            Stay
          </button>
          <button type="button" className="button-primary" onClick={() => onLeave(block)} disabled={busy}>
            {busy ? 'Leaving…' : 'Leave'}
          </button>
        </div>
      </div>
    </Dialog>
  );
}

function closedCopy(reason: RoomClosedReason, partnerCountry: string): ReactNode {
  switch (reason) {
    case 'partner_left':
      return (
        <>
          <Country code={partnerCountry} /> left the room. The conversation has ended.
        </>
      );
    case 'expired':
      return 'This room has closed. Rooms last 24 hours.';
    case 'reported':
      return 'You reported this conversation and left the room. You won’t be paired with them again.';
    default:
      return 'You left the room. The conversation has ended.';
  }
}

interface RoomClosedProps {
  room: RoomView;
  joining: boolean;
  onAnotherTable: () => void;
  onDone: () => void;
}

export function RoomClosed({ room, joining, onAnotherTable, onDone }: RoomClosedProps) {
  const reason = room.closed?.reason ?? 'expired';
  const [reporting, setReporting] = useState(false);
  const [reported, setReported] = useState(reason === 'reported');
  const [error, setError] = useState<string | null>(null);

  const handleReport = async (): Promise<void> => {
    setReporting(true);
    setError(null);
    try {
      await reportRoom(room.id);
      setReported(true);
    } catch (err) {
      setError(isUnauthorizedError(err) ? 'Your session expired. Sign in again to report.' : errorMessage(err));
    } finally {
      setReporting(false);
    }
  };

  return (
    <section className="box room-closed" aria-labelledby="room-closed-heading">
      <h2 className="box-head" id="room-closed-heading">
        The room has closed
      </h2>
      <div className="box-body">
        <p className="help-text" role="status">
          {closedCopy(reason, room.partnerCountry)}
        </p>
        {reported && reason !== 'reported' ? (
          <p className="form-note" role="status">
            Reported. You won’t be paired with them again.
          </p>
        ) : null}
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="table-revealed-actions">
          {!reported ? (
            <button type="button" className="report-link" onClick={() => void handleReport()} disabled={reporting}>
              {reporting ? 'Reporting…' : 'Report'}
            </button>
          ) : null}
          <button type="button" className="button-secondary" onClick={onDone}>
            Done
          </button>
          <button type="button" className="button-primary" onClick={onAnotherTable} disabled={joining}>
            {joining ? 'Finding someone…' : 'Another table'}
          </button>
        </div>
      </div>
    </section>
  );
}

interface RoomComposerProps {
  roomId: string;
  disabled: boolean;
  onSent: (message: RoomMessage) => void;
}

function RoomComposer({ roomId, disabled, onSent }: RoomComposerProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tracker = useComposeStats();

  const send = async (): Promise<void> => {
    const trimmed = text.trim();
    if (trimmed.length === 0 || sending) {
      return;
    }
    if (trimmed.length > MAX_MESSAGE_LENGTH) {
      setError(`Messages can be at most ${MAX_MESSAGE_LENGTH} characters.`);
      return;
    }
    setSending(true);
    setError(null);
    const stats = tracker.snapshot();
    const input: TableAnswerInput = { body: trimmed, composeMs: stats.composeMs, keystrokes: stats.keystrokes };
    if (stats.spokenChars > 0) {
      input.spokenChars = stats.spokenChars;
      input.spokenMs = stats.spokenMs;
    }
    try {
      const result = await sendRoomMessage(roomId, input);
      tracker.reset();
      setText('');
      onSent(result.message);
    } catch (err) {
      setError(isUnauthorizedError(err) ? 'Your session expired. Sign in again to send.' : errorMessage(err));
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    void send();
  };

  return (
    <form
      className="room-composer"
      onSubmit={handleSubmit}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          void send();
        }
      }}
      noValidate
    >
      <HumanTextarea
        id={`room-message-${roomId}`}
        label="Your message"
        labelHidden
        value={text}
        onChange={(value) => {
          setText(value);
          if (error) setError(null);
        }}
        maxLength={MAX_MESSAGE_LENGTH}
        rows={2}
        placeholder="Write a message…"
        hint="Typed or spoken by you. No links or contact details."
        disabled={disabled || sending}
        tracker={tracker}
      />
      <div className="form-row form-row-end">
        <button type="submit" className="button-primary" disabled={disabled || sending || text.trim().length === 0}>
          {sending ? 'Sending…' : 'Send'}
        </button>
      </div>
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}

interface RoomScreenProps {
  initial: RoomView;
  signedIn: boolean;
  onClosed: (room: RoomView) => void;
}

/** The open room: messages, the composer, time left, and Leave/Report that are always reachable. */
export function RoomScreen({ initial, signedIn, onClosed }: RoomScreenProps) {
  const [messages, setMessages] = useState<RoomMessage[]>(initial.messages);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [busy, setBusy] = useState<'leaving' | 'reporting' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const lastIdRef = useRef(initial.messages.at(-1)?.id ?? 0);
  const listRef = useRef<HTMLOListElement | null>(null);
  const onClosedRef = useRef(onClosed);
  onClosedRef.current = onClosed;
  const now = useNow(30_000);

  const addMessages = useCallback((incoming: RoomMessage[]): void => {
    if (incoming.length === 0) return;
    setMessages((previous) => {
      const seen = new Set(previous.map((message) => message.id));
      const fresh = incoming.filter((message) => !seen.has(message.id));
      if (fresh.length === 0) return previous;
      return [...previous, ...fresh].sort((a, b) => a.id - b.id);
    });
    lastIdRef.current = Math.max(lastIdRef.current, ...incoming.map((message) => message.id));
  }, []);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const poll = async (): Promise<void> => {
      if (document.visibilityState === 'visible') {
        try {
          const current = await getCurrentRoom(lastIdRef.current);
          if (cancelled) return;
          if (current.status === 'open' && current.room?.id === initial.id) {
            addMessages(current.room.messages);
          } else if (current.room && current.room.id === initial.id && current.room.closed) {
            onClosedRef.current(current.room);
            return;
          } else if (current.status === 'none') {
            onClosedRef.current({ ...initial, messages: [], closed: { reason: 'expired' } });
            return;
          }
        } catch {
          // A missed poll is fine; the next one catches up.
        }
      }
      if (!cancelled) timer = setTimeout(() => void poll(), ROOM_POLL_MS);
    };
    timer = setTimeout(() => void poll(), ROOM_POLL_MS);
    return () => {
      cancelled = true;
      if (timer !== null) clearTimeout(timer);
    };
  }, [initial, addMessages]);

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages.length]);

  const handleLeave = async (block: boolean): Promise<void> => {
    setBusy('leaving');
    setError(null);
    try {
      await leaveRoom(initial.id, block);
      setLeaveOpen(false);
      onClosedRef.current({ ...initial, messages: [], closed: { reason: 'left' } });
    } catch (err) {
      setError(isUnauthorizedError(err) ? 'Your session expired. Sign in again to leave.' : errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const handleReport = async (): Promise<void> => {
    setBusy('reporting');
    setError(null);
    try {
      await reportRoom(initial.id);
      onClosedRef.current({ ...initial, messages: [], closed: { reason: 'reported' } });
    } catch (err) {
      setError(isUnauthorizedError(err) ? 'Your session expired. Sign in again to report.' : errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="box room" aria-labelledby="room-heading">
      <div className="room-head">
        <div>
          <h2 className="room-title" id="room-heading">
            Your room with <Country code={initial.partnerCountry} />
          </h2>
          <p className="meta">{formatRoomTimeLeft(initial.expiresAt - now)}</p>
        </div>
        <div className="room-head-actions">
          <button
            type="button"
            className="report-link"
            onClick={() => void handleReport()}
            disabled={busy !== null}
          >
            {busy === 'reporting' ? 'Reporting…' : 'Report'}
          </button>
          <button type="button" className="button-secondary" onClick={() => setLeaveOpen(true)} disabled={busy !== null}>
            Leave room
          </button>
        </div>
      </div>
      <div className="box-body">
        <p className="room-prompt">
          <span className="table-answer-label">
            {initial.kind === 'drop' ? 'From the nightly drop' : 'Your table’s question'}
          </span>
          {initial.prompt}
        </p>
        {error && !leaveOpen ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
        <ol className="room-messages" ref={listRef} aria-label="Messages" aria-live="polite">
          {messages.length === 0 ? (
            <li className="room-empty">Say hello. Only the two of you can see this room.</li>
          ) : (
            messages.map((message) => (
              <li key={message.id} className={message.mine ? 'room-message is-mine' : 'room-message'}>
                <span className="visually-hidden">{message.mine ? 'You: ' : 'Them: '}</span>
                <p className="room-message-text">{message.body}</p>
              </li>
            ))
          )}
        </ol>
        <RoomComposer roomId={initial.id} disabled={!signedIn || busy !== null} onSent={(message) => addMessages([message])} />
      </div>
      {leaveOpen ? (
        <LeaveDialog
          busy={busy === 'leaving'}
          error={error}
          onLeave={(block) => void handleLeave(block)}
          onStay={() => {
            setLeaveOpen(false);
            setError(null);
          }}
        />
      ) : null}
    </section>
  );
}
