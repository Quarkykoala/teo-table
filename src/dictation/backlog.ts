/**
 * Live transcription costs several times more than transcribing a finished recording, so a slow
 * phone can fall behind the voice. These rules decide when to give up on live text and transcribe
 * the whole recording at the end instead, which is quicker and slightly more accurate.
 */

/** Unheard audio allowed to build up, beyond what was waiting when the model became ready. */
export const LIVE_LAG_LIMIT_SECONDS = 8;

export function shouldAbandonLive(waitingSeconds: number, waitingAtStart: number): boolean {
  return waitingSeconds > waitingAtStart + LIVE_LAG_LIMIT_SECONDS;
}

/**
 * At stop: is redoing the whole recording quicker than catching up live? On one thread the whole
 * pass takes roughly a fifth of the recording's length; live text takes up to its full length.
 */
export function shouldRedoAtStop(waitingSeconds: number, totalSeconds: number): boolean {
  return waitingSeconds > Math.max(1, totalSeconds / 5);
}
