const express = require('express');
const db = require('../config/database');
const { authenticate } = require('../middleware/auth');
const validator = require('validator');
const pipeline = require('../services/pipeline');

const router = express.Router();

// GET /api/campaigns
router.get('/', authenticate, async (req, res, next) => {
  try {
    const { page = 1, limit = 25, status, lead_id, contact_id } = req.query;
    const offset = (Math.max(1, parseInt(page)) - 1) * Math.min(100, parseInt(limit));
    const pageLimit = Math.min(100, parseInt(limit));

    let where = [];
    let params = [];
    let idx = 1;

    if (status) { where.push(`ec.status = $${idx++}`); params.push(status); }
    if (lead_id) { where.push(`ec.lead_id = $${idx++}`); params.push(lead_id); }
    if (contact_id) { where.push(`ec.contact_id = $${idx++}`); params.push(contact_id); }

    const whereClause = where.length > 0 ? 'WHERE ' + where.join(' AND ') : '';

    const [countResult, dataResult] = await Promise.all([
      db.query(`SELECT COUNT(*) FROM email_campaigns ec ${whereClause}`, params),
      db.query(
        `SELECT ec.*, c.email AS contact_email, c.full_name AS contact_name,
                l.company_name
         FROM email_campaigns ec
         LEFT JOIN contacts c ON ec.contact_id = c.id
         LEFT JOIN leads l ON ec.lead_id = l.id
         ${whereClause} ORDER BY ec.created_at DESC
         LIMIT $${idx++} OFFSET $${idx++}`,
        [...params, pageLimit, offset]
      ),
    ]);

    res.json({
      campaigns: dataResult.rows,
      pagination: {
        page: parseInt(page), limit: pageLimit,
        total: parseInt(countResult.rows[0].count),
        totalPages: Math.ceil(parseInt(countResult.rows[0].count) / pageLimit),
      },
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/campaigns/:id
router.get('/:id', authenticate, async (req, res, next) => {
  try {
    if (!validator.isUUID(req.params.id)) {
      return res.status(400).json({ error: 'Invalid campaign ID' });
    }

    const campaign = await db.query(
      `SELECT ec.*, c.email AS contact_email, c.full_name AS contact_name,
              l.company_name, l.website
       FROM email_campaigns ec
       LEFT JOIN contacts c ON ec.contact_id = c.id
       LEFT JOIN leads l ON ec.lead_id = l.id
       WHERE ec.id = $1`, [req.params.id]
    );

    if (campaign.rows.length === 0) {
      return res.status(404).json({ error: 'Campaign not found' });
    }

    const [messages, followups, replies] = await Promise.all([
      db.query('SELECT * FROM email_messages WHERE campaign_id = $1 ORDER BY created_at', [req.params.id]),
      db.query('SELECT * FROM follow_up_schedules WHERE campaign_id = $1 ORDER BY scheduled_date', [req.params.id]),
      db.query('SELECT * FROM replies WHERE campaign_id = $1 ORDER BY received_at', [req.params.id]),
    ]);

    res.json({
      campaign: campaign.rows[0],
      messages: messages.rows,
      followups: followups.rows,
      replies: replies.rows,
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/campaigns - Create campaign
router.post('/', authenticate, async (req, res, next) => {
  try {
    const { contact_id, lead_id, campaign_name, service_template, personalization_data } = req.body;

    if (!contact_id || !lead_id) {
      return res.status(400).json({ error: 'contact_id and lead_id are required' });
    }

    // Check contact is not suppressed
    const contact = await db.query('SELECT email, status FROM contacts WHERE id = $1', [contact_id]);
    if (contact.rows.length === 0) {
      return res.status(404).json({ error: 'Contact not found' });
    }
    if (['unsubscribed', 'suppressed', 'invalid', 'bounced'].includes(contact.rows[0].status)) {
      return res.status(400).json({ error: `Cannot create campaign for contact with status: ${contact.rows[0].status}` });
    }

    const suppressed = await db.query('SELECT id FROM email_suppressions WHERE email = $1', [contact.rows[0].email]);
    if (suppressed.rows.length > 0) {
      return res.status(400).json({ error: 'Contact email is on suppression list' });
    }

    const result = await db.query(
      `INSERT INTO email_campaigns (contact_id, lead_id, campaign_name, service_template, personalization_data, status)
       VALUES ($1,$2,$3,$4,$5,'draft') RETURNING *`,
      [contact_id, lead_id, campaign_name, service_template, personalization_data || {}]
    );

    res.status(201).json({ campaign: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

// PUT /api/campaigns/:id/approve - Approve a campaign
router.put('/:id/approve', authenticate, async (req, res, next) => {
  try {
    if (!validator.isUUID(req.params.id)) {
      return res.status(400).json({ error: 'Invalid campaign ID' });
    }

    const drafted = await db.query(
      "SELECT 1 FROM email_messages WHERE campaign_id = $1 AND status IN ('draft', 'pending_approval')", [req.params.id]
    );
    if (drafted.rows.length === 0) {
      return res.status(400).json({ error: 'Campaign has no email to approve' });
    }

    const result = await db.query(
      `UPDATE email_campaigns SET status = 'approved', approved_by = $1, approved_at = NOW()
       WHERE id = $2 AND status IN ('draft', 'pending_approval') RETURNING *`,
      [req.user.id, req.params.id]
    );

    if (result.rows.length === 0) {
      return res.status(400).json({ error: 'Campaign not found or not in approvable state' });
    }

    // Also approve pending messages
    await db.query(
      `UPDATE email_messages SET status = 'approved'
       WHERE campaign_id = $1 AND status IN ('draft', 'pending_approval')`,
      [req.params.id]
    );

    res.json({ campaign: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

// PUT /api/campaigns/:id/cancel
router.put('/:id/cancel', authenticate, async (req, res, next) => {
  try {
    if (!validator.isUUID(req.params.id)) {
      return res.status(400).json({ error: 'Invalid campaign ID' });
    }

    const result = await db.query(
      `UPDATE email_campaigns SET status = 'cancelled'
       WHERE id = $1 AND status NOT IN ('replied', 'bounced', 'cancelled') RETURNING *`,
      [req.params.id]
    );

    if (result.rows.length === 0) {
      return res.status(400).json({ error: 'Campaign not found or cannot be cancelled' });
    }

    await pipeline.cancelFollowUps(req.params.id, 'campaign_cancelled');

    res.json({ campaign: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

// GET /api/campaigns/queue/approval - Emails awaiting approval (first emails and follow-ups),
// plus campaigns that have no email yet
router.get('/queue/approval', authenticate, async (_req, res, next) => {
  try {
    const result = await db.query(
      `SELECT ec.*, c.email AS contact_email, c.full_name AS contact_name, l.company_name,
              em.id AS message_id, em.email_type, em.subject, em.body, em.created_at AS drafted_at
       FROM email_campaigns ec
       LEFT JOIN contacts c ON ec.contact_id = c.id
       LEFT JOIN leads l ON ec.lead_id = l.id
       LEFT JOIN email_messages em ON em.campaign_id = ec.id AND em.status IN ('draft', 'pending_approval')
       WHERE em.id IS NOT NULL
          OR (ec.status = 'draft' AND NOT EXISTS (SELECT 1 FROM email_messages m WHERE m.campaign_id = ec.id))
       ORDER BY COALESCE(em.created_at, ec.created_at) DESC`
    );

    res.json({ campaigns: result.rows });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
