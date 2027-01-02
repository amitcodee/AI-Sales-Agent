// Every business rule of the sales pipeline. The dashboard API and the n8n webhooks both call this.
const db = require('../config/database');
const config = require('../config/env');
const settings = require('./settings');
const ollama = require('./ollama');
const scraper = require('./scraper');
const verifier = require('./email-verifier');
const smtp = require('./smtp');
const imap = require('./imap');
const notifications = require('./notification');
const discovery = require('./discovery');
const aiDiscovery = require('./ai-discovery');
const openwa = require('./openwa');
const { createLeads } = require('./leads');

const fail = (status, message) => Object.assign(new Error(message), { status });
const FOLLOW_UPS = ['follow_up_1', 'follow_up_2', 'follow_up_3'];
const DAY = 24 * 60 * 60 * 1000;

const getRow = async (table, id, label) => {
  const { rows } = await db.query(`SELECT * FROM ${table} WHERE id = $1`, [id]);
  if (rows.length === 0) throw fail(404, `${label} not found`);
  return rows[0];
};

const logActivity = (action, entityType, entityId, details = {}, userId = null) => db.query(
  'INSERT INTO activity_logs (user_id, action, entity_type, entity_id, details) VALUES ($1, $2, $3, $4, $5)',
  [userId, action, entityType, entityId, details]
);

// A failed notification must never undo or block the work it reports on.
const notify = (method, ...args) => notifications[method](...args)
  .catch((err) => console.error(`Notification ${method} failed:`, err.message));

// ---------------------------------------------------------------- jobs

const running = new Set();

// Runs a scheduled job once at a time and records the outcome for the Workflows page.
const runJob = async (name, fn) => {
  if (running.has(name)) return { skipped: 'already running' };
  running.add(name);
  const started = Date.now();
  const record = (status, items, output, error) => db.query(
    `INSERT INTO workflow_executions
       (workflow_name, status, items_processed, output_data, error_message, started_at, completed_at, duration_ms)
     VALUES ($1, $2, $3, $4, $5, $6, NOW(), $7)`,
    [name, status, items, output, error, new Date(started), Date.now() - started]
  );
  try {
    const result = await fn();
    await record('completed', result.processed || 0, result, null);
    return result;
  } catch (err) {
    await record('failed', 0, null, err.message).catch(() => {});
    throw err;
  } finally {
    running.delete(name);
    // After failures too: a job that fails every few minutes would otherwise fill the table for good.
    await db.query(
      "DELETE FROM workflow_executions WHERE workflow_name = $1 AND created_at < NOW() - INTERVAL '30 days'", [name]
    ).catch(() => {});
  }
};

// ---------------------------------------------------------------- leads

const GOOD_SOURCES = ['directory', 'openstreetmap', 'ai_search', 'referral', 'linkedin', 'manual', 'manual_entry', 'import'];

const scoreLead = (lead, targetIndustries, targetLocations) => {
  const reasons = [];
  let score = 0;
  const add = (points, reason) => { score += points; reasons.push(`${reason} (+${points})`); };
  const matches = (targets, text) => targets.some((t) => text.includes(String(t).toLowerCase()));

  add(lead.website ? 20 : 0, lead.website ? 'Has a website' : 'No website');

  const industry = (lead.industry || '').toLowerCase();
  if (!industry) add(0, 'Industry unknown');
  else if (targetIndustries.length === 0) add(15, 'Industry known, no target set');
  else if (matches(targetIndustries, industry)) add(30, 'Target industry');
  else add(0, 'Not a target industry');

  const location = `${lead.location_city || ''} ${lead.location_country || ''}`.toLowerCase().trim();
  if (!location) add(0, 'Location unknown');
  else if (targetLocations.length === 0) add(10, 'Location known, no target set');
  else if (matches(targetLocations, location)) add(20, 'Target location');
  else add(0, 'Not a target location');

  add(10, 'Company name present');
  const goodSource = GOOD_SOURCES.includes((lead.source || '').toLowerCase());
  add(goodSource ? 20 : 10, goodSource ? 'High quality source' : 'Standard source');

  return { score, verdict: score >= 70 ? 'qualified' : score >= 40 ? 'needs_review' : 'disqualified', reasons };
};

const asList = (value) => (Array.isArray(value) ? value.filter(Boolean) : []);

const qualifyLead = async (leadId) => {
  const lead = await getRow('leads', leadId, 'Lead');
  const result = scoreLead(
    lead,
    asList(await settings.get('target_industries', [])),
    asList(await settings.get('target_locations', []))
  );
  const status = lead.status === 'new' && result.verdict !== 'needs_review' ? result.verdict : lead.status;
  const { rows } = await db.query(
    'UPDATE leads SET qualification_score = $1, status = $2 WHERE id = $3 RETURNING *', [result.score, status, leadId]
  );
  if (status === 'qualified' && lead.status === 'new') await notify('notifyQualifiedLead', rows[0], result.reasons);
  return { lead: rows[0], ...result };
};

const saveResearch = async (leadId, data) => {
  const { rows } = await db.query(
    `INSERT INTO research (lead_id, summary, services_offered, pain_points, opportunities, tech_stack,
       website_issues, seo_issues, mobile_issues, missing_features, social_media, ai_model_used, raw_data,
       research_status, researched_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'completed',NOW()) RETURNING *`,
    [leadId, data.summary, data.services_offered || [], data.pain_points || [], data.opportunities || [],
      data.tech_stack || [], data.website_issues || [], data.seo_issues || [], data.mobile_issues || [],
      data.missing_features || [], data.social_media || {}, data.ai_model_used, data.raw_data || {}]
  );
  await db.query("UPDATE leads SET status = 'researched' WHERE id = $1 AND status IN ('new', 'qualified')", [leadId]);
  return rows[0];
};

// Problems the scraper measures itself. The model sees only the page's text, so what it says
// about layout, SEO or missing features is a guess, and must never reach an email as a fact.
const MEASURED = {
  hasSSL: 'Website is not served over HTTPS',
  description: 'Homepage has no meta description',
  hasViewport: 'Homepage has no mobile viewport tag',
};
const measured = (site, key) => (site[key] ? [] : [MEASURED[key]]);

const researchLead = async (leadId) => {
  const lead = await getRow('leads', leadId, 'Lead');
  if (!lead.website) throw fail(422, 'This lead has no website to research');

  const site = await scraper.analyzeWebsite(lead.website);
  const analysis = await ollama.generateResearchSummary({
    companyName: lead.company_name,
    website: lead.website,
    industry: lead.industry,
    websiteContent: [site.title, site.description, ...site.headings, site.bodyText].join('\n'),
  });

  // Facts checked in code go first. The model only adds to them.
  const merge = (facts, extra) => [...new Set([...facts, ...extra])];
  const research = await saveResearch(leadId, {
    ...analysis,
    tech_stack: merge(site.technologies, analysis.tech_stack),
    website_issues: measured(site, 'hasSSL'),
    seo_issues: measured(site, 'description'),
    mobile_issues: measured(site, 'hasViewport'),
    social_media: site.socialLinks,
    raw_data: { title: site.title, description: site.description, phones: site.phones, has_contact_form: site.hasContactForm },
  });
  // A number someone entered, or the AI search found, stays.
  if (site.phones[0]) {
    await db.query('UPDATE leads SET phone = $1 WHERE id = $2 AND phone IS NULL', [site.phones[0].substring(0, 100), leadId]);
  }
  await db.query(
    `INSERT INTO research_evidence (research_id, evidence_type, title, content, source_url, is_confirmed)
     VALUES ($1, 'page_content', $2, $3, $4, true)`,
    [research.id, site.title.substring(0, 500), site.bodyText, lead.website]
  );
  return research;
};

