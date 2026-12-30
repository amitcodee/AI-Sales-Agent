const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { setup } = require('./helpers');

let t;
const EMAIL = { subject: 'Quick idea', body: 'Your site has no mobile layout.\n\nBest regards,\n[Your Name]' };
const RESEARCH = { summary: 'Makes chairs', pain_points: ['Old site'], opportunities: 'Redesign', website_issues: ['Bad menu'] };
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
  await setSetting('working_hours', { start: '00:00', end: '24:00', timezone: 'UTC', days: [0, 1, 2, 3, 4, 5, 6], rounds: 1, holidays: [] });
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
  assert.match(t.ai.prompts.at(-1), /Measured problems on their website: [^\n]*Homepage has no mobile viewport tag/);
  assert.doesNotMatch(t.ai.prompts.at(-1), /Old site|Redesign|Bad menu/, 'guesses of the model stay out of emails');
  assert.ok(!research.website_issues.includes('Bad menu'));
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
  await setSetting('working_hours', { start: '00:00', end: '24:00', timezone: 'UTC', days: [0, 1, 2, 3, 4, 5, 6], rounds: 1, holidays: [] });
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

test('a draft with a placeholder cannot be approved by hand until it is edited', async () => {
  n++;
  const lead = (await t.call('POST', '/leads', { company_name: `Hand ${n}` })).body.lead;
  const contact = (await t.call('POST', '/contacts', { lead_id: lead.id, email: `h${n}@hand${n}.test` })).body.contact;
  t.ai.replies.push({ subject: 'S', body: 'At [Your Company] we build sites.' }, { subject: 'S', body: 'At [Your Company] we build sites.' });
  const { message } = (await t.call('POST', `/pipeline/contacts/${contact.id}/draft`)).body;
  assert.equal(message.status, 'pending_approval');
  const refused = await t.call('POST', `/pipeline/messages/${message.id}/approve`);
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /\[Your Company\]/);
  assert.equal((await get('email_messages', message.id)).status, 'pending_approval');

  await t.call('PUT', `/messages/${message.id}`, { subject: 'S', body: 'We build sites.' });
  assert.equal((await t.call('POST', `/pipeline/messages/${message.id}/approve`)).status, 200);
});

test('a freelancer needs no company name, and bounces are not counted as replies', async () => {
  await setSetting('company_info', { name: '', services: ['Websites'] });
  assert.ok(!(await t.call('GET', '/pipeline/automatic')).body.missing.some((m) => /company name/i.test(m)));
  await waitingDraft();
  assert.match(t.ai.prompts.at(-1), /Our Company: None\. I am a freelancer/);
  assert.doesNotMatch(t.ai.prompts.at(-1), /Write as "I" or "we"/);
  await setSetting('company_info', { name: 'Acme Web', services: ['Websites'] });

  const before = Number((await t.call('GET', '/analytics/overview')).body.stats.total_replies);
  await t.db.query("INSERT INTO replies (from_email, classification, received_at) VALUES ('mailer-daemon@x.test', 'bounce', NOW()), ('away@x.test', 'out_of_office', NOW()), ('pat@x.test', 'interested', NOW())");
  const after = Number((await t.call('GET', '/analytics/overview')).body.stats.total_replies);
  assert.equal(after - before, 1);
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

test('AI platforms: each request format, key check and answer', async () => {
  const http = require('http');
  const { PROVIDERS, ask } = require('../src/services/ai-providers');
  const config = require('../src/config/env');
  const seen = [];
  const paused = [];
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : null;
    seen.push({ url: req.url, headers: req.headers, body });
    const json = (data, status = 200) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
    const key = req.headers['x-api-key'] || req.headers['x-goog-api-key'] || req.headers.authorization?.replace('Bearer ', '');
    if (key !== 'good') return json({ error: { type: 'authentication_error', message: 'bad key' } }, 401);
    if (req.method === 'GET') {
      if (req.url.startsWith('/v1beta')) return json({ models: [{ name: 'models/gemini-x', supportedGenerationMethods: ['generateContent'] }, { name: 'models/embedding-1' }] });
      return json({ data: [{ id: 'gpt-x' }, { id: 'text-embedding-3' }], has_more: false });
    }
    if (req.url === '/v1beta/interactions') return json({ steps: [{ type: 'thought' }, { type: 'model_output', content: [{ type: 'text', text: 'answer' }] }] });
    if (req.url === '/v1/messages') {
      if (paused.push(1) === 1) return json({ stop_reason: 'pause_turn', content: [{ type: 'text', text: 'looking' }] });
      return json({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'answer' }] });
    }
    json({ status: 'completed', output: [{ type: 'web_search_call' }, { type: 'message', content: [{ type: 'output_text', text: 'answer' }] }] });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const bases = Object.fromEntries(Object.entries(PROVIDERS).map(([id, p]) => [id, p.base]));
  try {
    for (const [id, provider] of Object.entries(PROVIDERS)) {
      provider.base = `http://127.0.0.1:${server.address().port}`;
      const models = (key) => t.call('POST', '/settings/connections/ai/models', { provider: id, key });
      assert.equal((await models('wrong')).status, 502, id);
      assert.ok((await models('good')).body.models.length > 0, id);
      const saved = await t.call('PUT', '/settings/connections/ai', { provider: id, key: 'good', model: 'm1' });
      assert.equal(saved.status, 200);
      assert.equal(saved.body.ai.providers.find((p) => p.id === id).has_key, true);
      assert.ok(!JSON.stringify(saved.body).includes('"good"'));
      assert.deepEqual(await ask({ system: 's', prompt: 'p', search: true }), { text: 'answer', model: 'm1' }, id);
      assert.equal(seen.at(-1).body.model, 'm1');
      assert.equal(seen.at(-1).body.tools.length, 1);
      await ask({ system: 's', prompt: 'p' });
      assert.equal(seen.at(-1).body.tools, undefined);
    }
    assert.equal(Object.keys(config.ai.keys).length, 5);
    // Without a key it is off; the other keys stay.
    const off = (await t.call('PUT', '/settings/connections/ai', { provider: 'openai', remove_key: true })).body.ai;
    assert.equal(off.provider, '');
    assert.equal(off.providers.filter((p) => p.has_key).length, 4);
    assert.equal((await t.call('PUT', '/settings/connections/ai', { provider: 'openai' })).status, 400);
    assert.equal((await t.call('PUT', '/settings/connections/ai', { provider: 'nope', key: 'x' })).status, 400);
  } finally {
    for (const [id, base] of Object.entries(bases)) PROVIDERS[id].base = base;
    server.close();
  }
});

