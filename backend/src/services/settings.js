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

const isWithinWorkingHours = async (now = new Date()) => {
  const hours = await get('working_hours', null);
  if (!hours?.start || !hours?.end) return true;
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: hours.timezone || 'UTC', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(now).map((p) => [p.type, p.value])
  );
  const time = `${parts.hour}:${parts.minute}`;
  const days = Array.isArray(hours.days) ? hours.days : [1, 2, 3, 4, 5];
  // 7 is accepted for Sunday as well as 0
  const day = WEEKDAYS.indexOf(parts.weekday);
  return (days.includes(day) || (day === 0 && days.includes(7))) && time >= hours.start && time < hours.end;
};

module.exports = { get, getEdited, getSendLimits, isAutoSendEnabled, isWithinWorkingHours };
