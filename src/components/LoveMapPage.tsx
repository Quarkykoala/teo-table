/** /map — make your Identity Map, look at it, share it, and join the nightly drop (spec 009). */

import { useEffect, useMemo, useRef, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { deleteLoveMap, errorMessage, getLoveMap, removeLoveNode, saveLoveMap, setMapLink } from '../api';
import { SKY_MAX } from '../lovemap/layout';
import { MIN_MAP_NODES } from '../lovemap/questions';
import type { GrowResult, LoveMapView, WallUser } from '../types';
import { DropPanel } from './DropPanel';
import { GrowMap } from './GrowMap';
import { LivingMap } from './LivingMap';
import { CategoryKey } from './MapDrawing';
import { MapQuestions } from './MapQuestions';

interface LoveMapPageProps {
  me: WallUser | null;
  checking: boolean;
  signedIn: boolean;
  signingIn: boolean;
  signInError: string | null;
  onSignIn: () => void;
  onMeUpdated: (user: WallUser) => void;
  onNavigateTable: () => void;
}

type Act = (run: () => Promise<{ map: LoveMapView | null }>) => Promise<void>;

function ShareLink({ token, act, busy }: { token: string | null; act: Act; busy: boolean }) {
  const [copied, setCopied] = useState(false);
  const url = token ? `${window.location.origin}/overlap/${token}` : '';

  const share = async (): Promise<void> => {
    try {
      if (navigator.share) {
        await navigator.share({ title: 'Where do we overlap?', url });
      } else {
        await navigator.clipboard.writeText(url);
        setCopied(true);
      }
    } catch {
      // Closed the share sheet, or copying is blocked; the link is still there to select.
    }
  };

  return (
    <section className="box" aria-labelledby="map-link-heading">
      <h2 className="box-head" id="map-link-heading">
        Your overlap link
      </h2>
      <div className="box-body">
        <p className="help-text">
          Anyone with the link can answer the same questions and see where the two of you overlap. They see your name and
          the words you share, plus one thing only you said.
        </p>
        {token ? (
          <>
            <input className="wall-input" readOnly value={url} aria-label="Your overlap link" onFocus={(event) => event.target.select()} />
            <div className="form-row map-link-actions">
              <button type="button" className="link-button" onClick={() => void act(() => setMapLink(false))} disabled={busy}>
                Turn off
              </button>
              <button type="button" className="button-primary" onClick={() => void share()}>
                {copied ? 'Copied' : 'Share link'}
              </button>
            </div>
          </>
        ) : (
          <div className="form-row form-row-end">
            <button type="button" className="button-secondary" onClick={() => void act(() => setMapLink(true))} disabled={busy}>
              Make a link
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

const addedOn = (at: number): string => {
  const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000 + 0.5);
  if (days <= 0) return 'Added today';
  if (days === 1) return 'Added yesterday';
  if (days < 7) return `Added ${days} days ago`;
  return `Added ${new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}`;
};

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

function growthNote({ added, returned }: GrowResult): string {
  const parts = [];
  if (added.length > 0) parts.push(`${plural(added.length, 'new thing', 'new things')} on your map.`);
  if (returned.length > 0) parts.push(`You came back to ${plural(returned.length, 'thing', 'things')} already there.`);
  return parts.join(' ');
}

interface MyMapProps {
  map: LoveMapView;
  act: Act;
  busy: boolean;
  error: string | null;
  note: string | null;
  onRemake: () => void;
}

function MyMap({ map, act, busy, error, note, onRemake }: MyMapProps) {
  const [selected, setSelected] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const node = map.nodes.find((item) => String(item.id) === selected) ?? null;
  const stars = useMemo(() => map.nodes.map((item) => ({ ...item, id: String(item.id) })), [map]);
  const links = useMemo(() => map.links.map(([a, b]): [string, string] => [String(a), String(b)]), [map]);
  const connected = map.nodes.filter((item) =>
    links.some(([a, b]) => (a === selected && b === String(item.id)) || (b === selected && a === String(item.id))),
  );
  return (
    <section className="map-own" aria-label="Your map">
      <p className="help-text map-note" role="status">
        {note}
      </p>
      <LivingMap
        stars={stars}
        links={links}
        title={`Your Identity Map, ${map.nodes.length} things`}
        selected={node ? selected : null}
        onSelect={(id) => setSelected((current) => (current === id ? null : id))}
      />
      <CategoryKey />
      <div className="map-detail" aria-live="polite">
        {node ? (
          <>
            <p className="map-detail-said">{node.said ?? node.quote}</p>
            <p className="meta">
              {[node.addedAt === null ? null : addedOn(node.addedAt), node.mentions > 1 ? `Come up ${node.mentions} times` : null]
                .filter(Boolean)
                .join('. ')}
            </p>
            {connected.length > 0 ? (
              <p className="map-connected">
                <span className="meta">Connected to</span>
                {connected.map((item) => (
                  <button key={item.id} type="button" className="link-button" onClick={() => setSelected(String(item.id))}>
                    “{item.quote}”
                  </button>
                ))}
              </p>
            ) : null}
            <div className="form-row">
              <span className="meta">
                {node.others === 0
                  ? 'Nobody else has this yet'
                  : `${node.others} other ${node.others === 1 ? 'person has' : 'people have'} something like this`}
              </span>
              {map.nodes.length > MIN_MAP_NODES ? (
                <button type="button" className="link-button" onClick={() => void act(() => removeLoveNode(node.id))} disabled={busy}>
                  Take it off my map
                </button>
              ) : null}
            </div>
          </>
        ) : (
          <p className="help-text">
            {map.nodes.length > SKY_MAX
              ? 'Your map wanders from thought to thought. Tap any light to stay with it.'
              : 'Tap anything to see the whole thought and what it connects to. Bigger marks are rarer, or come up more often.'}
          </p>
        )}
      </div>
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="form-row map-own-actions">
        {confirming ? (
          <>
            <span className="help-text">Delete your map, its link and any saved seat?</span>
            <button type="button" className="link-button" onClick={() => setConfirming(false)}>
              Keep it
            </button>
            <button type="button" className="button-secondary" onClick={() => void act(deleteLoveMap)} disabled={busy}>
              Delete
            </button>
          </>
        ) : (
          <>
            <button type="button" className="link-button" onClick={onRemake}>
              Start over
            </button>
            <button type="button" className="link-button" onClick={() => setConfirming(true)}>
              Delete map
            </button>
          </>
        )}
      </div>
    </section>
  );
}

export default function LoveMapPage(props: LoveMapPageProps) {
  const { me, signedIn, onMeUpdated, onNavigateTable } = props;
  const [map, setMap] = useState<LoveMapView | null | undefined>(undefined);
  const [making, setMaking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const mapRef = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const busyRef = useRef(false);

  useEffect(() => {
    if (!signedIn) return;
    let cancelled = false;
    setError(null);
    getLoveMap().then(
      (reply) => !cancelled && setMap(reply.map),
      (err: unknown) => !cancelled && setError(errorMessage(err)),
    );
    return () => {
      cancelled = true;
    };
  }, [signedIn, attempt]);

  const act: Act = async (run) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      setMap((await run()).map);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  if (!signedIn && map === undefined) {
    return (
      <div className="wall-column map-page">
        <h1 className="page-title">Your Identity Map</h1>
        <p className="page-subtitle">Answer three questions out loud and get a map made of your own words.</p>
        {props.checking ? (
          <p className="help-text" role="status">
            Checking your session…
          </p>
        ) : (
          <div className="join-card-actions">
            <button type="button" className="button-primary" onClick={props.onSignIn} disabled={props.signingIn}>
              <KeyRound className="button-icon" aria-hidden="true" />
              {props.signingIn ? 'Waiting for your passkey…' : 'Sign in with passkey'}
            </button>
            {props.signInError ? (
              <p className="form-error" role="alert">
                {props.signInError}
              </p>
            ) : null}
          </div>
        )}
      </div>
    );
  }

  if (map === undefined) {
    return (
      <div className="wall-column map-page">
        <h1 className="page-title">Your Identity Map</h1>
        {error ? (
          <div className="state-note state-error" role="alert">
            <p>Could not load your map. {error}</p>
            <button type="button" className="button-secondary" onClick={() => setAttempt((count) => count + 1)}>
              Try again
            </button>
          </div>
        ) : (
          <p className="page-subtitle" role="status">
            Opening your map…
          </p>
        )}
      </div>
    );
  }

  if (map === null || making) {
    return (
      <div className="wall-column map-page">
        <h1 className="page-title">{map ? 'Draw it again' : 'Make your Identity Map'}</h1>
        <p className="page-subtitle">
          {map
            ? 'Your current map stays until you finish this one. Then this one replaces it, with everything you have added since.'
            : 'Three questions. Speak or type, and your own words become the map. We keep the short quotes, not your full answers.'}
        </p>
        {me?.needsAgreement ? (
          <p className="help-text">Tick the two boxes above first.</p>
        ) : (
          <MapQuestions
            submitLabel="Save my map"
            busyLabel="Saving…"
            onCancel={map ? () => setMaking(false) : undefined}
            onSubmit={async (answers) => {
              setMap((await saveLoveMap(answers)).map);
              setMaking(false);
              setNote(null);
              window.scrollTo(0, 0);
            }}
          />
        )}
      </div>
    );
  }

  return (
    <div className="wall-column map-page">
      <h1 className="page-title">{me?.displayName ? `${me.displayName}’s Identity Map` : 'Your Identity Map'}</h1>
      <p className="page-subtitle">Only you can see the whole map.</p>
      <DropPanel onMeUpdated={onMeUpdated} onNavigateTable={onNavigateTable} />
      <div ref={mapRef} className="map-anchor">
        <MyMap map={map} act={act} busy={busy} error={error} note={note} onRemake={() => setMaking(true)} />
      </div>
      <GrowMap
        key={map.growth.opensAt ?? 'open'}
        growth={map.growth}
        onDue={() => setAttempt((count) => count + 1)}
        onGrown={(result) => {
          setMap(result.map);
          setNote(growthNote(result));
          mapRef.current?.scrollIntoView({ block: 'start' });
        }}
      />
      <ShareLink key={map.shareToken ?? 'off'} token={map.shareToken} act={act} busy={busy} />
    </div>
  );
}