test('AI discovery: from a location to a sent email, without invented addresses', async () => {
  const { PROVIDERS } = require('../src/services/ai-providers');
  const original = PROVIDERS.openai.ask;
  const prompts = [];
  const site = t.siteUrl;
  t.site.pages['/'] = '<title>Holz</title><p>Tables made in Munich</p>';
  t.site.pages['/kontakt'] = '<p>Write to anna@holz.test</p>';
  const list = { businesses: [
    { company_name: 'Holz Real', website: site, industry: 'furniture', city: 'Munich', country: 'Germany', email: 'anna@holz.test', email_source_url: `${site}/kontakt` },
    { company_name: 'Invented Mail', website: 'https://invented.test', email: 'ceo@invented.test', email_source_url: `${site}/kontakt` },
    { company_name: 'Only Facebook', website: 'https://www.facebook.com/x' },
    { company_name: '' }, null] };
  PROVIDERS.openai.ask = async (_id, options) => {
    prompts.push(options);
    if (options.search) {
      if (options.prompt.includes('Location: Nowhere')) throw new Error('search failed');
      return `Here you go:\n${JSON.stringify(list)}`;
    }
    return JSON.stringify(options.prompt.startsWith('Analyze')
      ? { summary: 'Makes tables' } : { subject: 'Your tables', body: 'Hello Anna, nice tables.' });
  };
  await t.db.query('DELETE FROM leads WHERE website LIKE $1', [`${site}%`]);
  await t.call('PUT', '/settings/connections/ai', { provider: 'openai', key: 'k', writing: true });
  await setSetting('lead_discovery_config', { enabled: true, source: 'ai', areas: ['Nowhere', 'Munich'], businesses: ['furniture shops'], limit: 5 });
  await setSetting('auto_send_enabled', true);
  await setSetting('target_industries', []);
  await setSetting('target_locations', []);
  try {
    const { status, body } = await t.hook('discover');
    assert.equal(status, 200);
    assert.equal(body.created, 2);
    assert.equal(body.emails, 1);
    assert.equal(body.errors.length, 1);
    assert.equal(await t.one("SELECT 1 FROM contacts WHERE email = 'ceo@invented.test'"), undefined);

    const lead = await t.one("SELECT * FROM leads WHERE company_name = 'Holz Real'");
    const run = await t.call('POST', `/pipeline/leads/${lead.id}/run`);
    assert.equal(run.body.message.status, 'approved');
    assert.equal(run.body.message.to_email, 'anna@holz.test');
    const before = t.mail.sent.length;
    assert.equal((await t.call('POST', `/pipeline/messages/${run.body.message.id}/send`)).status, 200);
    assert.ok(t.mail.sent.slice(before).some((m) => m.to.text === 'anna@holz.test'));

    // The next run names what we have, so that it is not paid for twice.
    await t.hook('discover');
    assert.ok(prompts.filter((p) => p.search).at(-1).prompt.includes(site));

    await setSetting('lead_discovery_config', { enabled: true, source: 'ai', areas: ['Nowhere'], businesses: ['x'], limit: 5 });
    assert.equal((await t.hook('discover')).status, 500);
  } finally {
    PROVIDERS.openai.ask = original;
    await t.call('PUT', '/settings/connections/ai', { provider: 'openai', remove_key: true });
    await setSetting('auto_send_enabled', false);
  }
});

test('daily report and workflow failures reach both admins', async () => {
  await t.hook('daily-report');
  assert.match(t.mail.sent.at(-1).to.text, /boss@seller.test, ops@seller.test/);
  await t.hook('notify-admin', { type: 'workflow_failure', payload: { workflow_name: '08', error_message: "it's broken" } });
  assert.equal((await t.call('GET', '/pipeline/status')).body.failures[0].error_message, "it's broken");
  assert.equal((await t.hook('notify-admin', { type: 'bogus' })).status, 400);
});

test('a greeting without a name has no placeholder', async () => {
  const ollama = require('../src/services/ollama');
  for (const greeting of ['Hi [Business Owner],', 'Dear Business Owner,', 'hello [Name]']) {
    t.ai.replies.push({ subject: 'S', body: `${greeting}\n\nText for you.` });
    assert.equal((await ollama.generateColdEmail({ companyName: 'X' })).body, 'Hello,\n\nText for you.', greeting);
  }
  t.ai.replies.push({ subject: 'S', body: 'Hi Jane,\n\nText for you.' });
  assert.match((await ollama.generateColdEmail({ companyName: 'X', contactName: 'Jane' })).body, /^Hi Jane,/);
});

test('fully automatic approves what waits, except unfinished drafts, and can be turned off', async () => {
  const draft = async (body) => {
    n++;
    const lead = (await t.call('POST', '/leads', { company_name: `Auto ${n}` })).body.lead;
    const contact = (await t.call('POST', '/contacts', { lead_id: lead.id, email: `a${n}@auto${n}.test` })).body.contact;
    t.ai.replies.push(...body.map((text) => ({ subject: 'Hi', body: text })));
    return (await t.call('POST', `/pipeline/contacts/${contact.id}/draft`)).body.message;
  };
  await setSetting('lead_discovery_config', { enabled: false, areas: ['Austin'] });
  const good = await draft(['Hello, a finished text.']);
  const bad = await draft(['Ask [Name] please.', 'Ask [Name] again.']);
  assert.equal(good.status, 'pending_approval');

  assert.equal((await t.call('PUT', '/pipeline/automatic', { enabled: 'yes' })).status, 400);
  const on = (await t.call('PUT', '/pipeline/automatic', { enabled: true })).body;
  assert.equal(on.enabled, true);
  assert.equal((await get('email_messages', good.id)).status, 'approved');
  assert.equal((await get('email_messages', bad.id)).status, 'pending_approval');
  assert.equal((await t.one("SELECT value FROM settings WHERE key = 'lead_discovery_config'")).value.enabled, true);
  assert.equal((await draft(['Ask [Name] please.', 'Hello, second try is fine.'])).status, 'approved');

  assert.equal((await t.call('PUT', '/pipeline/automatic', { enabled: false })).body.enabled, false);
  assert.equal((await draft(['Hello, one more.'])).status, 'pending_approval');
});