const discoverContacts = async (leadId) => {
  const lead = await getRow('leads', leadId, 'Lead');
  if (!lead.website) throw fail(422, 'This lead has no website to search for contacts');
  const found = await scraper.findContacts(lead.website);
  const contacts = [];
  for (const contact of found) {
    if (await smtp.checkSuppression(contact.email)) continue;
    const { rows } = await db.query(
      `INSERT INTO contacts (lead_id, full_name, email, source, source_url)
       VALUES ($1, $2, $3, 'website', $4) ON CONFLICT DO NOTHING RETURNING *`,
      [leadId, contact.name, contact.email, contact.source_url]
    );
    contacts.push(...rows);
  }
  return { found: found.length, contacts };
};

const verifyContact = async (contactId) => {
  const contact = await getRow('contacts', contactId, 'Contact');
  const verification = await verifier.verify(contact.email);
  const { rows } = await db.query(
    `INSERT INTO email_verifications (contact_id, email, syntax_valid, domain_valid, mx_found, mx_records,
       is_disposable, is_role_based, is_free_provider, confidence_score, verification_method, error_message)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [contactId, verification.email, verification.syntax_valid, verification.domain_valid, verification.mx_found,
      JSON.stringify(verification.mx_records), verification.is_disposable, verification.is_role_based,
      verification.is_free_provider, verification.confidence_score, verification.verification_method,
      verification.error_message]
  );
  // Never lift a bounce or an opt-out just because the domain resolves.
  await db.query(
    "UPDATE contacts SET status = $1 WHERE id = $2 AND status IN ('discovered', 'verified', 'invalid')",
    [verifier.statusFor(verification), contactId]
  );
  return { verification, record: rows[0] };
};

const verifyLeadContacts = async (leadId) => {
  const { rows } = await db.query("SELECT id FROM contacts WHERE lead_id = $1 AND status = 'discovered'", [leadId]);
  for (const { id } of rows) await verifyContact(id);
  return { processed: rows.length };
};

// ---------------------------------------------------------------- drafting and approval

const UNUSABLE = ['unsubscribed', 'suppressed', 'invalid', 'bounced'];
const PLACEHOLDER = /\[[^\]\n]{2,60}\]|\{\{.*?\}\}/;

// Why an email is not fit to go out, or null. Checked at approval and again at sending, because drafts can be edited in between.
const unfinished = ({ subject, body }) => {
  if (!String(subject || '').trim() || !String(body || '').trim()) return 'it has no subject or no text';
  const leftover = `${subject} ${body}`.match(PLACEHOLDER);
  return leftover ? `it still contains the placeholder ${leftover[0]}` : null;
};

const composeBody = async (body) => {
  const company = await settings.get('company_info', {});
  const signature = await settings.get('email_signature', '');
  const fallback = ['Best regards,', config.smtp.fromName, company?.name].filter(Boolean).join('\n');
  return [
    body,
    typeof signature === 'string' && signature.trim() ? signature.trim() : fallback,
    'If you would rather not hear from me again, reply "unsubscribe".',
  ].join('\n\n');
};

const draftEmail = async ({ contactId, campaignId, emailType = 'initial', service }) => {
  if (emailType !== 'initial' && !FOLLOW_UPS.includes(emailType)) throw fail(400, 'Invalid email_type');
  let campaign = campaignId ? await getRow('email_campaigns', campaignId, 'Campaign') : null;
  if (!campaign && emailType !== 'initial') throw fail(400, 'A follow-up needs a campaign');
  if (!campaign && !contactId) throw fail(400, 'contact_id or campaign_id is required');

  const contact = await getRow('contacts', campaign?.contact_id || contactId, 'Contact');
  if (UNUSABLE.includes(contact.status) || await smtp.checkSuppression(contact.email)) {
    throw fail(409, `Contact cannot be emailed (${contact.status})`);
  }
  if (campaign && ['cancelled', 'replied', 'bounced'].includes(campaign.status)) {
    throw fail(409, `Campaign is ${campaign.status}`);
  }
  if (!campaign) {
    const active = await db.query(
      "SELECT 1 FROM email_campaigns WHERE contact_id = $1 AND status NOT IN ('cancelled', 'failed')", [contact.id]
    );
    if (active.rows.length > 0) throw fail(409, 'This contact already has a campaign');
  }
  if (campaign) {
    const existing = await db.query(
      "SELECT 1 FROM email_messages WHERE campaign_id = $1 AND email_type = $2 AND status NOT IN ('cancelled', 'failed')",
      [campaign.id, emailType]
    );
    if (existing.rows.length > 0) throw fail(409, `This campaign already has an email of type ${emailType}`);
  }

  const lead = await getRow('leads', contact.lead_id, 'Lead');
  const company = await settings.get('company_info', {});
  const offered = service || campaign?.service_template || asList(company?.services).join(', ');

  let email;
  if (emailType === 'initial') {
    const { rows } = await db.query(
      "SELECT * FROM research WHERE lead_id = $1 AND research_status = 'completed' ORDER BY created_at DESC LIMIT 1", [lead.id]
    );
    const research = rows[0] || {};
    email = await ollama.generateColdEmail({
      contactName: contact.full_name,
      companyName: lead.company_name,
      industry: lead.industry,
      website: lead.website,
      about: research.summary,
      problems: [research.website_issues, research.mobile_issues, research.seo_issues].flat()
        .filter((issue) => Object.values(MEASURED).includes(issue)),
      serviceOffered: offered,
      ourCompany: company?.name,
    });
  } else {
    const { rows } = await db.query(
      'SELECT subject, body, sent_at FROM email_messages WHERE campaign_id = $1 AND sent_at IS NOT NULL ORDER BY sent_at',
      [campaign.id]
    );
    if (rows.length === 0) throw fail(409, 'The first email has not been sent yet');
    const last = rows[rows.length - 1];
    email = await ollama.generateFollowUp({
      contactName: contact.full_name,
      companyName: lead.company_name,
      industry: lead.industry,
      originalSubject: rows[0].subject,
      previousEmailSummary: last.body.substring(0, 500),
      serviceOffered: offered,
      ourCompany: company?.name,
      followUpNumber: FOLLOW_UPS.indexOf(emailType) + 1,
      daysSinceLast: Math.max(1, Math.round((Date.now() - last.sent_at) / DAY)),
    });
    // Mail clients thread on the subject too, so do not leave it to the model.
    email.subject = `Re: ${rows[0].subject.replace(/^(re:\s*)+/i, '')}`;
  }

  // A leftover "[Your Name]" always needs a human, whatever the auto-send setting.
  const autoApprove = await settings.isAutoSendEnabled() && !PLACEHOLDER.test(`${email.subject} ${email.body}`);
  const status = autoApprove ? 'approved' : 'pending_approval';
  const body = await composeBody(email.body);

  return db.transaction(async (client) => {
    // The model takes its time, and a second request for the same person may have finished meanwhile.
    await client.query('SELECT pg_advisory_xact_lock(727002, hashtext($1))', [contact.id]);
    const taken = campaign
      ? await client.query(
        "SELECT 1 FROM email_messages WHERE campaign_id = $1 AND email_type = $2 AND status NOT IN ('cancelled', 'failed')",
        [campaign.id, emailType]
      )
      : await client.query(
        "SELECT 1 FROM email_campaigns WHERE contact_id = $1 AND status NOT IN ('cancelled', 'failed')", [contact.id]
      );
    if (taken.rows.length > 0) {
      throw fail(409, campaign ? `This campaign already has an email of type ${emailType}` : 'This contact already has a campaign');
    }
    if (!campaign) {
      campaign = (await client.query(
        `INSERT INTO email_campaigns (contact_id, lead_id, campaign_name, service_template, status)
         VALUES ($1, $2, $3, $4, $5) RETURNING *`,
        [contact.id, lead.id, `${lead.company_name} outreach`.substring(0, 500), offered?.substring(0, 255) || null, status]
      )).rows[0];
    } else if (emailType === 'initial') {
      await client.query('UPDATE email_campaigns SET status = $1 WHERE id = $2', [status, campaign.id]);
    }
    const { rows } = await client.query(
      `INSERT INTO email_messages (campaign_id, contact_id, email_type, subject, body, to_email, ai_model_used, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [campaign.id, contact.id, emailType, email.subject, body, contact.email, email.ai_model_used, status]
    );
    return rows[0];
  });
};

