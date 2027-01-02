// Pipeline actions started from the dashboard.
const express = require('express');
const validator = require('validator');
const db = require('../config/database');
const config = require('../config/env');
const { authenticate, requireRole } = require('../middleware/auth');
const pipeline = require('../services/pipeline');

const router = express.Router();
router.use(authenticate);
router.param('id', (_req, res, next, id) => (
  validator.isUUID(id) ? next() : res.status(400).json({ error: 'Invalid ID' })
));

const post = (path, handler) => router.post(path, async (req, res, next) => {
  try {
    res.json(await handler(req));
  } catch (err) {
    next(err);
  }
});

post('/leads/:id/run', (req) => pipeline.advanceLead(req.params.id, { force: true }));
post('/leads/:id/qualify', (req) => pipeline.qualifyLead(req.params.id));
post('/leads/:id/research', async (req) => ({ research: await pipeline.researchLead(req.params.id) }));
post('/leads/:id/contacts', (req) => pipeline.discoverContacts(req.params.id));
post('/leads/:id/whatsapp', (req) => pipeline.sendWhatsApp(req.params.id, req.user.id));
post('/contacts/:id/verify', (req) => pipeline.verifyContact(req.params.id));
post('/contacts/:id/draft', async (req) => ({
  message: await pipeline.draftEmail({ contactId: req.params.id, service: req.body?.service }),
}));
post('/campaigns/:id/draft', async (req) => ({ message: await pipeline.draftEmail({ campaignId: req.params.id }) }));
post('/messages/:id/approve', async (req) => ({ message: await pipeline.approveMessage(req.params.id, req.user.id) }));
post('/messages/:id/reject', async (req) => ({ message: await pipeline.rejectMessage(req.params.id, req.user.id) }));
post('/messages/:id/send', (req) => pipeline.sendMessage(req.params.id, req.user.id));
post('/replies/:id/classify', (req) => pipeline.classifyReply(req.params.id));

router.get('/automatic', async (_req, res, next) => {
  try {
    res.json(await pipeline.getAutomatic());
  } catch (err) {
    next(err);
  }
});
router.put('/automatic', requireRole('admin'), async (req, res, next) => {
  if (typeof req.body?.enabled !== 'boolean') return res.status(400).json({ error: 'enabled must be true or false' });
  try {
    res.json(await pipeline.setAutomatic(req.body.enabled, req.user.id));
  } catch (err) {
    next(err);
  }
});

const JOBS = {
  discovery: pipeline.discoverLeads,
  leads: pipeline.runPipeline,
  'send-queue': pipeline.processSendQueue,
  followups: pipeline.processFollowUps,
  inbox: pipeline.checkInbox,
  report: pipeline.sendDailyReport,
  whatsapp: pipeline.processWhatsApp,
};
router.post('/jobs/:job', async (req, res, next) => {
  if (!Object.hasOwn(JOBS, req.params.job)) return res.status(404).json({ error: 'Unknown job' });
  try {
    res.json(await JOBS[req.params.job]());
  } catch (err) {
    next(err);
  }
});

// Last run of each job, plus recent failures reported by n8n.
router.get('/status', async (_req, res, next) => {
  try {
    const [latest, failures] = await Promise.all([
      db.query('SELECT DISTINCT ON (workflow_name) * FROM workflow_executions ORDER BY workflow_name, started_at DESC'),
      db.query("SELECT * FROM workflow_executions WHERE status = 'failed' ORDER BY started_at DESC LIMIT 10"),
    ]);
    res.json({ latest: latest.rows, failures: failures.rows, n8nUrl: config.n8n.baseUrl, scheduler: config.scheduler.enabled });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
