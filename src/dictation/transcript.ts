/** Turns TinyASR's stream of word events into the text shown in the box. */

export interface TinyWord {
  text: string;
}

export type TinyEvent =
  | { type: 'commit' | 'replace'; words: TinyWord[] }
  | { type: 'partial'; open: TinyWord[]; tail: TinyWord[] }
  | { type: 'eou' };

export function joinWords(words: readonly TinyWord[]): string {
  return words
    .map((word) => word.text)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** TinyASR marks speech cut off mid-thought with "..."; the person did not say that. */
export function stripTrailingEllipsis(text: string): string {
  return text.replace(/\s*(?:\.{3}|…)$/, '');
}

export class LiveTranscript {
  private committed: TinyWord[] = [];
  private pending: TinyWord[] = [];

  apply(events: readonly TinyEvent[]): void {
    for (const event of events) {
      if (event.type === 'commit') {
        this.committed.push(...event.words);
        this.pending = [];
      } else if (event.type === 'replace') {
        this.committed = [...event.words];
        this.pending = [];
      } else if (event.type === 'partial') {
        this.pending = [...event.open, ...event.tail];
      }
    }
  }

  text(): string {
    return stripTrailingEllipsis(joinWords([...this.committed, ...this.pending]));
  }
}
