/**
 * Transcript in, categorised nodes out. Pure and deterministic: no model, no network, no clock.
 * Each node has two layers: a verbatim quote people see, and a hidden concept used only for matching.
 */

import { LEXICON } from './lexicon.ts';
import { checkSafety } from './safetyFilter.ts';
import { slug, type Category, type LoveNode } from './types.ts';

export const MIN_NODES = 8;
export const MAX_NODES = 12;
/** A bare word says little, so it only fills a map that would otherwise be nearly empty. */
const FEW = 4;

export interface SpokenAnswer {
  text: string;
  /** Where a phrase lands when no lexicon entry knows better. */
  defaultCategory: Category;
}

const words = (list: string): Set<string> => new Set(list.split(/\s+/).filter(Boolean));

/** Grammar and filler. These split a sentence into candidate phrases. */
const BREAKERS = words(`
  a an the and or but so because if then than that this these those there here it its it's i i'm i've i'd i'll me my
  mine yours hers theirs ours whose myself yourself myself we we're our us you you're your he she him her his they they're them their who whom which what when
  where why how is am are was were be been being do does did don't doesn't didn't done have has had having will would
  won't can can't could couldn't should shouldn't might may must of in on at to from for with without about into onto
  over under by as up down out off through between around after before during until while along across not no nor yes
  yeah yep okay ok oh um uh erm hmm like just really very quite pretty actually basically literally honestly kind
  kinda sort sorta maybe perhaps probably totally definitely absolutely also too again still even only ever never
  always often sometimes usually finally anyway well right now today tomorrow yesterday lately recently currently
  something anything everything nothing someone anyone everyone nobody thing things stuff way lot lots bit much many
  more most less least few some any all both each every other another same such own let's that's there's what's he's
  she's isn't aren't wasn't weren't one two three four five six seven eight nine ten first second last next am pm
  apart aside besides except nothing's mostly
  every whole instead rather whatever whenever wherever though although however since else etc per via
`);

/** Real words, but useless as a node when left standing alone or at the edge of a phrase. */
const WEAK = words(`
  get gets getting got go goes going gone went come comes coming came make makes making made take takes taking took
  want wants wanted need needs know knows think thinks thinking thought say says said tell tells see sees look looks
  looking feel feels feeling find finds found keep keeps keeping kept put puts give gives let lets try trying tried
  use uses using used start starts started stop stops call calls love loves loved like likes liked enjoy enjoying hate
  hates prefer believe die dying hill weird happily ideal sunday sundays obligations obsessed obsession quietly
  describe good great nice best better worse worst bad big small little new old long short whole full real different
  favourite favorite important interesting strange amazing perfect people person guy guys everybody human humans
  day days time times hour hours minute minutes week weeks month months year years morning mornings evening evenings
  night nights place places home house world life work job spend spending wake waking sit sitting eat eating drink
  drinking watch watching play playing goes ends end begins happen happens probably sure course example reason point
  part idea question answer nobody belongs belong ready able enough late early almost completely sister brother
  mother father mom mum dad friend stealing quiet city second alarm app apps finish finished learn learning learned build built taken argue arguing worth sleep sleeping
  broken hidden secret empty alone loud quick slow fresh warm cold simple boring certain special
  show shows showing turn turning run running talk talking read write writing listen listening collect collecting ideal nowhere
`);

/** Adverbs ("mostly", "suspiciously") split phrases too. */
const isBreaker = (word: string): boolean =>
  BREAKERS.has(word) || (word.length > 5 && word.endsWith('ly') && !['family', 'butterfly', 'dragonfly', 'jelly'].includes(word));

const NEGATED = /\b(hate|hates|can'?t stand|cannot stand|don'?t (like|enjoy|care (for|about))|never liked|sick of|allergic to)\s+(\w+\s+){0,2}$/i;

const PATTERNS = LEXICON.map(([label, category, theme, trigger]) => ({
  label,
  category,
  theme,
  regex: new RegExp(`(?<![\\w'])(?:${trigger})(?![\\w'])`, 'gi'),
}));

