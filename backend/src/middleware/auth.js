const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const config = require('../config/env');
const db = require('../config/database');

const authenticate = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'No token provided' });
    }

    const token = authHeader.substring(7);
    const decoded = jwt.verify(token, config.jwt.secret);

    const result = await db.query(
      'SELECT id, email, full_name, role, is_active FROM users WHERE id = $1',
      [decoded.userId]
    );

    if (result.rows.length === 0 || !result.rows[0].is_active) {
      return res.status(401).json({ error: 'Invalid or inactive user' });
    }

    req.user = result.rows[0];
    if (req.user.role === 'viewer' && req.method !== 'GET' && req.baseUrl !== '/api/auth') {
      return res.status(403).json({ error: 'Viewers have read-only access' });
    }
    next();
  } catch (err) {
    if (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError') {
      return res.status(401).json({ error: 'Invalid or expired token' });
    }
    next(err);
  }
};

const requireRole = (...roles) => {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }
    next();
  };
};

// Webhook auth for n8n calls
const authenticateWebhook = (req, res, next) => {
  const digest = (value) => crypto.createHash('sha256').update(String(value)).digest();
  const secret = req.headers['x-webhook-secret'] || '';
  if (!config.n8n.webhookSecret || !crypto.timingSafeEqual(digest(secret), digest(config.n8n.webhookSecret))) {
    return res.status(401).json({ error: 'Invalid webhook secret' });
  }
  next();
};

module.exports = { authenticate, requireRole, authenticateWebhook };
