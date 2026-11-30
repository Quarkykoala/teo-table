/** Small time formatters for The Wall. Plain and deliberately un-fancy. */

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;

function formatDate(date: Date): string {
  return date.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

/**
 * "just now" / "3 min ago" / "2 hours ago" / "yesterday" / "3 days ago" / "Jan 5, 2009".
 * Anything in the future (clock skew) reads as "just now".
 */
export function formatRelativeTime(iso: string): string {
  const date = new Date(iso);
  const time = date.getTime();
  if (Number.isNaN(time)) {
    return 'just now';
  }

  const elapsed = Date.now() - time;
  if (elapsed < MINUTE_MS) {
    return 'just now';
  }
  if (elapsed < HOUR_MS) {
    const minutes = Math.floor(elapsed / MINUTE_MS);
    return `${minutes} min ago`;
  }
  if (elapsed < DAY_MS) {
    const hours = Math.floor(elapsed / HOUR_MS);
    return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  }
  if (elapsed < 2 * DAY_MS) {
    return 'yesterday';
  }
  if (elapsed < WEEK_MS) {
    const days = Math.floor(elapsed / DAY_MS);
    return `${days} days ago`;
  }
  return formatDate(date);
}

/**
 * "written in under a minute" / "written in 3 min" / "written in 2 hr".
 * Rounds to whole minutes, then to whole hours past 60 minutes.
 */
export function formatComposeTime(ms: number): string {
  if (!Number.isFinite(ms) || ms < MINUTE_MS) {
    return 'written in under a minute';
  }

  const minutes = Math.max(1, Math.round(ms / MINUTE_MS));
  if (minutes < 60) {
    return `written in ${minutes} min`;
  }

  const hours = Math.max(1, Math.round(minutes / 60));
  return `written in ${hours} hr`;
}

/** "spoken in 12 sec" / "spoken in 2 min": seconds matter for speech, which is short. */
export function formatSpokenTime(ms: number): string {
  if (!Number.isFinite(ms) || ms < MINUTE_MS) {
    const seconds = Math.max(1, Math.round((Number.isFinite(ms) ? ms : 0) / 1000));
    return `spoken in ${seconds} sec`;
  }
  return `spoken in ${Math.round(ms / MINUTE_MS)} min`;
}

/** How a post was made, for the meta line: typed, spoken, or spoken then edited. */
export function formatCraft(item: {
  inputMethod?: 'typed' | 'spoken' | 'mixed';
  composeMs: number;
  spokenMs?: number;
}): string {
  if (item.inputMethod === 'spoken') {
    return formatSpokenTime(item.spokenMs ?? 0);
  }
  if (item.inputMethod === 'mixed') {
    return formatComposeTime(item.composeMs).replace('written in', 'spoken & written in');
  }
  return formatComposeTime(item.composeMs);
}

/** Full local timestamp, used for the `title` tooltip on relative times. */
export function formatFullTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return date.toLocaleString();
}