test('meetings and problems reach WhatsApp, and the email says when they do not', async () => {
  const http = require('http');
  const config = require('../src/config/env');
  const whatsapp = require('../src/services/whatsapp');
  const calls = [];
  let final = { status: 'delivered' };
  const twilio = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    calls.push({ url: req.url, auth: req.headers.authorization, form: Object.fromEntries(new URLSearchParams(body)) });
    res.writeHead(req.method === 'POST' ? 201 : 200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(req.method === 'POST' ? { sid: 'SM1', status: 'queued' } : { sid: 'SM1', ...final }));
  });
  await new Promise((resolve) => twilio.listen(0, '127.0.0.1', resolve));
  const url = config.twilioUrl;
  config.twilioUrl = `http://127.0.0.1:${twilio.address().port}`;
  const accountSid = `AC${'a'.repeat(32)}`;
  const put = (body) => t.call('PUT', '/settings/connections/whatsapp', body);
  const posts = () => calls.filter((c) => c.form.To);
  const notifications = require('../src/services/notification');
  const meeting = { id: null, contact_name: 'Jane', contact_email: 'j@x.test', company_name: 'X Co', confirmed_date: '2027-01-05' };
  try {
    assert.equal((await put({ to: '7710000000' })).status, 400, 'country code needed');
    // The number can be saved first; nothing is sent until the account is complete.
    assert.equal((await put({ to: '+91 77100 00000', from: 'whatsapp:+14155238886' })).body.whatsapp.to, '+917710000000');
    await notifications.notifyMeetingConfirmed(meeting);
    assert.equal(posts().length, 0);

    const saved = await put({ to: '+917710000000', from: '+14155238886', accountSid, password: 'tw-token' });
    assert.equal(saved.body.whatsapp.has_password, true);
    assert.ok(!JSON.stringify(saved.body).includes('tw-token'));
    assert.ok(!JSON.stringify(await t.one("SELECT value FROM settings WHERE key = 'connections'")).includes('tw-token'));

    await notifications.notifyMeetingConfirmed(meeting);
    assert.equal(posts().length, 1);
    assert.equal(posts()[0].form.To, 'whatsapp:+917710000000');
    assert.match(posts()[0].form.Body, /Meeting Confirmed: X Co/);
    assert.equal(posts()[0].auth, `Basic ${Buffer.from(`${accountSid}:tw-token`).toString('base64')}`);
    await notifications.notifyBounce({ to_email: 'a@b.test', subject: 'S' }, 'gone');
    assert.equal(posts().length, 1, 'bounces stay in the email');

    await notifications.notifyMeetingRequest({ ...meeting, proposed_dates: ['2026-12-29'], time_zone: 'Central time', notes: 'Call at 2 pm' });
    assert.match(posts().at(-1).form.Body, /Call at 2 pm[\s\S]*Proposed: 2026-12-29 Central time/);
    calls.pop();
    calls.splice(calls.findLastIndex((c) => c.form.To), 1);

    // Problems: one message an hour.
    await t.db.query("DELETE FROM notifications WHERE type = 'workflow_failure'");
    await notifications.notifyError('workflow', 'down');
    await notifications.notifyError('workflow', 'down');
    assert.equal(posts().length, 2);

    // A late failure is reported in the email, with a template if one is set.
    final = { status: 'undelivered', error_code: 63015 };
    assert.equal((await put({ ...saved.body.whatsapp, password: '', contentSid: `HX${'b'.repeat(32)}` })).status, 200);
    await notifications.notifyMeetingConfirmed(meeting);
    const variables = JSON.parse(posts().at(-1).form.ContentVariables);
    assert.match(variables[1], /X Co/);
    assert.ok(!variables[2].includes('\n') && posts().at(-1).form.Body === undefined);
    assert.match(t.mail.sent.at(-1).text, /did not reach your WhatsApp.*join/s);
    assert.match((await t.call('POST', '/integrations/test/whatsapp')).body.error, /join/);
  } finally {
    await put({});
    config.twilioUrl = url;
    twilio.closeAllConnections();
    twilio.close();
  }
  assert.equal(whatsapp.isReady(), false);
});

test('AI search gives every place every business category in turn', async () => {
  const aiDiscovery = require('../src/services/ai-discovery');
  const original = aiDiscovery.search;
  const seen = [];
  aiDiscovery.search = async ({ area, businesses }) => { seen.push(`${area}:${businesses.join('|')}`); return []; };
  try {
    await setSetting('lead_discovery_config', { enabled: true, source: 'ai', areas: ['A', 'B'], businesses: ['x', 'y', 'z'], limit: 5 });
    for (let run = 0; run < 3; run++) assert.equal((await t.call('POST', '/pipeline/jobs/discovery')).status, 200);
  } finally {
    aiDiscovery.search = original;
    await setSetting('lead_discovery_config', { enabled: false });
  }
  assert.deepEqual([...seen].sort(), ['A:x', 'A:y', 'A:z', 'B:x', 'B:y', 'B:z']);
  assert.notEqual(seen[0].split(':')[1], seen[1].split(':')[1], 'different categories in one run');
});

