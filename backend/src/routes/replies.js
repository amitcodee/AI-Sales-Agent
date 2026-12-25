const express = require('express');
const db = require('../config/database');
const { authenticate } = require('../middleware/auth');
const validator = require('validator');
const pipeline = require('../services/pipeline');

const router = express.Router();

// GET /api/replies
router.get('/', authenticate, async (req, res, next) => {
  try {
    const { page = 1, limit = 25, classification, unprocessed, campaign_id } = req.query;
    const offset = (Math.max(1, parseInt(page)) - 1) * Math.max(1, Math.min(100, parseInt(limit)));
    const pageLimit = Math.max(1, Math.min(100, parseInt(limit)));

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

// POST /api/replies - Store a reply by hand
router.post('/', authenticate, async (req, res, next) => {
  try {
    const { reply } = await pipeline.ingestReply(req.body);
    const { classification, sentiment, has_meeting_intent, ai_summary } = req.body;
    if (!classification) return res.status(201).json({ reply });
    res.status(201).json({
      reply: await pipeline.applyClassification(reply.id, { classification, sentiment, has_meeting_intent, summary: ai_summary }),
    });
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

    if (!classification) return res.status(400).json({ error: 'classification is required' });
    res.json({
      reply: await pipeline.applyClassification(req.params.id, { classification, sentiment, has_meeting_intent, summary: ai_summary }),
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
