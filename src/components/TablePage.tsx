/** /table — Table for two: two members get the same prompt, answer blind, and reveal together. */

import { KeyRound } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import {
  decideRoom,
  errorMessage,
  getCountryGuess,
  getCurrentRoom,
  getCurrentTable,
  isUnauthorizedError,
  joinTable,
  leaveTableQueue,
  reportTable,
  sendTableDraft,
  submitTableAnswer,
  updateCountry,
} from '../api';
import type { RoomView, TableAnswerInput, TableView, WallUser } from '../types';
import { countryName, countryOptions } from '../utils/country';
import { formatComposeTime } from '../utils/time';
import { CountryFlag } from './CountryFlag';
import { HumanTextarea } from './HumanTextarea';
import { SessionRecoveryBar } from './SessionRecoveryBar';
import { RoomClosed, RoomInviteDialog, RoomInviteNote, RoomScreen } from './TableRoom';
import { useComposeStats, type ComposeStats } from './useComposeStats';

const POLL_INTERVAL_MS = 3_000;
/** While seated and writing, check the partner's side more often so the meter keeps up. */
const SEATED_POLL_INTERVAL_MS = 1_500;
/** Matches TABLE_DRAFT_INTERVAL_MS on the server. */
const DRAFT_INTERVAL_MS = 1_000;
const MIN_ANSWER_LENGTH = 2;
const MAX_ANSWER_LENGTH = 2_000;
const DISMISSED_ROOM_KEY = 'tt-room-dismissed';
/** Mirrors ROOM_MIN_COMPATIBILITY in src/server/rooms.ts; the server decides. */
const ROOM_MIN_COMPATIBILITY = 80;

function readDismissedRoom(): string | null {
  try {
    return sessionStorage.getItem(DISMISSED_ROOM_KEY);
  } catch {
    return null;
  }
}

interface TablePageProps {
  me: WallUser | null;
  signedIn: boolean;
  sessionExpired: boolean;
  onReauth: () => Promise<boolean>;
  signingIn: boolean;
  signInError: string | null;
  onSignIn: () => void;
  onMeUpdated: (user: WallUser) => void;
}

function TableMeter({ meter, final = false }: { meter: number | null; final?: boolean }): ReactNode {
  const clamped = meter === null ? 0 : Math.max(0, Math.min(100, meter));
  const valueText = meter === null ? 'warming up' : `${meter}%`;
  return (
    <div className={final ? 'table-meter is-final' : 'table-meter'}>
      <div className="table-meter-head">
        <span className="table-meter-caption">
          {final ? 'Final compatibility' : 'Compatibility'}
        </span>
        <span className="table-meter-value">{valueText}</span>
      </div>
      <div
        className="table-meter-track"
        role="progressbar"
        aria-label="Compatibility meter"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={clamped}
        aria-valuetext={valueText}
      >
        <div className="table-meter-fill" style={{ width: `${clamped}%` }} />
      </div>
    </div>
  );
}

function TableCountdown({ expiresAt }: { expiresAt: number }): ReactNode {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [expiresAt]);

  const remainingSeconds = Math.max(0, Math.ceil((expiresAt - now) / 1000));
  const minutes = Math.floor(remainingSeconds / 60);
  const seconds = remainingSeconds % 60;
  const label = `${minutes}:${String(seconds).padStart(2, '0')}`;

  return (
    <span className="table-countdown" role="timer" aria-label={`${label} left`}>
      {label}
    </span>
  );
}

function CountryText({ code }: { code: string }): ReactNode {
  return (
    <>
      <CountryFlag code={code} />
      {countryName(code)}
    </>
  );
}

interface TableAnswerComposerProps {
  tableId: string;
  disabled: boolean;
  sessionExpired: boolean;
  onReauth: () => Promise<boolean>;
  onMeter: (meter: number | null) => void;
  onSubmitted: (table: TableView) => void;
}