const approveMessage = async (messageId, userId = null) => {
  // A draft with "[Your Company]" left in it must never reach a prospect, even by hand.
  const draft = await db.query('SELECT subject, body FROM email_messages WHERE id = $1', [messageId]);
  const problem = draft.rows[0] && unfinished(draft.rows[0]);
  if (problem) throw fail(409, `Edit the email first: ${problem}`);
  const { rows } = await db.query(
    `UPDATE email_messages SET status = 'approved', error_message = NULL
     WHERE id = $1 AND status IN ('draft', 'pending_approval', 'failed') AND sent_at IS NULL RETURNING *`, [messageId]
  );
  if (rows.length === 0) throw fail(409, 'Message not found or not awaiting approval');
  await db.query(
    `UPDATE email_campaigns SET status = 'approved', approved_by = $1, approved_at = NOW()
     WHERE id = $2 AND status IN ('draft', 'pending_approval', 'failed')`, [userId, rows[0].campaign_id]
  );
  await logActivity('email_approved', 'message', messageId, { to: rows[0].to_email }, userId);
  return rows[0];
};

// Approves every email of a campaign that waits, under the same rules as a single approval.
const approveCampaign = async (campaignId, userId = null) => {
  const { rows } = await db.query(
    "SELECT id FROM email_messages WHERE campaign_id = $1 AND status IN ('draft', 'pending_approval') ORDER BY created_at", [campaignId]
  );
  if (rows.length === 0) throw fail(400, 'Campaign has no email to approve');
  for (const { id } of rows) await approveMessage(id, userId);
  return getRow('email_campaigns', campaignId, 'Campaign');
};

// Fully automatic: finds leads, writes, approves, sends and follows up without asking.
const getAutomatic = async () => {
  const discover = await settings.get('lead_discovery_config', {});
  const missing = [];
  if (!config.smtp.host || (config.smtp.user && !config.smtp.password)) missing.push('Outgoing mail (Settings > Connections)');
  if (!config.imap.host || !config.imap.password) missing.push('Incoming mail (Settings > Connections)');
  if (asList(discover?.areas).length === 0) missing.push('Locations to search (Settings > Leads)');
  const { rows } = await db.query("SELECT COUNT(*)::int AS n FROM email_messages WHERE status = 'pending_approval'");
  return { enabled: await settings.isAutoSendEnabled(), waiting: rows[0].n, missing, daily_limit: (await settings.getSendLimits()).daily };
};

const setAutomatic = async (enabled, userId) => {
  const save = (key, value) => db.query(
    `INSERT INTO settings (key, value, updated_by) VALUES ($1, $2, $3)
     ON CONFLICT (key) DO UPDATE SET value = $2, updated_by = $3, updated_at = NOW()`, [key, JSON.stringify(value), userId]
  );
  await save('auto_send_enabled', enabled);
  let approved = 0;
  if (enabled) {
    const discover = await settings.get('lead_discovery_config', {});
    if (asList(discover?.areas).length > 0) await save('lead_discovery_config', { ...discover, enabled: true });
    const { rows } = await db.query("SELECT id, subject, body FROM email_messages WHERE status = 'pending_approval'");
    for (const message of rows) {
      if (unfinished(message)) continue; // half-finished, needs a human
      await approveMessage(message.id, userId);
      approved++;
    }
  }
  await logActivity(enabled ? 'automatic_on' : 'automatic_off', 'setting', null, { approved }, userId);
  return { ...await getAutomatic(), approved };
};

const cancelFollowUps = async (campaignId, reason) => {
  await db.query(
    `UPDATE follow_up_schedules SET status = 'cancelled', cancel_reason = $2
     WHERE campaign_id = $1 AND status IN ('scheduled', 'generating', 'ready')`, [campaignId, reason]
  );
  await db.query(
    `UPDATE email_messages SET status = 'cancelled'
     WHERE campaign_id = $1 AND status IN ('draft', 'pending_approval', 'approved', 'queued')`, [campaignId]
  );
};

const rejectMessage = async (messageId, userId = null) => {
  const { rows } = await db.query(
    `UPDATE email_messages SET status = 'cancelled'
     WHERE id = $1 AND status IN ('draft', 'pending_approval', 'approved', 'failed') RETURNING *`, [messageId]
  );
  if (rows.length === 0) throw fail(409, 'Message not found or already sent');
  if (rows[0].email_type === 'initial') {
    await db.query("UPDATE email_campaigns SET status = 'cancelled' WHERE id = $1", [rows[0].campaign_id]);
    await cancelFollowUps(rows[0].campaign_id, 'campaign_cancelled');
  } else {
    await db.query(
      "UPDATE follow_up_schedules SET status = 'cancelled', cancel_reason = 'rejected' WHERE message_id = $1", [messageId]
    );
  }
  await logActivity('email_rejected', 'message', messageId, { to: rows[0].to_email }, userId);
  return rows[0];
};

// ---------------------------------------------------------------- sending

const suppress = (email, reason, source) => db.query(
  `INSERT INTO email_suppressions (email, domain, reason, source) VALUES ($1, $2, $3, $4) ON CONFLICT (email) DO NOTHING`,
  [email.toLowerCase(), email.toLowerCase().split('@')[1], reason, source]
);

const recordBounce = async (messageId, reason) => {
  const message = await getRow('email_messages', messageId, 'Message');
  await db.query(
    "UPDATE email_messages SET status = 'bounced', bounced_at = NOW(), error_message = $2 WHERE id = $1", [messageId, reason]
  );
  await db.query("UPDATE contacts SET status = 'bounced' WHERE id = $1 AND status <> 'unsubscribed'", [message.contact_id]);
  await db.query("UPDATE email_campaigns SET status = 'bounced' WHERE id = $1", [message.campaign_id]);
  await cancelFollowUps(message.campaign_id, 'bounced');
  await suppress(message.to_email, 'bounce_hard', 'bounce_detection');
  await notify('notifyBounce', message, reason);
};

