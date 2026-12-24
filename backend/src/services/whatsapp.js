// WhatsApp alerts through Twilio.
const config = require('../config/env');

const FAILED = ['failed', 'undelivered', 'canceled'];
const ARRIVED = ['sent', 'delivered', 'read'];
const HINTS = {
  20003: 'The Account SID or Auth Token is wrong',
  21608: 'A Twilio trial account can only message numbers verified in Twilio',
  63007: 'The sender number is not a WhatsApp sender of this Twilio account',
  63015: 'This phone has not joined the Twilio sandbox, or its 3 days are over. Send the join code again from WhatsApp',
  63016: 'More than 24 hours since you last wrote to the sender number. Write to it again, or set a template',
};

const isReady = () => {
  const { accountSid, password, from, to } = config.whatsapp;
  return Boolean(accountSid && password && from && to);
};

const problem = (code, message) => HINTS[code] || `${message || 'Twilio did not deliver the message'}${code ? ` (${code})` : ''}`;

const request = async (path, form) => {
  const { accountSid, password } = config.whatsapp;
  const res = await fetch(`${config.twilioUrl}/2010-04-01/Accounts/${accountSid}/${path}`, {
    method: form ? 'POST' : 'GET',
    headers: { Authorization: `Basic ${Buffer.from(`${accountSid}:${password}`).toString('base64')}` },
    body: form && new URLSearchParams(form),
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(problem(data.code, data.message || `Twilio error ${res.status}`));
  return data;
};

// Twilio accepts a message first and reports a failure moments later, so look again for a few seconds.
const send = async (title, body, { checks = 5, wait = 1500 } = {}) => {
  if (!isReady()) return { success: false, error: 'WhatsApp is not set up' };
  const { from, to, contentSid } = config.whatsapp;
  // Template variables may not contain line breaks.
  const line = (value, max) => String(value).replace(/\s+/g, ' ').trim().substring(0, max) || '-';
  const content = contentSid
    ? { ContentSid: contentSid, ContentVariables: JSON.stringify({ 1: line(title, 200), 2: line(body, 700) }) }
    : { Body: `*${title}*\n\n${body}`.substring(0, 1500) };
  try {
    let message = await request('Messages.json', { From: `whatsapp:${from}`, To: `whatsapp:${to}`, ...content });
    for (let i = 0; i < checks && ![...FAILED, ...ARRIVED].includes(message.status); i++) {
      await new Promise((resolve) => setTimeout(resolve, wait));
      message = await request(`Messages/${message.sid}.json`);
    }
    if (FAILED.includes(message.status)) return { success: false, error: problem(message.error_code, message.error_message) };
    return { success: true, status: message.status };
  } catch (err) {
    return { success: false, error: err.message };
  }
};

module.exports = { isReady, send };
