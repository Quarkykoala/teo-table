/** /overlap/:token — lay your answers over a map someone shared with you (spec 009). */

import { useEffect, useState } from 'react';
import { compareWithSharedMap, errorMessage, getSharedMap } from '../api';
import type { MapAnswerInput, OverlapResult, SharedMapInfo } from '../types';
import { OverlapDrawing, OverlapList } from './MapDrawing';
import { MapQuestions } from './MapQuestions';

interface OverlapPageProps {
  token: string;
  signedIn: boolean;
  onNavigateMap: () => void;
}

export default function OverlapPage({ token, signedIn, onNavigateMap }: OverlapPageProps) {
  const [info, setInfo] = useState<SharedMapInfo | null>(null);
  const [result, setResult] = useState<OverlapResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getSharedMap(token).then(
      (shared) => !cancelled && setInfo(shared),
      (err: unknown) => !cancelled && setError(errorMessage(err)),
    );
    return () => {
      cancelled = true;
    };
  }, [token, signedIn]);

  const compare = async (input: { answers: MapAnswerInput[] } | { useMyMap: true }): Promise<void> => {
    setResult(await compareWithSharedMap(token, input));
    window.scrollTo(0, 0);
  };

  const useMine = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await compare({ useMyMap: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const name = info?.name ?? 'Someone';
  const failure = error ? (
    <p className="form-error" role="alert">
      {error}
    </p>
  ) : null;

  if (!info) {
    return (
      <div className="wall-column">
        <h1 className="page-title">Where two maps meet</h1>
        {failure ?? (
          <p className="page-subtitle" role="status">
            Opening the map…
          </p>
        )}
      </div>
    );
  }

  if (result) {
    return (
      <div className="wall-column map-page">
        <h1 className="page-title">{result.shared.length > 0 ? `You and ${name}` : 'Two different skies'}</h1>
        <p className="page-subtitle">
          {result.shared.length > 0
            ? `${result.score} out of 100. The rarer the thing you share, the more it counts.`
            : `Nothing you said is on ${name}’s map yet. Ask about the one thing below.`}
        </p>
        <div className="map-layout">
          <OverlapDrawing overlap={result} them={name} />
          <div>
            <OverlapList overlap={result} them={name} />
            {result.theirMystery ? (
              <p className="mystery-line">
                Only {name} said <q>{result.theirMystery}</q> Ask about it.
              </p>
            ) : null}
            <div className="form-row form-row-end">
              <button type="button" className="button-secondary" onClick={() => setResult(null)}>
                Answer again
              </button>
              {signedIn ? (
                <button type="button" className="button-primary" onClick={onNavigateMap}>
                  Go to my map
                </button>
              ) : (
                <a className="button-primary" href="/">
                  See TwoTable
                </a>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="wall-column map-page">
      <h1 className="page-title">{info.own ? 'This is your own map' : `Where do you and ${name} overlap?`}</h1>
      <p className="page-subtitle">
        {info.own
          ? 'Send this page to a friend to see where the two of you overlap. You can also try it yourself.'
          : 'Answer the same questions, spoken or typed. What you say is compared once and not saved.'}
      </p>
      {failure}
      {info.hasMap ? (
        <div className="form-row map-use-mine">
          <span className="help-text">You already have a map.</span>
          <button type="button" className="button-secondary" onClick={() => void useMine()} disabled={busy}>
            {busy ? 'Comparing…' : 'Use my map'}
          </button>
        </div>
      ) : null}
      <MapQuestions submitLabel="See the overlap" busyLabel="Comparing…" onSubmit={(answers) => compare({ answers })} />
    </div>
  );
}
