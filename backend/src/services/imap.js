const { ImapFlow } = require('imapflow');
const { simpleParser } = require('mailparser');
const config = require('../config/env');
const db = require('../config/database');

const MESSAGE_ID = /<[^<>\s@]{1,500}@[^<>\s]{1,500}>/g;
const BOUNCE_SENDER = /^(mailer-daemon|postmaster)@/i;

const messageIds = (...values) => [...new Set(values.flat().filter(Boolean).join(' ').match(MESSAGE_ID) || [])];

// Drops the quoted original so the AI judges only what the person wrote.
const stripQuoted = (text) => {
  const lines = text.split(/\r?\n/);
  const cut = lines.findIndex((line, i) =>
    /^\s*-{2,}\s*(original message|forwarded message)/i.test(line) ||
    /^\s*_{10,}\s*$/.test(line) ||
    (/^\s*On .+/.test(line) && [line, `${line} ${lines[i + 1] || ''}`].some((l) => /wrote:\s*$/.test(l))));
  const kept = (cut >= 0 ? lines.slice(0, cut) : lines).filter((line) => !/^\s*>/.test(line)).join('\n').trim();
  return kept || text.trim();
};

class ImapService {
  createClient() {
    if (!config.imap.host) {
      throw Object.assign(new Error('IMAP not configured. Add it in Settings > Connections'), { status: 503 });
    }

    const client = new ImapFlow({
      host: config.imap.host,
      port: config.imap.port,
      secure: config.imap.secure,
      auth: { user: config.imap.user, pass: config.imap.password },
      logger: false,
      connectionTimeout: 15000,
    });
    // Without a listener a dropped connection would crash the process.
    client.on('error', (err) => console.error('IMAP connection error:', err.message));
    return client;
  }

  async testConnection() {
    try {
      const client = this.createClient();
      await client.connect();
      await client.logout();
      return { success: true };
    } catch (err) {
      return { success: false, error: err.responseText || err.message };
    }
  }

  async parseMessage(source) {
    const mail = await simpleParser(source, { skipImageLinks: true });
    const from = mail.from?.value?.[0] || {};
    const header = (name) => String(mail.headers.get(name) || '').toLowerCase();
    const text = mail.text || '';
    const raw = source.toString('latin1');
    const isBounce = BOUNCE_SENDER.test(from.address || '') || /report-type="?delivery-status/i.test(raw);
    const autoSubmitted = header('auto-submitted');

    return {
      imap_message_id: mail.messageId || null,
      from_email: (from.address || '').toLowerCase(),
      from_name: from.name || '',
      subject: mail.subject || '',
      body_text: (isBounce ? text : stripQuoted(text)).substring(0, 10000),
      in_reply_to: mail.inReplyTo || null,
      references_header: [mail.references || []].flat().join(' ') || null,
      received_at: mail.date || new Date(),
      is_auto_reply: (autoSubmitted !== '' && autoSubmitted !== 'no') || header('x-autoreply') !== '',
      is_bounce: isBounce,
      // Only 5.x.x is permanent. 4.x.x means the server is still trying.
      is_hard_bounce: isBounce && /^status:\s*5\.\d+\.\d+/im.test(raw),
      // A bounce names the message it is about somewhere in its body.
      bounced_ids: isBounce ? messageIds(raw) : [],
    };
  }

  // Finds mail that belongs to a campaign and is not stored yet. The rest of the mailbox is left
  // alone: nothing is marked as read, and bodies of unrelated mail are never downloaded.
  async fetchNewReplies(since = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000)) {
    const client = this.createClient();
    const replies = [];

    try {
      await client.connect();
      const lock = await client.getMailboxLock(config.imap.mailbox);
      try {
        const candidates = await client.fetchAll(
          { since }, { uid: true, envelope: true, headers: ['references'] }
        );
        for (const msg of candidates) {
          const from = msg.envelope?.from?.[0]?.address || '';
          const known = msg.envelope?.messageId && (await db.query(
            'SELECT 1 FROM replies WHERE imap_message_id = $1', [msg.envelope.messageId]
          )).rows.length > 0;
          if (known) continue;

          const isRelevant = BOUNCE_SENDER.test(from) || await this.matchToCampaign({
            from_email: from,
            in_reply_to: msg.envelope?.inReplyTo,
            references_header: msg.headers?.toString(),
            received_at: msg.envelope?.date,
          });
          if (!isRelevant) continue;

          const full = await client.fetchOne(String(msg.uid), { source: true }, { uid: true });
          if (full?.source) replies.push(await this.parseMessage(full.source));
        }
      } finally {
        lock.release();
      }
      await client.logout();
    } catch (err) {
      client.close();
      if (err.status) throw err;
      throw Object.assign(new Error(`IMAP error: ${err.responseText || err.message}`), { status: 502 });
    }

    return replies;
  }

  // Match by thread headers first, then by sender address.
  async matchToCampaign(reply) {
    const select = `SELECT em.id AS message_id, em.campaign_id, em.contact_id, ec.lead_id
       FROM email_messages em
       JOIN email_campaigns ec ON em.campaign_id = ec.id
       JOIN contacts c ON em.contact_id = c.id`;

    const ids = messageIds(reply.in_reply_to, reply.references_header, reply.bounced_ids);
    if (ids.length > 0) {
      const { rows } = await db.query(
        `${select} WHERE em.message_id = ANY($1) ORDER BY em.sent_at DESC NULLS LAST LIMIT 1`, [ids]
      );
      if (rows.length > 0) return rows[0];
    }

    if (reply.from_email && !reply.is_bounce) {
      const { rows } = await db.query(
        `${select} WHERE LOWER(c.email) = $1 AND em.sent_at IS NOT NULL AND em.sent_at <= $2
         ORDER BY em.sent_at DESC LIMIT 1`,
        [reply.from_email.toLowerCase(), reply.received_at || new Date()]
      );
      if (rows.length > 0) return rows[0];
    }

    return null;
  }
}

module.exports = new ImapService();
