const test = require('node:test');
const assert = require('node:assert/strict');
const { setup } = require('./helpers');

let t;
test.before(async () => { t = await setup('test_api'); });
test.after(() => t.teardown());

test('login, session shape and wrong password', async () => {
  assert.equal((await t.login('nope')).status, 401);
  assert.equal((await t.login()).status, 200);
  assert.equal((await t.call('GET', '/auth/me')).body.user.fullName, 'Admin User');
  assert.equal((await t.call('GET', '/leads', undefined, {})).status, 401);
});

test('startup is repeatable and repairs the old broken admin hash', async () => {
  await t.db.autoInit();
  assert.equal((await t.one('SELECT COUNT(*)::int n FROM users')).n, 1);
  await t.db.query(`UPDATE users SET password_hash = '$2b$12$LJ3m4ys3Lk0TSwHiVbBDxO8GpWmCnQY9B.m0AOOK0R/JmGsPGMxlO'`);
  assert.equal((await t.login()).status, 401);
  await t.db.autoInit();
  assert.equal((await t.login()).status, 200);
});

test('leads: many without a website, duplicates, bad input', async () => {
  for (const name of ['A', 'B']) {
    assert.equal((await t.call('POST', '/leads', { company_name: name, website: '', source: 'manual_entry' })).status, 201);
  }
  const first = await t.call('POST', '/leads', { company_name: 'C', website: 'https://c.test' });
  assert.equal(first.status, 201);
  assert.equal((await t.call('POST', '/leads', { company_name: 'C2', website: 'http://www.c.test/' })).status, 409);
  assert.equal((await t.call('POST', '/leads', { company_name: 'D', website: 'javascript:alert(1)' })).status, 400);
  assert.equal((await t.call('PUT', `/leads/${first.body.lead.id}`, { status: 'bogus' })).status, 400);
  assert.equal((await t.call('GET', '/leads?limit=abc')).status, 400);
  const bulk = await t.call('POST', '/leads/bulk', { leads: [{ company_name: 'E', website: 'e.test' }, { company_name: 'C', website: 'c.test' }, {}] });
  assert.deepEqual([bulk.body.created, bulk.body.duplicates, bulk.body.errors.length], [1, 1, 1]);
});

test('every list and report endpoint answers', async () => {
  for (const path of ['/leads', '/contacts', '/research', '/campaigns', '/campaigns/queue/approval', '/messages', '/replies',
    '/meetings', '/followups', '/followups/queue/due', '/verifications', '/analytics/overview', '/analytics/pipeline',
    '/analytics/daily', '/analytics/reply-rates', '/analytics/recent-activity', '/settings', '/notifications', '/integrations',
    '/activity', '/pipeline/status']) {
    assert.equal((await t.call('GET', path)).status, 200, path);
  }
});

test('meetings accept proposed dates and need a date to be confirmed', async () => {
  const { status, body } = await t.call('POST', '/meetings', { contact_name: 'Jane', proposed_dates: ['2027-01-05T10:00:00Z'] });
  assert.equal(status, 201);
  assert.deepEqual(body.meeting.proposed_dates, ['2027-01-05T10:00:00Z']);
  assert.equal((await t.call('PUT', `/meetings/${body.meeting.id}`, { status: 'confirmed' })).status, 400);
  assert.equal((await t.call('PUT', `/meetings/${body.meeting.id}`, { status: 'confirmed', confirmed_date: '2027-01-05T10:00:00Z' })).status, 200);
  assert.ok(t.mail.sent.some((m) => m.subject.includes('Meeting Confirmed')));
});

test('integration tests update one row per type', async () => {
  for (let i = 0; i < 2; i++) assert.equal((await t.call('POST', '/integrations/test/smtp')).body.success, true);
  assert.equal((await t.call('POST', '/integrations/test/imap')).body.success, false);
  assert.equal((await t.call('GET', '/integrations')).body.integrations.length, 2);
});

test('viewers are read-only', async () => {
  await t.db.query("UPDATE users SET role = 'viewer'");
  assert.equal((await t.call('GET', '/leads')).status, 200);
  assert.equal((await t.call('POST', '/leads', { company_name: 'X' })).status, 403);
  assert.equal((await t.call('POST', '/pipeline/jobs/send-queue')).status, 403);
  await t.db.query("UPDATE users SET role = 'admin'");
});

test('change password', async () => {
  assert.equal((await t.call('POST', '/auth/change-password', { currentPassword: 'bad', newPassword: 'longenough' })).status, 400);
  assert.equal((await t.call('POST', '/auth/change-password', { currentPassword: 'admin-test-pw', newPassword: 'longenough' })).status, 200);
  assert.equal((await t.login('longenough')).status, 200);
});

test('repeated failed logins are blocked, webhooks need the secret', async () => {
  let last;
  for (let i = 0; i < 12; i++) last = await t.login('wrong');
  assert.equal(last.status, 429);
  assert.equal((await t.hook('leads', { company_name: 'H' }, 'wrong')).status, 401);
  assert.equal((await t.hook('leads', { company_name: 'H' })).body.created, 1);
});
