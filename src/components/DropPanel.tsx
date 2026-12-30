/** The nightly drop: save a seat, then meet one person over what you share (spec 009). */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { askDropQuestion, errorMessage, getCountryGuess, getDrop, giveUpDropSeat, leaveDropTable, saveDropSeat, updateCountry } from '../api';
import type { DropState, DropTableView, WallUser } from '../types';
import { countryName, countryOptions } from '../utils/country';
import { CountryFlag } from './CountryFlag';
import { HumanTextarea } from './HumanTextarea';
import { OverlapDrawing, OverlapList } from './MapDrawing';
import { useComposeStats } from './useComposeStats';

const POLL_AT_TABLE_MS = 3_000;
const POLL_IDLE_MS = 30_000;
const MAX_QUESTION_LENGTH = 300;

const pad = (value: number): string => String(value).padStart(2, '0');

export function formatCountdown(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return hours > 0 ? `${hours} h ${pad(minutes)} min` : `${minutes}:${pad(seconds % 60)}`;
}

const clockTime = (at: number): string => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** `offset` is server time minus this device's time. */
function useServerNow(offset: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);
  return now + offset;
}

function CountryField({ onSaved }: { onSaved: (user: WallUser) => void }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getCountryGuess().then(
      ({ country }) => !cancelled && country && setCode((current) => current || country),
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const save = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onSaved(await updateCountry(code));
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(event) => void save(event)}>
      <label className="field-label" htmlFor="drop-country">
        Your country. It is all the other person sees of you.
      </label>
      <div className="drop-country-row">
        <select id="drop-country" className="wall-input table-country-select" value={code} onChange={(event) => setCode(event.target.value)} disabled={busy}>
          <option value="">Choose a country…</option>
          {countryOptions().map((option) => (
            <option key={option.code} value={option.code}>
              {option.name}
            </option>
          ))}
        </select>
        <button type="submit" className="button-primary" disabled={busy || !code}>
          {busy ? 'Saving…' : 'Continue'}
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

const OUTCOMES = {
  unmatched: 'Nobody at the last drop shared something with you, so we didn’t force a table. Try the next one.',
  busy: 'You had a room open at the last drop, so your seat went unused.',
  missed: 'The last drop didn’t happen. That was our fault, not yours.',
} as const;

interface PanelProps {
  drop: DropState;
  now: number;
  act: (run: () => Promise<DropState>) => Promise<boolean>;
  busy: boolean;
  error: string | null;
}

function Waiting({ drop, now, act, busy, error, onMeUpdated, onNavigateTable }: PanelProps & { onMeUpdated: (user: WallUser) => void; onNavigateTable: () => void }) {
  return (
    <section className="box drop-box" aria-labelledby="drop-heading">
      <h2 className="box-head" id="drop-heading">
        The nightly drop
      </h2>
      <div className="box-body">
        <p className="drop-clock">
          <strong>{formatCountdown(drop.nextDropAt - now)}</strong>
          <span className="meta">until {clockTime(drop.nextDropAt)} your time</span>
        </p>
        <p className="help-text">
          Everyone with a seat is paired at the same moment, by the rarest things they share. You have 30 minutes to ask
          them one question. If you both ask, a private room opens for 24 hours.
        </p>
        {drop.outcome && !drop.seated ? (
          <p className="form-note" role="status">
            {OUTCOMES[drop.outcome]}
          </p>
        ) : null}
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
        {drop.problem === 'country' ? (
          <CountryField onSaved={onMeUpdated} />
        ) : drop.problem === 'room' ? (
          <div className="form-row">
            <p className="help-text">You have a room open until after the next drop.</p>
            <button type="button" className="button-secondary" onClick={onNavigateTable}>
              Go to your room
            </button>
          </div>
        ) : drop.problem === 'blocked' ? (
          <p className="help-text">You can’t join tables right now.</p>
        ) : drop.seated ? (
          <div className="form-row">
            <p className="drop-saved" role="status">
              Your seat is saved. {drop.waiting > 1 ? `${drop.waiting} people so far.` : 'You’re the first.'} Be here at{' '}
              {clockTime(drop.nextDropAt)}; we can’t send a reminder yet.
            </p>
            <button type="button" className="link-button" onClick={() => void act(giveUpDropSeat)} disabled={busy}>
              Give up seat
            </button>
          </div>
        ) : (
          <div className="form-row">
            <span className="meta">
              {drop.waiting === 0 ? 'No seats taken yet' : `${drop.waiting} ${drop.waiting === 1 ? 'person has' : 'people have'} a seat`}
            </span>
            <button type="button" className="button-primary" onClick={() => void act(saveDropSeat)} disabled={busy}>
              {busy ? 'Saving…' : 'Save my seat'}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

function AtTable({ table, now, act, busy, error, onNavigateTable }: PanelProps & { table: DropTableView; onNavigateTable: () => void }) {
  const [text, setText] = useState('');
  const tracker = useComposeStats();
  const them = countryName(table.partnerCountry);
  const left = table.expiresAt - now;
  const over = table.expired || (left <= 0 && !table.roomId);

  const ask = (event: FormEvent): void => {
    event.preventDefault();
    void act(() => askDropQuestion(table.id, { text: text.trim(), ...tracker.snapshot() }));
  };

  return (
    <section className="box drop-table" aria-labelledby="drop-table-heading">
      <div className="room-head">
        <div>
          <h2 className="room-title" id="drop-table-heading">
            You and <CountryFlag code={table.partnerCountry} /> {them}
          </h2>
          {!table.roomId ? <p className="meta">{over ? 'Time’s up' : `${formatCountdown(left)} left to ask`}</p> : null}
        </div>
        <button type="button" className="report-link" onClick={() => void act(() => leaveDropTable(table.id, 'report'))} disabled={busy}>
          Report
        </button>
      </div>
      <div className="box-body">
        <div className="map-layout">
          <OverlapDrawing overlap={table} them={them} />
          <div>
            <OverlapList overlap={table} them={them} />
            {table.roomId ? (
              <div className="form-row" role="status">
                <p className="help-text">You both asked. Your room is open.</p>
                <button type="button" className="button-primary" onClick={onNavigateTable}>
                  Go to your room
                </button>
              </div>
            ) : over ? (
              <div className="form-row" role="status">
                <p className="help-text">The room didn’t open this time.</p>
                <button type="button" className="button-secondary" onClick={() => void act(() => leaveDropTable(table.id, 'pass'))} disabled={busy}>
                  Done
                </button>
              </div>
            ) : table.myQuestion ? (
              <div role="status">
                <p className="table-answer-label">You asked</p>
                <p className="mystery-line">“{table.myQuestion}”</p>
                <div className="form-row">
                  <p className="help-text">If they ask you something too, the room opens here.</p>
                  <button type="button" className="link-button" onClick={() => void act(() => leaveDropTable(table.id, 'pass'))} disabled={busy}>
                    Leave the table
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={ask}>
                {table.theirMystery ? (
                  <p className="mystery-line">
                    Only they said <q>{table.theirMystery}</q>
                  </p>
                ) : null}
                <HumanTextarea
                  id="drop-question"
                  label={table.theirMystery ? 'Ask them about it' : 'Ask them one question'}
                  value={text}
                  onChange={setText}
                  maxLength={MAX_QUESTION_LENGTH}
                  rows={2}
                  hint="A room opens if you both ask."
                  disabled={busy}
                  tracker={tracker}
                />
                <div className="form-row">
                  <button type="button" className="link-button" onClick={() => void act(() => leaveDropTable(table.id, 'pass'))} disabled={busy}>
                    Not this time
                  </button>
                  <button type="submit" className="button-primary" disabled={busy || text.trim().length < 2}>
                    {busy ? 'Asking…' : 'Ask'}
                  </button>
                </div>
              </form>
            )}
            {error ? (
              <p className="form-error" role="alert">
                {error}
              </p>
            ) : null}
          </div>
        </div>
      </div>
    </section>
  );
}

interface DropPanelProps {
  onMeUpdated: (user: WallUser) => void;
  onNavigateTable: () => void;
}

export function DropPanel({ onMeUpdated, onNavigateTable }: DropPanelProps) {
  const [drop, setDrop] = useState<DropState | null>(null);
  const [offset, setOffset] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const actingRef = useRef(false);
  const now = useServerNow(offset);

  const take = useCallback((state: DropState): void => {
    setDrop(state);
    setOffset(state.now - Date.now());
  }, []);

  const load = useCallback(async (): Promise<void> => {
    try {
      const state = await getDrop();
      if (!actingRef.current) take(state);
    } catch {
      // The next check catches up.
    }
  }, [take]);

  // Once the clock reaches zero, look every few seconds until the server has run the drop.
  const due = drop !== null && drop.seated && now >= drop.nextDropAt - 1_000;
  const live = drop?.table && !drop.table.roomId && !drop.table.expired;
  const interval = due || live ? POLL_AT_TABLE_MS : POLL_IDLE_MS;

  useEffect(() => {
    void load();
    const check = (): void => {
      if (document.visibilityState === 'visible') void load();
    };
    const timer = setInterval(check, interval);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [load, interval]);

  const act = async (run: () => Promise<DropState>): Promise<boolean> => {
    actingRef.current = true;
    setBusy(true);
    setError(null);
    try {
      take(await run());
      return true;
    } catch (err) {
      setError(errorMessage(err));
      return false;
    } finally {
      actingRef.current = false;
      setBusy(false);
    }
  };

  if (!drop) {
    return (
      <div className="state-note" role="status">
        Checking tonight’s drop…
      </div>
    );
  }
  const panel = { drop, now, act, busy, error };
  return drop.table ? (
    <AtTable key={drop.table.id} {...panel} table={drop.table} onNavigateTable={onNavigateTable} />
  ) : (
    <Waiting
      {...panel}
      onNavigateTable={onNavigateTable}
      onMeUpdated={(user) => {
        onMeUpdated(user);
        void load();
      }}
    />
  );
}
