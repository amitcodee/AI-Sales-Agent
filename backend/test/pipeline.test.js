const test = require('node:test');
const assert = require('node:assert/strict');
const { setup } = require('./helpers');

let t;
const EMAIL = { subject: 'Quick idea', body: 'Your site has no mobile layout.\n\nBest regards,\n[Your Name]' };
const RESEARCH = { summary: 'Makes chairs', pain_points: ['Old site'], opportunities: 'Redesign' };
const setSetting = (key, value) => t.call('PUT', `/settings/${key}`, { value });
const get = (table, id) => t.one(`SELECT * FROM ${table} WHERE id = $1`, [id]);

// A contact whose first email was sent.
let n = 0;
const sentCampaign = async () => {
  n++;
  const lead = (await t.call('POST', '/leads', { company_name: `Co ${n}` })).body.lead;
  const contact = (await t.call('POST', '/contacts', { lead_id: lead.id, email: `p${n}@co${n}.test`, full_name: 'Pat Doe' })).body.contact;
  t.ai.replies.push(EMAIL);
  const { message } = (await t.call('POST', `/pipeline/contacts/${contact.id}/draft`)).body;
  await t.call('POST', `/pipeline/messages/${message.id}/approve`);
  const sent = await t.call('POST', `/pipeline/messages/${message.id}/send`);
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  return { lead, contact, message: await get('email_messages', message.id), campaign: message.campaign_id };
};
const reply = async (c, body, extra = {}) => (await t.hook('reply', {
  from_email: c.contact.email, in_reply_to: c.message.message_id, subject: 'Re: Quick idea', body_text: body,
  imap_message_id: `<${Math.random()}@co.test>`, ...extra,
})).body.reply;
const followUps = async (c) => (await t.db.query(
  'SELECT status, cancel_reason FROM follow_up_schedules WHERE campaign_id = $1 ORDER BY email_type', [c.campaign])).rows;

test.before(async () => {
  t = await setup('test_pipeline');
  await t.login();
  await setSetting('working_hours', { start: '00:00', end: '24:00', timezone: 'UTC', days: [0, 1, 2, 3, 4, 5, 6] });
});
test.after(() => t.teardown());

test('new lead to sent email, with approval in between', async () => {
  t.site.pages = {
    '/robots.txt': 'User-agent: *\nDisallow: /team',
    '/': '<title>Chairs</title><h1>Chairs</h1><p>We make chairs</p>',
    '/contact': '<p>Mary Jones</p><p>mary@chairs.test</p><p>info@chairs.test</p>',
    '/team': 'secret@chairs.test',
  };
  await t.hook('leads', { company_name: 'Chairs', website: t.siteUrl, industry: 'Furniture', location_city: 'Berlin', source: 'directory' });
  await setSetting('company_info', { name: 'Seller Ltd' });
  t.ai.replies.push(`Sure! Here it is: ${JSON.stringify(RESEARCH)}`, EMAIL);
  const run = await t.hook('run-pipeline');
  assert.deepEqual(run.body, { processed: 1, drafted: 1, errors: [] });
  assert.ok(!t.site.hits.includes('/team'), 'robots.txt respected');

  const research = await t.one('SELECT * FROM research');
  assert.deepEqual(research.opportunities, ['Redesign']);
  assert.ok(research.mobile_issues.includes('Homepage has no mobile viewport tag'));

  const [draft] = (await t.call('GET', '/campaigns/queue/approval')).body.campaigns;
  assert.equal(draft.contact_email, 'mary@chairs.test', 'named person preferred over info@');
  assert.match(t.ai.prompts.at(-1), /Our Company: Seller Ltd/);
  assert.match(draft.body, /^Your site has no mobile layout\.\n\nBest regards,\nSam Seller\nSeller Ltd\n\nIf you would rather not hear/);

  assert.equal((await t.hook('send-email', { message_id: draft.message_id })).status, 409, 'unapproved');
  assert.equal((await t.hook('send-queue')).body.processed, 0);
  await t.call('PUT', `/messages/${draft.message_id}`, { subject: 'Edited subject' });
  await t.call('POST', `/pipeline/messages/${draft.message_id}/approve`);
  assert.equal((await t.hook('send-queue')).body.processed, 1);

  const mail = t.mail.sent.at(-1);
  assert.equal(mail.subject, 'Edited subject');
  assert.equal(mail.to.text, 'mary@chairs.test');
  assert.equal((await get('leads', draft.lead_id)).status, 'contacted');
  assert.equal((await t.one("SELECT COUNT(*)::int n FROM follow_up_schedules WHERE status = 'scheduled'")).n, 3);
  assert.equal((await t.hook('run-pipeline')).body.processed, 0, 'lead is not processed twice');
});

