const crypto = require('crypto');
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../../../.env') });

const nodeEnv = process.env.NODE_ENV || 'development';

// The dev fallback and the .env.example placeholder are public, so anyone could forge
// tokens with them. In production use a per-process secret instead.
const jwtSecret = () => {
  const value = process.env.JWT_SECRET;
  if (value && !value.startsWith('CHANGE_ME')) return value;
  if (nodeEnv !== 'production') return value || 'dev-jwt-secret-change-me';
  console.warn('JWT_SECRET is not set. Using a random secret: everyone is logged out on each restart.');
  return crypto.randomBytes(48).toString('hex');
};

const webhookSecret = () => {
  const value = process.env.N8N_WEBHOOK_SECRET || process.env.WEBHOOK_SECRET || '';
  if (nodeEnv === 'production' && value.startsWith('CHANGE_ME')) {
    console.warn('N8N_WEBHOOK_SECRET is still the placeholder. Webhooks are disabled until it is changed.');
    return '';
  }
  return value;
};

const config = {
  nodeEnv,
  admin: {
    email: (process.env.ADMIN_EMAIL || 'admin@salesagent.local').toLowerCase().trim(),
    password: process.env.ADMIN_PASSWORD || '',
  },
  api: {
    port: parseInt(process.env.API_PORT || process.env.PORT, 10) || 3001,
    host: process.env.API_HOST || '0.0.0.0',
  },
  db: {
    host: process.env.POSTGRES_HOST || process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.POSTGRES_PORT || process.env.DB_PORT, 10) || 5432,
    database: process.env.POSTGRES_DB || process.env.DB_NAME || 'ai_sales_agent',
    user: process.env.POSTGRES_USER || process.env.DB_USER || 'sales_agent',
    password: process.env.POSTGRES_PASSWORD || process.env.DB_PASSWORD || '',
  },
  jwt: {
    secret: jwtSecret(),
    expiresIn: process.env.JWT_EXPIRES_IN || '24h',
  },
  bcrypt: {
    rounds: parseInt(process.env.BCRYPT_ROUNDS, 10) || 12,
  },
  ollama: {
    baseUrl: process.env.OLLAMA_BASE_URL || process.env.OLLAMA_HOST || 'http://localhost:11434',
    model: process.env.OLLAMA_MODEL || 'mistral',
    timeout: parseInt(process.env.OLLAMA_TIMEOUT, 10) || 120000,
  },
  // Set in the dashboard only. keys: provider name to API key.
  ai: { provider: '', model: '', writing: false, keys: {} },
  smtp: {
    host: process.env.SMTP_HOST || '',
    port: parseInt(process.env.SMTP_PORT, 10) || 587,
    secure: process.env.SMTP_SECURE === 'true',
    user: process.env.SMTP_USER || '',
    password: process.env.SMTP_PASSWORD || '',
    fromName: process.env.SMTP_FROM_NAME || '',
    fromEmail: process.env.SMTP_FROM_EMAIL || '',
  },
  imap: {
    host: process.env.IMAP_HOST || '',
    port: parseInt(process.env.IMAP_PORT, 10) || 993,
    secure: process.env.IMAP_SECURE !== 'false',
    user: process.env.IMAP_USER || '',
    password: process.env.IMAP_PASSWORD || '',
    mailbox: process.env.IMAP_MAILBOX || 'INBOX',
  },
  notifications: {
    email1: process.env.NOTIFY_EMAIL_1 || process.env.NOTIFICATION_EMAIL_1 || '',
    email2: process.env.NOTIFY_EMAIL_2 || process.env.NOTIFICATION_EMAIL_2 || '',
  },
  whatsapp: {
    accountSid: process.env.TWILIO_ACCOUNT_SID || '',
    password: process.env.TWILIO_AUTH_TOKEN || '',
    from: process.env.TWILIO_WHATSAPP_FROM || '',
    to: process.env.NOTIFY_WHATSAPP || '',
    contentSid: process.env.TWILIO_CONTENT_SID || '',
  },
  // WhatsApp messages to leads through your own OpenWA server. `password` is its API key.
  openwa: {
    url: (process.env.OPENWA_URL || '').replace(/\/+$/, ''),
    session: process.env.OPENWA_SESSION || '',
    password: process.env.OPENWA_API_KEY || '',
    message: '',
    auto: false,
    daily: 10,
  },
  twilioUrl: process.env.TWILIO_API_URL || 'https://api.twilio.com',
  n8n: {
    baseUrl: process.env.N8N_BASE_URL || 'https://n8n.sukeerat.com',
    webhookSecret: webhookSecret(),
  },
  // The backend starts its own jobs on time. "off" leaves that to n8n.
  scheduler: { enabled: (process.env.SCHEDULER || '').toLowerCase() !== 'off' },
  discovery: {
    overpassUrl: process.env.OVERPASS_URL || 'https://overpass-api.de/api/interpreter',
  },
  scraper: {
    // Lead websites are untrusted input: never let them point at internal services.
    allowPrivateHosts: process.env.SCRAPER_ALLOW_PRIVATE_HOSTS === 'true',
  },
  rateLimit: {
    dailyEmailLimit: parseInt(process.env.DAILY_EMAIL_LIMIT, 10) || 50,
    perDomainHourlyLimit: parseInt(process.env.PER_DOMAIN_HOURLY_LIMIT, 10) || 5,
    apiWindowMs: parseInt(process.env.API_RATE_LIMIT_WINDOW || process.env.RATE_LIMIT_WINDOW, 10) || 900000,
    apiMax: parseInt(process.env.API_RATE_LIMIT_MAX || process.env.RATE_LIMIT_MAX, 10) || 1000,
  },
  security: {
    // Encrypts passwords saved in the dashboard. Empty when there is no lasting secret to use.
    encryptionSecret: process.env.JWT_SECRET && !(nodeEnv === 'production' && process.env.JWT_SECRET.startsWith('CHANGE_ME'))
      ? process.env.JWT_SECRET : '',
    corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
    trustProxyHops: parseInt(process.env.TRUST_PROXY_HOPS, 10) || 1,
  },
};

module.exports = config;