test('research finds the phone number of a business on its website', async () => {
  const phoneOf = async (id) => (await t.call('GET', `/leads/${id}`)).body.lead.phone;
  const research = async (page, lead = {}) => {
    n++;
    t.site.pages = { [`/shop${n}`]: page };
    const { id } = (await t.call('POST', '/leads', { company_name: `Phone ${n}`, website: `${t.siteUrl}/shop${n}`, ...lead })).body.lead;
    t.ai.replies.push({ summary: 'A shop.' });
    assert.equal((await t.call('POST', `/pipeline/leads/${id}/research`)).status, 200);
    return id;
  };
  // The linked number first, then written ones, the footer included. The same number once.
  const linked = await research(`<title>Shop</title><p>Order 1234567890 of 2025-2026.</p><p>Call (512) 555-0142 today.</p>
    <footer><a href="tel:+1-512-555-0177">Call us</a> or 512.555.0142</footer>`);
  assert.equal(await phoneOf(linked), '+1-512-555-0177');
  const { raw_data: found } = await t.one('SELECT raw_data FROM research WHERE lead_id = $1', [linked]);
  assert.deepEqual(found.phones, ['+1-512-555-0177', '(512) 555-0142']);
  // No number on the page: none is made up. A number that is already there stays.
  assert.equal(await phoneOf(await research('<title>Shop</title><p>Order 1234567890, open 2025-2026.</p>')), null);
  assert.equal(await phoneOf(await research('<title>Shop</title><p>Call 512-555-0142.</p>', { phone: '+1 737 555 0100' })), '+1 737 555 0100');
});

test('WhatsApp through OpenWA: one message per business, only to numbers on WhatsApp, and a slow automatic mode', async () => {
  const config = require('../src/config/env');
  const base = '/api/sessions/shop-1';
  const connect = (extra = {}) => t.call('PUT', '/settings/connections/openwa', { url: t.siteUrl, password: 'owa_k1_test', ...extra });
  const newLead = async (phone, status = 'contacted') => {
    n++;
    const { id } = (await t.call('POST', '/leads', { company_name: `Chat ${n}`, phone })).body.lead;
    await t.db.query('UPDATE leads SET status = $1 WHERE id = $2', [status, id]);
    return id;
  };
  const lead = (id) => get('leads', id);
  const sends = () => t.site.hits.filter((url) => url === `${base}/messages/send-text`).length;
  const job = async () => (await t.call('POST', '/pipeline/jobs/whatsapp')).body;
  await t.db.query("UPDATE leads SET whatsapp_status = 'no_number' WHERE whatsapp_status IS NULL");

  // Not set up: nothing is sent, and the settings refuse what cannot work.
  const first = await newLead('(512) 555-0142');
  assert.equal((await t.call('POST', `/pipeline/leads/${first}/whatsapp`)).status, 400);
  assert.equal((await job()).skipped, 'OpenWA is not set up');
  assert.equal((await connect({ url: 'openwa' })).status, 400);
  assert.equal((await connect({ daily: 500 })).status, 400);
  assert.equal((await connect({ password: '' })).status, 400);
  assert.equal((await t.call('PUT', '/settings/connections/openwa', { daily: 7 })).status, 400);

  const saved = await connect({ message: 'Hi {company}, an idea?' });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.openwa.has_password, true);
  assert.equal(saved.body.openwa.password, undefined);
  try {
    // The dashboard sends only the options: the address and the key of the server stay.
    const options = await t.call('PUT', '/settings/connections/openwa', { message: 'Hi {company}, an idea?', daily: 7 });
    assert.equal(options.status, 200);
    assert.deepEqual([options.body.openwa.url, options.body.openwa.has_password, options.body.openwa.daily], [t.siteUrl, true, 7]);
    assert.equal(config.openwa.password, 'owa_k1_test');
    t.site.hits.length = 0;
    t.site.pages = {
      [base]: JSON.stringify({ status: 'ready', phone: '15550001111' }),
      [`${base}/contacts/check/15125550142`]: JSON.stringify({ exists: true, whatsappId: '15125550142@c.us' }),
      [`${base}/contacts/check/15125550199`]: JSON.stringify({ exists: false }),
      [`${base}/messages/send-text`]: JSON.stringify({ messageId: 'm1', timestamp: 1 }),
    };
    // Linking the phone from Settings: the app makes its own session, starts it and shows the QR code.
    assert.deepEqual((await t.call('GET', '/integrations/openwa/status')).body, { ready: false, status: 'not_connected', phone: null, qr: null });
    assert.equal((await t.call('POST', `/pipeline/leads/${first}/whatsapp`)).status, 400);
    Object.assign(t.site.pages, {
      '/api/sessions?name=sales-agent': '[]',
      '/api/sessions': JSON.stringify({ id: 'shop-1', status: 'created' }),
      [base]: JSON.stringify({ status: 'qr_ready', phone: null }),
      [`${base}/qr`]: JSON.stringify({ qrCode: 'data:image/png;base64,AAAA', status: 'qr_ready' }),
      [`${base}/pairing-code`]: JSON.stringify({ pairingCode: 'ABCD1234', status: 'qr_ready' }),
      [`${base}/logout`]: JSON.stringify({ status: 'disconnected' }),
    });
    assert.deepEqual((await t.call('POST', '/integrations/openwa/connect')).body,
      { ready: false, status: 'qr_ready', phone: null, qr: 'data:image/png;base64,AAAA' });
    assert.equal(config.openwa.session, 'shop-1');
    assert.equal(config.openwa.password, 'owa_k1_test');
    // Or a code to type on the phone. The number needs its country code.
    assert.equal((await t.call('POST', '/integrations/openwa/pairing-code', { phone: '98765' })).status, 400);
    assert.deepEqual((await t.call('POST', '/integrations/openwa/pairing-code', { phone: '+91 98765 43210' })).body, { code: 'ABCD1234' });
    // Not linked yet: nothing is sent.
    assert.equal((await t.call('POST', '/integrations/test/openwa')).body.success, false);
    // Scanned. Saving the other settings again keeps the linked phone.
    t.site.pages[base] = JSON.stringify({ status: 'ready', phone: '15550001111' });
    assert.deepEqual((await t.call('GET', '/integrations/openwa/status')).body, { ready: true, status: 'ready', phone: '15550001111', qr: null });
    await connect({ password: '', message: 'Hi {company}, an idea?' });
    assert.equal(config.openwa.session, 'shop-1');
    assert.equal((await t.call('POST', '/integrations/test/openwa')).body.success, true);

    // By hand: sent once, a second time is refused.
    assert.deepEqual((await t.call('POST', `/pipeline/leads/${first}/whatsapp`)).body, { sent: true, to: '+15125550142', text: `Hi Chat ${n}, an idea?` });
    assert.equal((await lead(first)).whatsapp_status, 'sent');
    assert.equal((await t.call('POST', `/pipeline/leads/${first}/whatsapp`)).status, 409);
    assert.equal(sends(), 1);
    // A landline: asked once, never written to.
    const landline = await newLead('512-555-0199');
    assert.equal((await t.call('POST', `/pipeline/leads/${landline}/whatsapp`)).body.sent, false);
    assert.equal((await lead(landline)).whatsapp_status, 'not_on_whatsapp');
    // Asked not to be contacted, or no usable number.
    assert.equal((await t.call('POST', `/pipeline/leads/${await newLead('(512) 555-0142', 'unsubscribed')}/whatsapp`)).status, 409);
    assert.equal((await t.call('POST', `/pipeline/leads/${await newLead('555-01')}/whatsapp`)).status, 400);
    assert.equal(sends(), 1);

    // Automatic is off until it is turned on.
    await t.db.query("UPDATE leads SET whatsapp_status = 'no_number' WHERE whatsapp_status IS NULL");
    const waiting = [await newLead('512-555-0199'), await newLead('(512) 555-0142'), await newLead('(512) 555-0142')];
    const notEmailed = await newLead('(512) 555-0142', 'researched');
    assert.equal((await job()).skipped, 'automatic WhatsApp is turned off');
    await connect({ message: 'Hi {company}, an idea?', auto: true, daily: 2 });
    await setSetting('working_hours', { start: '00:00', end: '23:59', timezone: 'UTC', days: [0, 1, 2, 3, 4, 5, 6], holidays: [] });

    // One message a run: the landline is skipped, the next business gets it, the third waits for the next run.
    assert.deepEqual(await job(), { processed: 2, sent: 1, not_on_whatsapp: 1 });
    assert.equal((await lead(waiting[1])).whatsapp_status, 'sent');
    assert.equal((await lead(waiting[2])).whatsapp_status, null);
    // The day's number is reached (one by hand, one by the job).
    assert.match((await job()).skipped, /today's 2 WhatsApp messages are sent/);
    assert.equal((await lead(notEmailed)).whatsapp_status, null);
    assert.equal(sends(), 2);

    // No text in Settings: the AI writes one for each business. An unusable answer is asked for again,
    // and when the AI gives nothing the standard text goes out.
    await connect({ message: '', auto: true, daily: 10 });
    const written = 'Hello, I sent you an email about your website. You repair bikes and sell parts in Austin. May I send you two or three ideas for it?';
    t.ai.replies.push({ message: 'Hello [Name]! Visit https://x.test' }, { message: written });
    const own = (await t.call('POST', `/pipeline/leads/${waiting[2]}/whatsapp`)).body;
    assert.equal(own.text, `${written} If you would rather not hear from me, just say so.`);
    assert.match(t.ai.prompts.at(-1), /one short WhatsApp message[\s\S]*Company: Chat \d+/);
    t.ai.replies.push({ message: '' }, { message: 'Too short?' });
    const standard = (await t.call('POST', `/pipeline/leads/${await newLead('(512) 555-0142')}/whatsapp`)).body;
    assert.match(standard.text, /^Hello, I sent you an email about the Chat \d+ website\./);
    assert.equal(sends(), 4);

    // The phone is no longer linked: the job fails and says what to do, and nothing is sent.
    t.site.pages[base] = JSON.stringify({ status: 'qr_ready' });
    const failed = await t.call('POST', '/pipeline/jobs/whatsapp');
    assert.equal(failed.status, 502);
    assert.match(failed.body.error, /not connected \(qr_ready\)/);
    assert.equal(sends(), 4);
  } finally {
    await connect({ url: '' });
    await setSetting('working_hours', {});
    await t.db.query("DELETE FROM workflow_executions WHERE workflow_name = 'whatsapp'");
  }
  assert.equal(config.openwa.url, '');
  assert.equal(config.openwa.session, '');
});

