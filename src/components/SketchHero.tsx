/**
 * The blue-ink drawing of three people talking across a café table, full width, with the page's
 * words on the paper side. Used where people meet TwoTable before signing in.
 */

import { useState, type ReactNode } from 'react';
import tableArt from '../assets/images/table-of-three.webp';

interface SketchHeroProps {
  labelledBy: string;
  imagePriority?: 'high' | 'auto';
  children: ReactNode;
}

export function SketchHero({ labelledBy, imagePriority = 'high', children }: SketchHeroProps) {
  const [imgError, setImgError] = useState(false);

  return (
    <section className="sketch-hero" aria-labelledby={labelledBy}>
      {!imgError ? (
        <img
          src={tableArt}
          alt="A blue-ink drawing of two women and a man talking and smiling across a small café table"
          className="sketch-hero-art"
          width={1447}
          height={1087}
          decoding="async"
          fetchPriority={imagePriority === 'high' ? 'high' : undefined}
          onError={() => setImgError(true)}
        />
      ) : null}
      <div className="sketch-hero-wash" aria-hidden="true" />
      <div className="sketch-hero-content">{children}</div>
    </section>
  );
}
