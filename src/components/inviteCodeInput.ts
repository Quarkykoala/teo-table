/**
 * Turns what someone typed or pasted ("abcde-fghjk", "ABCDE FGHJK", or
 * "https://curiousdates.com/join/ABCDEFGHJK") into a 10-character code, or null.
 */
export function parseTypedCode(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }

  let candidate = trimmed;
  const joinMatch = /(?:^|\/)join\/([^/?#]+)(?:\/?(?:[?#].*)?)$/i.exec(trimmed);
  if (joinMatch) {
    try {
      candidate = decodeURIComponent(joinMatch[1]);
    } catch {
      candidate = joinMatch[1];
    }
  }

  const code = candidate.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return code.length === 10 ? code : null;
}
