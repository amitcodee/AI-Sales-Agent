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

  // Bad enum value, malformed UUID/number/date, negative LIMIT/OFFSET, value too long, missing column
  if (['23514', '22P02', '22007', '22008', '22003', '2201W', '2201X', '22001', '23502'].includes(err.code)) {
    return res.status(400).json({ error: 'Invalid value in request' });
  }

  if (err.status >= 400 && err.status < 500) {
    return res.status(err.status).json({ error: err.message });
  }

  // An upstream service (AI, SMTP, IMAP, a lead's website) failed. The message is safe and useful to show.
  if (err.status === 502 || err.status === 503) {
    return res.status(err.status).json({ error: err.message });
  }

  res.status(500).json({
    error: config.nodeEnv === 'development' ? err.message : 'Internal server error',
  });
};

module.exports = errorHandler;