test('the search adds places and kinds of business by itself when it finds too few', async () => {
  const aiDiscovery = require('../src/services/ai-discovery');
  const original = { search: aiDiscovery.search, suggest: aiDiscovery.suggest };
  const config = async () => (await t.one("SELECT value FROM settings WHERE key = 'lead_discovery_config'")).value;
  const run = async () => (await t.call('POST', '/pipeline/jobs/discovery')).body;
  const seen = [];
  let asked;
  aiDiscovery.search = async ({ area }) => { seen.push(area); return []; };
  aiDiscovery.suggest = async (input) => { asked = input; return { areas: ['Dallas, Texas'], businesses: ['Pets: groomers, vets'] }; };
  try {
    // Off: the lists stay as they are.
    await setSetting('lead_discovery_config', { enabled: true, source: 'ai', areas: ['Austin, Texas'], businesses: ['Food: bakeries'], limit: 5 });
    await run();
    assert.equal(asked, undefined);

    await setSetting('target_locations', ['Austin']);
    await setSetting('target_industries', []);
    await setSetting('lead_discovery_config', { ...await config(), auto: true });
    const result = await run();
    assert.deepEqual(result.added, { areas: ['Dallas, Texas'], businesses: ['Pets: groomers, vets'] });
    assert.deepEqual(asked.areas, ['Austin, Texas']);
    assert.deepEqual((await config()).areas, ['Austin, Texas', 'Dallas, Texas']);
    assert.deepEqual((await config()).businesses, ['Food: bakeries', 'Pets: groomers, vets']);
    assert.equal((await config()).auto, true);
    // A target list in use gets the new place, an empty one stays empty.
    assert.deepEqual((await t.one("SELECT value FROM settings WHERE key = 'target_locations'")).value, ['Austin', 'Dallas']);
    assert.deepEqual((await t.one("SELECT value FROM settings WHERE key = 'target_industries'")).value, []);

    // A long list: five places a run, the next run the next five. A failing AI does not fail the search.
    const areas = Array.from({ length: 12 }, (_, i) => `City ${i}`);
    await setSetting('lead_discovery_config', { ...await config(), areas });
    aiDiscovery.suggest = async () => { throw new Error('no answer'); };
    seen.length = 0;
    const first = await run();
    await run();
    assert.equal(seen.length, 10);
    assert.equal(new Set(seen).size, 10);
    assert.match(first.errors.at(-1).error, /New places to search: no answer/);
    assert.deepEqual((await config()).areas, areas);
  } finally {
    Object.assign(aiDiscovery, original);
    await setSetting('lead_discovery_config', { enabled: false });
    await setSetting('target_locations', []);
  }
});