test('racing senders deliver once', async () => {
  const c = await sentCampaign();
  await t.db.query("UPDATE email_messages SET status = 'approved', sent_at = NULL WHERE id = $1", [c.message.id]);
  const before = t.mail.sent.length;
  const results = await Promise.all([1, 2, 3].map(() => t.hook('send-email', { message_id: c.message.id })));
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409, 409]);
  assert.equal(t.mail.sent.length, before + 1);
});

test('follow-ups go one at a time, in thread, after approval', async () => {
  const c = await sentCampaign();
  await t.db.query("UPDATE follow_up_schedules SET scheduled_date = NOW() - INTERVAL '1 day' WHERE campaign_id = $1", [c.campaign]);
  assert.equal((await t.hook('process-followups')).body.processed, 0, 'too soon after the first email');
  await t.db.query("UPDATE email_messages SET sent_at = NOW() - INTERVAL '5 days' WHERE id = $1", [c.message.id]);
  t.ai.replies.push({ subject: 'something else', body: 'Bump' });
  assert.equal((await t.hook('process-followups')).body.processed, 1);
  assert.equal((await t.hook('process-followups')).body.processed, 0, 'second waits for the first');
  const draft = await t.one("SELECT * FROM email_messages WHERE campaign_id = $1 AND email_type = 'follow_up_1'", [c.campaign]);
  assert.equal(draft.status, 'pending_approval');
  await t.call('POST', `/pipeline/messages/${draft.id}/approve`);
  await t.call('POST', `/pipeline/messages/${draft.id}/send`);
  const mail = t.mail.sent.at(-1);
  assert.equal(mail.subject, 'Re: Quick idea');
  assert.equal(mail.inReplyTo, c.message.message_id);
  assert.deepEqual((await followUps(c)).map((f) => f.status), ['sent', 'scheduled', 'scheduled']);
});

test('a reply stops the sequence and a meeting request is recorded', async () => {
  const c = await sentCampaign();
  const r = await reply(c, 'Happy to talk Tuesday');
  assert.ok((await followUps(c)).every((f) => f.status === 'cancelled'));
  assert.equal((await get('leads', c.lead.id)).status, 'replied');
  t.ai.replies.push({ classification: 'Meeting Request', sentiment: 'positive', summary: 'Wants a call' },
    { has_meeting: true, status: 'confirmed', proposed_dates: ['2027-01-05T10:00:00Z'], meeting_link: 'javascript:x' });
  const { reply: done, meeting } = (await t.hook('classify-reply', { reply_id: r.id })).body;
  assert.equal(done.classification, 'meeting_request');
  assert.equal(meeting.status, 'proposed', 'the AI never confirms');
  assert.equal(meeting.meeting_link, null);
  const subjects = t.mail.sent.filter((m) => m.to.text.includes('boss@')).map((m) => m.subject).join();
  assert.match(subjects, /Positive Reply from Co/);
  assert.match(subjects, /Meeting Request/);
});

test('out-of-office does not end the sequence', async () => {
  const byHeader = await sentCampaign();
  await reply(byHeader, 'Away', { is_auto_reply: true });
  assert.ok((await followUps(byHeader)).every((f) => f.status === 'scheduled'));

  const byAi = await sentCampaign();
  const r = await reply(byAi, 'I am on holiday');
  t.ai.replies.push({ classification: 'out_of_office', sentiment: 'neutral' });
  await t.hook('classify-reply', { reply_id: r.id });
  assert.ok((await followUps(byAi)).every((f) => f.status === 'scheduled'));
  assert.equal((await get('email_campaigns', byAi.campaign)).status, 'sent');
});

test('opt-outs work while the AI is down and block all further email', async () => {
  const c = await sentCampaign();
  const r = await reply(c, 'Please remove me from your list');
  t.ai.down = true;
  const res = await t.hook('classify-reply', { reply_id: r.id });
  t.ai.down = false;
  assert.equal(res.body.reply.classification, 'unsubscribe');
  assert.equal((await get('contacts', c.contact.id)).status, 'unsubscribed');
  assert.equal((await t.call('POST', `/pipeline/contacts/${c.contact.id}/draft`)).status, 409);
  assert.equal((await t.call('POST', '/contacts', { lead_id: c.lead.id, email: c.contact.email.toUpperCase() })).status, 409);
});

test('bounces suppress the address, whether at send time or later', async () => {
  const late = await sentCampaign();
  await t.hook('reply', { from_email: 'mailer-daemon@mx.test', is_bounce: true, is_hard_bounce: true, bounced_ids: [late.message.message_id] });
  assert.equal((await get('contacts', late.contact.id)).status, 'bounced');
  assert.ok((await followUps(late)).every((f) => f.status === 'cancelled'));

  const c = await sentCampaign();
  await t.db.query("UPDATE email_messages SET status = 'approved', sent_at = NULL WHERE id = $1", [c.message.id]);
  t.mail.reject = c.contact.email;
  assert.equal((await t.hook('send-email', { message_id: c.message.id })).status, 502);
  t.mail.reject = null;
  assert.equal((await get('email_messages', c.message.id)).status, 'bounced');
  assert.equal((await t.one('SELECT reason FROM email_suppressions WHERE email = $1', [c.contact.email])).reason, 'bounce_hard');
});

