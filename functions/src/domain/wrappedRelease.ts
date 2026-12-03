export const WRAPPED_TIME_ZONE = 'Europe/Rome';
export const WRAPPED_LAUNCH_YEAR = 2026;
export const WRAPPED_2026_LAUNCH_ENABLED = false;
export const WRAPPED_LAUNCH_AT = Date.parse('2026-12-03T14:00:00+01:00');
export const WRAPPED_OPEN_DAY = 20;

// Cloud Scheduler has one cron per job. The slot check selects the launch
// this year and the usual December slot for later editions.
export const WRAPPED_PUSH_SCHEDULE = WRAPPED_2026_LAUNCH_ENABLED
  ? `0 9,14 3,${WRAPPED_OPEN_DAY} 12 *`
  : `0 9 ${WRAPPED_OPEN_DAY} 12 *`;

const romeClock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: WRAPPED_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function wrappedPushYear(scheduledAt: Date): number | null {
  const timestamp = scheduledAt.getTime();
  if (!Number.isFinite(timestamp)) return null;
  const [day, time] = romeClock.format(scheduledAt).split(' ');
  const year = Number(day.slice(0, 4));
  if (year === WRAPPED_LAUNCH_YEAR) {
    return WRAPPED_2026_LAUNCH_ENABLED && Math.floor(timestamp / 60_000) === WRAPPED_LAUNCH_AT / 60_000 ? year : null;
  }
  return day.slice(5) === `12-${WRAPPED_OPEN_DAY}` && time === '09:00' ? year : null;
}
