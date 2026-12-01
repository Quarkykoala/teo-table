/** Turns what someone typed ("abcde-fghjk", "ABCDE FGHJK") into a 10-character code, or null. */
export function parseTypedCode(raw: string): string | null {
  const code = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return code.length === 10 ? code : null;
}
