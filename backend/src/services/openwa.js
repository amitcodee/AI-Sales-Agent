// WhatsApp messages to leads through the owner's own OpenWA server (https://github.com/rmyndharis/OpenWA).
// OpenWA drives a normal WhatsApp account, which WhatsApp may restrict for writing to strangers.
// So: one message per business, few a day, never to a number that is not on WhatsApp.
const config = require('../config/env');

const DEFAULT_MESSAGE = 'Hello, I sent you an email about the {company} website. I design and improve websites for local businesses. May I send you two or three ideas for yours? If you would rather not hear from me, just say so.';

const fail = (message, status = 502) => Object.assign(new Error(message), { status });

// The server is known. Enough to link a phone.
const hasServer = () => Boolean(config.openwa.url && config.openwa.password);
// A phone was linked too. Needed to send.
const isSet = () => Boolean(hasServer() && config.openwa.session);

// path: below /api. A body makes it a POST.
const call = async (path, body) => {
  if (!hasServer()) throw fail('Enter the address and API key of your OpenWA server under Settings > Connections first', 400);
  const { url, session, password } = config.openwa;
  let res;
  try {
    res = await fetch(`${url}/api${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'X-API-Key': password, ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
      // OpenWA pauses before a send to look like typing.
      signal: AbortSignal.timeout(45000),
    });
  } catch (err) {
    throw fail(err.name === 'TimeoutError' ? 'OpenWA did not answer in time' : `Cannot reach OpenWA at ${url}`);
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 || res.status === 403) throw fail('OpenWA refused the API key. It needs the role "operator" or "admin"');
  if (res.status === 429) throw fail('OpenWA is holding messages back to protect the number. Try again later', 429);
  if (!res.ok) {
    const error = fail(res.status === 404 ? `OpenWA has no session "${session}". Connect WhatsApp again in Settings > Connections`
      : `OpenWA error ${res.status}${data.message ? `: ${String(data.message).substring(0, 200)}` : ''}`);
    throw Object.assign(error, { upstream: res.status });
  }
  return data;
};

const request = (path, body) => {
  if (!isSet()) throw fail('Connect WhatsApp under Settings > Connections first', 400);
  return call(`/sessions/${encodeURIComponent(config.openwa.session)}${path}`, body);
};

// { ready, status, phone }
const status = async () => {
  const session = await request('');
  return { ready: session.status === 'ready', status: session.status || 'unknown', phone: session.phone || null };
};

// US and Canadian numbers come from websites without the country code.
const numberOf = (phone) => {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length === 10) return `1${digits}`;
  return digits.length >= 11 && digits.length <= 15 ? digits : '';
};

const OPT_OUT = 'If you would rather not hear from me, just say so.';
// The owner's own text, or the standard one. `written` is a message the AI wrote for this business.
const messageFor = (lead, written = '') => (written
  ? `${written} ${OPT_OUT}`
  : (config.openwa.message || DEFAULT_MESSAGE).replace(/\{company\}/gi, lead.company_name));

// { exists, chatId }
const check = async (number) => {
  const found = await request(`/contacts/check/${number}`);
  return { exists: found.exists === true, chatId: typeof found.whatsappId === 'string' && found.whatsappId ? found.whatsappId : `${number}@c.us` };
};

const sendText = (chatId, text) => request('/messages/send-text', { chatId, text });

// ---- Linking a phone, from the dashboard

const SESSION_NAME = 'sales-agent';
const RUNNING = ['initializing', 'qr_ready', 'authenticating', 'ready'];

// { ready, status, phone, qr }. qr is an image (data URL) to scan while the session waits for a phone.
const link = async () => {
  const session = await status();
  if (session.status !== 'qr_ready') return { ...session, qr: null };
  // Between two QR codes there is a moment without one. The dashboard asks again.
  const qr = await request('/qr').then((data) => data.qrCode || null, () => null);
  return { ...session, qr };
};

// Makes sure OpenWA has a session for this app and that it is started. `remember` stores its id.
const connect = async (remember) => {
  let id = config.openwa.session;
  if (id) {
    await call(`/sessions/${encodeURIComponent(id)}`).catch((err) => {
      if (err.upstream !== 404) throw err;
      id = '';
    });
  }
  if (!id) {
    const existing = await call(`/sessions?name=${SESSION_NAME}`);
    id = (Array.isArray(existing) && existing[0]?.id) || (await call('/sessions', { name: SESSION_NAME })).id;
    if (!id) throw fail('OpenWA did not create a session');
    await remember(String(id));
  }
  const session = await status();
  if (!RUNNING.includes(session.status)) {
    // Somebody else may have started it a moment ago.
    await request('/start', {}).catch((err) => { if (err.upstream !== 400) throw err; });
  }
  return link();
};

// A code to type on the phone, for when the QR code cannot be scanned.
const pairingCode = async (phone) => {
  const phoneNumber = String(phone || '').replace(/\D/g, '');
  if (!/^[1-9]\d{9,14}$/.test(phoneNumber)) throw fail('Enter the phone number with its country code, such as +919876543210', 400);
  const data = await request('/pairing-code', { phoneNumber }).catch((err) => {
    if (err.upstream === 409) throw fail('WhatsApp is not ready for a code yet. Wait a few seconds and try again', 409);
    if (err.upstream === 400) throw fail('A code is not possible now: the phone is already linked, or the connection was not started. Press "Connect WhatsApp" first', 400);
    throw err;
  });
  if (!data.pairingCode) throw fail('OpenWA did not return a code');
  return { code: String(data.pairingCode) };
};

// Unlinks the phone. Linking again needs a new scan.
const disconnect = async () => {
  await request('/logout', {}).catch((err) => { if (![400, 409].includes(err.upstream)) throw err; });
  return { ready: false, status: 'disconnected', phone: null, qr: null };
};

module.exports = {
  DEFAULT_MESSAGE, hasServer, isSet, status, numberOf, messageFor, check, sendText, link, connect, pairingCode, disconnect,
};
