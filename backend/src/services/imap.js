const { ImapFlow } = require('imapflow');
const config = require('../config/env');
const db = require('../config/database');

class ImapService {
  constructor() {
    this.client = null;
  }

  createClient() {
    if (!config.imap.host) {
      throw new Error('IMAP not configured. Set IMAP_HOST in .env');
    }

    return new ImapFlow({
      host: config.imap.host,
      port: config.imap.port,
      secure: config.imap.secure,
      auth: {
        user: config.imap.user,
        pass: config.imap.password,
      },
      logger: false,
    });
  }

  async testConnection() {
    try {
      const client = this.createClient();
      await client.connect();
      await client.logout();
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }

  async fetchNewReplies(since) {
    const client = this.createClient();
    const replies = [];

    try {
      await client.connect();
      const lock = await client.getMailboxLock(config.imap.mailbox);

      try {
        const sinceDate = since || new Date(Date.now() - 24 * 60 * 60 * 1000);

        const messages = client.fetch(
          { since: sinceDate, seen: false },
          {
            envelope: true,
            source: true,
            bodyStructure: true,
            headers: ['in-reply-to', 'references', 'message-id'],
          }
        );

        for await (const msg of messages) {
          const envelope = msg.envelope;

          // Extract text body
          let bodyText = '';
          if (msg.source) {
            bodyText = msg.source.toString();
            // Simple extraction: get text between first blank line and next boundary
            const textMatch = bodyText.match(/\r?\n\r?\n([\s\S]*?)(?:\r?\n--|\r?\n\.\r?\n|$)/);
            if (textMatch) {
              bodyText = textMatch[1].substring(0, 10000);
            }
          }

          const headers = {};
          if (msg.headers) {
            const headerText = msg.headers.toString();
            const inReplyTo = headerText.match(/in-reply-to:\s*(.+)/i);
            const references = headerText.match(/references:\s*(.+)/i);
            if (inReplyTo) headers.inReplyTo = inReplyTo[1].trim();
            if (references) headers.references = references[1].trim();
          }

          replies.push({
            imap_message_id: envelope.messageId,
            from_email: envelope.from?.[0]?.address || '',
            from_name: envelope.from?.[0]?.name || '',
            subject: envelope.subject || '',
            body_text: bodyText,
            in_reply_to: headers.inReplyTo || envelope.inReplyTo,
            references_header: headers.references,
            received_at: envelope.date || new Date(),
          });
        }
      } finally {
        lock.release();
      }

      await client.logout();
    } catch (err) {
      if (client) {
        try { await client.logout(); } catch {}
      }
      throw err;
    }

    return replies;
  }

  // Match a reply to an existing campaign by In-Reply-To or References header
  async matchToCampaign(reply) {
    if (reply.in_reply_to) {
      const result = await db.query(
        `SELECT em.id AS message_id, em.campaign_id, em.contact_id, ec.lead_id
         FROM email_messages em
         JOIN email_campaigns ec ON em.campaign_id = ec.id
         WHERE em.message_id = $1`,
        [reply.in_reply_to]
      );
      if (result.rows.length > 0) {
        return result.rows[0];
      }
    }

    // Try matching by from_email
    if (reply.from_email) {
      const result = await db.query(
        `SELECT em.id AS message_id, em.campaign_id, em.contact_id, ec.lead_id
         FROM email_messages em
         JOIN email_campaigns ec ON em.campaign_id = ec.id
         JOIN contacts c ON em.contact_id = c.id
         WHERE c.email = $1
         ORDER BY em.sent_at DESC LIMIT 1`,
        [reply.from_email.toLowerCase()]
      );
      if (result.rows.length > 0) {
        return result.rows[0];
      }
    }

    return null;
  }
}

module.exports = new ImapService();
