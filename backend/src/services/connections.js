// Mail servers, alert addresses and AI platforms entered in the dashboard. A saved section replaces the
// environment variables of that section; clearing its host brings them back. Passwords and keys are stored encrypted.
const crypto = require('crypto');
const validator = require('validator');
const config = require('../config/env');
const db = require('../config/database');
const settings = require('./settings');
const smtpService = require('./smtp');
const providers = require('./ai-providers');

const KEY = 'connections';
const MAIL = ['smtp', 'imap'];
const WITH_PASSWORD = [...MAIL, 'whatsapp', 'openwa'];
const fromEnv = structuredClone({ smtp: config.smtp, imap: config.imap, notifications: config.notifications, whatsapp: config.whatsapp, openwa: config.openwa, ai: config.ai });

const bad = (message) => Object.assign(new Error(message), { status: 400 });
const text = (value, max = 255) => String(value ?? '').trim().substring(0, max);

const encryptionKey = () => crypto.hkdfSync('sha256', config.security.encryptionSecret, '', 'connections', 32);

const encrypt = (value) => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(encryptionKey()), iv);
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((part) => part.toString('base64')).join('.');
};

const decrypt = (value) => {
  const [iv, tag, data] = value.split('.').map((part) => Buffer.from(part, 'base64'));
  const decipher = crypto.createDecipheriv('aes-256-gcm', Buffer.from(encryptionKey()), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
};

const readSaved = async () => (await settings.get(KEY, null)) || {};

// Puts the saved values into `config`, where the mail services read them.
const load = async () => {
  const saved = await readSaved();
  for (const section of Object.keys(fromEnv)) {
    const values = { ...fromEnv[section], ...saved[section] };
    if (WITH_PASSWORD.includes(section) && saved[section]) {
      try {
        // A section that holds no password of its own, only the id of the linked phone, keeps the server's.
        if ('password' in saved[section]) values.password = saved[section].password ? decrypt(saved[section].password) : '';
      } catch {
        // The key changed. Enter the password again in Settings.
        console.error(`The saved ${section.toUpperCase()} password cannot be decrypted. Enter it again in Settings > Connections.`);
        values.password = '';
      }
    }
    if (section === 'ai') {
      values.keys = {};
      for (const [provider, key] of Object.entries(saved.ai?.keys || {})) {
        try {
          values.keys[provider] = decrypt(key);
        } catch {
          console.error(`The saved ${provider} key cannot be decrypted. Enter it again in Settings > Connections.`);
        }
      }
    }
    Object.assign(config[section], values);
  }
  smtpService.reset();
};

// What the dashboard may see: never a password.
const describe = async () => {
  const saved = await readSaved();
  const view = (section) => {
    const { password, ...rest } = config[section];
    return { ...rest, has_password: Boolean(password), source: saved[section] ? 'dashboard' : 'server' };
  };
  return {
    smtp: view('smtp'),
    imap: view('imap'),
    whatsapp: view('whatsapp'),
    openwa: view('openwa'),
    notifications: { ...config.notifications },
    ollama: { model: (await settings.getEdited('ollama_config'))?.model || config.ollama.model },
    ai: {
      provider: config.ai.provider, model: config.ai.model, writing: config.ai.writing,
      providers: Object.entries(providers.PROVIDERS).map(([id, { label, defaultModel }]) => (
        { id, label, defaultModel, has_key: Boolean(config.ai.keys[id]) })),
    },
  };
};

const mailSection = (section, input) => {
  const host = text(input.host).toLowerCase();
  if (!host) return null;
  if (!/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(host)) throw bad('Enter the server as a name only, such as mail.example.com');
  const port = Number(input.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw bad('Port must be between 1 and 65535');

  const values = { host, port, secure: input.secure === true, user: text(input.user) };
  const current = config[section];
  let password = typeof input.password === 'string' ? input.password : '';
  if (!password && current.password) {
    // Otherwise a stored password could be sent to somebody else's server.
    if (current.host !== host || current.user !== values.user) throw bad('Enter the password again when you change the server or user name');
    password = current.password;
  }
  if (values.user && !password) throw bad('Password is required');
  values.password = password && encrypt(password);

  if (section === 'smtp') {
    values.fromName = text(input.fromName).replace(/[\r\n]+/g, ' ');
    values.fromEmail = text(input.fromEmail);
    if (!validator.isEmail(values.fromEmail || values.user)) throw bad('Enter a valid sender email');
  } else {
    if (!values.user) throw bad('User name is required');
    values.mailbox = text(input.mailbox) || 'INBOX';
  }
  return values;
};

const whatsappSection = (input) => {
  const phone = (value, name) => {
    const number = text(value).replace(/^whatsapp:/i, '').replace(/[\s().-]/g, '');
    if (number && !/^\+[1-9]\d{7,14}$/.test(number)) throw bad(`Enter the ${name} number with its country code, such as +919876543210`);
    return number;
  };
  const values = {
    accountSid: text(input.accountSid), from: phone(input.from, 'sender'), to: phone(input.to, 'WhatsApp'), contentSid: text(input.contentSid),
  };
  if (!Object.values(values).some(Boolean)) return null;
  if (values.accountSid && !/^AC[0-9a-f]{32}$/i.test(values.accountSid)) throw bad('The Account SID starts with AC and has 34 characters');
  if (values.contentSid && !/^HX[0-9a-f]{32}$/i.test(values.contentSid)) throw bad('The template SID starts with HX and has 34 characters');
  let password = typeof input.password === 'string' ? input.password.trim() : '';
  if (!password && config.whatsapp.accountSid === values.accountSid) password = config.whatsapp.password;
  values.password = password && encrypt(password);
  return values;
};

// The owner's own OpenWA server. Its API key is kept like a password.
const openwaSection = (input, saved = {}) => {
  const daily = Number(input.daily ?? 10);
  if (!Number.isInteger(daily) || daily < 1 || daily > 50) throw bad('Messages per day must be between 1 and 50');
  const options = { message: text(input.message, 1000), auto: input.auto === true, daily };
  // The dashboard sends no address or key: those belong to whoever runs the server. Only the options change.
  if (input.url === undefined) {
    if (!config.openwa.url || !config.openwa.password) throw bad('WhatsApp is not switched on for this server yet');
    return { ...saved, ...options };
  }
  const url = text(input.url, 500).replace(/\/+$/, '');
  if (!url) return null;
  if (!validator.isURL(url, { protocols: ['http', 'https'], require_protocol: true, require_tld: false })) {
    throw bad('Enter the address of your OpenWA server, such as http://openwa:2785');
  }
  // The session is made by "Connect WhatsApp". It belongs to one server.
  const session = config.openwa.url === url ? config.openwa.session : '';
  let password = typeof input.password === 'string' ? input.password.trim() : '';
  if (!password && config.openwa.password) {
    // Otherwise a stored key could be sent to somebody else's server.
    if (config.openwa.url !== url) throw bad('Enter the API key again when you change the server address');
    password = config.openwa.password;
  }
  if (!password) throw bad('API key is required');
  return { url, session, password: encrypt(password), ...options };
};

const aiSection = (input) => {
  const provider = text(input.provider);
  if (provider && !Object.hasOwn(providers.PROVIDERS, provider)) throw bad('Unknown AI platform');
  const keys = { ...config.ai.keys };
  const key = typeof input.key === 'string' ? input.key.trim() : '';
  if (key) keys[provider] = key;
  if (input.remove_key === true) delete keys[provider];
  else if (provider && !keys[provider]) throw bad('API key is required');
  const inUse = provider && keys[provider];
  return {
    provider: inUse ? provider : '',
    model: inUse ? text(input.model, 200) : '',
    writing: Boolean(inUse) && input.writing === true,
    keys: Object.fromEntries(Object.entries(keys).map(([name, value]) => [name, encrypt(value)])),
  };
};

// The models a key can use. Takes the key being typed, or else the saved one.
const listModels = async ({ provider, key }) => {
  if (!Object.hasOwn(providers.PROVIDERS, String(provider))) throw bad('Unknown AI platform');
  const used = (typeof key === 'string' && key.trim()) || config.ai.keys[provider];
  if (!used) throw bad('API key is required');
  return { models: await providers.listModels(provider, used) };
};

const save = async (section, input, userId) => {
  if (section === 'ollama') {
    const model = text(input.model, 100);
    if (!/^[\w./:-]*$/.test(model)) throw bad('Enter a model name such as qwen2.5:3b');
    await db.query(
      `INSERT INTO settings (key, value, updated_by) VALUES ('ollama_config', $1, $2)
       ON CONFLICT (key) DO UPDATE SET value = $1, updated_by = $2, updated_at = NOW()`,
      [JSON.stringify({ model }), userId]
    );
  } else {
    let values;
    if (WITH_PASSWORD.includes(section) || section === 'ai') {
      if (!config.security.encryptionSecret) {
        throw Object.assign(new Error('Set JWT_SECRET on the backend first. Passwords and keys are encrypted with it.'), { status: 503 });
      }
      if (section === 'ai') values = aiSection(input);
      else if (section === 'openwa') values = openwaSection(input, (await readSaved()).openwa);
      else values = section === 'whatsapp' ? whatsappSection(input) : mailSection(section, input);
    } else if (section === 'notifications') {
      values = { email1: text(input.email1), email2: text(input.email2) };
      for (const email of Object.values(values)) if (email && !validator.isEmail(email)) throw bad(`${email} is not a valid email`);
    } else {
      throw Object.assign(new Error('Unknown section'), { status: 404 });
    }
    // Merged in the database so that saving one section never undoes another.
    await db.query(
      `INSERT INTO settings (key, value, description, is_encrypted, updated_by)
       VALUES ($1, jsonb_strip_nulls($2::jsonb), 'Mail servers, alert addresses and AI platforms', true, $3)
       ON CONFLICT (key) DO UPDATE SET value = jsonb_strip_nulls(settings.value || $2::jsonb), updated_by = $3, updated_at = NOW()`,
      [KEY, JSON.stringify({ [section]: values }), userId]
    );
    await load();
  }
  await db.query(
    'INSERT INTO activity_logs (user_id, action, entity_type, details) VALUES ($1, $2, $3, $4)',
    [userId, 'setting_updated', 'setting', JSON.stringify({ key: `${KEY}.${section}` })]
  );
  return describe();
};

// The session that "Connect WhatsApp" made on the OpenWA server.
const rememberOpenwaSession = async (session) => {
  await db.query(
    `INSERT INTO settings (key, value, description, is_encrypted) VALUES ($1, $2::jsonb, 'Mail servers, alert addresses and AI platforms', true)
     ON CONFLICT (key) DO UPDATE SET value = jsonb_set(settings.value, '{openwa}', COALESCE(settings.value->'openwa', '{}'::jsonb) || $3::jsonb), updated_at = NOW()`,
    [KEY, JSON.stringify({ openwa: { session } }), JSON.stringify({ session })]
  );
  await load();
};

module.exports = { KEY, load, describe, save, listModels, rememberOpenwaSession };
