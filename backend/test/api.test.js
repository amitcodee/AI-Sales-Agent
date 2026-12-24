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

test('import: companies with people, repeats, bad rows and limits', async () => {
  await t.db.query("INSERT INTO email_suppressions (email, reason) VALUES ('stop@imp.test', 'unsubscribe')");
  const rows = [
    { row: 2, company_name: 'Imp One', website: 'www.imp.test', email: 'Ann@Imp.test', contact_name: 'Ann', phone: 12345, tags: 'a; b', location_city: 'Tampa' },
    { row: 3, company_name: 'Imp One', website: 'https://imp.test/', email: 'bob@imp.test' },
    { row: 4, company_name: 'No Site', location_city: 'Austin', company_size: 'x'.repeat(80) },
    { row: 5, company_name: 'no site', location_city: 'austin', email: 'info@nosite.test' },
    { row: 6, website: 'nameless.test', email: 'not-an-email' },
    { row: 7, email: 'who@else.test' },
    { row: 8, company_name: 'Bad', website: 'javascript:alert(1)' },
    { row: 9, company_name: 'Opted', website: 'opted.test', email: 'stop@imp.test' },
    null,
  ];
  const { status, body } = await t.call('POST', '/leads/import', { rows });
  assert.equal(status, 200);
  assert.deepEqual([body.created, body.duplicates, body.contacts], [4, 2, 3]);
  assert.deepEqual(body.errors.map((e) => e.row), [7, 8, undefined]);
  assert.deepEqual(body.warnings.map((w) => w.row), [6, 9]);
  const lead = await t.one("SELECT * FROM leads WHERE company_name = 'Imp One'");
  assert.deepEqual([lead.source, lead.tags], ['import', ['a', 'b']]);
  assert.equal((await t.one(`SELECT COUNT(*)::int n FROM contacts WHERE lead_id = '${lead.id}'`)).n, 2);
  assert.ok(await t.one("SELECT 1 FROM leads WHERE company_name = 'nameless.test'"));

  const again = (await t.call('POST', '/leads/import', { rows })).body;
  assert.deepEqual([again.created, again.duplicates, again.contacts], [0, 6, 0]);
  assert.equal((await t.call('POST', '/leads/import', { rows: Array(501).fill({}) })).status, 400);
  assert.equal((await t.call('POST', '/leads/import', { rows: [] })).status, 400);
  assert.equal((await t.call('POST', '/leads/import', { rows }, {})).status, 401);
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

test('connections: saved encrypted, applied at once, passwords never returned', async () => {
  const connections = require('../src/services/connections');
  const config = require('../src/config/env');
  const put = (section, body) => t.call('PUT', `/settings/connections/${section}`, body);
  const before = (await t.call('GET', '/settings/connections')).body;
  assert.equal(before.smtp.source, 'server');

  const imap = { host: 'IMAP.seller.test', port: 993, secure: true, user: 'sam@seller.test', password: 's3cret pass', mailbox: '' };
  const saved = await put('imap', imap);
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body.imap, {
    host: 'imap.seller.test', port: 993, secure: true, user: 'sam@seller.test', mailbox: 'INBOX', has_password: true, source: 'dashboard',
  });
  assert.equal(config.imap.password, 's3cret pass');
  const stored = JSON.stringify(await t.one("SELECT * FROM settings WHERE key = 'connections'"));
  assert.ok(!stored.includes('s3cret'));
  for (const path of ['/settings', '/settings/connections']) {
    const { password } = (await t.one("SELECT value->'imap' AS imap FROM settings WHERE key = 'connections'")).imap;
    const body = JSON.stringify((await t.call('GET', path)).body);
    assert.ok(!body.includes('s3cret') && !body.includes(password), path);
  }

  // An empty password keeps the old one, but never for another server or user.
  assert.equal((await put('imap', { ...imap, password: '', port: 143, secure: false })).status, 200);
  assert.equal(config.imap.password, 's3cret pass');
  assert.equal((await put('imap', { ...imap, password: '', host: 'evil.test' })).status, 400);
  assert.equal((await put('imap', { ...imap, password: '', user: 'other' })).status, 400);

  // Saving SMTP leaves IMAP alone and is used for the next email.
  const { smtp } = before;
  assert.equal((await put('smtp', { ...smtp, fromName: 'New Name' })).status, 200);
  assert.equal(config.imap.host, 'imap.seller.test');
  assert.equal((await t.call('POST', '/integrations/test/smtp/send', { to_email: 'me@seller.test' })).body.success, true);
  assert.equal(t.mail.sent.at(-1).from.value[0].name, 'New Name');

  // Survives a restart.
  config.imap.host = '';
  await connections.load();
  assert.equal(config.imap.host, 'imap.seller.test');
  assert.equal(config.imap.password, 's3cret pass');

  assert.equal((await put('smtp', { ...smtp, port: 0 })).status, 400);
  assert.equal((await put('smtp', { ...smtp, host: 'http://x' })).status, 400);
  assert.equal((await put('notifications', { email1: 'nope' })).status, 400);
  assert.equal((await put('nope', {})).status, 404);
  assert.equal((await t.call('PUT', '/settings', { settings: { connections: {} } })).status, 400);
  assert.equal((await t.call('PUT', '/settings/connections', { value: {} })).status, 400);
  assert.equal((await put('ollama', { model: 'other:1b' })).body.ollama.model, 'other:1b');
  assert.equal((await put('ollama', { model: '' })).body.ollama.model, 'fake');

  // Clearing the host returns to the environment variables.
  assert.equal((await put('smtp', { host: '' })).body.smtp.fromName, 'Sam Seller');
  assert.equal((await put('imap', { host: '' })).body.imap.source, 'server');
  assert.equal(config.imap.password, '');
});

test('viewers are read-only', async () => {
  await t.db.query("UPDATE users SET role = 'viewer'");
  assert.equal((await t.call('GET', '/leads')).status, 200);
  assert.equal((await t.call('POST', '/leads', { company_name: 'X' })).status, 403);
  assert.equal((await t.call('POST', '/pipeline/jobs/send-queue')).status, 403);
  assert.equal((await t.call('GET', '/settings/connections')).status, 403);
  assert.equal((await t.call('PUT', '/settings/connections/smtp', { host: '' })).status, 403);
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
