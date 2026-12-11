/** Shared human-readable label helpers used across Wall and Me views. */

export function answerCountLabel(count: number): string {
  const safeCount = typeof count === 'number' && count > 0 ? Math.floor(count) : 0;
  if (safeCount === 0) {
    return 'No answers yet';
  }
  if (safeCount === 1) {
    return '1 answer';
  }
  return `${safeCount} answers`;
}
