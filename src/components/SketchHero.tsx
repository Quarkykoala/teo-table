/**
 * After Hours opening: a night street where one window lights up, then another — someone writing
 * on the left, someone reading on the right. The middle of the illustration stays open for the
 * page's words. Used where people meet TwoTable before signing in.
 */

import { useState, type ReactNode } from 'react';
import nightArt from '../assets/images/night-windows.webp';

interface SketchHeroProps {
  labelledBy: string;
  /** Set to false on routes like /join/:code so decorative art does not compete with critical API fetches. */
  prioritizeArt?: boolean;
  children: ReactNode;
}

/** [left %, top %, size px] — a few stars over the rooftops, twinkling twice on arrival. */
const STARS: Array<[number, number, number]> = [
  [26, 60, 8],
  [31, 19, 6],
  [73, 68, 7],
  [76, 23, 10],
  [63, 12, 7],
  [23, 30, 5],
  [37, 78, 5],
  [72, 44, 4],
];

export function SketchHero({ labelledBy, prioritizeArt = true, children }: SketchHeroProps) {
  const [imgError, setImgError] = useState(false);

  return (
    <section className="sketch-hero" aria-labelledby={labelledBy}>
      <div className="sketch-hero-night" aria-hidden="true">
        {!imgError ? (
          <img
            src={nightArt}
            alt=""
            className="sketch-hero-art"
            width={2172}
            height={724}
            fetchPriority={prioritizeArt ? 'high' : undefined}
            decoding={prioritizeArt ? undefined : 'async'}
            onError={() => setImgError(true)}
          />
        ) : null}
        <div className="sketch-hero-light is-writer" />
        <div className="sketch-hero-light is-reader" />
        {STARS.map(([x, y, size], i) => (
          <i
            key={i}
            className="sketch-hero-star"
            style={{ left: `${x}%`, top: `${y}%`, width: size, animationDelay: `${250 + i * 155}ms` }}
          />
        ))}
      </div>
      <div className="sketch-hero-content">{children}</div>
    </section>
  );
}
