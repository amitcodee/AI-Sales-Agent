const config = require('../config/env');

const errorHandler = (err, req, res, _next) => {
  console.error('Error:', err.message);
  if (config.nodeEnv === 'development') {
    console.error(err.stack);
  }

  if (err.type === 'validation') {
    return res.status(400).json({ error: err.message, details: err.details });
  }

  if (err.type === 'not_found') {
    return res.status(404).json({ error: err.message });
  }

  if (err.type === 'unauthorized') {
    return res.status(401).json({ error: err.message || 'Unauthorized' });
  }

  if (err.type === 'forbidden') {
    return res.status(403).json({ error: err.message || 'Forbidden' });
  }

  if (err.code === '23505') {
    return res.status(409).json({ error: 'Duplicate entry', details: err.detail });
  }

  if (err.code === '23503') {
    return res.status(400).json({ error: 'Referenced record not found', details: err.detail });
  }

  res.status(500).json({
    error: config.nodeEnv === 'development' ? err.message : 'Internal server error',
  });
};

module.exports = errorHandler;