// Nothing was handed to a mail server, so trying again later is safe.
const RETRY_LATER = ['DAILY_LIMIT', 'DOMAIN_LIMIT', 'NOT_CONFIGURED', 'ECONNECTION', 'EDNS', 'EAUTH', 'ECONNREFUSED'];

const SEND_BATCH = 20;
// Longer than any delivery can take.
const STUCK_MINUTES = 30;

const sendMessage = async (messageId, userId = null) => {
  // Claiming the row first is what prevents double sends when two callers race.
  const claim = await db.query(
    "UPDATE email_messages SET status = 'sending' WHERE id = $1 AND status IN ('approved', 'queued') RETURNING *", [messageId]
  );
  if (claim.rows.length === 0) {
    const message = await getRow('email_messages', messageId, 'Message');
    throw fail(409, `Message is ${message.status}. Only approved messages can be sent.`);
  }
  const message = claim.rows[0];
  const setStatus = (status, error) => db.query(
    'UPDATE email_messages SET status = $1, error_message = $2 WHERE id = $3', [status, error, messageId]
  );

  let sent;
  try {
    // Edited after it was approved.
    const problem = unfinished(message);
    if (problem) throw Object.assign(fail(409, `Not sent: ${problem}. Edit the email and approve it again`), { code: 'UNFINISHED' });
    const campaign = await getRow('email_campaigns', message.campaign_id, 'Campaign');
    const contact = await getRow('contacts', message.contact_id, 'Contact');
    if (['cancelled', 'replied', 'bounced', 'paused'].includes(campaign.status) || UNUSABLE.includes(contact.status)) {
      const why = UNUSABLE.includes(contact.status) ? `contact is ${contact.status}` : `campaign is ${campaign.status}`;
      throw Object.assign(fail(409, `Not sent: ${why}`), { code: 'SUPPRESSED' });
    }
    const previous = (await db.query(
      `SELECT message_id FROM email_messages WHERE campaign_id = $1 AND sent_at IS NOT NULL AND message_id IS NOT NULL
       ORDER BY sent_at`, [message.campaign_id]
    )).rows.map((r) => r.message_id);
    sent = await smtp.sendEmail(message, { inReplyTo: previous.at(-1), references: previous });
  } catch (err) {
    if (err.code === 'UNFINISHED') {
      await setStatus('pending_approval', err.message);
    } else if (err.code === 'SUPPRESSED') {
      await setStatus('cancelled', err.message);
    } else if (RETRY_LATER.includes(err.code)) {
      await setStatus('approved', err.message);
    } else if (err.code === 'EENVELOPE' && err.responseCode >= 550 && err.command === 'RCPT TO') {
      await recordBounce(messageId, err.message);
    } else {
      await setStatus('failed', err.message);
    }
    if (!err.status) {
      err.status = 502;
      if (err.command !== 'RCPT TO') await notify('notifyError', 'smtp', err.message, { message_id: messageId });
    }
    throw err;
  }

  const intervals = await settings.get('follow_up_intervals', {});
  const followUps = message.email_type !== 'initial' ? [] : FOLLOW_UPS
    .map((type) => ({ type, days: Number(intervals?.[type]) }))
    .filter(({ days }) => days > 0);

  await db.transaction(async (client) => {
    await client.query(
      `UPDATE email_messages SET status = 'sent', sent_at = NOW(), message_id = $1, smtp_response = $2, error_message = NULL
       WHERE id = $3`, [sent.messageId, sent.response, messageId]
    );
    await client.query(
      "INSERT INTO email_send_log (message_id, to_email, to_domain, status) VALUES ($1, $2, $3, 'sent')",
      [messageId, message.to_email, sent.domain]
    );
    const { rows } = await client.query(
      `UPDATE email_campaigns SET total_emails_sent = total_emails_sent + 1,
         total_emails_planned = GREATEST(total_emails_planned, $2),
         status = CASE WHEN status IN ('replied', 'cancelled', 'bounced') THEN status ELSE 'sent' END
       WHERE id = $1 RETURNING lead_id, status`, [message.campaign_id, 1 + followUps.length]
    );
    // Cancelled or answered while this email was on its way out: it stays that way.
    if (rows[0].status !== 'sent') followUps.length = 0;
    await client.query(
      "UPDATE leads SET status = 'contacted' WHERE id = $1 AND status IN ('new', 'qualified', 'researched')", [rows[0].lead_id]
    );
    for (const { type, days } of followUps) {
      await client.query(
        `INSERT INTO follow_up_schedules (campaign_id, contact_id, email_type, scheduled_date)
         SELECT $1, $2, $3::varchar, NOW() + $4 * INTERVAL '1 day'
         WHERE NOT EXISTS (SELECT 1 FROM follow_up_schedules
           WHERE campaign_id = $1 AND email_type = $3::varchar AND status NOT IN ('cancelled', 'failed'))`,
        [message.campaign_id, message.contact_id, type, days]
      );
    }
    await client.query("UPDATE follow_up_schedules SET status = 'sent' WHERE message_id = $1", [messageId]);
  });
  await logActivity('email_sent', 'message', messageId, { to: message.to_email, type: message.email_type }, userId);
  return { success: true, messageId: sent.messageId, response: sent.response };
};

// ---------------------------------------------------------------- WhatsApp (OpenWA)

// One message per business, ever. A number that is not on WhatsApp is remembered, so it is not asked again.
// With no text of the owner's in Settings, the AI writes one for this business from its research.
// Any failure there gives '', and the standard text goes out instead.
const writeWhatsApp = async (lead) => {
  try {
    if (!(await ollama.canWrite())) return '';
    const { rows } = await db.query(
      "SELECT summary FROM research WHERE lead_id = $1 AND research_status = 'completed' ORDER BY created_at DESC LIMIT 1", [lead.id]
    );
    const company = await settings.get('company_info', {});
    return (await ollama.generateWhatsApp({
      companyName: lead.company_name, industry: lead.industry, about: rows[0]?.summary,
      serviceOffered: asList(company?.services).join(', '), ourCompany: company?.name,
    })) || '';
  } catch (err) {
    console.error(`WhatsApp text for ${lead.company_name}: ${err.message}`);
    return '';
  }
};

const sendWhatsApp = async (leadId, userId = null) => {
  const lead = await getRow('leads', leadId, 'Lead');
  if (lead.status === 'unsubscribed') throw fail(409, 'This business asked not to be contacted');
  if (lead.whatsapp_status === 'sent') throw fail(409, 'A WhatsApp message was already sent to this business');
  const number = openwa.numberOf(lead.phone);
  if (!number) throw fail(400, 'This lead has no phone number that can be used for WhatsApp');
  const mark = (status) => db.query('UPDATE leads SET whatsapp_status = $1, whatsapp_at = NOW() WHERE id = $2', [status, leadId]);

  const found = await openwa.check(number);
  if (!found.exists) {
    await mark('not_on_whatsapp');
    return { sent: false, reason: `+${number} is not on WhatsApp` };
  }
  const text = openwa.messageFor(lead, config.openwa.message ? '' : await writeWhatsApp(lead));
  await openwa.sendText(found.chatId, text);
  await mark('sent');
  await logActivity('whatsapp_sent', 'lead', leadId, { to: `+${number}`, text }, userId);
  return { sent: true, to: `+${number}`, text };
};

