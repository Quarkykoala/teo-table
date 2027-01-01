/** When the nightly drop happens: one wall-clock time in one time zone, daylight saving included (spec 009). */

export interface DropSchedule {
  hour: number;
  minute: number;
  timeZone: string;
}

/** 9 PM in India, as in the prototype. */
export const DEFAULT_DROP_SCHEDULE: DropSchedule = { hour: 21, minute: 0, timeZone: 'Asia/Kolkata' };

/** Reads DROP_TIME ("21:00") and DROP_TIME_ZONE ("America/New_York"). A bad value stops the server from starting. */
export function parseDropSchedule(env: Record<string, string | undefined>): DropSchedule {
  const time = env.DROP_TIME?.trim();
  const timeZone = env.DROP_TIME_ZONE?.trim() || DEFAULT_DROP_SCHEDULE.timeZone;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
  } catch {
    throw new Error(`DROP_TIME_ZONE is not a known time zone: ${timeZone}`);
  }
  if (!time) {
    return { ...DEFAULT_DROP_SCHEDULE, timeZone };
  }
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!match) {
    throw new Error(`DROP_TIME must look like 21:00, not ${time}`);
  }
  return { hour: Number(match[1]), minute: Number(match[2]), timeZone };
}

/** The clock reading in `timeZone` at `at`, as if it were UTC. */
function wallClock(at: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(at);
  const get = (type: string): number => Number(parts.find((part) => part.type === type)?.value);
  return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
}

/** Consecutive local dates stay one apart on 23- and 25-hour days. */
export function calendarDay(at: number, timeZone: string): number {
  return Math.floor(wallClock(at, timeZone) / 86_400_000);
}

export function nextMidnight(now: number, timeZone: string): number {
  return nextDropAt(now, { hour: 0, minute: 0, timeZone });
}

/** The first drop strictly after `now`. */
export function nextDropAt(now: number, schedule: DropSchedule): number {
  const today = new Date(wallClock(now, schedule.timeZone));
  for (let day = 0; ; day += 1) {
    const target = Date.UTC(
      today.getUTCFullYear(),
      today.getUTCMonth(),
      today.getUTCDate() + day,
      schedule.hour,
      schedule.minute,
    );
    // Two passes settle the offset even when the clocks change that day.
    let at = target - (wallClock(target, schedule.timeZone) - target);
    at = target - (wallClock(at, schedule.timeZone) - at);
    if (at > now) {
      return at;
    }
  }
}
