const express = require('express');
const db = require('../config/database');
const { authenticate } = require('../middleware/auth');

const router = express.Router();

// Bounces and out-of-office answers are machines talking, not people replying.
const HUMAN_REPLY = "COALESCE(classification, '') NOT IN ('bounce', 'out_of_office')";

// GET /api/analytics/overview - Dashboard stats
router.get('/overview', authenticate, async (req, res, next) => {
  try {
    const stats = await db.query(`
      SELECT
        (SELECT COUNT(*) FROM leads) AS total_leads,
        (SELECT COUNT(*) FROM leads WHERE status = 'qualified') AS qualified_leads,
        (SELECT COUNT(*) FROM leads WHERE status = 'researched') AS researched_leads,
        (SELECT COUNT(*) FROM leads WHERE status = 'contacted') AS contacted_leads,
        (SELECT COUNT(*) FROM leads WHERE status = 'replied') AS replied_leads,
        (SELECT COUNT(*) FROM leads WHERE status = 'meeting_scheduled') AS meeting_leads,
        (SELECT COUNT(*) FROM leads WHERE status = 'converted') AS converted_leads,
        (SELECT COUNT(*) FROM contacts) AS total_contacts,
        (SELECT COUNT(*) FROM contacts WHERE status = 'verified') AS verified_contacts,
        (SELECT COUNT(*) FROM email_campaigns) AS total_campaigns,
        (SELECT COUNT(*) FROM email_messages WHERE status = 'sent') AS emails_sent,
        (SELECT COUNT(*) FROM email_messages WHERE status = 'bounced') AS emails_bounced,
        (SELECT COUNT(*) FROM replies WHERE ${HUMAN_REPLY}) AS total_replies,
        (SELECT COUNT(*) FROM replies WHERE sentiment = 'positive') AS positive_replies,
        (SELECT COUNT(*) FROM replies WHERE sentiment = 'negative') AS negative_replies,
        (SELECT COUNT(*) FROM meetings) AS total_meetings,
        (SELECT COUNT(*) FROM meetings WHERE status = 'confirmed') AS confirmed_meetings,
        (SELECT COUNT(*) FROM meetings WHERE status = 'completed') AS completed_meetings
    `);

    res.json({ stats: stats.rows[0] });
  } catch (err) {
    next(err);
  }
});

// GET /api/analytics/pipeline - Funnel data
router.get('/pipeline', authenticate, async (req, res, next) => {
  try {
    const result = await db.query(`
      SELECT status, COUNT(*) AS count
      FROM leads
      GROUP BY status
      ORDER BY CASE status
        WHEN 'new' THEN 1
        WHEN 'qualified' THEN 2
        WHEN 'researched' THEN 3
        WHEN 'contacted' THEN 4
        WHEN 'replied' THEN 5
        WHEN 'meeting_scheduled' THEN 6
        WHEN 'converted' THEN 7
        WHEN 'disqualified' THEN 8
        WHEN 'unsubscribed' THEN 9
      END
    `);

    res.json({ pipeline: result.rows });
  } catch (err) {
    next(err);
  }
});

// GET /api/analytics/daily - Daily metrics for charts
router.get('/daily', authenticate, async (req, res, next) => {
  try {
    const { days = 30 } = req.query;
    const daysInt = Math.min(365, parseInt(days));

    const result = await db.query(`
      SELECT
        d.date,
        COALESCE(leads.count, 0) AS new_leads,
        COALESCE(sent.count, 0) AS emails_sent,
        COALESCE(replies.count, 0) AS replies_received,
        COALESCE(meetings.count, 0) AS meetings_detected
      FROM generate_series(
        CURRENT_DATE - $1::integer * INTERVAL '1 day',
        CURRENT_DATE,
        '1 day'
      ) AS d(date)
      LEFT JOIN (
        SELECT DATE(created_at) AS date, COUNT(*) AS count FROM leads
        WHERE created_at >= CURRENT_DATE - $1::integer * INTERVAL '1 day'
        GROUP BY DATE(created_at)
      ) leads ON d.date = leads.date
      LEFT JOIN (
        SELECT DATE(sent_at) AS date, COUNT(*) AS count FROM email_messages
        WHERE sent_at >= CURRENT_DATE - $1::integer * INTERVAL '1 day'
        GROUP BY DATE(sent_at)
      ) sent ON d.date = sent.date
      LEFT JOIN (
        SELECT DATE(received_at) AS date, COUNT(*) AS count FROM replies
        WHERE ${HUMAN_REPLY} AND received_at >= CURRENT_DATE - $1::integer * INTERVAL '1 day'
        GROUP BY DATE(received_at)
      ) replies ON d.date = replies.date
      LEFT JOIN (
        SELECT DATE(created_at) AS date, COUNT(*) AS count FROM meetings
        WHERE created_at >= CURRENT_DATE - $1::integer * INTERVAL '1 day'
        GROUP BY DATE(created_at)
      ) meetings ON d.date = meetings.date
      ORDER BY d.date
    `, [daysInt]);

    res.json({ daily: result.rows });
  } catch (err) {
    next(err);
  }
});

// GET /api/analytics/reply-rates
router.get('/reply-rates', authenticate, async (req, res, next) => {
  try {
    const result = await db.query(`
      SELECT
        COALESCE(em.email_type, 'unknown') AS email_type,
        COUNT(DISTINCT em.id) AS sent,
        COUNT(DISTINCT r.id) AS replied,
        ROUND(
          CASE WHEN COUNT(DISTINCT em.id) > 0
            THEN COUNT(DISTINCT r.id)::NUMERIC / COUNT(DISTINCT em.id) * 100
            ELSE 0
          END, 1
        ) AS reply_rate
      FROM email_messages em
      LEFT JOIN replies r ON r.message_id = em.id AND ${HUMAN_REPLY.replace(/classification/g, 'r.classification')}
      WHERE em.status = 'sent'
      GROUP BY em.email_type
    `);

    res.json({ replyRates: result.rows });
  } catch (err) {
    next(err);
  }
});

// GET /api/analytics/recent-activity
router.get('/recent-activity', authenticate, async (req, res, next) => {
  try {
    const result = await db.query(`
      SELECT al.*, u.full_name AS user_name FROM activity_logs al
      LEFT JOIN users u ON u.id = al.user_id
      ORDER BY al.created_at DESC LIMIT 50
    `);

    res.json({ activities: result.rows });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