test('limits saved in Settings apply, and blocked messages stay approved', async () => {
  const c = await sentCampaign();
  await t.db.query("UPDATE email_messages SET status = 'approved', sent_at = NULL WHERE id = $1", [c.message.id]);
  await setSetting('daily_email_limit', 1);
  const res = await t.hook('send-email', { message_id: c.message.id });
  assert.equal(res.status, 409);
  assert.match(res.body.error, /Daily email limit \(1\)/);
  assert.equal((await get('email_messages', c.message.id)).status, 'approved');
  await setSetting('daily_email_limit', 500);
  await setSetting('working_hours', { start: '00:00', end: '00:00', timezone: 'UTC' });
  assert.equal((await t.hook('send-queue')).body.skipped, 'outside working hours');
  await setSetting('working_hours', { start: '00:00', end: '24:00', timezone: 'UTC', days: [0, 1, 2, 3, 4, 5, 6] });
});

test('cancelling a campaign withdraws its approved email', async () => {
  const c = await sentCampaign();
  await t.db.query("UPDATE email_messages SET status = 'approved' WHERE id = $1", [c.message.id]);
  await t.call('PUT', `/campaigns/${c.campaign}/cancel`);
  assert.equal((await get('email_messages', c.message.id)).status, 'cancelled');
});

test('auto-send approves clean drafts but not ones with placeholders', async () => {
  await setSetting('auto_send_enabled', true);
  const statuses = [];
  for (const body of ['All good', 'Hi, I am [Your Name]']) {
    const lead = (await t.call('POST', '/leads', { company_name: 'Auto' })).body.lead;
    const contact = (await t.call('POST', '/contacts', { lead_id: lead.id, email: `a${statuses.length}@auto.test` })).body.contact;
    t.ai.replies.push({ subject: 'S', body });
    statuses.push((await t.call('POST', `/pipeline/contacts/${contact.id}/draft`)).body.message.status);
  }
  await setSetting('auto_send_enabled', false);
  assert.deepEqual(statuses, ['approved', 'pending_approval']);
});

test('unusable AI output is an error, not an empty email', async () => {
  const lead = (await t.call('POST', '/leads', { company_name: 'Bad AI' })).body.lead;
  const contact = (await t.call('POST', '/contacts', { lead_id: lead.id, email: 'x@badai.test' })).body.contact;
  t.ai.replies.push('I cannot { do } that', { subject: 'No body' });
  assert.equal((await t.call('POST', `/pipeline/contacts/${contact.id}/draft`)).status, 502);
  assert.equal(await t.one('SELECT 1 FROM email_campaigns WHERE contact_id = $1', [contact.id]), undefined);
});

test('leads with sent email can be deleted, and still count toward limits', async () => {
  const c = await sentCampaign();
  const log = () => t.one('SELECT COUNT(*)::int n FROM email_send_log');
  const { n: before } = await log();
  assert.equal((await t.call('DELETE', `/leads/${c.lead.id}`)).status, 200);
  assert.equal((await log()).n, before);
});

test('discovery is off by default and imports from OpenStreetMap when on', async () => {
  assert.match((await t.hook('discover')).body.skipped, /turned off/);
  await setSetting('lead_discovery_config', { enabled: true, areas: ['Berlin'], categories: ['shop=furniture'], limit: 5 });
  t.site.pages['/overpass'] = JSON.stringify({ elements: [
    { type: 'node', id: 1, tags: { name: 'Sofa Haus', website: 'https://sofa.test', shop: 'furniture' } },
    { type: 'node', id: 2, tags: { name: 'No site', shop: 'furniture' } }] });
  assert.equal((await t.hook('discover')).body.created, 1);
  assert.equal((await t.hook('discover')).body.duplicates, 1);
  assert.equal((await t.one("SELECT location_city FROM leads WHERE company_name = 'Sofa Haus'")).location_city, 'Berlin');
});

test('daily report and workflow failures reach both admins', async () => {
  await t.hook('daily-report');
  assert.match(t.mail.sent.at(-1).to.text, /boss@seller.test, ops@seller.test/);
  await t.hook('notify-admin', { type: 'workflow_failure', payload: { workflow_name: '08', error_message: "it's broken" } });
  assert.equal((await t.call('GET', '/pipeline/status')).body.failures[0].error_message, "it's broken");
  assert.equal((await t.hook('notify-admin', { type: 'bogus' })).status, 400);
});