// Runs every ten minutes and sends at most one message, so a day's messages are spread out.
// Only businesses that already got the first email, in the sending hours, up to the daily number in Settings.
const processWhatsApp = () => runJob('whatsapp', async () => {
  if (!openwa.isSet()) return { processed: 0, skipped: 'OpenWA is not set up' };
  if (!config.openwa.auto) return { processed: 0, skipped: 'automatic WhatsApp is turned off' };
  const window = await settings.getSendWindow();
  if (!window.open) return { processed: 0, skipped: window.reason };
  const { rows: [{ today }] } = await db.query(
    "SELECT COUNT(*)::int AS today FROM leads WHERE whatsapp_status = 'sent' AND whatsapp_at > NOW() - INTERVAL '24 hours'"
  );
  if (today >= config.openwa.daily) return { processed: 0, skipped: `today's ${config.openwa.daily} WhatsApp messages are sent` };
  const session = await openwa.status();
  if (!session.ready) throw fail(502, `The WhatsApp session is not connected (${session.status}). Open the OpenWA dashboard and link the phone again`);

  const { rows } = await db.query(
    `SELECT id, company_name FROM leads
     WHERE status = 'contacted' AND phone IS NOT NULL AND whatsapp_status IS NULL
     ORDER BY updated_at LIMIT 5`
  );
  const result = { processed: 0, sent: 0, not_on_whatsapp: 0 };
  for (const lead of rows) {
    result.processed++;
    let outcome;
    try {
      outcome = await sendWhatsApp(lead.id);
    } catch (err) {
      // A number that cannot be used is skipped for good. Anything else stops the run and is reported.
      if (err.status !== 400) throw err;
      await db.query("UPDATE leads SET whatsapp_status = 'no_number', whatsapp_at = NOW() WHERE id = $1", [lead.id]);
      continue;
    }
    if (outcome.sent) { result.sent++; break; }
    result.not_on_whatsapp++;
  }
  return result;
});

const processSendQueue = () => runJob('send_queue', async () => {
  const window = await settings.getSendWindow();
  if (!window.open) return { processed: 0, skipped: window.reason };
  // A restart or crash in the middle of a delivery. Whether it went out is unknown, so a person decides.
  const stuck = await db.query(
    `UPDATE email_messages SET status = 'failed',
       error_message = 'Sending was interrupted. Check whether the email arrived before you send it again'
     WHERE status = 'sending' AND updated_at < NOW() - $1 * INTERVAL '1 minute' RETURNING id`, [STUCK_MINUTES]
  );
  if (stuck.rowCount > 0) {
    await notify('notifyError', 'smtp', `${stuck.rowCount} email(s) were interrupted while sending. See Campaigns.`,
      { message_ids: stuck.rows.map((r) => r.id) });
  }

  const { rows } = await db.query(
    `SELECT id, to_email FROM email_messages WHERE status IN ('approved', 'queued')
       AND (scheduled_at IS NULL OR scheduled_at <= NOW()) ORDER BY created_at LIMIT 500`
  );
  // By the end of round 2 of 3, at most two thirds of the day's emails are out.
  const { daily } = await settings.getSendLimits();
  const room = Math.ceil((daily * window.round) / window.rounds) - await smtp.sentToday();
  const result = { processed: 0, errors: [], round: `${window.round} of ${window.rounds}` };
  if (rows.length > 0 && room <= 0) return { ...result, skipped: daily > 0 && window.round < window.rounds ? 'this round is full, more go out in the next one' : 'daily limit reached' };
  // A domain at its hourly limit must not hold up mail to the others.
  const full = new Set();
  let tried = 0;
  for (const { id, to_email: to } of rows) {
    const domain = to.toLowerCase().split('@')[1];
    if (full.has(domain)) continue;
    if (tried++ >= SEND_BATCH || result.processed >= room) break;
    try {
      await sendMessage(id);
      result.processed++;
    } catch (err) {
      result.errors.push({ message_id: id, error: err.message });
      if (err.code === 'DOMAIN_LIMIT') {
        full.add(domain);
        tried--;
      // The mail server or daily limit blocks every other message too.
      } else if (RETRY_LATER.includes(err.code)) break;
    }
  }
  return result;
});

// ---------------------------------------------------------------- follow-ups

const processFollowUps = () => runJob('follow_ups', async () => {
  // Left over from a crash while drafting.
  await db.query("UPDATE follow_up_schedules SET status = 'scheduled' WHERE status = 'generating' AND updated_at < NOW() - INTERVAL '1 hour'");
  // One step at a time, and never two emails within two days, however late an approval came.
  const { rows } = await db.query(
    `SELECT fs.* FROM follow_up_schedules fs JOIN email_campaigns ec ON ec.id = fs.campaign_id
     WHERE fs.status = 'scheduled' AND fs.scheduled_date <= NOW() AND ec.status = 'sent'
       AND NOT EXISTS (SELECT 1 FROM follow_up_schedules earlier WHERE earlier.campaign_id = fs.campaign_id
         AND earlier.email_type < fs.email_type AND earlier.status IN ('scheduled', 'generating', 'ready'))
       AND NOT EXISTS (SELECT 1 FROM email_messages em WHERE em.campaign_id = fs.campaign_id
         AND em.sent_at > NOW() - INTERVAL '2 days')
     ORDER BY fs.scheduled_date LIMIT 10`
  );
  const result = { processed: 0, errors: [] };
  for (const followUp of rows) {
    const claimed = await db.query(
      "UPDATE follow_up_schedules SET status = 'generating' WHERE id = $1 AND status = 'scheduled'", [followUp.id]
    );
    if (claimed.rowCount === 0) continue;
    try {
      const message = await draftEmail({ campaignId: followUp.campaign_id, emailType: followUp.email_type });
      const ready = await db.query(
        "UPDATE follow_up_schedules SET status = 'ready', message_id = $1 WHERE id = $2 AND status = 'generating'",
        [message.id, followUp.id]
      );
      // A reply came in while the model was writing.
      if (ready.rowCount === 0) await db.query("UPDATE email_messages SET status = 'cancelled' WHERE id = $1", [message.id]);
      else result.processed++;
    } catch (err) {
      const status = err.status === 409 ? 'skipped' : 'scheduled';
      await db.query(
        "UPDATE follow_up_schedules SET status = $1, cancel_reason = $2 WHERE id = $3 AND status = 'generating'",
        [status, status === 'skipped' ? err.message.substring(0, 255) : null, followUp.id]
      );
      result.errors.push({ followup_id: followUp.id, error: err.message });
      if (err.status === 502) break;
    }
  }
  return result;
});

// ---------------------------------------------------------------- replies

const POSITIVE = ['positive', 'interested', 'meeting_request', 'pricing_request', 'more_info'];
// Opt-outs must work even when the AI is down or wrong. Only the start counts: a quoted footer may follow.
const OPT_OUT = /\b(unsubscribe|opt[ -]?out|remove (me|us)\b|take (me|us) off|stop (emailing|contacting|sending))/i;

