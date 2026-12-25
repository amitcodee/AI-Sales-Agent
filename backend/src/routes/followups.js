const express = require('express');
const db = require('../config/database');
const { authenticate } = require('../middleware/auth');
const validator = require('validator');

const router = express.Router();

// GET /api/followups
router.get('/', authenticate, async (req, res, next) => {
  try {
    const { page = 1, limit = 25, status, campaign_id } = req.query;
    const offset = (Math.max(1, parseInt(page)) - 1) * Math.max(1, Math.min(100, parseInt(limit)));
    const pageLimit = Math.max(1, Math.min(100, parseInt(limit)));

    let where = [];
    let params = [];
    let idx = 1;

    if (status) { where.push(`fs.status = $${idx++}`); params.push(status); }
    if (campaign_id) { where.push(`fs.campaign_id = $${idx++}`); params.push(campaign_id); }

    const whereClause = where.length > 0 ? 'WHERE ' + where.join(' AND ') : '';

    const result = await db.query(
      `SELECT fs.*, c.email AS contact_email, c.full_name AS contact_name, l.company_name
       FROM follow_up_schedules fs
       LEFT JOIN contacts c ON fs.contact_id = c.id
       LEFT JOIN email_campaigns ec ON fs.campaign_id = ec.id
       LEFT JOIN leads l ON ec.lead_id = l.id
       ${whereClause} ORDER BY fs.scheduled_date ASC
       LIMIT $${idx++} OFFSET $${idx++}`,
      [...params, pageLimit, offset]
    );

    res.json({ followups: result.rows });
  } catch (err) {
    next(err);
  }
});

// POST /api/followups - Schedule a follow-up
router.post('/', authenticate, async (req, res, next) => {
  try {
    const { campaign_id, contact_id, email_type, scheduled_date } = req.body;

    if (!campaign_id || !contact_id || !email_type || !scheduled_date) {
      return res.status(400).json({ error: 'campaign_id, contact_id, email_type, scheduled_date required' });
    }

    // Check campaign isn't cancelled/replied
    const campaign = await db.query('SELECT status FROM email_campaigns WHERE id = $1', [campaign_id]);
    if (campaign.rows.length === 0) {
      return res.status(404).json({ error: 'Campaign not found' });
    }
    if (['cancelled', 'replied', 'bounced'].includes(campaign.rows[0].status)) {
      return res.status(400).json({ error: `Cannot schedule follow-up for campaign with status: ${campaign.rows[0].status}` });
    }

    // Check no duplicate
    const existing = await db.query(
      'SELECT id FROM follow_up_schedules WHERE campaign_id = $1 AND email_type = $2 AND status NOT IN ($3, $4)',
      [campaign_id, email_type, 'cancelled', 'failed']
    );
    if (existing.rows.length > 0) {
      return res.status(409).json({ error: 'Follow-up already scheduled for this type' });
    }

    // Check contact not suppressed
    const contact = await db.query('SELECT email, status FROM contacts WHERE id = $1', [contact_id]);
    if (['unsubscribed', 'suppressed', 'bounced'].includes(contact.rows[0]?.status)) {
      return res.status(400).json({ error: 'Contact is suppressed or unsubscribed' });
    }

    const result = await db.query(
      `INSERT INTO follow_up_schedules (campaign_id, contact_id, email_type, scheduled_date, status)
       VALUES ($1, $2, $3, $4, 'scheduled') RETURNING *`,
      [campaign_id, contact_id, email_type, scheduled_date]
    );

    res.status(201).json({ followup: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

// PUT /api/followups/:id/cancel
router.put('/:id/cancel', authenticate, async (req, res, next) => {
  try {
    if (!validator.isUUID(req.params.id)) {
      return res.status(400).json({ error: 'Invalid follow-up ID' });
    }

    const result = await db.query(
      `UPDATE follow_up_schedules SET status = 'cancelled', cancel_reason = $1
       WHERE id = $2 AND status = 'scheduled' RETURNING *`,
      [req.body.reason || 'manual_cancel', req.params.id]
    );

    if (result.rows.length === 0) {
      return res.status(400).json({ error: 'Follow-up not found or not cancellable' });
    }

    res.json({ followup: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

// GET /api/followups/due - Get follow-ups that are due now
router.get('/queue/due', authenticate, async (req, res, next) => {
  try {
    const result = await db.query(
      `SELECT fs.*, c.email AS contact_email, c.full_name AS contact_name, l.company_name
       FROM follow_up_schedules fs
       LEFT JOIN contacts c ON fs.contact_id = c.id
       LEFT JOIN email_campaigns ec ON fs.campaign_id = ec.id
       LEFT JOIN leads l ON ec.lead_id = l.id
       WHERE fs.status = 'scheduled' AND fs.scheduled_date <= NOW()
       ORDER BY fs.scheduled_date ASC LIMIT 50`
    );

    res.json({ followups: result.rows });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
