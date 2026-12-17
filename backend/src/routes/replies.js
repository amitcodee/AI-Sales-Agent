const express = require('express');
const db = require('../config/database');
const { authenticate } = require('../middleware/auth');
const validator = require('validator');

const router = express.Router();

// GET /api/replies
router.get('/', authenticate, async (req, res, next) => {
  try {
    const { page = 1, limit = 25, classification, unprocessed, campaign_id } = req.query;
    const offset = (Math.max(1, parseInt(page)) - 1) * Math.min(100, parseInt(limit));
    const pageLimit = Math.min(100, parseInt(limit));

    let where = [];
    let params = [];
    let idx = 1;

    if (classification) { where.push(`r.classification = $${idx++}`); params.push(classification); }
    if (unprocessed === 'true') { where.push(`r.is_processed = false`); }
    if (campaign_id) { where.push(`r.campaign_id = $${idx++}`); params.push(campaign_id); }

    const whereClause = where.length > 0 ? 'WHERE ' + where.join(' AND ') : '';

    const [countResult, dataResult] = await Promise.all([
      db.query(`SELECT COUNT(*) FROM replies r ${whereClause}`, params),
      db.query(
        `SELECT r.*, c.full_name AS contact_name, l.company_name
         FROM replies r
         LEFT JOIN contacts c ON r.contact_id = c.id
         LEFT JOIN leads l ON r.lead_id = l.id
         ${whereClause} ORDER BY r.received_at DESC
         LIMIT $${idx++} OFFSET $${idx++}`,
        [...params, pageLimit, offset]
      ),
    ]);

    res.json({
      replies: dataResult.rows,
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

// GET /api/replies/:id
router.get('/:id', authenticate, async (req, res, next) => {
  try {
    if (!validator.isUUID(req.params.id)) {
      return res.status(400).json({ error: 'Invalid reply ID' });
    }

    const result = await db.query(
      `SELECT r.*, c.full_name AS contact_name, c.email AS contact_email,
              l.company_name, ec.campaign_name
       FROM replies r
       LEFT JOIN contacts c ON r.contact_id = c.id
       LEFT JOIN leads l ON r.lead_id = l.id
       LEFT JOIN email_campaigns ec ON r.campaign_id = ec.id
       WHERE r.id = $1`, [req.params.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Reply not found' });
    }

    res.json({ reply: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

// POST /api/replies - Store a reply (usually from n8n/IMAP)
router.post('/', authenticate, async (req, res, next) => {
  try {
    const { campaign_id, message_id, contact_id, lead_id, from_email, from_name,
            subject, body_text, body_html, raw_headers, imap_message_id,
            in_reply_to, references_header, classification, sentiment,
            has_meeting_intent, ai_summary, is_auto_reply, received_at } = req.body;

    if (!from_email || !received_at) {
      return res.status(400).json({ error: 'from_email and received_at are required' });
    }

    // Check duplicate
    if (imap_message_id) {
      const existing = await db.query('SELECT id FROM replies WHERE imap_message_id = $1', [imap_message_id]);
      if (existing.rows.length > 0) {
        return res.status(409).json({ error: 'Reply already recorded', existingId: existing.rows[0].id });
      }
    }

    const result = await db.query(
      `INSERT INTO replies (campaign_id, message_id, contact_id, lead_id, from_email, from_name,
        subject, body_text, body_html, raw_headers, imap_message_id, in_reply_to, references_header,
        classification, sentiment, has_meeting_intent, ai_summary, is_auto_reply, received_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING *`,
      [campaign_id, message_id, contact_id, lead_id, from_email, from_name,
       subject, body_text, body_html, raw_headers || {}, imap_message_id,
       in_reply_to, references_header, classification, sentiment,
       has_meeting_intent || false, ai_summary, is_auto_reply || false, received_at]
    );

    // If reply is to a campaign, update campaign status and pause follow-ups
    if (campaign_id && !is_auto_reply) {
      await db.query(
        `UPDATE email_campaigns SET status = 'replied' WHERE id = $1 AND status != 'replied'`,
        [campaign_id]
      );
      await db.query(
        `UPDATE follow_up_schedules SET status = 'cancelled', cancel_reason = 'reply_received'
         WHERE campaign_id = $1 AND status = 'scheduled'`,
        [campaign_id]
      );

      if (lead_id) {
        await db.query(
          `UPDATE leads SET status = 'replied' WHERE id = $1 AND status NOT IN ('meeting_scheduled', 'converted')`,
          [lead_id]
        );
      }
    }

    // Handle unsubscribe
    if (classification === 'unsubscribe' && from_email) {
      await db.query(
        `INSERT INTO email_suppressions (email, domain, reason, source)
         VALUES ($1, $2, 'unsubscribe', 'reply_detection')
         ON CONFLICT (email) DO NOTHING`,
        [from_email.toLowerCase(), from_email.split('@')[1]]
      );
      if (contact_id) {
        await db.query(`UPDATE contacts SET status = 'unsubscribed' WHERE id = $1`, [contact_id]);
      }
    }

    res.status(201).json({ reply: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

// PUT /api/replies/:id/classify - Update classification
router.put('/:id/classify', authenticate, async (req, res, next) => {
  try {
    if (!validator.isUUID(req.params.id)) {
      return res.status(400).json({ error: 'Invalid reply ID' });
    }

    const { classification, sentiment, has_meeting_intent, ai_summary } = req.body;

    const result = await db.query(
      `UPDATE replies SET classification = $1, sentiment = $2, has_meeting_intent = $3,
        ai_summary = $4, is_processed = true, processed_at = NOW()
       WHERE id = $5 RETURNING *`,
      [classification, sentiment, has_meeting_intent || false, ai_summary, req.params.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Reply not found' });
    }

    res.json({ reply: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