const ingestReply = async (input) => {
  if (typeof input?.from_email !== 'string' || !input.from_email.trim()) throw fail(400, 'from_email required');
  // n8n and the API send whatever they were given.
  const reply = { ...input, from_email: input.from_email.trim() };
  for (const field of ['from_name', 'subject', 'body_text', 'imap_message_id', 'in_reply_to', 'references_header']) {
    if (reply[field] != null && typeof reply[field] !== 'string') reply[field] = String(reply[field]);
  }
  if (reply.imap_message_id) {
    const { rows } = await db.query('SELECT id FROM replies WHERE imap_message_id = $1', [reply.imap_message_id]);
    if (rows.length > 0) throw fail(409, 'Reply already exists');
  }
  const match = await imap.matchToCampaign(reply);
  const automatic = Boolean(reply.is_bounce || reply.is_auto_reply);
  const { rows } = await db.query(
    `INSERT INTO replies (campaign_id, message_id, contact_id, lead_id, from_email, from_name, subject, body_text,
       imap_message_id, in_reply_to, references_header, received_at, is_auto_reply, classification, sentiment,
       is_processed, processed_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$13,CASE WHEN $13 THEN NOW() END) RETURNING *`,
    [match?.campaign_id, match?.message_id, match?.contact_id, match?.lead_id, reply.from_email.toLowerCase(),
      reply.from_name, reply.subject?.substring(0, 1000), reply.body_text, reply.imap_message_id || null,
      reply.in_reply_to?.substring(0, 500), reply.references_header, reply.received_at || new Date(), automatic,
      reply.is_bounce ? 'bounce' : reply.is_auto_reply ? 'out_of_office' : null, automatic ? 'neutral' : null]
  ).catch((err) => {
    // Two deliveries of the same mail at once
    throw err.code === '23505' ? fail(409, 'Reply already exists') : err;
  });

  if (match && reply.is_hard_bounce) {
    await recordBounce(match.message_id, 'Returned by the recipient mail server');
  } else if (match && !automatic) {
    await cancelFollowUps(match.campaign_id, 'reply_received');
    await db.query("UPDATE email_campaigns SET status = 'replied' WHERE id = $1", [match.campaign_id]);
    await db.query('UPDATE email_messages SET replied_at = COALESCE(replied_at, NOW()) WHERE id = $1', [match.message_id]);
    await db.query(
      "UPDATE leads SET status = 'replied' WHERE id = $1 AND status NOT IN ('meeting_scheduled', 'converted', 'unsubscribed')",
      [match.lead_id]
    );
  }
  return { reply: rows[0], matched: Boolean(match) };
};

const unsubscribe = async (reply) => {
  const contact = reply.contact_id && (await db.query('SELECT * FROM contacts WHERE id = $1', [reply.contact_id])).rows[0];
  for (const email of new Set([reply.from_email, contact?.email].filter(Boolean))) {
    await suppress(email, 'unsubscribe', 'reply_detection');
  }
  if (!contact) return;
  await db.query("UPDATE contacts SET status = 'unsubscribed' WHERE id = $1", [contact.id]);
  await db.query("UPDATE leads SET status = 'unsubscribed' WHERE id = $1 AND status <> 'converted'", [contact.lead_id]);
  const { rows } = await db.query('SELECT id FROM email_campaigns WHERE contact_id = $1', [contact.id]);
  for (const { id } of rows) await cancelFollowUps(id, 'unsubscribed');
};

// An out-of-office note only the AI recognised: undo what ingestReply did for a real reply.
const resumeCampaign = async (reply) => {
  await db.query(
    `UPDATE follow_up_schedules SET status = 'scheduled', cancel_reason = NULL, message_id = NULL
     WHERE campaign_id = $1 AND status = 'cancelled' AND cancel_reason = 'reply_received'`, [reply.campaign_id]
  );
  await db.query("UPDATE email_campaigns SET status = 'sent' WHERE id = $1 AND status = 'replied'", [reply.campaign_id]);
  await db.query("UPDATE leads SET status = 'contacted' WHERE id = $1 AND status = 'replied'", [reply.lead_id]);
};

const applyClassification = async (replyId, result) => {
  const before = await getRow('replies', replyId, 'Reply');
  const { rows } = await db.query(
    `UPDATE replies SET classification = $1::text, sentiment = $2, has_meeting_intent = $3, ai_summary = COALESCE($4, ai_summary),
       ai_model_used = COALESCE($5, ai_model_used), is_auto_reply = ($1::text = 'out_of_office'), is_processed = true, processed_at = NOW()
     WHERE id = $6 RETURNING *`,
    [result.classification, result.sentiment, Boolean(result.has_meeting_intent), result.summary, result.ai_model_used, replyId]
  );
  const reply = rows[0];
  if (reply.classification === 'unsubscribe') await unsubscribe(reply);
  if (reply.classification === 'out_of_office' && reply.campaign_id && !before.is_auto_reply) {
    const others = await db.query(
      'SELECT 1 FROM replies WHERE campaign_id = $1 AND id <> $2 AND is_auto_reply = false', [reply.campaign_id, replyId]
    );
    if (others.rows.length === 0) await resumeCampaign(reply);
  }
  if (POSITIVE.includes(reply.classification) && !POSITIVE.includes(before.classification)) {
    const lead = reply.lead_id && (await db.query('SELECT company_name FROM leads WHERE id = $1', [reply.lead_id])).rows[0];
    await notify('notifyPositiveReply', reply, null, lead?.company_name);
  }
  return reply;
};

