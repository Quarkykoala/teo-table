import { markPath } from '../lovemap/layout';
import type { LoveMapView, LoveNodeView } from '../types';

/** Compare topics, not exact sentences. Counts always include the member's own map. */
export function MapFrequency({ others, total }: { others: number; total: number }) {
  if (total === 1) return <>Yours is the first map here. As more people join, you’ll see how often this comes up.</>;
  const maps = total.toLocaleString();
  if (others === 0) return <>Of <strong>{maps} maps</strong> on TwoTable, only yours has this so far.</>;
  if (others + 1 === total) {
    return <><strong>{total === 2 ? 'Both maps' : `All ${maps} maps`}</strong> have something like this.</>;
  }
  return <><strong>{(others + 1).toLocaleString()} of {maps} maps</strong> have something like this, including yours.</>;
}

// Actual frequency comes first. Among ties, prefer a specific topic and the member's recurring interests.
function compareDetails(a: LoveNodeView, b: LoveNodeView): number {
  return a.others - b.others || b.rarity - a.rarity || b.mentions - a.mentions || a.quote.length - b.quote.length;
}

export function MapRarity({ nodes, mapCount }: Pick<LoveMapView, 'nodes' | 'mapCount'>) {
  const [detail, next] = [...nodes].sort(compareDetails);
  if (!detail || !mapCount) return null;
  const title = mapCount === 1 ? 'From your map'
    : detail.others + 1 === mapCount ? 'Something in common'
    : next?.others === detail.others ? 'One of your rarest details' : 'Your rarest detail';
  return (
    <section className="map-rarity" aria-labelledby="rarity-heading">
      <h2 id="rarity-heading">
        <svg width="20" height="20" viewBox="-10 -10 20 20" aria-hidden="true">
          <path d={markPath(detail.category, 8)} fill="currentColor" fillRule="evenodd" />
        </svg>
        {title}
      </h2>
      <p className="map-rarity-quote">“{detail.quote}”</p>
      <p className="map-frequency"><MapFrequency others={detail.others} total={mapCount} /></p>
    </section>
  );
}
