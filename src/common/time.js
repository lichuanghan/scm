export const DEFAULT_ZONE = 'Asia/Bangkok'; // GMT+7, Thailand (no DST)

/** All persistence uses ISO-8601 UTC instants. */
export function utcNow() {
  return new Date().toISOString();
}

export function isInstant(value) {
  if (typeof value !== 'string') return false;
  return !Number.isNaN(Date.parse(value));
}

export function formatLocal(instant, zone = DEFAULT_ZONE, locale = 'en-GB') {
  const d = new Date(instant);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat(locale, {
    timeZone: zone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).format(d);
}

export function localDate(instant, zone = DEFAULT_ZONE) {
  const d = new Date(instant);
  if (Number.isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(d);
  const get = (t) => parts.find((p) => p.type === t)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function zoneOffsetLabel(instant, zone = DEFAULT_ZONE) {
  const d = new Date(instant);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone, timeZoneName: 'shortOffset',
  }).formatToParts(d);
  return parts.find((p) => p.type === 'timeZoneName')?.value || zone;
}

/** Convert a wall-clock local datetime (no offset) in `zone` into a UTC ISO instant. */
export function localToUtc(localWall, zone = DEFAULT_ZONE) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(localWall);
  if (!m) throw new Error(`Invalid local datetime: ${localWall}`);
  const [, y, mo, da, h, mi, se = '00'] = m;
  const guess = Date.UTC(+y, +mo - 1, +da, +h, +mi, +se);
  const offsetAt = (ms) => {
    const dt = new Date(ms);
    const p = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, timeZoneName: 'longOffset',
    }).formatToParts(dt).find((x) => x.type === 'timeZoneName')?.value || 'GMT+00:00';
    const mm = /GMT([+-])(\d{2}):(\d{2})/.exec(p);
    if (!mm) return 0;
    return (mm[1] === '-' ? -1 : 1) * (+mm[2] * 60 + +mm[3]) * 60000;
  };
  let utc = guess - offsetAt(guess);
  utc = guess - offsetAt(utc); // second pass for DST boundaries
  return new Date(utc).toISOString();
}

function weekdayOfDate(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun, 6=Sat
}

/**
 * Inclusive count of working days between two instants in the project zone.
 * Weekends are excluded; an optional set of 'YYYY-MM-DD' holidays is excluded too.
 */
export function workingDaysBetween(startInstant, endInstant, zone = DEFAULT_ZONE, holidays = []) {
  const start = localDate(startInstant, zone);
  const end = localDate(endInstant, zone);
  if (!start || !end) return 0;
  const [sy, sm, sd] = start.split('-').map(Number);
  const [ey, em, ed] = end.split('-').map(Number);
  const cursor = new Date(Date.UTC(sy, sm - 1, sd));
  const last = Date.UTC(ey, em - 1, ed);
  const holidaySet = new Set(holidays);
  let count = 0;
  while (cursor.getTime() <= last) {
    const key = cursor.toISOString().slice(0, 10);
    const wd = cursor.getUTCDay();
    if (wd !== 0 && wd !== 6 && !holidaySet.has(key)) count += 1;
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return count;
}

export function displayMoment(instant, zone = DEFAULT_ZONE, locale = 'en-GB') {
  return {
    utc: instant,
    local: formatLocal(instant, zone, locale),
    zone,
    offset: zoneOffsetLabel(instant, zone),
  };
}
