export type Category = 'Rituals' | 'Obsessions' | 'Values' | 'Quirks';

export interface LoveNode {
  /** Matching layer: slug of the hidden concept. Two people share a node when their ids match. */
  id: string;
  /** Matching layer: the concept's name. Never shown to people, only in the demo inspector. */
  label: string;
  /** Display layer: the person's own words, verbatim. This is what everyone sees. */
  quote: string;
  category: Category;
  /** Loose family ("night", "books"). Used only for near matches. */
  theme?: string;
  /** The whole sentence the quote came from, shown only to them. */
  said?: string;
  /** Its saved row, once there is one. */
  row?: number;
}

export interface Profile {
  id: string;
  nodes: LoveNode[];
}

export const slug = (value: string): string =>
  value.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
