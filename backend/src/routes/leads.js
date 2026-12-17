const express = require('express');
const db = require('../config/database');
const { authenticate } = require('../middleware/auth');
const validator = require('validator');

const router = express.Router();

// GET /api/leads - List leads with filtering and pagination
router.get('/', authenticate, async (req, res, next) => {
  try {
    const {
      page = 1, limit = 25, status, industry, country, city,
      search, sort = 'created_at', order = 'DESC', min_score, source
    } = req.query;

    const offset = (Math.max(1, parseInt(page)) - 1) * Math.min(100, parseInt(limit));
    const pageLimit = Math.min(100, parseInt(limit));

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
    const sortOrder = order.toUpperCase() === 'ASC' ? 'ASC' : 'DESC';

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
    const {
      company_name, website, industry, location_country, location_city,
      location_full, company_size, business_type, source, source_url,
      tags, notes
    } = req.body;

    if (!company_name || !source) {
      return res.status(400).json({ error: 'company_name and source are required' });
    }

    if (website && !validator.isURL(website, { require_protocol: true })) {
      return res.status(400).json({ error: 'Invalid website URL' });
    }

    // Check duplicate by website
    if (website) {
      const existing = await db.query('SELECT id FROM leads WHERE website = $1', [website]);
      if (existing.rows.length > 0) {
        return res.status(409).json({ error: 'Lead with this website already exists', existingId: existing.rows[0].id });
      }
    }

    const result = await db.query(
      `INSERT INTO leads (company_name, website, industry, location_country, location_city,
        location_full, company_size, business_type, source, source_url, tags, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
      [company_name, website, industry, location_country, location_city,
       location_full, company_size, business_type, source || 'manual_entry', source_url,
       tags || [], notes]
    );

    await db.query(
      'INSERT INTO activity_logs (user_id, action, entity_type, entity_id, details) VALUES ($1,$2,$3,$4,$5)',
      [req.user.id, 'lead_created', 'lead', result.rows[0].id, JSON.stringify({ company_name })]
    );

    res.status(201).json({ lead: result.rows[0] });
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
      'status', 'qualification_score', 'tags', 'notes'
    ];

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

    const results = { created: 0, duplicates: 0, errors: [] };

    for (const lead of leads) {
      try {
        if (!lead.company_name) {
          results.errors.push({ lead: lead.company_name, error: 'Missing company_name' });
          continue;
        }

        if (lead.website) {
          const existing = await db.query('SELECT id FROM leads WHERE website = $1', [lead.website]);
          if (existing.rows.length > 0) {
            results.duplicates++;
            continue;
          }
        }

        await db.query(
          `INSERT INTO leads (company_name, website, industry, location_country, location_city,
            location_full, company_size, business_type, source, source_url, tags)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [lead.company_name, lead.website, lead.industry, lead.location_country, lead.location_city,
           lead.location_full, lead.company_size, lead.business_type, lead.source || 'discovery',
           lead.source_url, lead.tags || []]
        );
        results.created++;
      } catch (err) {
        if (err.code === '23505') {
          results.duplicates++;
        } else {
          results.errors.push({ lead: lead.company_name, error: err.message });
        }
      }
    }

    res.status(201).json(results);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
