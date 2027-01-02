const express = require('express');
const db = require('../config/database');
const { authenticate } = require('../middleware/auth');

const router = express.Router();

// GET /api/activity
router.get('/', authenticate, async (req, res, next) => {
  try {
    const { page = 1, limit = 50, action, entity_type } = req.query;
    const offset = (Math.max(1, parseInt(page)) - 1) * Math.max(1, Math.min(200, parseInt(limit)));
    const pageLimit = Math.max(1, Math.min(200, parseInt(limit)));

    let where = [];
    let params = [];
    let idx = 1;

    if (action) { where.push(`al.action = $${idx++}`); params.push(action); }
    if (entity_type) { where.push(`al.entity_type = $${idx++}`); params.push(entity_type); }

    const whereClause = where.length > 0 ? 'WHERE ' + where.join(' AND ') : '';

    const result = await db.query(
      `SELECT al.*, u.full_name AS user_name
       FROM activity_logs al
       LEFT JOIN users u ON al.user_id = u.id
       ${whereClause} ORDER BY al.created_at DESC
       LIMIT $${idx++} OFFSET $${idx++}`,
      [...params, pageLimit, offset]
    );

    res.json({ activities: result.rows });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