const clean = (text: string): string =>
  text.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, ' ').trim();

/** The sentence around a match, cut on word edges, so tapping a node can show the person's own words. */
function snippet(text: string, start: number, end: number): string {
  let from = start;
  let to = end;
  while (from > 0 && !/[.!?]/.test(text[from - 1]) && start - from < 60) from -= 1;
  while (to < text.length && !/[.!?]/.test(text[to]) && to - end < 60) to += 1;
  if (from > 0 && /\w/.test(text[from - 1])) from += text.slice(from).search(/\s/) + 1;
  if (to < text.length && /\w/.test(text[to])) to = Math.max(end, from + text.slice(from, to).lastIndexOf(' '));
  return text.slice(from, to).trim();
}

interface Token {
  text: string;
  start: number;
  end: number;
  /** Punctuation, or something unquotable, sits between this word and the previous one. */
  cut: boolean;
}
interface Span {
  from: number;
  to: number;
}

const MIN_QUOTE = 3;
const MAX_QUOTE = 6;
/** A complete statement may run longer than a cut-out phrase, because it still reads as one thought. */
const MAX_WHOLE = 9;
const JOINERS = words('and but because so then which or also plus');
const BAD_START = words(`and but or so because then which also like um uh erm okay ok just really well yeah of to for than is are was it that
  about into apart aside besides except maybe honestly actually basically literally mostly not no would could should can will have has had`);
const BAD_END = words(`
  a an the of to with is are was were and or but my your his her their our its in on at for from by as than that which
  any i he she we they it's i'm if when where while so very really be been am do does just like also because then who um uh
  it not no nor don't doesn't didn't isn't aren't wasn't can can't will won't would could should have has had still even
  more most less right now some any other about into apart
`);
/** "Shows who you" stops one word short. */
const hangs = (run: string[]): boolean =>
  BAD_END.has(run[run.length - 1]) || (run[run.length - 1] === 'you' && /^(who|what|how|where|why|when|if|that)$/.test(run[run.length - 2] ?? ''));
