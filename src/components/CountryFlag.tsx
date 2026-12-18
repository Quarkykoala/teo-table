/** Bundled 3x2 SVG flag for an ISO country code; renders nothing when no SVG exists. */

import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { countryFlagPath } from '../utils/country';

const flagLoaders = import.meta.glob('/node_modules/country-flag-icons/3x2/*.svg', {
  query: '?url',
  import: 'default',
}) as Record<string, () => Promise<string>>;

export interface CountryFlagProps {
  code: string;
}

export function CountryFlag({ code }: CountryFlagProps): ReactNode {
  const path = countryFlagPath(code);
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    setSrc(null);
    if (!path) {
      return;
    }
    const load = flagLoaders[path];
    if (!load) {
      return;
    }
    let cancelled = false;
    load()
      .then((url) => {
        if (!cancelled && typeof url === 'string' && url.length > 0) {
          setSrc(url);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSrc(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [path]);

  if (!src) {
    return null;
  }

  return <img className="table-flag" src={src} alt="" aria-hidden="true" />;
}