test('the pipeline stops taking leads when its time is up', async () => {
  const pipeline = require('../src/services/pipeline');
  for (const name of ['Slow A', 'Slow B']) await t.call('POST', '/leads', { company_name: name });
  assert.equal((await pipeline.runPipeline({ time: 0 })).processed, 1);
});

test('overlong subjects are shortened', async () => {
  const ollama = require('../src/services/ollama');
  const subjectOf = async (subject) => {
    t.ai.replies.push({ subject, body: 'Hello, text.' });
    return (await ollama.generateColdEmail({ companyName: 'X' })).subject;
  };
  assert.equal(await subjectOf('A website for your bakery'), 'A website for your bakery');
  assert.equal(await subjectOf("Need help with your bakery website? We can assist you with design and mobile-friendliness issues. Let's talk!"), 'Need help with your bakery website?');
  assert.equal(await subjectOf('New Website Design Options for Anderson Landscapes - Austin, TX landscaping company with over 27 years of experience'), 'New Website Design Options for Anderson Landscapes');
  assert.equal(await subjectOf('Excited to connect: Tailored Website Solutions for Diana Bakery in Texas'), 'Excited to connect: Tailored Website Solutions for Diana Bakery');
  const cut = await subjectOf('word '.repeat(40).trim());
  assert.ok(cut.length <= 70 && cut.endsWith('word'));
});

// A waiting draft for a new contact at `domain`.
const waitingDraft = async (domain, body = 'We build sites.') => {
  n++;
  const lead = (await t.call('POST', '/leads', { company_name: `Draft ${n}` })).body.lead;
  const contact = (await t.call('POST', '/contacts', { lead_id: lead.id, email: `d${n}@${domain || `draft${n}.test`}` })).body.contact;
  t.ai.replies.push({ subject: 'S', body });
  return (await t.call('POST', `/pipeline/contacts/${contact.id}/draft`)).body.message;
};

test('no way around the placeholder check: campaign approval, later edits, empty emails', async () => {
  const viaCampaign = await waitingDraft();
  await t.call('PUT', `/messages/${viaCampaign.id}`, { body: 'Hi from [Your Company]' });
  const refused = await t.call('PUT', `/campaigns/${viaCampaign.campaign_id}/approve`);
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /\[Your Company\]/);
  assert.equal((await get('email_messages', viaCampaign.id)).status, 'pending_approval');
  await t.call('PUT', `/messages/${viaCampaign.id}`, { body: 'Hi from us' });
  assert.equal((await t.call('PUT', `/campaigns/${viaCampaign.campaign_id}/approve`)).body.campaign.status, 'approved');
  assert.equal((await get('email_messages', viaCampaign.id)).status, 'approved');
  assert.equal((await t.call('PUT', `/campaigns/${viaCampaign.campaign_id}/approve`)).status, 400, 'nothing left to approve');

  // Edited after approval
  const before = t.mail.sent.length;
  await t.call('PUT', `/messages/${viaCampaign.id}`, { body: 'Hi [First Name]' });
  const unsent = await t.call('POST', `/pipeline/messages/${viaCampaign.id}/send`);
  assert.equal(unsent.status, 409);
  assert.match(unsent.body.error, /\[First Name\]/);
  assert.equal(t.mail.sent.length, before);
  assert.equal((await get('email_messages', viaCampaign.id)).status, 'pending_approval', 'back in the approval queue');

  for (const change of [{ subject: '' }, { body: '   ' }, { body: 5 }]) {
    assert.equal((await t.call('PUT', `/messages/${viaCampaign.id}`, change)).status, 400, JSON.stringify(change));
  }
});

test('a domain at its hourly limit does not hold up the others, and interrupted sends are handed to a person', async () => {
  await t.db.query("UPDATE email_messages SET status = 'cancelled' WHERE status IN ('approved', 'queued')");
  await setSetting('per_domain_hourly_limit', 1);
  const busy = [];
  for (let i = 0; i < 22; i++) busy.push(await waitingDraft('bigmail.test'));
  const other = await waitingDraft('small.test');
  for (const message of [...busy, other]) await t.call('POST', `/pipeline/messages/${message.id}/approve`);

  const run = (await t.hook('send-queue')).body;
  assert.equal(run.processed, 2, JSON.stringify(run));
  assert.equal(run.errors.length, 1, 'the full domain is tried once, not 21 times');
  assert.equal((await get('email_messages', other.id)).status, 'sent');
  assert.equal((await get('email_messages', busy[1].id)).status, 'approved');
  await setSetting('per_domain_hourly_limit', 5);

  // The backend stopped in the middle of a delivery.
  await t.db.query('ALTER TABLE email_messages DISABLE TRIGGER USER');
  await t.db.query("UPDATE email_messages SET status = 'sending', updated_at = NOW() - INTERVAL '1 hour' WHERE id = $1", [busy[1].id]);
  await t.db.query("UPDATE email_messages SET status = 'sending', updated_at = NOW() - INTERVAL '1 minute' WHERE id = $1", [busy[2].id]);
  await t.db.query('ALTER TABLE email_messages ENABLE TRIGGER USER');
  await t.db.query("UPDATE email_messages SET status = 'cancelled' WHERE status = 'approved'");
  await t.hook('send-queue');
  const stuck = await get('email_messages', busy[1].id);
  assert.equal(stuck.status, 'failed');
  assert.match(stuck.error_message, /interrupted/);
  assert.equal((await get('email_messages', busy[2].id)).status, 'sending', 'a delivery still under way is left alone');
  assert.equal((await t.call('POST', `/pipeline/messages/${busy[1].id}/approve`)).status, 200, 'can be queued again by hand');
  await t.db.query("UPDATE email_messages SET status = 'cancelled' WHERE status IN ('approved', 'sending')");
});

