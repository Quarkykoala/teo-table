const STOPWORDS = new Set(
  (
    'a about above after again against all also am an and any are as at be because been before being below between ' +
    'both but by can could d did do does doing down during each few for from further had has have having he her here ' +
    'hers herself him himself his how i if in into is it its itself just ll m me might more most must my myself no nor ' +
    'not now of off on once only or other our ours ourselves out over own per re s same she should so some such t than ' +
    'that the their theirs them themselves then there these they this those through to too under until up upon us ve ' +
    'very via was we were what when where which while who whom whose why will with within without would you your ' +
    'yours yourself yourselves'
  ).split(' '),
);

function stem(word: string): string {
  for (const suffix of ['ing', 'ed', 'es', 's']) {
    if (word.endsWith(suffix) && word.length - suffix.length >= 3) {
      return word.slice(0, word.length - suffix.length);
    }
  }
  return word;
}

export function tableWords(text: string): Set<string> {
  const words = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  const stems = new Set<string>();
  for (const word of words) {
    if (STOPWORDS.has(word)) {
      continue;
    }
    stems.add(stem(word));
  }
  return stems;
}

export function tableMeter(a: string, b: string): number | null {
  if (a.length < 20 || b.length < 20) {
    return null;
  }
  const wordsA = tableWords(a);
  const wordsB = tableWords(b);
  const smaller = Math.min(wordsA.size, wordsB.size);
  let shared = 0;
  if (smaller > 0) {
    const first = wordsA.size <= wordsB.size ? wordsA : wordsB;
    const second = first === wordsA ? wordsB : wordsA;
    for (const word of first) {
      if (second.has(word)) {
        shared += 1;
      }
    }
  }
  const overlap = smaller === 0 ? 0 : shared / smaller;
  const lengthSim = Math.min(a.length, b.length) / Math.max(a.length, b.length);
  const score = 70 * overlap + 30 * lengthSim;
  return Math.min(100, Math.max(0, Math.round(score / 10 + 1e-9) * 10));
}
