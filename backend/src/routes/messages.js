const express = require('express');
const db = require('../config/database');
const { authenticate } = require('../middleware/auth');
const validator = require('validator');

const router = express.Router();

// GET /api/messages
router.get('/', authenticate, async (req, res, next) => {
  try {
    const { page = 1, limit = 25, campaign_id, status, email_type } = req.query;
    const offset = (Math.max(1, parseInt(page)) - 1) * Math.max(1, Math.min(100, parseInt(limit)));
    const pageLimit = Math.max(1, Math.min(100, parseInt(limit)));

    let where = [];
    let params = [];
    let idx = 1;

    if (campaign_id) { where.push(`em.campaign_id = $${idx++}`); params.push(campaign_id); }
    if (status) { where.push(`em.status = $${idx++}`); params.push(status); }
    if (email_type) { where.push(`em.email_type = $${idx++}`); params.push(email_type); }

    const whereClause = where.length > 0 ? 'WHERE ' + where.join(' AND ') : '';

    const result = await db.query(
      `SELECT em.*, c.full_name AS contact_name, l.company_name
       FROM email_messages em
       LEFT JOIN contacts c ON em.contact_id = c.id
       LEFT JOIN email_campaigns ec ON em.campaign_id = ec.id
       LEFT JOIN leads l ON ec.lead_id = l.id
       ${whereClause} ORDER BY em.created_at DESC
       LIMIT $${idx++} OFFSET $${idx++}`,
      [...params, pageLimit, offset]
    );

    res.json({ messages: result.rows });
  } catch (err) {
    next(err);
  }
});

// GET /api/messages/:id
router.get('/:id', authenticate, async (req, res, next) => {
  try {
    if (!validator.isUUID(req.params.id)) {
      return res.status(400).json({ error: 'Invalid message ID' });
    }

    const result = await db.query(
      `SELECT em.*, c.full_name AS contact_name, c.email AS contact_email, l.company_name
       FROM email_messages em
       LEFT JOIN contacts c ON em.contact_id = c.id
       LEFT JOIN email_campaigns ec ON em.campaign_id = ec.id
       LEFT JOIN leads l ON ec.lead_id = l.id
       WHERE em.id = $1`, [req.params.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Message not found' });
    }

    res.json({ message: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

// POST /api/messages - Create email message
router.post('/', authenticate, async (req, res, next) => {
  try {
    const { campaign_id, contact_id, email_type, subject, body, body_html,
            from_name, from_email, to_email, ai_model_used, scheduled_at } = req.body;

    if (!campaign_id || !contact_id || !email_type || !subject || !body || !to_email) {
      return res.status(400).json({ error: 'campaign_id, contact_id, email_type, subject, body, to_email are required' });
    }
    if ([subject, body, to_email].some((value) => typeof value !== 'string') || !validator.isEmail(to_email.trim())) {
      return res.status(400).json({ error: 'to_email must be an email address, subject and body text' });
    }

    const result = await db.query(
      `INSERT INTO email_messages (campaign_id, contact_id, email_type, subject, body, body_html,
        from_name, from_email, to_email, ai_model_used, status, scheduled_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'draft',$11) RETURNING *`,
      [campaign_id, contact_id, email_type, subject, body, body_html,
       from_name, from_email, to_email.trim().toLowerCase(), ai_model_used, scheduled_at]
    );

    res.status(201).json({ message: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

// PUT /api/messages/:id - Edit message
router.put('/:id', authenticate, async (req, res, next) => {
  try {
    if (!validator.isUUID(req.params.id)) {
      return res.status(400).json({ error: 'Invalid message ID' });
    }

    const fields = ['subject', 'body', 'body_html', 'from_name', 'from_email', 'scheduled_at'];
    for (const field of ['subject', 'body']) {
      if (req.body[field] !== undefined && (typeof req.body[field] !== 'string' || !req.body[field].trim())) {
        return res.status(400).json({ error: `The email needs a ${field === 'body' ? 'text' : field}` });
      }
    }
    const updates = [];
    const values = [];
    let idx = 1;

    for (const field of fields) {
      if (req.body[field] !== undefined) {
        updates.push(`${field} = $${idx++}`);
        values.push(req.body[field]);
      }
    }

    if (updates.length === 0) {
      return res.status(400).json({ error: 'No fields to update' });
    }

    values.push(req.params.id);
    const result = await db.query(
      `UPDATE email_messages SET ${updates.join(', ')} WHERE id = $${idx} AND status IN ('draft', 'pending_approval', 'approved') RETURNING *`,
      values
    );

    if (result.rows.length === 0) {
      return res.status(400).json({ error: 'Message not found or not editable' });
    }

    res.json({ message: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
