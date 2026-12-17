const express = require('express');
const db = require('../config/database');
const { authenticate } = require('../middleware/auth');
const emailVerifier = require('../services/email-verifier');
const validator = require('validator');

const router = express.Router();

// GET /api/verifications
router.get('/', authenticate, async (req, res, next) => {
  try {
    const { page = 1, limit = 25, contact_id, min_confidence } = req.query;
    const offset = (Math.max(1, parseInt(page)) - 1) * Math.min(100, parseInt(limit));
    const pageLimit = Math.min(100, parseInt(limit));

    let where = [];
    let params = [];
    let idx = 1;

    if (contact_id) { where.push(`ev.contact_id = $${idx++}`); params.push(contact_id); }
    if (min_confidence) { where.push(`ev.confidence_score >= $${idx++}`); params.push(parseInt(min_confidence)); }

    const whereClause = where.length > 0 ? 'WHERE ' + where.join(' AND ') : '';

    const result = await db.query(
      `SELECT ev.*, c.full_name AS contact_name, l.company_name
       FROM email_verifications ev
       LEFT JOIN contacts c ON ev.contact_id = c.id
       LEFT JOIN leads l ON c.lead_id = l.id
       ${whereClause} ORDER BY ev.created_at DESC
       LIMIT $${idx++} OFFSET $${idx++}`,
      [...params, pageLimit, offset]
    );

    res.json({ verifications: result.rows });
  } catch (err) {
    next(err);
  }
});

// POST /api/verifications - Verify an email
router.post('/', authenticate, async (req, res, next) => {
  try {
    const { contact_id, email } = req.body;

    if (!email) {
      return res.status(400).json({ error: 'email is required' });
    }

    const verification = await emailVerifier.verify(email);

    let record = null;
    if (contact_id) {
      const result = await db.query(
        `INSERT INTO email_verifications (contact_id, email, syntax_valid, domain_valid,
          mx_found, mx_records, is_disposable, is_role_based, is_free_provider,
          confidence_score, verification_method, error_message)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
        [contact_id, verification.email, verification.syntax_valid, verification.domain_valid,
         verification.mx_found, JSON.stringify(verification.mx_records), verification.is_disposable,
         verification.is_role_based, verification.is_free_provider, verification.confidence_score,
         verification.verification_method, verification.error_message]
      );
      record = result.rows[0];

      // Update contact status
      const newStatus = verification.confidence_score >= 60 ? 'verified' :
                        verification.confidence_score < 20 ? 'invalid' : 'discovered';
      await db.query('UPDATE contacts SET status = $1 WHERE id = $2', [newStatus, contact_id]);
    }

    res.json({ verification, record });
  } catch (err) {
    next(err);
  }
});

// POST /api/verifications/batch - Batch verify
router.post('/batch', authenticate, async (req, res, next) => {
  try {
    const { emails } = req.body;
    if (!Array.isArray(emails) || emails.length === 0) {
      return res.status(400).json({ error: 'emails array required' });
    }

    if (emails.length > 50) {
      return res.status(400).json({ error: 'Maximum 50 emails per batch' });
    }

    const results = await emailVerifier.verifyBatch(emails);
    res.json({ results });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
