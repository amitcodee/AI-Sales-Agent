const express = require('express');
const db = require('../config/database');
const { authenticate } = require('../middleware/auth');
const validator = require('validator');

const router = express.Router();

// GET /api/meetings
router.get('/', authenticate, async (req, res, next) => {
  try {
    const { page = 1, limit = 25, status } = req.query;
    const offset = (Math.max(1, parseInt(page)) - 1) * Math.min(100, parseInt(limit));
    const pageLimit = Math.min(100, parseInt(limit));

    let where = [];
    let params = [];
    let idx = 1;

    if (status) { where.push(`m.status = $${idx++}`); params.push(status); }

    const whereClause = where.length > 0 ? 'WHERE ' + where.join(' AND ') : '';

    const [countResult, dataResult] = await Promise.all([
      db.query(`SELECT COUNT(*) FROM meetings m ${whereClause}`, params),
      db.query(
        `SELECT m.*, l.company_name AS lead_company, l.website AS lead_website
         FROM meetings m
         LEFT JOIN leads l ON m.lead_id = l.id
         ${whereClause} ORDER BY COALESCE(m.confirmed_date, m.created_at) DESC
         LIMIT $${idx++} OFFSET $${idx++}`,
        [...params, pageLimit, offset]
      ),
    ]);

    res.json({
      meetings: dataResult.rows,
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

// GET /api/meetings/:id
router.get('/:id', authenticate, async (req, res, next) => {
  try {
    if (!validator.isUUID(req.params.id)) {
      return res.status(400).json({ error: 'Invalid meeting ID' });
    }

    const result = await db.query(
      `SELECT m.*, l.company_name AS lead_company, l.website AS lead_website
       FROM meetings m LEFT JOIN leads l ON m.lead_id = l.id
       WHERE m.id = $1`, [req.params.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Meeting not found' });
    }

    res.json({ meeting: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

// POST /api/meetings
router.post('/', authenticate, async (req, res, next) => {
  try {
    const { reply_id, contact_id, lead_id, campaign_id, contact_name, contact_email,
            company_name, proposed_dates, confirmed_date, time_zone, meeting_type,
            meeting_link, location, notes, status, detection_evidence } = req.body;

    const result = await db.query(
      `INSERT INTO meetings (reply_id, contact_id, lead_id, campaign_id, contact_name, contact_email,
        company_name, proposed_dates, confirmed_date, time_zone, meeting_type, meeting_link,
        location, notes, status, detection_evidence)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`,
      [reply_id, contact_id, lead_id, campaign_id, contact_name, contact_email,
       company_name, proposed_dates || [], confirmed_date, time_zone, meeting_type,
       meeting_link, location, notes, status || 'detected', detection_evidence]
    );

    // Update lead status
    if (lead_id) {
      await db.query(
        `UPDATE leads SET status = 'meeting_scheduled' WHERE id = $1 AND status NOT IN ('converted')`,
        [lead_id]
      );
    }

    res.status(201).json({ meeting: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

// PUT /api/meetings/:id
router.put('/:id', authenticate, async (req, res, next) => {
  try {
    if (!validator.isUUID(req.params.id)) {
      return res.status(400).json({ error: 'Invalid meeting ID' });
    }

    const fields = ['confirmed_date', 'time_zone', 'meeting_type', 'meeting_link',
                     'location', 'notes', 'status', 'calendar_event_id'];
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
      `UPDATE meetings SET ${updates.join(', ')} WHERE id = $${idx} RETURNING *`,
      values
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Meeting not found' });
    }

    res.json({ meeting: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
