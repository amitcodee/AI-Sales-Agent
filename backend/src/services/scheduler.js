// Starts the pipeline's jobs on time. Without this nothing runs unless n8n calls in, and a stopped
// or unreachable n8n went unnoticed. Runs started by n8n or by hand count too, so neither doubles the work.
const db = require('../config/database');
const config = require('../config/env');
const settings = require('./settings');
const pipeline = require('./pipeline');
const notifications = require('./notification');

const MINUTE = 60 * 1000;
// A tick is a minute long, so a job that is due within half of one runs now and not a minute late.
const SLACK = MINUTE / 2;
// A daily job that failed is tried again after this long.
const RETRY = 60 * MINUTE;

// every: minutes between runs. at: once a day, from this time in the sending time zone.
const JOBS = [
  { name: 'inbox', run: () => pipeline.checkInbox(), every: 5, ready: () => Boolean(config.imap.host) },
  { name: 'send_queue', run: () => pipeline.processSendQueue(), every: 10 },
  { name: 'whatsapp', run: () => pipeline.processWhatsApp(), every: 10, ready: () => Boolean(config.openwa.url && config.openwa.auto) },
  { name: 'lead_pipeline', run: () => pipeline.runPipeline(), every: 15 },
  { name: 'follow_ups', run: () => pipeline.processFollowUps(), every: 60 },
  // Early, so the day's new leads have drafts before the sending hours open.
  { name: 'lead_discovery', run: () => pipeline.discoverLeads(), at: '06:00' },
  { name: 'daily_report', run: () => pipeline.sendDailyReport(), at: '09:00' },
];

const local = (date, timeZone) => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(date).map((p) => [p.type, p.value])
  );
  return { day: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
};

// last: latest start. done: latest start of a run that completed.
const isDue = (job, { last, done } = {}, now, timeZone) => {
  if (job.every) return !last || now - last >= job.every * MINUTE - SLACK;
  const today = local(now, timeZone);
  if (today.time < job.at) return false;
  if (done && local(done, timeZone).day === today.day) return false;
  // After a missed time (server was off) or a failure it still runs today, just later.
  return !last || now - last >= RETRY;
};

const active = new Set();

// Starts every job that is due and resolves when they have finished.
const tick = async (now = new Date(), jobs = JOBS) => {
  const { rows } = await db.query(
    `SELECT workflow_name AS name, MAX(started_at) AS last,
            MAX(started_at) FILTER (WHERE status = 'completed') AS done,
            (ARRAY_AGG(status ORDER BY started_at DESC))[1] AS status
     FROM workflow_executions
     WHERE workflow_name = ANY($1) AND started_at > NOW() - INTERVAL '3 days' GROUP BY workflow_name`,
    [jobs.map((job) => job.name)]
  );
  const state = Object.fromEntries(rows.map((row) => [row.name, row]));
  const timeZone = await settings.getTimezone();

  const started = [];
  for (const job of jobs) {
    if (active.has(job.name) || (job.ready && !job.ready()) || !isDue(job, state[job.name], now, timeZone)) continue;
    active.add(job.name);
    started.push(job.run()
      .catch(async (err) => {
        console.error(`Scheduled job ${job.name} failed:`, err.message);
        // A job that keeps failing would send the same alert every few minutes.
        if (state[job.name]?.status === 'failed') return;
        await notifications.notifyError('workflow', err.message, { workflow_name: job.name })
          .catch((e) => console.error('Failure alert not sent:', e.message));
      })
      .finally(() => active.delete(job.name)));
  }
  await Promise.all(started);
  return started.length;
};

let timer = null;

const start = () => {
  if (timer || !config.scheduler.enabled) return false;
  const run = () => tick().catch((err) => console.error('Scheduler error:', err.message));
  timer = setInterval(run, MINUTE);
  // Right away as well: whatever came due while the server was off.
  run();
  console.log('Scheduler started');
  return true;
};

const stop = () => {
  clearInterval(timer);
  timer = null;
};

module.exports = { JOBS, isDue, tick, start, stop };
