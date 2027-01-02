const express = require('express');
const db = require('../config/database');
const { authenticate, requireRole } = require('../middleware/auth');

const connections = require('../services/connections');

const router = express.Router();

// Saved through /connections only, which encrypts the passwords.
const isReserved = (key) => key === connections.KEY;

// GET /api/settings - Get all settings
router.get('/', authenticate, async (req, res, next) => {
  try {
    const result = await db.query('SELECT key, value, description, is_encrypted FROM settings ORDER BY key');

    // Mask encrypted values
    const settings = {};
    for (const row of result.rows) {
      settings[row.key] = row.is_encrypted ? '********' : row.value;
    }

    res.json({ settings });
  } catch (err) {
    next(err);
  }
});

// GET /api/settings/connections - Mail servers, alert addresses and AI model, without passwords
router.get('/connections', authenticate, requireRole('admin'), async (req, res, next) => {
  try {
    res.json(await connections.describe());
  } catch (err) {
    next(err);
  }
});

// POST /api/settings/connections/ai/models - Checks an API key by listing its models
router.post('/connections/ai/models', authenticate, requireRole('admin'), async (req, res, next) => {
  try {
    res.json(await connections.listModels(req.body || {}));
  } catch (err) {
    next(err);
  }
});

// PUT /api/settings/connections/:section - smtp, imap, notifications, ollama or ai
router.put('/connections/:section', authenticate, requireRole('admin'), async (req, res, next) => {
  try {
    res.json(await connections.save(req.params.section, req.body || {}, req.user.id));
  } catch (err) {
    next(err);
  }
});

// GET /api/settings/:key
router.get('/:key', authenticate, async (req, res, next) => {
  try {
    const result = await db.query('SELECT key, value, description, is_encrypted FROM settings WHERE key = $1', [req.params.key]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Setting not found' });
    }

    const setting = result.rows[0];
    if (setting.is_encrypted) {
      setting.value = '********';
    }

    res.json({ setting });
  } catch (err) {
    next(err);
  }
});

// PUT /api/settings/:key
router.put('/:key', authenticate, requireRole('admin'), async (req, res, next) => {
  try {
    const { value, description } = req.body;

    if (value === undefined) {
      return res.status(400).json({ error: 'value is required' });
    }
    if (isReserved(req.params.key)) return res.status(400).json({ error: 'Use /settings/connections/:section' });

    const result = await db.query(
      `INSERT INTO settings (key, value, description, updated_by)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (key) DO UPDATE SET value = $2, description = COALESCE($3, settings.description), updated_by = $4, updated_at = NOW()
       RETURNING key, value, description`,
      [req.params.key, JSON.stringify(value), description, req.user.id]
    );

    await db.query(
      'INSERT INTO activity_logs (user_id, action, entity_type, details) VALUES ($1, $2, $3, $4)',
      [req.user.id, 'setting_updated', 'setting', JSON.stringify({ key: req.params.key })]
    );

    res.json({ setting: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

// PUT /api/settings - Bulk update settings
router.put('/', authenticate, requireRole('admin'), async (req, res, next) => {
  try {
    const { settings } = req.body;

    if (!settings || typeof settings !== 'object') {
      return res.status(400).json({ error: 'settings object is required' });
    }
    if (Object.keys(settings).some(isReserved)) return res.status(400).json({ error: 'Use /settings/connections/:section' });

    await db.transaction(async (client) => {
      for (const [key, value] of Object.entries(settings)) {
        await client.query(
          `INSERT INTO settings (key, value, updated_by)
           VALUES ($1, $2, $3)
           ON CONFLICT (key) DO UPDATE SET value = $2, updated_by = $3, updated_at = NOW()`,
          [key, JSON.stringify(value), req.user.id]
        );
      }
    });

    res.json({ message: 'Settings updated' });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
