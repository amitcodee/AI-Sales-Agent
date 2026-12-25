const express = require('express');
const db = require('../config/database');
const { authenticate } = require('../middleware/auth');
const validator = require('validator');

const router = express.Router();

// GET /api/research
router.get('/', authenticate, async (req, res, next) => {
  try {
    const { page = 1, limit = 25, lead_id, status } = req.query;
    const offset = (Math.max(1, parseInt(page)) - 1) * Math.max(1, Math.min(100, parseInt(limit)));
    const pageLimit = Math.max(1, Math.min(100, parseInt(limit)));

    let where = [];
    let params = [];
    let idx = 1;

    if (lead_id) { where.push(`r.lead_id = $${idx++}`); params.push(lead_id); }
    if (status) { where.push(`r.research_status = $${idx++}`); params.push(status); }

    const whereClause = where.length > 0 ? 'WHERE ' + where.join(' AND ') : '';

    const [countResult, dataResult] = await Promise.all([
      db.query(`SELECT COUNT(*) FROM research r ${whereClause}`, params),
      db.query(
        `SELECT r.*, l.company_name, l.website
         FROM research r LEFT JOIN leads l ON r.lead_id = l.id
         ${whereClause} ORDER BY r.created_at DESC
         LIMIT $${idx++} OFFSET $${idx++}`,
        [...params, pageLimit, offset]
      ),
    ]);

    res.json({
      research: dataResult.rows,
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

// GET /api/research/:id
router.get('/:id', authenticate, async (req, res, next) => {
  try {
    if (!validator.isUUID(req.params.id)) {
      return res.status(400).json({ error: 'Invalid research ID' });
    }

    const result = await db.query(
      `SELECT r.*, l.company_name, l.website
       FROM research r LEFT JOIN leads l ON r.lead_id = l.id
       WHERE r.id = $1`, [req.params.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Research not found' });
    }

    const evidence = await db.query(
      'SELECT * FROM research_evidence WHERE research_id = $1 ORDER BY created_at',
      [req.params.id]
    );

    res.json({ research: result.rows[0], evidence: evidence.rows });
  } catch (err) {
    next(err);
  }
});

// POST /api/research
router.post('/', authenticate, async (req, res, next) => {
  try {
    const { lead_id, summary, services_offered, pain_points, opportunities, tech_stack,
            website_issues, seo_issues, mobile_issues, missing_features, recent_news,
            employee_count, social_media, raw_data, ai_model_used } = req.body;

    if (!lead_id) {
      return res.status(400).json({ error: 'lead_id is required' });
    }

    const result = await db.query(
      `INSERT INTO research (lead_id, summary, services_offered, pain_points, opportunities,
        tech_stack, website_issues, seo_issues, mobile_issues, missing_features, recent_news,
        employee_count, social_media, raw_data, ai_model_used, research_status, researched_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'completed',NOW()) RETURNING *`,
      [lead_id, summary, services_offered || [], pain_points || [], opportunities || [],
       tech_stack || [], website_issues || [], seo_issues || [], mobile_issues || [],
       missing_features || [], recent_news, employee_count, social_media || {},
       raw_data || {}, ai_model_used]
    );

    // Update lead status to researched if currently new/qualified
    await db.query(
      `UPDATE leads SET status = 'researched' WHERE id = $1 AND status IN ('new', 'qualified')`,
      [lead_id]
    );

    res.status(201).json({ research: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

// POST /api/research/:id/evidence
router.post('/:id/evidence', authenticate, async (req, res, next) => {
  try {
    if (!validator.isUUID(req.params.id)) {
      return res.status(400).json({ error: 'Invalid research ID' });
    }

    const { evidence_type, title, content, source_url, is_confirmed } = req.body;

    if (!evidence_type || !content) {
      return res.status(400).json({ error: 'evidence_type and content are required' });
    }

    const result = await db.query(
      `INSERT INTO research_evidence (research_id, evidence_type, title, content, source_url, is_confirmed)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [req.params.id, evidence_type, title, content, source_url, is_confirmed || false]
    );

    res.status(201).json({ evidence: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