function TableAnswerComposer({
  tableId,
  disabled,
  sessionExpired,
  onReauth,
  onMeter,
  onSubmitted,
}: TableAnswerComposerProps) {
  const [text, setText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsReauth, setNeedsReauth] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [reauthError, setReauthError] = useState<string | null>(null);
  const tracker = useComposeStats();
  const pendingStatsRef = useRef<ComposeStats | null>(null);
  const aliveRef = useRef(true);
  const latestTextRef = useRef('');
  const lastDraftSentAtRef = useRef(0);
  const draftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draftInFlightRef = useRef(false);
  const draftPendingRef = useRef(false);
  const draftDisabledRef = useRef(disabled || submitting);
  draftDisabledRef.current = disabled || submitting;

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      if (draftTimerRef.current !== null) {
        clearTimeout(draftTimerRef.current);
        draftTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!sessionExpired && needsReauth) {
      setNeedsReauth(false);
      setReauthError(null);
    }
  }, [sessionExpired, needsReauth]);

  function armDraftTimer(wait: number): void {
    if (draftTimerRef.current !== null) {
      clearTimeout(draftTimerRef.current);
    }
    draftTimerRef.current = setTimeout(() => {
      draftTimerRef.current = null;
      void runDraft();
    }, wait);
  }

  async function runDraft(): Promise<void> {
    if (draftDisabledRef.current || !aliveRef.current) {
      draftPendingRef.current = false;
      return;
    }
    if (draftInFlightRef.current) {
      draftPendingRef.current = true;
      return;
    }
    draftInFlightRef.current = true;
    lastDraftSentAtRef.current = Date.now();
    const textToSend = latestTextRef.current;
    try {
      const result = await sendTableDraft(tableId, textToSend);
      if (aliveRef.current) {
        const nextMeter =
          result && (typeof result.meter === 'number' || result.meter === null) ? result.meter : null;
        onMeter(nextMeter);
      }
    } catch {
      // Drafts are best-effort; the meter catches up on the next successful send.
    } finally {
      draftInFlightRef.current = false;
      if (aliveRef.current && draftPendingRef.current && !draftDisabledRef.current) {
        draftPendingRef.current = false;
        const elapsed = Date.now() - lastDraftSentAtRef.current;
        armDraftTimer(Math.max(0, DRAFT_INTERVAL_MS - elapsed));
      }
    }
  }

  function scheduleDraft(): void {
    if (draftDisabledRef.current || !aliveRef.current) {
      return;
    }
    const elapsed = Date.now() - lastDraftSentAtRef.current;
    const wait = Math.max(0, DRAFT_INTERVAL_MS - elapsed);
    if (wait === 0) {
      if (draftTimerRef.current !== null) {
        clearTimeout(draftTimerRef.current);
        draftTimerRef.current = null;
      }
      void runDraft();
      return;
    }
    if (draftTimerRef.current === null) {
      armDraftTimer(wait);
    }
  }

  const handleChange = (value: string): void => {
    setText(value);
    latestTextRef.current = value;
    pendingStatsRef.current = null;
    if (error) {
      setError(null);
    }
    scheduleDraft();
  };

  const submit = async (statsOverride?: ComposeStats): Promise<void> => {
    const trimmed = text.trim();
    if (trimmed.length < MIN_ANSWER_LENGTH) {
      setError('Write at least 2 characters.');
      return;
    }
    if (trimmed.length > MAX_ANSWER_LENGTH) {
      setError(`Answers can be at most ${MAX_ANSWER_LENGTH} characters.`);
      return;
    }

    setSubmitting(true);
    setError(null);
    setReauthError(null);
    draftDisabledRef.current = true;
    if (draftTimerRef.current !== null) {
      clearTimeout(draftTimerRef.current);
      draftTimerRef.current = null;
    }

    const stats = statsOverride ?? tracker.snapshot();
    const input: TableAnswerInput = {
      body: trimmed,
      composeMs: stats.composeMs,
      keystrokes: stats.keystrokes,
    };
    if (stats.spokenChars > 0) {
      input.spokenChars = stats.spokenChars;
    }

    try {
      const result = await submitTableAnswer(tableId, input);
      if (!aliveRef.current) {
        return;
      }
      const nextTable = result && result.table;
      if (!nextTable || typeof nextTable.id !== 'string') {
        setError('Could not submit your answer. Please try again.');
        return;
      }
      setNeedsReauth(false);
      pendingStatsRef.current = null;
      tracker.reset();
      setText('');
      latestTextRef.current = '';
      onSubmitted(nextTable);
    } catch (err) {
      if (!aliveRef.current) {
        return;
      }
      if (isUnauthorizedError(err)) {
        pendingStatsRef.current = stats;
        setNeedsReauth(true);
        setError(null);
      } else {
        setError(errorMessage(err));
      }
    } finally {
      draftDisabledRef.current = disabled;
      if (aliveRef.current) {
        setSubmitting(false);
      }
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    await submit();
  };

  const handleReauthAndRetry = async (): Promise<void> => {
    if (retrying || submitting) {
      return;
    }
    setRetrying(true);
    setReauthError(null);
    try {
      const signedIn = await onReauth();
      if (signedIn) {
        setNeedsReauth(false);
        await submit(pendingStatsRef.current ?? undefined);
      }
    } catch (err) {
      setReauthError(errorMessage(err));
    } finally {
      if (aliveRef.current) {
        setRetrying(false);
      }
    }
  };

  return (
    <form className="table-answer-form" onSubmit={handleSubmit} noValidate>
      <HumanTextarea
        id={`table-answer-${tableId}`}
        label="Your answer"
        labelHidden
        value={text}
        onChange={handleChange}
        maxLength={MAX_ANSWER_LENGTH}
        rows={3}
        placeholder="Write your answer…"
        hint="2–2000 characters, typed or spoken by you"
        disabled={disabled || submitting || retrying}
        tracker={tracker}
      />
      <div className="form-row">
        <span className="table-composer-note">Only you can see this until you both finish.</span>
        <button type="submit" className="button-primary" disabled={disabled || submitting || retrying}>
          {submitting ? 'Submitting…' : 'Submit answer'}
        </button>
      </div>
      {needsReauth ? (
        <SessionRecoveryBar
          retrying={retrying}
          error={reauthError}
          onRetry={() => void handleReauthAndRetry()}
        />
      ) : null}
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}

export function TablePage({
  me,
  signedIn,
  sessionExpired,
  onReauth,
  signingIn,
  signInError,
  onSignIn,
  onMeUpdated,
}: TablePageProps) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [table, setTable] = useState<TableView | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [queueExpired, setQueueExpired] = useState(false);
  const [busy, setBusy] = useState<'joining' | 'leaving' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [reporting, setReporting] = useState(false);
  const [reportedTableId, setReportedTableId] = useState<string | null>(null);
  const [reportError, setReportError] = useState<string | null>(null);
  const [reportNotice, setReportNotice] = useState<string | null>(null);

  const [countryChoice, setCountryChoice] = useState('');
  const [guessedCountry, setGuessedCountry] = useState<string | null>(null);
  const guessRequestedRef = useRef(false);
  const [savingCountry, setSavingCountry] = useState(false);
  const [countryError, setCountryError] = useState<string | null>(null);
  const [countryNeedsReauth, setCountryNeedsReauth] = useState(false);
  const [countryRetrying, setCountryRetrying] = useState(false);

  const [recovering, setRecovering] = useState(false);
  const [recoverError, setRecoverError] = useState<string | null>(null);

  const [room, setRoom] = useState<RoomView | null>(null);
  const [dismissedRoomId, setDismissedRoomId] = useState<string | null>(() => readDismissedRoom());
  const [roomBusy, setRoomBusy] = useState(false);
  const [roomError, setRoomError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const hasLoadedRef = useRef(false);
  const waitingRef = useRef(waiting);
  const countries = useMemo(() => countryOptions(), []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    waitingRef.current = waiting;
  }, [waiting]);

  const myCountry = me?.country ?? null;

  // Pre-fill the picker from the connection's country. The member still confirms it with Continue.
  useEffect(() => {
    if (!signedIn || myCountry || guessRequestedRef.current) {
      return;
    }
    guessRequestedRef.current = true;
    void getCountryGuess()
      .then((guess) => {
        const code = guess?.country ?? null;
        if (!mountedRef.current || !code || !countries.some((option) => option.code === code)) {
          return;
        }
        setGuessedCountry(code);
        setCountryChoice((current) => current || code);
      })
      .catch(() => {
        // No guess: the member just picks from the list.
      });
  }, [signedIn, myCountry, countries]);

  const loadCurrent = useCallback(async (showLoading: boolean): Promise<void> => {
    if (showLoading) {
      setStatus('loading');
    }
    setLoadError(null);
    try {
      const current = await getCurrentTable();
      if (!mountedRef.current) {
        return;
      }
      if (current.status === 'seated' && current.table) {
        setTable(current.table);
        setWaiting(false);
        setQueueExpired(false);
      } else if (current.status === 'waiting') {
        setTable(null);
        setWaiting(true);
        setQueueExpired(false);
      } else {
        setTable(null);
        setWaiting(false);
        setQueueExpired(false);
      }
      setStatus('ready');
    } catch (err) {
      if (!mountedRef.current) {
        return;
      }
      if (showLoading) {
        setLoadError(errorMessage(err));
        setStatus('error');
      }
    }
  }, []);

  const loadRoom = useCallback(async (): Promise<void> => {
    try {
      const current = await getCurrentRoom();
      if (!mountedRef.current) {
        return;
      }
      setRoom(current.status !== 'none' && current.room ? current.room : null);
    } catch {
      // The table view still works; the room loads on the next try.
    }
  }, []);

  useEffect(() => {
    if (signedIn) {
      void loadRoom();
    }
  }, [signedIn, loadRoom]);

  const openedRoomId = table?.roomInvite?.state === 'opened' ? table.roomInvite.roomId : null;
  useEffect(() => {
    if (openedRoomId && room?.id !== openedRoomId) {
      void loadRoom();
    }
  }, [openedRoomId, room?.id, loadRoom]);

  const dismissRoom = useCallback((roomId: string): void => {
    setDismissedRoomId(roomId);
    try {
      sessionStorage.setItem(DISMISSED_ROOM_KEY, roomId);
    } catch {
      // Private mode: the closed note simply shows again after a reload.
    }
  }, []);

  const handleRoomDecision = async (tableId: string, decision: 'yes' | 'no'): Promise<void> => {
    if (roomBusy) {
      return;
    }
    setRoomBusy(true);
    setRoomError(null);
    try {
      const result = await decideRoom(tableId, decision);
      if (!mountedRef.current) {
        return;
      }
      setTable((previous) =>
        previous && previous.id === tableId ? { ...previous, roomInvite: result.invite } : previous,
      );
    } catch (err) {
      if (!mountedRef.current) {
        return;
      }
      setRoomError(
        isUnauthorizedError(err) ? 'Your session expired. Sign in again to answer.' : errorMessage(err),
      );
      if (decision === 'no') {
        // Closing the pop-up must always close it, even if the server could not be reached.
        setTable((previous) =>
          previous && previous.id === tableId ? { ...previous, roomInvite: { state: 'declined' } } : previous,
        );
      }
    } finally {
      if (mountedRef.current) {
        setRoomBusy(false);
      }
    }
  };

  useEffect(() => {
    if (!signedIn) {
      return;
    }
    if (!myCountry) {
      hasLoadedRef.current = true;
      setStatus('ready');
      return;
    }
    const showLoading = !hasLoadedRef.current;
    hasLoadedRef.current = true;
    void loadCurrent(showLoading);
  }, [signedIn, loadCurrent, myCountry]);

  const shouldPoll =
    status === 'ready' &&
    signedIn &&
    (waiting ||
      (table !== null && !table.revealed && !table.expired) ||
      (table !== null && table.revealed && table.roomInvite?.state === 'waiting'));

  const pollEvery =
    table !== null && !table.revealed && !table.expired ? SEATED_POLL_INTERVAL_MS : POLL_INTERVAL_MS;

  useEffect(() => {
    if (!shouldPoll) {
      return;
    }
    let cancelled = false;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const pollOnce = async (): Promise<void> => {
      try {
        const current = await getCurrentTable();
        if (cancelled) {
          return;
        }
        if (current.status === 'seated' && current.table) {
          setTable(current.table);
          setWaiting(false);
          setQueueExpired(false);
        } else if (current.status === 'waiting') {
          setTable(null);
          setWaiting(true);
          setQueueExpired(false);
        } else {
          const wasWaiting = waitingRef.current;
          setTable(null);
          setWaiting(false);
          if (wasWaiting) {
            setQueueExpired(true);
            stopped = true;
          }
        }
        setStatus('ready');
        setLoadError(null);
      } catch {
        // Transient failures keep the current view; the next tick tries again.
      } finally {
        if (!cancelled && !stopped) {
          timer = setTimeout(() => {
            void pollOnce();
          }, pollEvery);
        }
      }
    };

    timer = setTimeout(() => {
      void pollOnce();
    }, pollEvery);

    return () => {
      cancelled = true;
      if (timer !== null) {
        clearTimeout(timer);
      }
    };
  }, [shouldPoll, pollEvery]);

  const handleMeter = useCallback((meter: number | null): void => {
    setTable((previous) => (previous && previous.meter !== meter ? { ...previous, meter } : previous));
  }, []);

  const handleSubmitted = useCallback((next: TableView): void => {
    setReportError(null);
    setReportNotice(null);
    setActionError(null);
    setTable(next);
    setWaiting(false);
    setQueueExpired(false);
    setStatus('ready');
  }, []);

  const handleJoin = async (): Promise<void> => {
    if (busy !== null) {
      return;
    }
    setBusy('joining');
    setActionError(null);
    setReportError(null);
    setReportNotice(null);
    try {
      const result = await joinTable();
      if (!mountedRef.current) {
        return;
      }
      if (result.status === 'seated' && result.table) {
        setTable(result.table);
        setWaiting(false);
      } else {
        setTable(null);
        setWaiting(true);
      }
      setQueueExpired(false);
      setStatus('ready');
      setLoadError(null);
    } catch (err) {
      if (!mountedRef.current) {
        return;
      }
      setActionError(errorMessage(err));
    } finally {
      if (mountedRef.current) {
        setBusy(null);
      }
    }
  };

  const handleLeave = async (): Promise<void> => {
    if (busy !== null) {
      return;
    }
    setBusy('leaving');
    setActionError(null);
    try {
      await leaveTableQueue();
      if (!mountedRef.current) {
        return;
      }
      setWaiting(false);
      setQueueExpired(false);
      setTable(null);
    } catch (err) {
      if (!mountedRef.current) {
        return;
      }
      setActionError(errorMessage(err));
    } finally {
      if (mountedRef.current) {
        setBusy(null);
      }
    }
  };

  const handleReport = async (currentTable: TableView): Promise<void> => {
    if (reporting || reportedTableId === currentTable.id) {
      return;
    }
    setReporting(true);
    setReportError(null);
    setReportNotice(null);
    try {
      await reportTable(currentTable.id);
      if (!mountedRef.current) {
        return;
      }
      setReportedTableId(currentTable.id);
      setReportNotice('Reported. Their answer is hidden from you.');
    } catch (err) {
      if (!mountedRef.current) {
        return;
      }
      setReportError(
        isUnauthorizedError(err)
          ? 'Your session expired. Sign in again to report.'
          : errorMessage(err),
      );
    } finally {
      if (mountedRef.current) {
        setReporting(false);
      }
    }
  };

  const saveCountry = async (code: string | null): Promise<void> => {
    setSavingCountry(true);
    setCountryError(null);
    try {
      const saved = await updateCountry(code);
      if (!mountedRef.current) {
        return;
      }
      setCountryNeedsReauth(false);
      const base: WallUser = me ?? { signedIn: true, displayName: null, invitesLeft: 0 };
      const updated: WallUser = {
        ...base,
        ...saved,
        country: saved && saved.country !== undefined ? saved.country : code,
      };
      onMeUpdated(updated);
      if (code !== null) {
        setCountryChoice(code);
      }
    } catch (err) {
      if (!mountedRef.current) {
        return;
      }
      if (isUnauthorizedError(err)) {
        setCountryNeedsReauth(true);
        setCountryError(null);
      } else {
        setCountryError(errorMessage(err));
      }
    } finally {
      if (mountedRef.current) {
        setSavingCountry(false);
      }
    }
  };

  const handleCountrySubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!countryChoice || savingCountry || countryRetrying) {
      return;
    }
    await saveCountry(countryChoice);
  };

  const handleClearCountry = async (): Promise<void> => {
    if (savingCountry || countryRetrying || busy !== null || !signedIn) {
      return;
    }
    setActionError(null);
    await saveCountry(null);
  };

  const handleCountryReauthRetry = async (): Promise<void> => {
    if (countryRetrying || savingCountry) {
      return;
    }
    setCountryRetrying(true);
    setCountryError(null);
    try {
      const signedInAgain = await onReauth();
      if (signedInAgain) {
        setCountryNeedsReauth(false);
        if (countryChoice) {
          await saveCountry(countryChoice);
        }
      }
    } catch (err) {
      if (mountedRef.current) {
        setCountryError(errorMessage(err));
      }
    } finally {
      if (mountedRef.current) {
        setCountryRetrying(false);
      }
    }
  };

  const handleRecover = async (): Promise<void> => {
    if (recovering) {
      return;
    }
    setRecovering(true);
    setRecoverError(null);
    try {
      await onReauth();
    } catch (err) {
      if (mountedRef.current) {
        setRecoverError(errorMessage(err));
      }
    } finally {
      if (mountedRef.current) {
        setRecovering(false);
      }
    }
  };

  function renderCountryPicker(): ReactNode {
    return (
      <section className="box" aria-labelledby="table-country-heading">
        <h2 className="box-head" id="table-country-heading">
          Where are you writing from?
        </h2>
        <form className="box-body" onSubmit={handleCountrySubmit} noValidate>
          <p className="help-text">
            Pick your country. Your partner only ever sees this, never your name.
          </p>
          <label className="field-label" htmlFor="table-country-select">
            Your country
          </label>
          <select
            id="table-country-select"
            className="wall-input table-country-select"
            value={countryChoice}
            aria-describedby={guessedCountry && countryChoice === guessedCountry ? 'table-country-guess' : undefined}
            onChange={(event) => {
              setCountryChoice(event.target.value);
              if (countryError) {
                setCountryError(null);
              }
            }}
            disabled={savingCountry || countryRetrying || !signedIn}
          >
            <option value="">Choose a country…</option>
            {countries.map((option) => (
              <option key={option.code} value={option.code}>
                {option.name}
              </option>
            ))}
          </select>
          {guessedCountry && countryChoice === guessedCountry ? (
            <p className="help-text country-guess-note" id="table-country-guess">
              Suggested from your internet connection. If you use a VPN, check it’s right.
            </p>
          ) : null}
          {countryError ? (
            <p className="form-error" role="alert">
              {countryError}
            </p>
          ) : null}
          {countryNeedsReauth ? (
            <SessionRecoveryBar
              message="Your session expired."
              retrying={countryRetrying}
              error={countryError}
              onRetry={() => void handleCountryReauthRetry()}
            />
          ) : null}
          <div className="form-row form-row-end">
            <button
              type="submit"
              className="button-primary"
              disabled={!countryChoice || savingCountry || countryRetrying || !signedIn}
            >
              {savingCountry ? 'Saving…' : 'Continue'}
            </button>
          </div>
        </form>
      </section>
    );
  }

  function renderIdle(): ReactNode {
    return (
      <section className="box" aria-labelledby="table-idle-heading">
        <h2 className="box-head" id="table-idle-heading">
          Take a seat
        </h2>
        <div className="box-body">
          <p className="help-text">
            You and another member get the same question. You answer blind, and the
            answers reveal together.
          </p>
          <p className="table-country-line">
            Your country:{' '}
            <span className="table-country-label">
              {myCountry ? <CountryText code={myCountry} /> : ''}
            </span>
          </p>
          {actionError ? (
            <p className="form-error" role="alert">
              {actionError}
            </p>
          ) : null}
          {countryError ? (
            <p className="form-error" role="alert">
              {countryError}
            </p>
          ) : null}
          <div className="form-row">
            <button
              type="button"
              className="link-button"
              onClick={() => void handleClearCountry()}
              disabled={busy !== null || savingCountry || !signedIn}
            >
              Change country
            </button>
            <button
              type="button"
              className="button-primary"
              onClick={() => void handleJoin()}
              disabled={busy !== null || !signedIn}
            >
              {busy === 'joining' ? 'Finding someone…' : 'Find a partner'}
            </button>
          </div>
        </div>
      </section>
    );
  }

  function renderWaiting(): ReactNode {
    return (
      <section className="box table-waiting" aria-labelledby="table-waiting-heading">
        <h2 className="box-head" id="table-waiting-heading">
          Looking for someone to sit with…
        </h2>
        <div className="box-body">
          <p className="help-text" role="status">
            The door opens as soon as someone takes the other seat.
          </p>
          {actionError ? (
            <p className="form-error" role="alert">
              {actionError}
            </p>
          ) : null}
          <div className="form-row form-row-end">
            <button
              type="button"
              className="button-secondary"
              onClick={() => void handleLeave()}
              disabled={busy !== null || !signedIn}
            >
              {busy === 'leaving' ? 'Leaving…' : 'Leave'}
            </button>
          </div>
        </div>
      </section>
    );
  }

  function renderQueueExpired(): ReactNode {
    return (
      <section className="box table-queue-expired" aria-labelledby="table-queue-expired-heading">
        <h2 className="box-head" id="table-queue-expired-heading">
          No one came by
        </h2>
        <div className="box-body">
          <p className="help-text" role="status">
            No one came by in 10 minutes. The wall is still young; try again in
            a bit.
          </p>
          {actionError ? (
            <p className="form-error" role="alert">
              {actionError}
            </p>
          ) : null}
          <div className="form-row">
            <a className="back-link" href="/">
              Back to the wall
            </a>
            <button
              type="button"
              className="button-primary"
              onClick={() => void handleJoin()}
              disabled={busy !== null || !signedIn}
            >
              {busy === 'joining' ? 'Finding someone…' : 'Try again'}
            </button>
          </div>
        </div>
      </section>
    );
  }

  function renderSeated(active: TableView): ReactNode {
    return (
      <section className="box table-seated" aria-label="Your table">
        <div className="table-prompt-wrap">
          <div className="prompt-head">
            <span className="author-name">Table for two</span>
          </div>
          <p className="prompt-text table-prompt">{active.prompt}</p>
        </div>
        <div className="box-body table-seated-body">
          <div className="table-status-row">
            <p className="table-partner">
              Your partner is in <CountryText code={active.partnerCountry} />
            </p>
            <TableCountdown expiresAt={active.expiresAt} />
          </div>
          <TableMeter meter={active.meter} />
          <div className="table-composer">
            <TableAnswerComposer
              key={active.id}
              tableId={active.id}
              disabled={!signedIn}
              sessionExpired={sessionExpired}
              onReauth={onReauth}
              onMeter={handleMeter}
              onSubmitted={handleSubmitted}
            />
          </div>
        </div>
      </section>
    );
  }

  function renderSubmitted(active: TableView): ReactNode {
    return (
      <section className="box table-submitted" aria-labelledby="table-submitted-heading">
        <div className="table-prompt-wrap">
          <p className="prompt-text table-prompt">{active.prompt}</p>
        </div>
        <div className="box-body table-seated-body">
          <div className="table-status-row">
            <p className="table-waiting-line" id="table-submitted-heading" role="status">
              Waiting for <CountryText code={active.partnerCountry} /> to finish
            </p>
            <TableCountdown expiresAt={active.expiresAt} />
          </div>
          <p className="table-partner">
            Your partner is in <CountryText code={active.partnerCountry} />
          </p>
          <TableMeter meter={active.meter} />
          {active.myAnswer ? (
            <div className="table-own-answer">
              <p className="table-answer-label">Your answer</p>
              <p className="table-answer-text">{active.myAnswer.body}</p>
              <p className="meta">{formatComposeTime(active.myAnswer.composeMs)}</p>
            </div>
          ) : null}
        </div>
      </section>
    );
  }

  function renderRevealed(active: TableView): ReactNode {
    const reported = reportedTableId === active.id;
    const partnerVisible = active.partnerAnswer !== null && !reported;
    const mine = active.myAnswer;
    const theirs = active.partnerAnswer;
    return (
      <section className="box table-revealed" aria-labelledby="table-revealed-heading">
        <h2 className="box-head" id="table-revealed-heading">
          The reveal
        </h2>
        <div className="box-body">
          <p className="prompt-text table-reveal-prompt">{active.prompt}</p>
          <TableMeter meter={active.meter} final />
          <div className="table-reveal-grid">
            <article className="table-answer">
              <h3 className="table-answer-label">You</h3>
              <p className="table-answer-text">
                {mine ? mine.body : 'You didn’t submit an answer.'}
              </p>
              {mine ? <p className="meta">{formatComposeTime(mine.composeMs)}</p> : null}
            </article>
            {partnerVisible && theirs ? (
              <article className="table-answer table-answer-partner">
                <h3 className="table-answer-label">
                  Your partner in <CountryText code={active.partnerCountry} />
                </h3>
                <p className="table-answer-text">{theirs.body}</p>
                <p className="meta">{formatComposeTime(theirs.composeMs)}</p>
              </article>
            ) : (
              <article className="table-answer table-answer-hidden">
                <h3 className="table-answer-label">
                  Your partner in <CountryText code={active.partnerCountry} />
                </h3>
                <p className="table-answer-hidden-note">
                  {reported
                    ? 'You reported this table. Their answer is hidden.'
                    : 'Their answer isn’t available.'}
                </p>
              </article>
            )}
          </div>
          {!active.roomInvite && !reported && active.meter !== null && active.meter < ROOM_MIN_COMPATIBILITY ? (
            <p className="room-invite-note">
              A private room is offered when two answers reach {ROOM_MIN_COMPATIBILITY}% compatibility.
            </p>
          ) : null}
          {active.roomInvite ? (
            <RoomInviteNote
              invite={active.roomInvite}
              partnerCountry={active.partnerCountry}
              busy={roomBusy}
              error={roomError}
              onCancel={() => void handleRoomDecision(active.id, 'no')}
            />
          ) : null}
          {active.roomInvite?.state === 'open' && !reported ? (
            <RoomInviteDialog
              partnerCountry={active.partnerCountry}
              busy={roomBusy}
              error={roomError}
              onJoin={() => void handleRoomDecision(active.id, 'yes')}
              onNotNow={() => void handleRoomDecision(active.id, 'no')}
            />
          ) : null}
          {reportNotice ? (
            <p className="form-note table-report-note" role="status">
              {reportNotice}
            </p>
          ) : null}
          {reportError ? (
            <p className="form-error" role="alert">
              {reportError}
            </p>
          ) : null}
          {actionError ? (
            <p className="form-error" role="alert">
              {actionError}
            </p>
          ) : null}
          <div className="table-revealed-actions">
            {partnerVisible ? (
              <button
                type="button"
                className="report-link table-report-button"
                onClick={() => void handleReport(active)}
                disabled={reporting || !signedIn}
              >
                {reporting ? 'Reporting…' : 'Report'}
              </button>
            ) : null}
            <button
              type="button"
              className="button-primary"
              onClick={() => void handleJoin()}
              disabled={busy !== null || !signedIn}
            >
              {busy === 'joining' ? 'Finding someone…' : 'Another table'}
            </button>
          </div>
        </div>
      </section>
    );
  }

  function renderExpired(active: TableView): ReactNode {
    return (
      <section className="box table-expired" aria-labelledby="table-expired-heading">
        <h2 className="box-head" id="table-expired-heading">
          Time ran out
        </h2>
        <div className="box-body">
          <p className="prompt-text table-reveal-prompt">{active.prompt}</p>
          <p className="help-text">
            The clock ran out before you both finished, so nothing was revealed. Only you can still
            see what you wrote.
          </p>
          {active.myAnswer ? (
            <div className="table-own-answer">
              <p className="table-answer-label">Your answer</p>
              <p className="table-answer-text">{active.myAnswer.body}</p>
              <p className="meta">{formatComposeTime(active.myAnswer.composeMs)}</p>
            </div>
          ) : null}
          {actionError ? (
            <p className="form-error" role="alert">
              {actionError}
            </p>
          ) : null}
          <div className="form-row form-row-end">
            <button
              type="button"
              className="button-primary"
              onClick={() => void handleJoin()}
              disabled={busy !== null || !signedIn}
            >
              {busy === 'joining' ? 'Finding someone…' : 'Another table'}
            </button>
          </div>
        </div>
      </section>
    );
  }

  function renderBody(): ReactNode {
    if (status === 'loading') {
      return (
        <div className="state-note" role="status">
          Setting the table…
        </div>
      );
    }
    if (status === 'error') {
      return (
        <div className="state-note state-error" role="alert">
          <p>Could not check your table. {loadError}</p>
          <button type="button" className="button-secondary" onClick={() => void loadCurrent(true)}>
            Try again
          </button>
        </div>
      );
    }
    if (room && !room.closed) {
      return (
        <RoomScreen
          key={room.id}
          initial={room}
          signedIn={signedIn}
          onClosed={(closed) => setRoom(closed)}
        />
      );
    }
    if (room && room.closed && room.id !== dismissedRoomId) {
      return (
        <RoomClosed
          key={room.id}
          room={room}
          joining={busy === 'joining'}
          onDone={() => dismissRoom(room.id)}
          onAnotherTable={() => {
            dismissRoom(room.id);
            void handleJoin();
          }}
        />
      );
    }
    if (waiting) {
      return renderWaiting();
    }
    if (queueExpired) {
      return renderQueueExpired();
    }
    if (table) {
      if (table.revealed) {
        return renderRevealed(table);
      }
      if (table.expired) {
        return renderExpired(table);
      }
      if (table.mySubmitted) {
        return renderSubmitted(table);
      }
      return renderSeated(table);
    }
    if (!myCountry) {
      return renderCountryPicker();
    }
    return renderIdle();
  }

  const hasSession = signedIn || sessionExpired;

  if (!hasSession) {
    return (
      <div className="wall-column">
        <h1 className="page-title">Table for two</h1>
        <p className="page-subtitle">
          Two members get the same question, answer blind, and reveal together.
        </p>
        <section className="box" aria-labelledby="table-signin-heading">
          <h2 className="box-head" id="table-signin-heading">
            Members only
          </h2>
          <div className="box-body">
            <p className="help-text">Sign in with your passkey to take a seat at the table.</p>
            <div className="join-card-actions">
              <button
                type="button"
                className="button-primary"
                onClick={onSignIn}
                disabled={signingIn}
              >
                <KeyRound className="button-icon" aria-hidden="true" />
                {signingIn ? 'Waiting for your passkey…' : 'Sign in with passkey'}
              </button>
              {signInError ? (
                <p className="form-error" role="alert">
                  {signInError}
                </p>
              ) : null}
            </div>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="wall-column">
      <h1 className="page-title">Table for two</h1>
      {sessionExpired ? (
        <SessionRecoveryBar
          message="Your session expired. Sign in again to keep your seat."
          retrying={recovering}
          error={recoverError}
          onRetry={() => void handleRecover()}
        />
      ) : null}
      {renderBody()}
    </div>
  );
}
