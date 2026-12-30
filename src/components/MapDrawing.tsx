/** The key to the marks, and two maps laid over each other (spec 009). The map itself is in LivingMap. */

import { CATEGORIES, markPath, wrapQuote } from '../lovemap/layout';
import type { MapCategory, OverlapView } from '../types';

/** Explains only the marks that are on this map. */
export function CategoryKey({ used }: { used: readonly MapCategory[] }) {
  return (
    <ul className="star-key">
      {CATEGORIES.filter((category) => used.includes(category)).map((category) => (
        <li key={category}>
          <svg width="16" height="16" viewBox="-8 -8 16 16" aria-hidden="true">
            <path className="star-mark" d={markPath(category, 5.5)} fillRule="evenodd" />
          </svg>
          {category}
        </li>
      ))}
    </ul>
  );
}

const SPOTS = [[], [[180, 226]], [[112, 222], [248, 222]], [[88, 218], [180, 184], [272, 218]]];

/** One circle above the other, so the words fit a phone. The list beside it says the same in text. */
export function OverlapDrawing({ overlap, them }: { overlap: OverlapView; them: string }) {
  const spots = SPOTS[overlap.shared.length] ?? [];
  const label = (quote: string, max: number, top: number) => (
    <text textAnchor="middle" fontSize={16}>
      {wrapQuote(quote, max).map((line, i) => (
        <tspan key={i} x={0} y={top + i * 15}>
          {line}
        </tspan>
      ))}
    </text>
  );
  return (
    <svg className="overlap-map" viewBox="0 0 360 500" aria-hidden="true">
      <defs>
        <clipPath id="overlap-lens">
          <circle cx="180" cy="180" r="165" />
        </clipPath>
      </defs>
      <circle className="overlap-disc" cx="180" cy="180" r="165" />
      <circle className="overlap-disc" cx="180" cy="320" r="165" />
      <circle className="overlap-lens" cx="180" cy="320" r="165" clipPath="url(#overlap-lens)" />
      <circle className="overlap-edge" cx="180" cy="180" r="165" />
      <circle className="overlap-edge" cx="180" cy="320" r="165" />
      <text className="overlap-name" x="180" y="42" textAnchor="middle">
        You
      </text>
      <text className="overlap-name" x="180" y="468" textAnchor="middle">
        {them}
      </text>
      {overlap.myMystery ? <g transform="translate(180 72)">{label(overlap.myMystery, 20, 14)}</g> : null}
      {overlap.shared.map((item, i) => (
        <g key={i} className="is-shared" transform={`translate(${spots[i][0]} ${spots[i][1]})`}>
          <path className="star-mark" d={markPath(item.category, 8)} fillRule="evenodd" />
          {label(item.mine, 13, 26)}
        </g>
      ))}
      {overlap.theirMystery ? (
        <g className="is-mystery" transform="translate(180 384)">
          <path className="star-mark" d={markPath('Obsessions', 9)} />
          {label(overlap.theirMystery, 20, 30)}
        </g>
      ) : null}
    </svg>
  );
}

/** What each person actually said, side by side. Why they matched is never explained. */
export function OverlapList({ overlap, them }: { overlap: OverlapView; them: string }) {
  return (
    <dl className="overlap-list">
      {overlap.shared.map((item, i) => (
        <div key={i}>
          <dt>You</dt>
          <dd>“{item.mine}”</dd>
          <dt>{them}</dt>
          <dd className="is-theirs">“{item.theirs}”</dd>
        </div>
      ))}
    </dl>
  );
}