const ARTICLES = words('a an the my your his her their our this');
const SUBJECTS = words("i he she we they i'm he's she's we're they're it's");
const FILLER = words('um uh erm hmm basically literally actually');
/** Contact details must never reach a public card, even in part. */
const UNQUOTABLE = /@|\d{4,}|\w\.\w{2,}/;

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let cut = true;
  let last = 0;
  for (const match of text.matchAll(/[\p{L}\p{M}\p{N}'@]+(?:[-.][\p{L}\p{M}\p{N}'@]+)*/gu)) {
    if (/[^\s'-]/.test(text.slice(last, match.index))) cut = true;
    last = match.index + match[0].length;
    if (UNQUOTABLE.test(match[0])) {
      cut = true;
      continue;
    }
    tokens.push({ text: match[0].toLowerCase(), start: match.index, end: last, cut });
    cut = false;
  }
  return tokens;
}

const overlaps = (a: Span, b: Span): boolean => a.from <= b.to && b.from <= a.to;

const LEAD_IN = words('mostly and but so because or then also plus um uh erm okay ok well yeah like honestly actually basically maybe');
const TAIL = words('right now too also though really um uh and but so because or then');

/** Whether a new statement begins at this word: after punctuation, or at "and I", "but" or "because". */
const startsNew = (tokens: Token[], i: number): boolean =>
  tokens[i].cut ||
  /^(but|because)$/.test(tokens[i].text) ||
  (/^(and|so|then)$/.test(tokens[i].text) && i + 1 < tokens.length && (SUBJECTS.has(tokens[i + 1].text) || /^i'/.test(tokens[i + 1].text)));

/** The complete statement around a match. */
function wholeThought(tokens: Token[], match: Span, longest = MAX_WHOLE): Span | null {
  let from = match.from;
  let to = match.to;
  while (from > 0 && !startsNew(tokens, from)) from -= 1;
  while (to + 1 < tokens.length && !startsNew(tokens, to + 1)) to += 1;
  while (from < match.from && LEAD_IN.has(tokens[from].text)) from += 1;
  while (to > match.to && TAIL.has(tokens[to].text)) to -= 1;
  const length = to - from + 1;
  if (length < MIN_QUOTE || length > longest) return null;
  if (from < match.from && BAD_START.has(tokens[from].text)) return null;
  if (to > match.to && hangs(tokens.slice(from, to + 1).map((token) => token.text))) return null;
  return { from, to };
}

/** The whole statement if it is short, or else the best verbatim run of 3 to 6 words around a match, avoiding words other nodes already use. */
function chooseQuote(text: string, tokens: Token[], match: Span, quoted: Span[], others: Span[]): { quote: string; span: Span } | null {
  const taken = [...quoted, ...others];
  const whole = wholeThought(tokens, match);
  let low = match.from;
  let high = match.to;
  while (low > 0 && !tokens[low].cut) low -= 1;
  while (high + 1 < tokens.length && !tokens[high + 1].cut) high += 1;

  let best: Span | null = whole && !quoted.some((span) => overlaps(span, whole)) ? whole : null;
  let bestScore = -Infinity;
  for (let from = best ? match.from + 1 : low; from <= match.from; from += 1) {
    for (let to = match.to; to <= high; to += 1) {
      const length = to - from + 1;
      if (length > Math.max(MAX_QUOTE, match.to - match.from + 1)) break;
      if (taken.some((span) => overlaps(span, { from, to }))) continue;
      const run = tokens.slice(from, to + 1).map((token) => token.text);
      const outside = run.filter((_, i) => from + i < match.from || from + i > match.to);
      const score =
        2 * run.filter((word) => !isBreaker(word)).length +
        0.5 * Math.min(length, 5) -
        (length < MIN_QUOTE ? 12 : 0) -
        // Worse than being short: "Freedom" beats "Freedom are not".
        15 * Number(from < match.from && BAD_START.has(run[0])) -
        15 * Number(to > match.to && (hangs(run) || /'s?$|ly$/.test(run[length - 1]))) -
        // Stopping at "a broken" when "one" comes next leaves the thought hanging.
        3 * Number(to < high && ARTICLES.has(run[length - 2])) -
        Number(to < high && !isBreaker(tokens[to + 1].text)) +
        1.5 * Number(/^(i|i'm|i've|my)$/.test(run[0])) -
        9 * outside.filter((word) => JOINERS.has(word)).length -
        // "...house she makes": a new speaker after a noun usually means a new thought.
        4 * run.filter((word, i) => i > 0 && SUBJECTS.has(word) && !isBreaker(run[i - 1])).length -
        2 * outside.filter((word) => FILLER.has(word)).length;
      if (score > bestScore) {
        bestScore = score;
        best = { from, to };
      }
    }
  }
  const quote = best && toQuote(text, tokens, best);
  return best && quote ? { quote, span: best } : null;
}

/** The words of a span as they may appear on a map, or null when they must not. */
function toQuote(text: string, tokens: Token[], span: Span): string | null {
  const quote = text.slice(tokens[span.from].start, tokens[span.to].end);
  const digitWords = quote.match(/\b(zero|one|two|three|four|five|six|seven|eight|nine|double)\b/gi) ?? [];
  if (digitWords.length > 2 || !checkSafety(quote).ok) return null;
  // Speech models sometimes leave "I" in lower case. That is spelling, not wording.
  return quote.replace(/\bi(?=$|\s|')/g, 'I').replace(/'/g, '\u2019');
}

export interface Candidate extends Span {
  quote: string;
  said: string;
}
const MAX_CANDIDATES = 400;

/** Every run of someone's own words that could stand on a map. The map reader can only choose among these. */
export function candidateQuotes(input: string): Candidate[] {
  const text = clean(input);
  const tokens = tokenize(text);
  const spans: (Span & { edges: number })[] = [];
  tokens.forEach((first, from) => {
    if (JOINERS.has(first.text) || BAD_START.has(first.text)) return;
    for (let to = from; to < Math.min(tokens.length, from + MAX_WHOLE); to += 1) {
      if (to > from && tokens[to].cut) break;
      const run = tokens.slice(from, to + 1).map((token) => token.text);
      if (hangs(run) || (to === from && (isBreaker(first.text) || first.text.length < 4))) continue;
      const opens = startsNew(tokens, from) || (from > 0 && (LEAD_IN.has(tokens[from - 1].text) || startsNew(tokens, from - 1)));
      const closes = to + 1 === tokens.length || startsNew(tokens, to + 1);
      spans.push({ from, to, edges: Number(opens) + Number(closes) });
    }
  });
  // A long post has thousands of runs, so the ones that begin or end where a statement does go first.
  return spans
    .sort((a, b) => b.edges - a.edges)
    .slice(0, MAX_CANDIDATES)
    .flatMap(({ from, to }) => {
      const quote = toQuote(text, tokens, { from, to });
      return quote ? [{ from, to, quote, said: snippet(text, tokens[from].start, tokens[to].end) }] : [];
    });
}

const LONGEST_THOUGHT = 20;
/** "Typewriters. I own nine of them": a few words that name what the next sentence is about. */
const NAMING = 4;

/** "Right now it is mechanical keyboards": how people begin before they name the thing. */
const OPENING = /^(?:(?:right now|at the moment|these days|lately|currently|honestly|probably|well|um|uh|i guess),? )*(?:it is|it's|that is|that's|that would be|it would be|it has to be|mine is) (?:probably |definitely |currently )?/;

/** "and my wife thinks": someone else begins a statement of their own. "Bread and my grandmother's jam" does not. */
const SOMEONE_ELSE = /^and (?:(?:my|our|his|her|their) (?:\S+ )?\S+|everyone|everybody|nobody|people) (?:is|are|was|were|has|have|had|thinks?|says?|said|hates?|loves?|calls?|knows?|keeps?|tells?|laughs?|will|would|can't|won't)\b/;

/**
 * Whole statements, alone and joined to the ones next to them, so "Lighthouses, I have been to thirty of them" can be
 * kept with its lighthouses. Nothing here is ever cut in the middle of a statement.
 */
export function wholeThoughts(input: string, longest = LONGEST_THOUGHT): Candidate[] {
  const text = clean(input);
  const tokens = tokenize(text);
  const next = (at: number): string => tokens.slice(at, at + 5).map((token) => token.text).join(' ');
  const starts = tokens.flatMap((_, i) => (startsNew(tokens, i) || SOMEONE_ELSE.test(next(i)) ? [i] : []));
  const endsSentence = (at: number): boolean => at + 1 >= tokens.length || /[.!?]/.test(text.slice(tokens[at].end, tokens[at + 1].start));
  const found = new Map<string, Candidate>();
  /** Where the thing itself begins, when a sentence only names it and the next one says more. */
  const named = (start: number, end: number): number => {
    const opening = OPENING.exec(`${tokens.slice(start, end + 1).map((token) => token.text).join(' ')} `)?.[0];
    const from = start + (opening?.trim().split(' ').length ?? 0);
    return opening && from <= end && end - from < NAMING ? from : start;
  };
  starts.forEach((start, i) => {
    let sentence = start;
    let thing = start;
    for (let j = i; j < starts.length; j += 1) {
      const end = (starts[j + 1] ?? tokens.length) - 1;
      let from = j > i ? thing : start;
      let to = end;
      while (from < to && LEAD_IN.has(tokens[from].text)) from += 1;
      while (to > from && TAIL.has(tokens[to].text)) to -= 1;
      if (to - from >= longest) break;
      const run = tokens.slice(from, to + 1).map((token) => token.text);
      const words = run.length > 1 && !hangs(run) ? toQuote(text, tokens, { from, to }) : null;
      if (words && !UNQUOTABLE.test(words)) {
        const quote = to === end && text[tokens[to].end] === '?' ? `${words}?` : words;
        found.set(`${from} ${to}`, { from, to, quote, said: snippet(text, tokens[from].start, tokens[to].end) });
      }
      if (endsSentence(end)) {
        if (j === i) thing = named(start, end);
        if (end - Math.max(sentence, thing) >= NAMING || text[tokens[end].end] === '?') break;
        sentence = end + 1;
      }
    }
  });
  return [...found.values()].slice(0, MAX_CANDIDATES);
}

/** How far the saved sentence reaches on each side of a quote (see `snippet`). Near that, its edge may not be the real one. */
const SNIPPET_EDGE = 50;

/**
 * Makes older quotes whole again from the sentence saved with each one, the way new maps are made. Quotes that turn
 * out to be the same thought become one, and leftovers ("apart from that") give way to what the sentence does say.
 */
export function repairQuotes<T extends LoveNode & { mentions: number }>(nodes: readonly T[]): T[] {
  const same = (quote: string): string => ` ${tokenize(clean(quote)).map((token) => token.text).join(' ')} `;
  const leftovers: T[] = [];
  const whole = nodes.flatMap((node): T[] => {
    const own = tokenize(clean(node.quote)).map((token) => token.text);
    if (own.length > 1 && own.every(isBreaker)) {
      leftovers.push(node);
      return [];
    }
    const text = clean(node.said ?? '');
    const tokens = tokenize(text);
    const from = tokens.findIndex((_, i) => own.length > 0 && own.every((word, j) => tokens[i + j]?.text === word));
    if (from < 0) return [node];
    const match = { from, to: from + own.length - 1 };
    const thought = wholeThought(tokens, match);
    const cutOff =
      thought &&
      ((thought.from === 0 && tokens[from].start > SNIPPET_EDGE) ||
        (thought.to === tokens.length - 1 && text.length - tokens[match.to].end > SNIPPET_EDGE));
    const quote = thought && !cutOff ? toQuote(text, tokens, thought) : null;
    return [quote ? { ...node, quote } : node];
  });
  for (const node of leftovers) {
    const covered = whole.map((other) => same(other.quote));
    const better = extractNodes([{ text: node.said ?? '', defaultCategory: node.category }], { min: 1, max: MAX_NODES }).find(
      (found) =>
        found.quote.includes(' ') &&
        !nodes.some((other) => other.id === found.id) &&
        !covered.some((quote) => quote.includes(same(found.quote)) || same(found.quote).includes(quote)),
    );
    if (better) whole.push({ ...node, theme: undefined, ...better });
  }
  const kept: T[] = [];
  for (const node of whole) {
    const at = kept.findIndex((other) => same(other.quote).includes(same(node.quote)) || same(node.quote).includes(same(other.quote)));
    if (at < 0) kept.push(node);
    else {
      const longer = same(node.quote).length > same(kept[at].quote).length ? node : kept[at];
      kept[at] = { ...longer, mentions: Math.max(node.mentions, kept[at].mentions) };
    }
  }
  return kept;
}

/** Replies that say nothing about the person. */
const REPLY = /\b(agreed?|same here|me too|so true|no idea|idk|dunno|haha\w*|lol|thanks?|thank you)\b/i;
const POST_NODES = 3;
/** A clause cut from a long sentence may run a little longer than on a map answer. */
const POST_CLAUSE = 14;
const LONGEST_QUESTION = 20;

/**
 * What a wall post puts on its writer's map: whole sentences, or a whole clause of a long one. Never a clipped piece,
 * because nobody chose these words for a map. A question keeps its question mark.
 */
export function postNodes(input: string, kind: 'answer' | 'prompt'): LoveNode[] {
  const found: LoveNode[] = [];
  for (const [part] of input.matchAll(/[^.!?\n]+(?:[.](?=\S)[^.!?\n]*)*[?]?/g)) {
    const text = clean(part);
    let tokens = tokenize(text);
    if (found.length >= POST_NODES || REPLY.test(text) || UNQUOTABLE.test(text)) continue;
    const long = tokens.length > (kind === 'prompt' ? LONGEST_QUESTION : MAX_WHOLE);
    // "That mint chocolate is great": answering "What do you believe?" often starts this way.
    const lead = tokens.findIndex(({ text: word }) => !LEAD_IN.has(word) && !(long && word === 'that'));
    tokens = tokens.slice(Math.max(0, lead)).map((token, i) => (i === 0 ? { ...token, cut: true } : token));
    const content = (at: Span): number =>
      tokens.slice(at.from, at.to + 1).filter(({ text: word }) => word.length > 1 && !isBreaker(word) && !WEAK.has(word)).length;
    let span: Span = { from: 0, to: tokens.length - 1 };
    if (long) {
      const clauses = tokens.flatMap(({ text: word }, i) => (LEAD_IN.has(word) ? null : wholeThought(tokens, { from: i, to: i }, POST_CLAUSE)) ?? []);
      const best = clauses.find((clause) => content(clause) > 1) ?? clauses.find((clause) => content(clause) > 0);
      if (!best) continue;
      span = best;
    }
    if (span.to <= span.from || content(span) === 0) continue;
    const words = toQuote(text, tokens, span);
    if (!words) continue;
    const quote = span.to === tokens.length - 1 && text.endsWith('?') ? `${words}?` : words;
    const concept = conceptFor(words, 'Quirks');
    if (!found.some((node) => node.id === concept.id)) found.push({ ...concept, quote, said: text });
  }
  return found;
}

/** What a chosen quote is matched on: the most specific thing the word list finds in it, else the quote itself. */
export function conceptFor(quote: string, category: Category): Pick<LoveNode, 'id' | 'label' | 'category' | 'theme'> {
  const found = extractNodes([{ text: quote, defaultCategory: category }], { min: 1, max: MAX_NODES });
  const known = found.find((node) => node.theme && !BROAD.has(node.label)) ?? found.find((node) => node.theme) ?? found[0];
  if (known) return { id: known.id, label: known.label, category: known.category, theme: known.theme };
  const label = quote.toLowerCase().replace(/\u2019/g, "'");
  return { id: slug(label) || label, label, category };
}

const ROOT = 7;
/** Shares a long word, give or take its ending. */
const sameRoot = (label: string, quote: string): boolean => {
  const roots = quote.toLowerCase().split(/[^\p{L}\p{M}]+/u).filter((word) => word.length >= ROOT).map((word) => word.slice(0, ROOT));
  return label.split(' ').some((word) => word.length >= ROOT && roots.includes(word.slice(0, ROOT)));
};

interface Found {
  node: LoveNode;
  answer: number;
  at: number;
  /** Lexicon specifics first, then multi-word phrases, then broad entries, then lone words, then one-word quotes. */
  rank: number;
}

export const BROAD: ReadonlySet<string> = new Set(['coffee', 'reading', 'music', 'movies', 'travel', 'food', 'long walks', 'cricket', 'football', 'friends']);

function phrases(text: string): { words: string[]; at: number }[] {
  const runs: { words: string[]; at: number }[] = [];
  let run: string[] = [];
  let at = 0;
  const flush = () => {
    while (run.length && WEAK.has(run[run.length - 1].toLowerCase())) run.pop();
    while (run.length && WEAK.has(run[0].toLowerCase())) at += (run.shift() as string).length + 1;
    if (run.length) runs.push({ words: run.slice(-3), at });
    run = [];
  };
  for (const match of text.matchAll(/[\p{L}\p{M}\p{N}'@]+|[^\p{L}\p{M}\p{N}'@\s-]/gu)) {
    const token = match[0].replace(/^'+|'+$|'s$/g, '');
    // Digits and @ never become nodes: maps are shareable, so they must not carry contact details.
    if (!/^[\p{L}\p{M}']+$/u.test(token) || isBreaker(token.toLowerCase())) {
      flush();
      continue;
    }
    if (!run.length) at = match.index;
    run.push(token);
  }
  flush();
  return runs;
}

export function extractNodes(
  input: string | readonly SpokenAnswer[],
  /** `max` things at most; lone words only fill up to `min`. */
  { min, max }: { min: number; max: number } = { min: MIN_NODES, max: MAX_NODES },
): LoveNode[] {
  const answers: readonly SpokenAnswer[] =
    typeof input === 'string' ? [{ text: input, defaultCategory: 'Quirks' }] : input;
  const found = new Map<string, Found>();
  const add = (item: Found) => {
    if (item.node.id && !found.has(item.node.id)) found.set(item.node.id, item);
  };

  answers.forEach((answer, index) => {
    const text = clean(answer.text);
    const tokens = tokenize(text);
    let rest = text;
    const hits: { concept: Pick<LoveNode, 'id' | 'label' | 'category' | 'theme'>; start: number; end: number; rank: number; span: Span }[] = [];
    const hit = (concept: (typeof hits)[number]['concept'], start: number, end: number, rank: number) => {
      const from = tokens.findIndex((token) => token.end > start);
      const to = tokens.filter((token) => token.start < end).length - 1;
      if (from < 0 || to < from || found.has(concept.id) || hits.some((other) => other.concept.id === concept.id)) return;
      hits.push({ concept, start, end, rank, span: { from, to } });
    };
    const quoted: Span[] = [];
    const settle = (batch: typeof hits, apart = true) => {
      for (const item of batch) {
        if (quoted.some((span) => overlaps(span, item.span))) continue;
        const others = !apart ? [] : batch.filter((other) => other !== item).map((other) => other.span);
        const chosen = chooseQuote(text, tokens, item.span, quoted, others);
        if (!chosen) continue;
        quoted.push(chosen.span);
        add({
          node: { ...item.concept, quote: chosen.quote, said: snippet(text, item.start, item.end) },
          answer: index,
          at: item.start,
          rank: item.rank === 3 && !chosen.quote.includes(' ') ? 4 : item.rank,
        });
      }
    };

    for (const { label, category, theme, regex } of PATTERNS) {
      for (const match of rest.matchAll(regex)) {
        const start = match.index;
        const end = start + match[0].length;
        rest = `${rest.slice(0, start)}${'|'.repeat(end - start)}${rest.slice(end)}`;
        if (NEGATED.test(text.slice(0, start))) continue;
        hit({ id: slug(label), label, category, theme }, start, end, BROAD.has(label) ? 2 : 0);
      }
    }
    settle([...hits].sort((a, b) => a.start - b.start));

    // Whatever the lexicon doesn't know still gets a node, unless a quote already covers it.
    hits.length = 0;
    for (const phrase of phrases(rest)) {
      const label = phrase.words.join(' ').toLowerCase();
      if ((phrase.words.length === 1 && label.length < 5) || label.length > 30) continue;
      const end = Math.min(text.length, phrase.at + label.length);
      const covered = quoted.some((span) => tokens[span.from].start < end && phrase.at < tokens[span.to].end);
      if (!covered) hit({ id: slug(label) || label, label, category: answer.defaultCategory }, phrase.at, end, phrase.words.length > 1 ? 1 : 3);
    }
    // Whole phrases first. A lone word beside one is usually part of the same thought, so the quote may take it in.
    settle(hits.filter((item) => item.rank === 1));
    // Last word first, because the point of a sentence tends to come at its end.
    settle(hits.filter((item) => item.rank === 3).reverse(), false);
  });

  // "suspension bridges" already says "bridges".
  const long = [...found.values()].filter((item) => item.node.label.includes(' '));
  return [...found.values()]
    .filter((item) => item.rank < 3 || !long.some((other) => other.node.label.toLowerCase().split(' ').includes(item.node.label)))
    .sort((a, b) => a.rank - b.rank || a.answer - b.answer || a.at - b.at)
    // "Responsibilities" adds nothing next to "you can still be responsible".
    .filter((item, i, all) => item.rank < 3 || !all.slice(0, i).some((other) => sameRoot(item.node.label, other.node.quote)))
    // Lone words are the weakest signal, so they only fill a map that is still short.
    .filter((item, i) => i < (item.rank === 4 ? Math.min(min, FEW) : item.rank === 3 ? min : max))
    .sort((a, b) => a.answer - b.answer || a.at - b.at)
    .map((item) => item.node);
}
