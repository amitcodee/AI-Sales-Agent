// Real database and HTTP; fake AI, mail server, lead website and DNS.
const http = require('http');
const { Client } = require('pg');

const listen = (handler) => new Promise((resolve) => {
  const server = http.createServer(handler).listen(0, '127.0.0.1', () => {
    resolve({ server, url: `http://127.0.0.1:${server.address().port}` });
  });
});
const readBody = async (req) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  return body;
};

const setup = async (dbName) => {
  const connection = {
    host: '127.0.0.1', port: Number(process.env.TEST_POSTGRES_PORT),
    user: process.env.TEST_POSTGRES_USER, password: process.env.TEST_POSTGRES_PASSWORD,
  };
  const admin = new Client({ ...connection, database: 'postgres' });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${dbName}`);
  await admin.query(`CREATE DATABASE ${dbName}`);
  await admin.end();

  // ai.replies: the next answers. ai.down simulates an outage, ai.delay a slow model (ms).
  const ai = { replies: [], prompts: [], down: false, delay: 0 };
  const ollama = await listen(async (req, res) => {
    if (ai.down) return res.writeHead(500).end('model crashed');
    if (req.url === '/api/version') return res.end('{"version":"test"}');
    ai.prompts.push(JSON.parse(await readBody(req)).prompt);
    if (ai.delay) await new Promise((resolve) => setTimeout(resolve, ai.delay));
    const next = ai.replies.shift();
    if (next === undefined) return res.writeHead(500).end('unexpected AI call');
    res.end(JSON.stringify({ response: typeof next === 'string' ? next : JSON.stringify(next), model: 'fake' }));
  });

  const site = { pages: {}, hits: [] };
  const web = await listen((req, res) => {
    site.hits.push(req.url);
    const page = site.pages[req.url];
    if (page === undefined) return res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': req.url === '/robots.txt' ? 'text/plain' : 'text/html' }).end(page);
  });

  const { SMTPServer } = require('smtp-server');
  const { simpleParser } = require('mailparser');
  const mail = { sent: [], reject: null };
  const smtp = new SMTPServer({
    authOptional: true, disabledCommands: ['STARTTLS', 'AUTH'],
    onRcptTo: ({ address }, _session, done) => (mail.reject === address
      ? done(Object.assign(new Error('No such user'), { responseCode: 550 })) : done()),
    onData: (stream, _session, done) => simpleParser(stream).then((m) => { mail.sent.push(m); done(); }, done),
  });
  await new Promise((resolve) => smtp.listen(0, '127.0.0.1', resolve));

  Object.assign(process.env, {
    NODE_ENV: 'test', BCRYPT_ROUNDS: '4', JWT_SECRET: 'test-secret', N8N_WEBHOOK_SECRET: 'hook-secret',
    ADMIN_EMAIL: 'admin@salesagent.local', ADMIN_PASSWORD: 'admin-test-pw',
    POSTGRES_HOST: connection.host, POSTGRES_PORT: String(connection.port), POSTGRES_DB: dbName,
    POSTGRES_USER: connection.user, POSTGRES_PASSWORD: connection.password,
    OLLAMA_BASE_URL: ollama.url, OLLAMA_MODEL: 'fake', OVERPASS_URL: `${web.url}/overpass`,
    SCRAPER_ALLOW_PRIVATE_HOSTS: 'true',
    SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.server.address().port), SMTP_SECURE: 'false', SMTP_USER: '',
    SMTP_FROM_NAME: 'Sam Seller', SMTP_FROM_EMAIL: 'sam@seller.test', IMAP_HOST: '',
    NOTIFY_EMAIL_1: 'boss@seller.test', NOTIFY_EMAIL_2: 'ops@seller.test',
    API_RATE_LIMIT_MAX: '100000', DAILY_EMAIL_LIMIT: '50', PER_DOMAIN_HOURLY_LIMIT: '5',
  });

  const dns = require('dns').promises;
  dns.resolveMx = async (domain) => {
    if (domain.startsWith('nomail')) throw Object.assign(new Error('none'), { code: 'ENOTFOUND' });
    return [{ priority: 10, exchange: `mx.${domain}` }];
  };
  dns.resolve = async () => { throw Object.assign(new Error('none'), { code: 'ENOTFOUND' }); };

  const db = require('../src/config/database');
  await db.autoInit();
  const app = require('../src/index');
  const api = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${api.address().port}/api`;

  let token = '';
  const call = async (method, path, body, headers = { Authorization: `Bearer ${token}` }) => {
    const res = await fetch(base + path, {
      method, headers: { 'Content-Type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  const hook = (path, body = {}, secret = 'hook-secret') => call('POST', `/webhooks/${path}`, body, { 'X-Webhook-Secret': secret });
  const login = async (password = 'admin-test-pw') => {
    const res = await call('POST', '/auth/login', { email: 'admin@salesagent.local', password }, {});
    if (res.body.token) token = res.body.token;
    return res;
  };
  const one = async (sql, params) => (await db.query(sql, params)).rows[0];

  const teardown = async () => {
    require('../src/services/smtp').transporter?.close();
    for (const s of [api, ollama.server, web.server]) { s.closeAllConnections(); s.close(); }
    await new Promise((resolve) => smtp.close(resolve));
    await db.pool.end();
  };
  return { db, one, call, hook, login, ai, site, siteUrl: web.url, mail, teardown };
};

module.exports = { setup };
