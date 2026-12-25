const express = require('express');
const db = require('../config/database');
const { authenticate } = require('../middleware/auth');
const validator = require('validator');

const router = express.Router();

// GET /api/contacts
router.get('/', authenticate, async (req, res, next) => {
  try {
    const { page = 1, limit = 25, status, lead_id, search, verified_only } = req.query;
    const offset = (Math.max(1, parseInt(page)) - 1) * Math.max(1, Math.min(100, parseInt(limit)));
    const pageLimit = Math.max(1, Math.min(100, parseInt(limit)));

    let where = [];
    let params = [];
    let idx = 1;

    if (status) { where.push(`c.status = $${idx++}`); params.push(status); }
    if (lead_id) { where.push(`c.lead_id = $${idx++}`); params.push(lead_id); }
    if (verified_only === 'true') { where.push(`c.status = 'verified'`); }
    if (search) {
      where.push(`(c.email ILIKE $${idx} OR c.full_name ILIKE $${idx} OR c.first_name ILIKE $${idx} OR c.last_name ILIKE $${idx})`);
      params.push(`%${search}%`);
      idx++;
    }

    const whereClause = where.length > 0 ? 'WHERE ' + where.join(' AND ') : '';

    const [countResult, dataResult] = await Promise.all([
      db.query(`SELECT COUNT(*) FROM contacts c ${whereClause}`, params),
      db.query(
        `SELECT c.*, l.company_name, l.website
         FROM contacts c LEFT JOIN leads l ON c.lead_id = l.id
         ${whereClause} ORDER BY c.created_at DESC
         LIMIT $${idx++} OFFSET $${idx++}`,
        [...params, pageLimit, offset]
      ),
    ]);

    res.json({
      contacts: dataResult.rows,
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

// GET /api/contacts/:id
router.get('/:id', authenticate, async (req, res, next) => {
  try {
    if (!validator.isUUID(req.params.id)) {
      return res.status(400).json({ error: 'Invalid contact ID' });
    }

    const result = await db.query(
      `SELECT c.*, l.company_name, l.website, l.industry
       FROM contacts c LEFT JOIN leads l ON c.lead_id = l.id
       WHERE c.id = $1`, [req.params.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Contact not found' });
    }

    const verifications = await db.query(
      'SELECT * FROM email_verifications WHERE contact_id = $1 ORDER BY created_at DESC',
      [req.params.id]
    );

    res.json({ contact: result.rows[0], verifications: verifications.rows });
  } catch (err) {
    next(err);
  }
});

// POST /api/contacts
router.post('/', authenticate, async (req, res, next) => {
  try {
    const { lead_id, first_name, last_name, full_name, email, role, designation, phone, linkedin_url, source, source_url } = req.body;

    if (!lead_id || !email) {
      return res.status(400).json({ error: 'lead_id and email are required' });
    }

    if (typeof email !== 'string' || !validator.isEmail(email.trim())) {
      return res.status(400).json({ error: 'Invalid email format' });
    }

    // Check suppression list
    const suppressed = await db.query('SELECT id FROM email_suppressions WHERE email = $1', [email.toLowerCase().trim()]);
    if (suppressed.rows.length > 0) {
      return res.status(409).json({ error: 'Email is on suppression list' });
    }

    const result = await db.query(
      `INSERT INTO contacts (lead_id, first_name, last_name, full_name, email, role, designation, phone, linkedin_url, source, source_url)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [lead_id, first_name, last_name, full_name || [first_name, last_name].filter(Boolean).join(' '),
       email.toLowerCase().trim(), role, designation, phone, linkedin_url, source || 'manual', source_url]
    );

    res.status(201).json({ contact: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

// PUT /api/contacts/:id
router.put('/:id', authenticate, async (req, res, next) => {
  try {
    if (!validator.isUUID(req.params.id)) {
      return res.status(400).json({ error: 'Invalid contact ID' });
    }

    const fields = ['first_name', 'last_name', 'full_name', 'email', 'role', 'designation', 'phone', 'linkedin_url', 'source', 'source_url', 'status', 'is_primary'];
    if (req.body.email !== undefined) {
      if (typeof req.body.email !== 'string' || !validator.isEmail(req.body.email.trim())) return res.status(400).json({ error: 'Invalid email format' });
      req.body.email = req.body.email.toLowerCase().trim();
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
      `UPDATE contacts SET ${updates.join(', ')} WHERE id = $${idx} RETURNING *`,
      values
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Contact not found' });
    }

    // A corrected address also applies to emails that have not gone out yet.
    if (req.body.email !== undefined) {
      await db.query(
        `UPDATE email_messages SET to_email = $1 WHERE contact_id = $2 AND sent_at IS NULL
           AND status IN ('draft', 'pending_approval', 'approved', 'queued', 'failed')`, [req.body.email, req.params.id]
      );
    }

    res.json({ contact: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/contacts/:id
router.delete('/:id', authenticate, async (req, res, next) => {
  try {
    if (!validator.isUUID(req.params.id)) {
      return res.status(400).json({ error: 'Invalid contact ID' });
    }

    const result = await db.query('DELETE FROM contacts WHERE id = $1 RETURNING id', [req.params.id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Contact not found' });
    }

    res.json({ message: 'Contact deleted' });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
