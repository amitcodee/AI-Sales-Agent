const express = require('express');
const db = require('../config/database');
const { authenticate, requireRole } = require('../middleware/auth');
const smtpService = require('../services/smtp');
const imapService = require('../services/imap');
const ollamaService = require('../services/ollama');
const whatsapp = require('../services/whatsapp');

const router = express.Router();

const recordTest = async (name, type, result) => {
  const values = [result.success, result.success ? 'success' : 'failed', result.error || null, type];
  const updated = await db.query(
    `UPDATE integrations SET is_active = $1, last_test_result = $2, last_error = $3, last_tested_at = NOW() WHERE type = $4`, values
  );
  if (updated.rowCount === 0) {
    await db.query(
      `INSERT INTO integrations (is_active, last_test_result, last_error, type, name, last_tested_at) VALUES ($1,$2,$3,$4,$5,NOW())`,
      [...values, name]
    );
  }
};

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
    await recordTest('SMTP', 'smtp', result);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// POST /api/integrations/test/imap - Test IMAP connection
router.post('/test/imap', authenticate, requireRole('admin'), async (req, res, next) => {
  try {
    const result = await imapService.testConnection();
    await recordTest('IMAP', 'imap', result);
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
      const result = { success: false, error: 'Ollama is not reachable' };
      await recordTest('Ollama', 'ollama', result);
      return res.json(result);
    }

    // Quick test generation
    const result = await ollamaService.generate('Say "hello" in one word.', {
      maxTokens: 10,
      temperature: 0,
    });

    await recordTest('Ollama', 'ollama', { success: true });
    res.json({ success: true, model: result.model, response: result.text.trim() });
  } catch (err) {
    res.json({ success: false, error: err.message });
  }
});

// POST /api/integrations/test/whatsapp - Send a test message to the saved number
router.post('/test/whatsapp', authenticate, requireRole('admin'), async (_req, res, next) => {
  try {
    res.json(await whatsapp.send('Sales Agent test', 'WhatsApp alerts work. You will hear about meetings and urgent problems here.'));
  } catch (err) {
    next(err);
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
