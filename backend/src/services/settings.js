const db = require('../config/database');
const config = require('../config/env');

const get = async (key, fallback) => {
  const { rows } = await db.query('SELECT value FROM settings WHERE key = $1', [key]);
  return rows.length > 0 ? rows[0].value : fallback;
};

// Settings that also exist as env vars: the env value applies until someone saves one in the dashboard.
const getEdited = async (key) => {
  const { rows } = await db.query(
    'SELECT value FROM settings WHERE key = $1 AND updated_by IS NOT NULL', [key]
  );
  return rows[0]?.value;
};

const positiveInt = (value, fallback) => {
  const n = parseInt(value, 10);
  return Number.isInteger(n) && n >= 0 ? n : fallback;
};

const getSendLimits = async () => ({
  daily: positiveInt(await getEdited('daily_email_limit'), config.rateLimit.dailyEmailLimit),
  perDomainHourly: positiveInt(await getEdited('per_domain_hourly_limit'), config.rateLimit.perDomainHourlyLimit),
});

const isAutoSendEnabled = async () => {
  const value = await get('auto_send_enabled', false);
  return value === true || value === 'true';
};

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// Nobody reads a sales email on these days ("MM-DD"). working_hours.holidays replaces the list.
const HOLIDAYS = ['12-24', '12-25', '12-26', '12-31', '01-01'];

const minutes = (time) => { const [h, m] = String(time).split(':').map(Number); return h * 60 + (m || 0); };

// The day's emails go out in rounds spread over the sending hours, not in one burst when they open.
// One round an hour, unless working_hours.rounds sets another number.
const getSendWindow = async (now = new Date()) => {
  const hours = await get('working_hours', null);
  if (!hours?.start || !hours?.end) return { open: true, round: 1, rounds: 1, timezone: 'UTC' };
  const timezone = hours.timezone || 'UTC';
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: timezone, weekday: 'short', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(now).map((p) => [p.type, p.value])
  );
  const time = `${parts.hour}:${parts.minute}`;
  const days = Array.isArray(hours.days) ? hours.days : [1, 2, 3, 4, 5];
  // 7 is accepted for Sunday as well as 0
  const day = WEEKDAYS.indexOf(parts.weekday);
  if (!(days.includes(day) || (day === 0 && days.includes(7))) || time < hours.start || time >= hours.end) {
    return { open: false, reason: 'outside working hours', timezone };
  }
  const holidays = Array.isArray(hours.holidays) ? hours.holidays : HOLIDAYS;
  if (holidays.includes(`${parts.month}-${parts.day}`)) return { open: false, reason: 'holiday', timezone };

  const [start, end] = [minutes(hours.start), minutes(hours.end)];
  const rounds = Math.min(Math.max(parseInt(hours.rounds, 10) || Math.ceil((end - start) / 60), 1), 24);
  const round = Math.min(rounds, Math.floor(((minutes(time) - start) / (end - start)) * rounds) + 1);
  return { open: true, round, rounds, timezone };
};

const isWithinWorkingHours = async (now = new Date()) => (await getSendWindow(now)).open;

// The daily limit counts days in the sending time zone, not the server's.
const getTimezone = async () => {
  const timezone = (await get('working_hours', null))?.timezone || 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
    return timezone;
  } catch {
    return 'UTC';
  }
};

module.exports = { get, getEdited, getSendLimits, isAutoSendEnabled, isWithinWorkingHours, getSendWindow, getTimezone };