test('two requests at once: one draft per person, one row per reply, and a cancelled campaign stays cancelled', async () => {
  n++;
  const lead = (await t.call('POST', '/leads', { company_name: `Twice ${n}` })).body.lead;
  const contact = (await t.call('POST', '/contacts', { lead_id: lead.id, email: `t${n}@twice${n}.test` })).body.contact;
  t.ai.replies.push({ subject: 'S', body: 'One.' }, { subject: 'S', body: 'Two.' });
  t.ai.delay = 300;
  const drafts = await Promise.all([1, 2].map(() => t.call('POST', `/pipeline/contacts/${contact.id}/draft`)));
  t.ai.delay = 0;
  t.ai.replies.length = 0;
  assert.deepEqual(drafts.map((d) => d.status).sort(), [200, 409]);
  assert.equal((await t.one('SELECT COUNT(*)::int n FROM email_campaigns WHERE contact_id = $1', [contact.id])).n, 1);
  assert.equal((await t.one('SELECT COUNT(*)::int n FROM email_messages WHERE contact_id = $1', [contact.id])).n, 1);

  const same = { from_email: 'twice@elsewhere.test', imap_message_id: '<twice@elsewhere.test>', body_text: 'Hello' };
  const stored = await Promise.all([1, 2, 3].map(() => t.hook('reply', same)));
  assert.deepEqual(stored.map((r) => r.status).sort(), [200, 409, 409]);
  assert.equal((await t.one("SELECT COUNT(*)::int n FROM replies WHERE imap_message_id = '<twice@elsewhere.test>'")).n, 1);

  // Cancelled while its email is on the way out
  const message = drafts.find((d) => d.status === 200).body.message;
  await t.call('POST', `/pipeline/messages/${message.id}/approve`);
  const [, cancelled] = await Promise.all([
    t.call('POST', `/pipeline/messages/${message.id}/send`), t.call('PUT', `/campaigns/${message.campaign_id}/cancel`),
  ]);
  assert.equal(cancelled.status, 200);
  assert.equal((await get('email_campaigns', message.campaign_id)).status, 'cancelled');
  assert.equal((await t.one("SELECT COUNT(*)::int n FROM follow_up_schedules WHERE campaign_id = $1 AND status = 'scheduled'", [message.campaign_id])).n, 0);
});

test('a corrected contact address applies to emails not yet sent', async () => {
  const message = await waitingDraft();
  await t.call('POST', `/pipeline/messages/${message.id}/approve`);
  assert.equal((await t.call('PUT', `/contacts/${message.contact_id}`, { email: 'Right@Corrected.test' })).status, 200);
  assert.equal((await t.call('POST', `/pipeline/messages/${message.id}/send`)).status, 200);
  assert.equal(t.mail.sent.at(-1).to.text, 'right@corrected.test');
  const byHand = { campaign_id: message.campaign_id, contact_id: message.contact_id, email_type: 'follow_up_1', subject: 'S', body: 'B' };
  assert.equal((await t.call('POST', '/messages', { ...byHand, to_email: 'not-an-address' })).status, 400);
  assert.equal((await t.call('POST', '/messages', { ...byHand, to_email: 'right@corrected.test' })).status, 201);
});

test('the day\'s emails go out in a round every hour, and not on holidays', async () => {
  const settings = require('../src/services/settings');
  const chicago = { start: '09:00', end: '18:00', timezone: 'America/Chicago', days: [1, 2, 3, 4, 5] };
  await setSetting('working_hours', chicago);
  const at = async (iso) => { const w = await settings.getSendWindow(new Date(iso)); return w.open ? `${w.round}/${w.rounds}` : w.reason; };
  assert.equal(await at('2026-12-28T15:30:00Z'), '1/9'); // Monday 09:30 in Chicago
  assert.equal(await at('2026-12-28T16:00:00Z'), '2/9');
  assert.equal(await at('2026-12-28T18:30:00Z'), '4/9');
  assert.equal(await at('2026-12-28T23:59:00Z'), '9/9');
  assert.equal(await at('2026-12-29T00:00:00Z'), 'outside working hours');
  assert.equal(await at('2026-12-25T16:00:00Z'), 'holiday'); // a Friday
  assert.equal(await at('2026-12-26T16:00:00Z'), 'outside working hours'); // Saturday
  // Half hours count as a round of their own.
  await setSetting('working_hours', { ...chicago, start: '09:30' });
  assert.equal(await at('2026-12-28T23:59:00Z'), '9/9');
  // A number chosen in Settings still applies.
  await setSetting('working_hours', { ...chicago, rounds: 2 });
  assert.equal(await at('2026-12-28T20:00:00Z'), '2/2');

  // The upgrade drops the 3 that every save used to store, and keeps any other choice.
  const upgrade = fs.readFileSync(path.join(t.db.findSqlDir(), 'migrations', '004_hourly_rounds.sql'), 'utf8');
  await t.db.query(upgrade);
  assert.equal(await at('2026-12-28T20:00:00Z'), '2/2');
  await setSetting('working_hours', { ...chicago, rounds: 3 });
  await t.db.query(upgrade);
  assert.equal(await at('2026-12-28T15:30:00Z'), '1/9');

  const everyDay = { start: '00:00', end: '24:00', timezone: 'UTC', days: [0, 1, 2, 3, 4, 5, 6] };
  const today = new Date().toISOString().substring(5, 10);
  await setSetting('working_hours', { ...everyDay, holidays: [today] });
  assert.equal((await t.hook('send-queue')).body.skipped, 'holiday');

  await t.db.query("UPDATE email_messages SET status = 'cancelled' WHERE status IN ('approved', 'queued')");
  await t.db.query('DELETE FROM email_send_log');
  for (let i = 0; i < 6; i++) await t.call('POST', `/pipeline/messages/${(await waitingDraft()).id}/approve`);
  await setSetting('daily_email_limit', 6);
  await setSetting('working_hours', { ...everyDay, rounds: 12, holidays: [] });
  const round = Math.floor(new Date().getUTCHours() / 2) + 1;
  const due = Math.ceil((6 * round) / 12);
  const first = (await t.hook('send-queue')).body;
  assert.equal(first.processed, due);
  assert.equal(first.round, `${round} of 12`);
  const second = (await t.hook('send-queue')).body;
  assert.equal(second.processed, 0);
  if (due < 6) assert.match(second.skipped, /next one/);

  await setSetting('daily_email_limit', 500);
  await setSetting('working_hours', { ...everyDay, rounds: 1, holidays: [] });
});

