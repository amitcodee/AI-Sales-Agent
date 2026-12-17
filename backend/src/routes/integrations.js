const express = require('express');
const db = require('../config/database');
const { authenticate, requireRole } = require('../middleware/auth');
const smtpService = require('../services/smtp');
const imapService = require('../services/imap');
const ollamaService = require('../services/ollama');

const router = express.Router();

// GET /api/integrations - List all integrations
router.get('/', authenticate, async (req, res, next) => {
  try {
    const result = await db.query('SELECT * FROM integrations ORDER BY name');
    res.json({ integrations: result.rows });
  } catch (err) {
    next(err);
  }
});

// POST /api/integrations/test/smtp - Test SMTP connection
router.post('/test/smtp', authenticate, requireRole('admin'), async (req, res, next) => {
  try {
    const result = await smtpService.testConnection();

    await db.query(
      `INSERT INTO integrations (name, type, is_active, last_tested_at, last_test_result, last_error)
       VALUES ('SMTP', 'smtp', $1, NOW(), $2, $3)
       ON CONFLICT ON CONSTRAINT integrations_pkey DO NOTHING`,
      [result.success, result.success ? 'success' : 'failed', result.error || null]
    ).catch(() => {
      // If no PK conflict handling needed, update by type
      return db.query(
        `UPDATE integrations SET last_tested_at = NOW(), last_test_result = $1, last_error = $2, is_active = $3
         WHERE type = 'smtp'`,
        [result.success ? 'success' : 'failed', result.error || null, result.success]
      );
    });

    res.json(result);
  } catch (err) {
    next(err);
  }
});

// POST /api/integrations/test/imap - Test IMAP connection
router.post('/test/imap', authenticate, requireRole('admin'), async (req, res, next) => {
  try {
    const result = await imapService.testConnection();
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// POST /api/integrations/test/ollama - Test Ollama connection
router.post('/test/ollama', authenticate, requireRole('admin'), async (req, res, next) => {
  try {
    const available = await ollamaService.isAvailable();
    if (!available) {
      return res.json({ success: false, error: 'Ollama is not reachable' });
    }

    // Quick test generation
    const result = await ollamaService.generate('Say "hello" in one word.', {
      maxTokens: 10,
      temperature: 0,
    });

    res.json({ success: true, model: result.model, response: result.text.trim() });
  } catch (err) {
    res.json({ success: false, error: err.message });
  }
});

// POST /api/integrations/test/smtp/send - Send test email
router.post('/test/smtp/send', authenticate, requireRole('admin'), async (req, res, next) => {
  try {
    const { to_email } = req.body;
    if (!to_email) {
      return res.status(400).json({ error: 'to_email required' });
    }

    const result = await smtpService.sendTestEmail(to_email);
    res.json(result);
  } catch (err) {
    res.json({ success: false, error: err.message });
  }
});

module.exports = router;