const detectMeeting = async (replyId) => {
  const reply = await getRow('replies', replyId, 'Reply');
  const existing = await db.query('SELECT * FROM meetings WHERE reply_id = $1', [replyId]);
  if (existing.rows.length > 0) return { meeting: existing.rows[0], created: false };

  const details = await ollama.detectMeeting(reply.body_text, reply.received_at);
  if (!details.has_meeting) return { meeting: null, created: false };

  const names = (await db.query(
    `SELECT c.full_name, l.company_name FROM replies r LEFT JOIN contacts c ON c.id = r.contact_id
     LEFT JOIN leads l ON l.id = r.lead_id WHERE r.id = $1`, [replyId]
  )).rows[0];
  // The model never confirms a meeting. A person does, in the dashboard.
  const { rows } = await db.query(
    `INSERT INTO meetings (reply_id, contact_id, lead_id, campaign_id, contact_name, contact_email, company_name,
       proposed_dates, time_zone, meeting_type, meeting_link, notes, status, detection_evidence)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
    [replyId, reply.contact_id, reply.lead_id, reply.campaign_id, names.full_name || reply.from_name, reply.from_email,
      names.company_name, JSON.stringify(details.proposed_dates), details.time_zone, details.meeting_type,
      details.meeting_link, details.notes, details.proposed_dates.length > 0 ? 'proposed' : 'detected',
      (reply.body_text || '').substring(0, 500)]
  );
  await notify('notifyMeetingRequest', rows[0]);
  return { meeting: rows[0], created: true };
};

const classifyReply = async (replyId) => {
  const reply = await getRow('replies', replyId, 'Reply');
  const optedOut = OPT_OUT.test((reply.body_text || '').substring(0, 200)) || /^\s*unsubscribe\s*$/i.test(reply.subject || '');
  const result = optedOut
    ? { classification: 'unsubscribe', sentiment: 'negative', has_meeting_intent: false, summary: 'Asked not to be contacted again' }
    : await ollama.classifyReply(reply.body_text, reply.subject);
  const updated = await applyClassification(replyId, result);
  let meeting = null;
  if (updated.has_meeting_intent) {
    try {
      meeting = (await detectMeeting(replyId)).meeting;
    } catch (err) {
      console.error('Meeting detection failed:', err.message);
    }
  }
  return { reply: updated, meeting };
};

const checkInbox = () => runJob('inbox', async () => {
  const result = { processed: 0, classified: 0, errors: [] };
  for (const reply of await imap.fetchNewReplies()) {
    try {
      await ingestReply(reply);
      result.processed++;
    } catch (err) {
      if (err.status !== 409) result.errors.push(err.message);
    }
  }
  // Includes earlier replies that could not be classified because the AI was down.
  const { rows } = await db.query('SELECT id FROM replies WHERE is_processed = false ORDER BY received_at LIMIT 20');
  for (const { id } of rows) {
    try {
      await classifyReply(id);
      result.classified++;
    } catch (err) {
      result.errors.push(err.message);
    }
  }
  return result;
});

// ---------------------------------------------------------------- meetings

const MEETING_FIELDS = ['confirmed_date', 'time_zone', 'meeting_type', 'meeting_link', 'location', 'notes', 'status', 'calendar_event_id'];

const updateMeeting = async (meetingId, input) => {
  const before = await getRow('meetings', meetingId, 'Meeting');
  const changes = Object.fromEntries(MEETING_FIELDS.filter((f) => input[f] !== undefined).map((f) => [f, input[f] || null]));
  if (Object.keys(changes).length === 0) throw fail(400, 'No fields to update');
  if (changes.meeting_link && !/^https?:\/\//i.test(changes.meeting_link)) throw fail(400, 'meeting_link must be an http(s) URL');
  const confirming = changes.status === 'confirmed' && before.status !== 'confirmed';
  if (confirming && !(changes.confirmed_date || before.confirmed_date)) {
    throw fail(400, 'A date is required to confirm a meeting');
  }

  const keys = Object.keys(changes);
  const { rows } = await db.query(
    `UPDATE meetings SET ${keys.map((k, i) => `${k} = $${i + 1}`).join(', ')} WHERE id = $${keys.length + 1} RETURNING *`,
    [...Object.values(changes), meetingId]
  );
  const meeting = rows[0];
  if (confirming) {
    await db.query("UPDATE leads SET status = 'meeting_scheduled' WHERE id = $1 AND status <> 'converted'", [meeting.lead_id]);
    await notify('notifyMeetingConfirmed', meeting);
  } else if (meeting.status === 'cancelled' && before.status !== 'cancelled') {
    await notify('notifyMeetingCancelled', meeting);
  }
  return meeting;
};

// ---------------------------------------------------------------- automation

// Takes one lead as far as a drafted email. `force` is a person asking, so a low score does not stop it.
const advanceLead = async (leadId, { force = false } = {}) => {
  const steps = [];
  const stop = async (reason) => {
    await logActivity('pipeline_run', 'lead', leadId, { steps, stopped: reason });
    return { steps, stopped: reason };
  };
  try {
    let lead = await getRow('leads', leadId, 'Lead');
    if (['disqualified', 'unsubscribed'].includes(lead.status) && !(force && lead.status === 'disqualified')) {
      return await stop(`lead is ${lead.status}`);
    }
    if (lead.status === 'new') {
      const { verdict } = await qualifyLead(leadId);
      steps.push('qualified');
      if (verdict !== 'qualified' && !force) return await stop(`score too low (${verdict})`);
    }
    if (!lead.website) return await stop('lead has no website');

    const count = async (sql) => (await db.query(`SELECT COUNT(*)::int AS n FROM ${sql}`, [leadId])).rows[0].n;
    if (await count("research WHERE lead_id = $1 AND research_status = 'completed'") === 0) {
      await researchLead(leadId);
      steps.push('researched');
    }
    if (await count('contacts WHERE lead_id = $1') === 0) {
      await discoverContacts(leadId);
      steps.push('contacts searched');
    }
    if ((await verifyLeadContacts(leadId)).processed > 0) steps.push('contacts verified');
    if (await count("email_campaigns WHERE lead_id = $1 AND status <> 'cancelled'") > 0) return await stop('lead already has a campaign');

    // A named person beats a shared mailbox.
    const { rows } = await db.query(
      `SELECT c.id FROM contacts c LEFT JOIN LATERAL (
         SELECT is_role_based FROM email_verifications v WHERE v.contact_id = c.id ORDER BY created_at DESC LIMIT 1) v ON true
       WHERE c.lead_id = $1 AND c.status = 'verified'
       ORDER BY c.is_primary DESC, COALESCE(v.is_role_based, false), (c.full_name IS NULL), c.created_at LIMIT 1`, [leadId]
    );
    if (rows.length === 0) return await stop('no verified email address found');
    const message = await draftEmail({ contactId: rows[0].id });
    steps.push('email drafted');
    return { ...await stop(null), message };
  } catch (err) {
    await stop(err.message);
    throw err;
  }
};

// n8n waits 15 minutes for an answer, and one lead can take several on a slow server. The rest follow in the next run.
const PIPELINE_TIME = 8 * 60 * 1000;

const runPipeline = ({ limit = 5, time = PIPELINE_TIME } = {}) => runJob('lead_pipeline', async () => {
  if (!await ollama.canWrite()) throw fail(503, 'Ollama is not reachable');
  // Leads that got stuck are retried once a day.
  const { rows } = await db.query(
    `SELECT l.id, l.company_name FROM leads l
     WHERE l.status IN ('new', 'qualified', 'researched')
       AND NOT EXISTS (SELECT 1 FROM email_campaigns ec WHERE ec.lead_id = l.id)
       AND NOT EXISTS (SELECT 1 FROM activity_logs a WHERE a.entity_type = 'lead' AND a.entity_id = l.id
         AND a.action = 'pipeline_run' AND a.created_at > NOW() - INTERVAL '1 day')
     ORDER BY l.qualification_score DESC, l.created_at LIMIT $1`, [Math.min(parseInt(limit, 10) || 5, 25)]
  );
  const result = { processed: 0, drafted: 0, errors: [] };
  const started = Date.now();
  for (const lead of rows) {
    if (result.processed > 0 && Date.now() - started >= time) break;
    try {
      const { message } = await advanceLead(lead.id);
      if (message) result.drafted++;
    } catch (err) {
      result.errors.push({ lead: lead.company_name, error: err.message });
    }
    result.processed++;
  }
  return result;
});

// With "choose by itself" on, a run searches this many places, the next run the next ones.
const AREAS_PER_RUN = 5;
const MAX_AREAS = 40;
const MAX_BUSINESSES = 20;

// Adds places and kinds of business to the search lists, like the ones that brought the most reachable
// and interested businesses. A target list that is in use gets them too, or the new leads would not qualify.
const widenSearch = async (cfg, areas, businesses) => {
  const places = Math.min(2, MAX_AREAS - areas.length);
  const kinds = Math.min(1, MAX_BUSINESSES - businesses.length);
  if (places <= 0 && kinds <= 0) return null;
  const { rows: stats } = await db.query(
    `SELECT l.location_city AS place, l.industry, COUNT(DISTINCT l.id)::int AS leads,
            COUNT(DISTINCT l.id) FILTER (WHERE c.status = 'verified')::int AS reachable,
            COUNT(DISTINCT r.id) FILTER (WHERE r.classification IN
              ('positive', 'interested', 'more_info', 'pricing_request', 'meeting_request'))::int AS interested
     FROM leads l LEFT JOIN contacts c ON c.lead_id = l.id LEFT JOIN replies r ON r.lead_id = l.id
     WHERE l.source = 'ai_search' GROUP BY 1, 2 ORDER BY interested DESC, reachable DESC, leads DESC LIMIT 30`
  );
  const found = await aiDiscovery.suggest({ areas, businesses, stats, places: Math.max(places, 0), kinds: Math.max(kinds, 0) });
  const added = { areas: found.areas.slice(0, Math.max(places, 0)), businesses: found.businesses.slice(0, Math.max(kinds, 0)) };
  if (added.areas.length + added.businesses.length === 0) return null;

  const update = (key, value) => db.query('UPDATE settings SET value = $2, updated_at = NOW() WHERE key = $1', [key, JSON.stringify(value)]);
  await update('lead_discovery_config', { ...cfg, areas: [...areas, ...added.areas], businesses: [...businesses, ...added.businesses] });
  const extend = async (key, items) => {
    const list = asList(await settings.get(key, []));
    const have = list.map((item) => String(item).toLowerCase());
    const more = items.filter((item) => item && !have.includes(item.toLowerCase()));
    if (list.length > 0 && more.length > 0) await update(key, [...list, ...more]);
  };
  // "Tampa, Florida" is stored on a lead as the city "Tampa".
  await extend('target_locations', added.areas.map((area) => area.split(',')[0].trim()));
  // "Beauty: salons, gyms" finds leads whose industry is "salon" or "gym".
  await extend('target_industries', added.businesses.flatMap((line) => line.split(/[:,]/)).map((item) => item.trim().replace(/s$/i, '')));
  await logActivity('search_widened', 'settings', null, added);
  return added;
};

const discoverLeads = () => runJob('lead_discovery', async () => {
  const cfg = await settings.get('lead_discovery_config', {});
  const areas = asList(cfg?.areas);
  const categories = asList(cfg?.categories);
  const businesses = asList(cfg?.businesses);
  const useAi = ['ai', 'both'].includes(cfg?.source);
  const useMap = cfg?.source !== 'ai';
  if (cfg?.enabled !== true) return { processed: 0, skipped: 'discovery is turned off in Settings' };
  if (areas.length === 0) return { processed: 0, skipped: 'no locations set' };
  if ((!useAi || businesses.length === 0) && (!useMap || categories.length === 0)) {
    return { processed: 0, skipped: 'no business types set' };
  }

  const total = { created: 0, duplicates: 0, emails: 0, errors: [] };
  const failures = [];
  let searches = 0;
  const importFrom = async (find, onCreated) => {
    searches++;
    try {
      const found = await find();
      const { leads, ...result } = await createLeads(found);
      total.created += result.created;
      total.duplicates += result.duplicates;
      total.errors.push(...result.errors);
      for (const lead of leads) {
        await onCreated?.(lead, found);
        await notify('notifyNewLead', lead);
      }
    } catch (err) {
      failures.push(err);
      total.errors.push({ error: err.message });
    }
  };

  // Asked for many kinds of business at once, an AI returns only a few of them. So each place gets one line
  // of the list per run, and the next line in the next run, until every place has had every line.
  const { rows: [{ runs }] } = await db.query("SELECT COUNT(*)::int AS runs FROM workflow_executions WHERE workflow_name = 'lead_discovery'");

  // Choosing by itself makes the list of places grow, so a run takes a few of them and the next run the next ones.
  const auto = cfg?.auto === true && useAi && businesses.length > 0;
  const turn = auto && areas.length > AREAS_PER_RUN
    ? Array.from({ length: AREAS_PER_RUN }, (_, i) => areas[(runs * AREAS_PER_RUN + i) % areas.length])
    : areas;

  // One place failing must not lose the others.
  for (const [index, area] of turn.entries()) {
    if (useMap && categories.length > 0) {
      await importFrom(() => discovery.discover({ areas: [area], categories, limit: cfg.limit }));
    }
    if (useAi && businesses.length > 0) {
      const { rows } = await db.query(
        'SELECT website FROM leads WHERE website IS NOT NULL AND LOWER(location_city) = LOWER($1) ORDER BY created_at DESC LIMIT 100', [area]
      );
      await importFrom(
        () => aiDiscovery.search({ area, businesses: [businesses[(runs + index) % businesses.length]], limit: cfg.limit, known: rows.map((r) => r.website) }),
        async (lead, found) => {
          const contact = await aiDiscovery.confirmEmail(found.find((f) => f.company_name === lead.company_name) || {});
          if (!contact || await smtp.checkSuppression(contact.email)) return;
          const { rowCount } = await db.query(
            `INSERT INTO contacts (lead_id, full_name, email, source, source_url)
             VALUES ($1, $2, $3, 'ai_search', $4) ON CONFLICT DO NOTHING`,
            [lead.id, contact.name, contact.email, contact.source_url]
          );
          total.emails += rowCount;
        }
      );
    }
  }
  if (failures.length > 0 && failures.length === searches) throw failures[0];

  // Fewer new businesses than emails that may go out in a day: the lists are running dry or are too short.
  let added = null;
  if (auto && total.created < (await settings.getSendLimits()).daily) {
    added = await widenSearch(cfg, areas, businesses).catch((err) => {
      total.errors.push({ error: `New places to search: ${err.message}` });
      return null;
    });
  }
  return { processed: total.created, ...total, ...(added && { added }) };
});

const sendDailyReport = () => runJob('daily_report', async () => {
  const { rows } = await db.query(`SELECT
    (SELECT COUNT(*) FROM leads WHERE created_at >= NOW() - INTERVAL '1 day')::int AS new_leads,
    (SELECT COUNT(*) FROM email_messages WHERE sent_at >= NOW() - INTERVAL '1 day')::int AS emails_sent,
    (SELECT COUNT(*) FROM replies WHERE received_at >= NOW() - INTERVAL '1 day' AND NOT is_auto_reply)::int AS replies,
    (SELECT COUNT(*) FROM replies WHERE received_at >= NOW() - INTERVAL '1 day' AND sentiment = 'positive')::int AS positive_replies,
    (SELECT COUNT(*) FROM meetings WHERE created_at >= NOW() - INTERVAL '1 day')::int AS meetings,
    (SELECT COUNT(*) FROM email_messages WHERE status = 'pending_approval')::int AS awaiting_approval,
    (SELECT COUNT(*) FROM follow_up_schedules WHERE status = 'scheduled')::int AS pending_followups,
    (SELECT COUNT(*) FROM leads)::int AS total_leads`);
  await notify('notifyDailyReport', rows[0]);
  return { processed: 1, stats: rows[0] };
});

const reportWorkflowFailure = async (payload) => {
  const name = String(payload.workflow_name || 'unknown').substring(0, 255);
  const error = String(payload.error_message || payload.error || 'Unknown error');
  await db.query(
    "INSERT INTO workflow_executions (workflow_name, status, error_message, completed_at) VALUES ($1, 'failed', $2, NOW())", [name, error]
  );
  await notify('notifyError', 'workflow', error, { workflow_name: name, execution_url: payload.execution_url });
};

module.exports = {
  scoreLead, qualifyLead, saveResearch, researchLead, discoverContacts, verifyContact, verifyLeadContacts,
  getAutomatic, setAutomatic, draftEmail, approveMessage, approveCampaign, rejectMessage, cancelFollowUps, sendMessage, processSendQueue, processFollowUps,
  ingestReply, applyClassification, classifyReply, detectMeeting, checkInbox, updateMeeting,
  advanceLead, runPipeline, discoverLeads, sendDailyReport, reportWorkflowFailure, logActivity,
  sendWhatsApp, processWhatsApp,
};
