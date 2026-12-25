// Called by the n8n workflows in n8n/workflows. Each route is a thin wrapper around a pipeline step.
const express = require('express');
const { authenticateWebhook } = require('../middleware/auth');
const pipeline = require('../services/pipeline');
const notifications = require('../services/notification');
const { createLeads } = require('../services/leads');
const emailVerifier = require('../services/email-verifier');

const router = express.Router();
router.use(authenticateWebhook);

const post = (path, required, handler) => router.post(path, async (req, res, next) => {
  try {
    const body = req.body || {};
    const missing = required.filter((field) => !body[field]);
    if (missing.length > 0) return res.status(400).json({ error: `${missing.join(', ')} required` });
    res.json(await handler(body));
  } catch (err) {
    next(err);
  }
});

// Scheduled jobs
post('/discover', [], () => pipeline.discoverLeads());
post('/run-pipeline', [], (body) => pipeline.runPipeline({ limit: body.limit }));
post('/send-queue', [], () => pipeline.processSendQueue());
post('/process-followups', [], () => pipeline.processFollowUps());
post('/check-inbox', [], () => pipeline.checkInbox());
post('/daily-report', [], () => pipeline.sendDailyReport());

// Single steps
post('/leads', [], async (body) => {
  const { leads, ...result } = await createLeads(Array.isArray(body) ? body : [body], 'n8n_discovery');
  return { ...result, ids: leads.map((lead) => lead.id) };
});
post('/qualify', ['lead_id'], (body) => pipeline.qualifyLead(body.lead_id));
post('/research', ['lead_id'], async ({ lead_id, ...data }) => ({ research: await pipeline.saveResearch(lead_id, data) }));
post('/research-lead', ['lead_id'], async (body) => ({ research: await pipeline.researchLead(body.lead_id) }));
post('/discover-contacts', ['lead_id'], (body) => pipeline.discoverContacts(body.lead_id));
post('/verify-contacts', ['lead_id'], (body) => pipeline.verifyLeadContacts(body.lead_id));
post('/verify-email', [], async (body) => {
  if (body.contact_id) return pipeline.verifyContact(body.contact_id);
  if (!body.email) throw Object.assign(new Error('email or contact_id required'), { status: 400 });
  return { verification: await emailVerifier.verify(String(body.email)) };
});
post('/generate-email', [], async (body) => ({
  message: await pipeline.draftEmail({
    contactId: body.contact_id, campaignId: body.campaign_id, emailType: body.email_type, service: body.service,
  }),
}));
post('/approve-email', ['message_id'], async (body) => ({ message: await pipeline.approveMessage(body.message_id) }));
post('/send-email', ['message_id'], (body) => pipeline.sendMessage(body.message_id));
post('/reply', ['from_email'], (body) => pipeline.ingestReply(body));
post('/classify-reply', ['reply_id'], (body) => pipeline.classifyReply(body.reply_id));
post('/detect-meeting', ['reply_id'], (body) => pipeline.detectMeeting(body.reply_id));
post('/meeting-status', ['meeting_id'], async ({ meeting_id, ...changes }) => ({
  meeting: await pipeline.updateMeeting(meeting_id, changes),
}));
post('/notify-admin', ['type'], async ({ type, title, body, payload = {} }) => {
  if (typeof type !== 'string') throw Object.assign(new Error('type must be text'), { status: 400 });
  const text = (value, fallback) => (typeof value === 'string' && value ? value : fallback);
  if (type === 'workflow_failure') await pipeline.reportWorkflowFailure(payload || {});
  else await notifications.send(type, text(title, type.replace(/_/g, ' ')), text(body, JSON.stringify(payload, null, 2)), payload);
  return { success: true };
});

module.exports = router;