test('a draft that talks about the reader as "they" is written again', async () => {
  const ollama = require('../src/services/ollama');
  t.ai.replies.push({ subject: 'Enhance Your Website Together', body: 'Hello,\n\nI noticed their website but did not find any problems.' });
  t.ai.replies.push({ subject: 'Your bakery website', body: 'Hello,\n\nYou bake to order. May I send two ideas?' });
  const email = await ollama.generateColdEmail({ companyName: 'X' });
  assert.equal(email.subject, 'Your bakery website');
  assert.match(t.ai.prompts.at(-1), /Never call them "they"/);
  t.ai.replies.push({ subject: 'Re: S', body: 'Short note.' });
  await ollama.generateFollowUp({ companyName: 'X', originalSubject: 'S', followUpNumber: 3 });
  assert.match(t.ai.prompts.at(-1), /This is the last email/);
  // Each follow-up asks for less, and one that repeats its instruction or uses filler is written again.
  t.ai.replies.push({ subject: 'Re: S', body: 'Hello,\n\nHere is a new reason: a modern site helps.' }, { subject: 'Re: S', body: 'Hello,\n\nI wrote to you about your website.' });
  const second = await ollama.generateFollowUp({ companyName: 'X', originalSubject: 'S', followUpNumber: 2, industry: 'Bakery' });
  assert.equal(second.body, 'Hello,\n\nI wrote to you about your website.');
  assert.match(t.ai.prompts.at(-1), /single word "yes"/);
  assert.match(t.ai.prompts.at(-1), /Their Industry: Bakery/);
  // A sign-off on the same line as the text would otherwise keep the draft out of automatic sending.
  t.ai.replies.push({ subject: 'Your bakery website', body: 'Hello,\n\nYou bake to order. May I send two ideas by email? Best, [Your Name]' });
  assert.equal((await ollama.generateColdEmail({ companyName: 'X' })).body, 'Hello,\n\nYou bake to order. May I send two ideas by email?');
  t.ai.replies.push({ subject: 'Your bakery website', body: 'Hello,\n\nYou bake to order. Thanks for reading this far. May I send two ideas? Best regards,\n[Your Name]' });
  assert.equal((await ollama.generateColdEmail({ companyName: 'X' })).body, 'Hello,\n\nYou bake to order. Thanks for reading this far. May I send two ideas?');
});

test('jobs start on their own: on time, once, later the same day after a miss, and one alert per outage', async () => {
  const scheduler = require('../src/services/scheduler');
  const job = (name) => scheduler.JOBS.find((j) => j.name === name);
  const runs = async (name) => (await t.one('SELECT COUNT(*)::int AS n FROM workflow_executions WHERE workflow_name = $1', [name])).n;
  const at = (hours, minutes, days = 0) => { const d = new Date(); d.setUTCHours(hours + days * 24, minutes, 0, 0); return d; };
  await t.db.query("DELETE FROM workflow_executions WHERE workflow_name IN ('follow_ups', 'daily_report', 'inbox')");
  await t.db.query("DELETE FROM notifications WHERE type = 'workflow_failure'");

  // No mailbox to read: the inbox job waits instead of failing every five minutes.
  await scheduler.tick(new Date(), [job('follow_ups'), job('inbox')]);
  await scheduler.tick(new Date(), [job('follow_ups'), job('inbox')]);
  assert.equal(await runs('follow_ups'), 1);
  assert.equal(await runs('inbox'), 0);
  await scheduler.tick(new Date(Date.now() + 61 * 60 * 1000), [job('follow_ups')]);
  assert.equal(await runs('follow_ups'), 2);

  const reports = () => t.mail.sent.filter((m) => /Daily Report/.test(m.subject)).length;
  const before = reports();
  await scheduler.tick(at(8, 59), [job('daily_report')]);
  assert.equal(await runs('daily_report'), 0);
  // 11:40 and not 9:00: the server was off in between.
  await scheduler.tick(at(11, 40), [job('daily_report')]);
  await scheduler.tick(at(11, 41), [job('daily_report')]);
  await scheduler.tick(at(23, 59), [job('daily_report')]);
  assert.equal(await runs('daily_report'), 1);
  assert.equal(reports(), before + 1);
  await scheduler.tick(at(9, 0, 2), [job('daily_report')]);
  assert.equal(await runs('daily_report'), 2);

  // The sending time zone decides what "9:00" is.
  await setSetting('working_hours', { start: '00:00', end: '24:00', timezone: 'Asia/Kolkata', days: [0, 1, 2, 3, 4, 5, 6], rounds: 1, holidays: [] });
  assert.equal(scheduler.isDue(job('daily_report'), {}, new Date('2026-12-28T03:29:00Z'), 'Asia/Kolkata'), false);
  assert.equal(scheduler.isDue(job('daily_report'), {}, new Date('2026-12-28T03:30:00Z'), 'Asia/Kolkata'), true);
  await setSetting('working_hours', { start: '00:00', end: '24:00', timezone: 'UTC', days: [0, 1, 2, 3, 4, 5, 6], rounds: 1, holidays: [] });

  const broken = [{ ...job('inbox'), ready: undefined }];
  await scheduler.tick(new Date(), broken);
  await scheduler.tick(new Date(Date.now() + 6 * 60 * 1000), broken);
  assert.equal(await runs('inbox'), 2);
  assert.equal((await t.one("SELECT COUNT(*)::int AS n FROM notifications WHERE type = 'workflow_failure'")).n, 1);
  assert.equal((await t.call('GET', '/pipeline/status')).body.scheduler, true);
});
