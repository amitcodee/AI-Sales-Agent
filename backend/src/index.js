const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const config = require('./config/env');
const db = require('./config/database');
const errorHandler = require('./middleware/errorHandler');

const app = express();

// Trust proxy (behind nginx/reverse proxy)
app.set('trust proxy', 1);

// Security middleware
app.use(helmet());
app.use(cors({
  origin: config.security.corsOrigin.split(',').map(s => s.trim()),
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Webhook-Secret'],
}));

// Rate limiting
const limiter = rateLimit({
  windowMs: config.rateLimit.apiWindowMs,
  max: config.rateLimit.apiMax,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later' },
});
app.use('/api/', limiter);

// Body parsing
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// Request logging in dev
if (config.nodeEnv === 'development') {
  app.use((req, _res, next) => {
    if (!req.url.includes('/health')) {
      console.log(`${req.method} ${req.url}`);
    }
    next();
  });
}

// Health check
app.get('/health', async (_req, res) => {
  const dbOk = await db.testConnection().catch(() => false);
  res.json({
    status: dbOk ? 'healthy' : 'degraded',
    timestamp: new Date().toISOString(),
    database: dbOk ? 'connected' : 'disconnected',
    version: '1.0.0',
  });
});

// API routes
app.use('/api/auth', require('./routes/auth'));
app.use('/api/leads', require('./routes/leads'));
app.use('/api/contacts', require('./routes/contacts'));
app.use('/api/research', require('./routes/research'));
app.use('/api/campaigns', require('./routes/campaigns'));
app.use('/api/messages', require('./routes/messages'));
app.use('/api/replies', require('./routes/replies'));
app.use('/api/meetings', require('./routes/meetings'));
app.use('/api/followups', require('./routes/followups'));
app.use('/api/verifications', require('./routes/verifications'));
app.use('/api/analytics', require('./routes/analytics'));
app.use('/api/settings', require('./routes/settings'));
app.use('/api/notifications', require('./routes/notifications'));
app.use('/api/integrations', require('./routes/integrations'));
app.use('/api/activity', require('./routes/activity'));
app.use('/api/webhooks', require('./routes/webhooks'));

// 404 handler
app.use((_req, res) => {
  res.status(404).json({ error: 'Endpoint not found' });
});

// Error handler
app.use(errorHandler);

// Start server
const PORT = config.api.port;
app.listen(PORT, config.api.host, async () => {
  console.log(`AI Sales Agent API running on port ${PORT}`);
  console.log(`Environment: ${config.nodeEnv}`);

  const dbOk = await db.testConnection();
  if (dbOk) {
    await db.autoInit();
  } else {
    console.warn('WARNING: Database connection failed. API will run but database features unavailable.');
  }
});

module.exports = app;
