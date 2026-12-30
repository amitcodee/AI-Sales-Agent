const express = require('express');
const db = require('../config/database');
const { authenticate } = require('../middleware/auth');
const validator = require('validator');
const { normalizeWebsite, createLead, createLeads, importRows } = require('../services/leads');

const router = express.Router();

// GET /api/leads - List leads with filtering and pagination
router.get('/', authenticate, async (req, res, next) => {
  try {
    const {
      page = 1, limit = 25, status, industry, country, city,
      search, sort = 'created_at', order = 'DESC', min_score, source
    } = req.query;

    const offset = (Math.max(1, parseInt(page)) - 1) * Math.max(1, Math.min(100, parseInt(limit)));
    const pageLimit = Math.max(1, Math.min(100, parseInt(limit)));

    let where = [];
    let params = [];
    let paramIdx = 1;

    if (status) { where.push(`l.status = $${paramIdx++}`); params.push(status); }
    if (industry) { where.push(`l.industry ILIKE $${paramIdx++}`); params.push(`%${industry}%`); }
    if (country) { where.push(`l.location_country ILIKE $${paramIdx++}`); params.push(`%${country}%`); }
    if (city) { where.push(`l.location_city ILIKE $${paramIdx++}`); params.push(`%${city}%`); }
    if (source) { where.push(`l.source = $${paramIdx++}`); params.push(source); }
    if (min_score) { where.push(`l.qualification_score >= $${paramIdx++}`); params.push(parseInt(min_score)); }
    if (search) {
      where.push(`(l.company_name ILIKE $${paramIdx} OR l.website ILIKE $${paramIdx} OR l.industry ILIKE $${paramIdx})`);
      params.push(`%${search}%`);
      paramIdx++;
    }

    const whereClause = where.length > 0 ? 'WHERE ' + where.join(' AND ') : '';
    const allowedSorts = ['created_at', 'company_name', 'qualification_score', 'status', 'updated_at'];
    const sortCol = allowedSorts.includes(sort) ? sort : 'created_at';
    const sortOrder = String(order).toUpperCase() === 'ASC' ? 'ASC' : 'DESC';

    const countQuery = `SELECT COUNT(*) FROM leads l ${whereClause}`;
    const dataQuery = `
      SELECT l.*,
        (SELECT COUNT(*) FROM contacts c WHERE c.lead_id = l.id) AS contact_count,
        (SELECT COUNT(*) FROM email_campaigns ec WHERE ec.lead_id = l.id) AS campaign_count
      FROM leads l ${whereClause}
      ORDER BY l.${sortCol} ${sortOrder}
      LIMIT $${paramIdx++} OFFSET $${paramIdx++}
    `;
    params.push(pageLimit, offset);

    const [countResult, dataResult] = await Promise.all([
      db.query(countQuery, params.slice(0, -2)),
      db.query(dataQuery, params),
    ]);

    res.json({
      leads: dataResult.rows,
      pagination: {
        page: parseInt(page),
        limit: pageLimit,
        total: parseInt(countResult.rows[0].count),
        totalPages: Math.ceil(parseInt(countResult.rows[0].count) / pageLimit),
      },
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/leads/:id - Get single lead with related data
router.get('/:id', authenticate, async (req, res, next) => {
  try {
    if (!validator.isUUID(req.params.id)) {
      return res.status(400).json({ error: 'Invalid lead ID' });
    }

    const lead = await db.query('SELECT * FROM leads WHERE id = $1', [req.params.id]);
    if (lead.rows.length === 0) {
      return res.status(404).json({ error: 'Lead not found' });
    }

    const [contacts, research, campaigns] = await Promise.all([
      db.query('SELECT * FROM contacts WHERE lead_id = $1 ORDER BY is_primary DESC, created_at', [req.params.id]),
      db.query('SELECT * FROM research WHERE lead_id = $1 ORDER BY created_at DESC LIMIT 1', [req.params.id]),
      db.query('SELECT * FROM email_campaigns WHERE lead_id = $1 ORDER BY created_at DESC', [req.params.id]),
    ]);

    res.json({
      lead: lead.rows[0],
      contacts: contacts.rows,
      research: research.rows[0] || null,
      campaigns: campaigns.rows,
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/leads - Create a lead
router.post('/', authenticate, async (req, res, next) => {
  try {
    const { lead, duplicateId } = await createLead(req.body, 'manual_entry');
    if (!lead) {
      return res.status(409).json({ error: 'Lead with this website already exists', existingId: duplicateId });
    }

    await db.query(
      'INSERT INTO activity_logs (user_id, action, entity_type, entity_id, details) VALUES ($1,$2,$3,$4,$5)',
      [req.user.id, 'lead_created', 'lead', lead.id, JSON.stringify({ company_name: lead.company_name })]
    );

    res.status(201).json({ lead });
  } catch (err) {
    next(err);
  }
});

// PUT /api/leads/:id - Update a lead
router.put('/:id', authenticate, async (req, res, next) => {
  try {
    if (!validator.isUUID(req.params.id)) {
      return res.status(400).json({ error: 'Invalid lead ID' });
    }

    const fields = [
      'company_name', 'website', 'industry', 'location_country', 'location_city',
      'location_full', 'company_size', 'business_type', 'source', 'source_url',
      'status', 'qualification_score', 'tags', 'notes', 'phone'
    ];

    if (req.body.website !== undefined) req.body.website = normalizeWebsite(req.body.website);
    if (req.body.company_name !== undefined) {
      if (typeof req.body.company_name !== 'string' || !req.body.company_name.trim()) {
        return res.status(400).json({ error: 'company_name is required' });
      }
      req.body.company_name = req.body.company_name.trim();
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
      `UPDATE leads SET ${updates.join(', ')} WHERE id = $${idx} RETURNING *`,
      values
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Lead not found' });
    }

    res.json({ lead: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/leads/:id
router.delete('/:id', authenticate, async (req, res, next) => {
  try {
    if (!validator.isUUID(req.params.id)) {
      return res.status(400).json({ error: 'Invalid lead ID' });
    }

    const result = await db.query('DELETE FROM leads WHERE id = $1 RETURNING id', [req.params.id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Lead not found' });
    }

    res.json({ message: 'Lead deleted' });
  } catch (err) {
    next(err);
  }
});

// POST /api/leads/bulk - Bulk create from n8n/discovery
router.post('/bulk', authenticate, async (req, res, next) => {
  try {
    const { leads } = req.body;
    if (!Array.isArray(leads) || leads.length === 0) {
      return res.status(400).json({ error: 'leads array is required' });
    }

    const { leads: _created, ...results } = await createLeads(leads, 'discovery');
    res.status(201).json(results);
  } catch (err) {
    next(err);
  }
});

// POST /api/leads/import - Rows of an uploaded CSV or Excel file, sent in parts by the dashboard
const IMPORT_MAX = 500;
router.post('/import', authenticate, async (req, res, next) => {
  try {
    const { rows } = req.body;
    if (!Array.isArray(rows) || rows.length === 0) return res.status(400).json({ error: 'rows array is required' });
    if (rows.length > IMPORT_MAX) return res.status(400).json({ error: `Send at most ${IMPORT_MAX} rows at once` });

    const results = await importRows(rows);
    await db.query(
      'INSERT INTO activity_logs (user_id, action, entity_type, details) VALUES ($1, $2, $3, $4)',
      [req.user.id, 'leads_imported', 'lead', JSON.stringify({
        rows: rows.length, created: results.created, duplicates: results.duplicates, contacts: results.contacts, errors: results.errors.length,
      })]
    );
    res.json(results);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
