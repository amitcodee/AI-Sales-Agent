const nodemailer = require('nodemailer');
const config = require('../config/env');
const db = require('../config/database');
const settings = require('./settings');

const blocked = (message, code) => Object.assign(new Error(message), { status: 409, code });

class SmtpService {
  constructor() {
    this.transporter = null;
  }

  // After the mail settings change.
  reset() {
    this.transporter?.close();
    this.transporter = null;
  }

  getTransporter() {
    if (!this.transporter && config.smtp.host) {
      this.transporter = nodemailer.createTransport({
        host: config.smtp.host,
        port: config.smtp.port,
        secure: config.smtp.secure,
        auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.password } : undefined,
        connectionTimeout: 15000,
        pool: true,
        maxConnections: 3,
        maxMessages: 10,
        rateDelta: 2000,
        rateLimit: 5,
      });
    }
    return this.transporter;
  }

  async testConnection() {
    const transporter = this.getTransporter();
    if (!transporter) {
      return { success: false, error: 'SMTP not configured' };
    }

    try {
      await transporter.verify();
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }

  // Throws when sending to this domain now would exceed a limit.
  async checkLimits(domain) {
    const limits = await settings.getSendLimits();
    const { rows } = await db.query(
      `WITH day AS (SELECT date_trunc('day', NOW() AT TIME ZONE $2) AT TIME ZONE $2 AS start)
       SELECT COUNT(*) FILTER (WHERE sent_at >= day.start)::int AS today,
              COUNT(*) FILTER (WHERE to_domain = $1 AND sent_at >= NOW() - INTERVAL '1 hour')::int AS domain_hour
       FROM day LEFT JOIN email_send_log ON sent_at >= LEAST(day.start, NOW() - INTERVAL '1 hour')
       GROUP BY day.start`,
      [domain, await settings.getTimezone()],
    );
    if (rows[0].today >= limits.daily) {
      throw blocked(`Daily email limit (${limits.daily}) reached`, 'DAILY_LIMIT');
    }
    if (rows[0].domain_hour >= limits.perDomainHourly) {
      throw blocked(`Hourly limit for ${domain} (${limits.perDomainHourly}) reached`, 'DOMAIN_LIMIT');
    }
  }

  // Emails sent since midnight in the sending time zone.
  async sentToday() {
    const { rows } = await db.query(
      `SELECT COUNT(*)::int AS n FROM email_send_log
       WHERE sent_at >= date_trunc('day', NOW() AT TIME ZONE $1) AT TIME ZONE $1`, [await settings.getTimezone()]
    );
    return rows[0].n;
  }

  async checkSuppression(email) {
    const result = await db.query(
      'SELECT id FROM email_suppressions WHERE email = $1',
      [email.toLowerCase()],
    );
    return result.rows.length > 0;
  }

  // Delivers one message. The caller owns message status; see pipeline.sendMessage.
  async sendEmail(message, { inReplyTo, references } = {}) {
    const transporter = this.getTransporter();
    if (!transporter) {
      throw Object.assign(new Error('SMTP not configured. Add it in Settings > Connections'), { status: 503, code: 'NOT_CONFIGURED' });
    }

    const toEmail = message.to_email.toLowerCase();
    const domain = toEmail.split('@')[1];
    if (await this.checkSuppression(toEmail)) {
      throw blocked(`${toEmail} is on the suppression list`, 'SUPPRESSED');
    }
    await this.checkLimits(domain);

    const senderEmail = message.from_email || config.smtp.fromEmail || config.smtp.user;
    const info = await transporter.sendMail({
      from: { name: message.from_name || config.smtp.fromName || 'Sales Team', address: senderEmail },
      to: toEmail,
      subject: message.subject,
      text: message.body,
      html: message.body_html || undefined,
      inReplyTo,
      references,
      headers: { 'List-Unsubscribe': `<mailto:${senderEmail}?subject=unsubscribe>` },
    });

    return { messageId: info.messageId, response: info.response, domain };
  }

  async sendTestEmail(toEmail) {
    const transporter = this.getTransporter();
    if (!transporter) {
      throw new Error('SMTP not configured');
    }

    const info = await transporter.sendMail({
      from: { name: config.smtp.fromName || 'AI Sales Agent', address: config.smtp.fromEmail || config.smtp.user },
      to: toEmail,
      subject: 'AI Sales Agent - SMTP Test',
      text: 'This is a test email from AI Sales Agent. SMTP is configured correctly.',
    });

    return { success: true, messageId: info.messageId };
  }

  async sendNotification(toEmails, subject, body) {
    const transporter = this.getTransporter();
    if (!transporter) {
      console.warn('SMTP not configured, skipping notification');
      return { success: false, error: 'SMTP not configured' };
    }

    try {
      const info = await transporter.sendMail({
        from: { name: 'AI Sales Agent', address: config.smtp.fromEmail || config.smtp.user },
        to: toEmails.join(', '),
        subject: `[Sales Agent] ${subject}`,
        text: body,
      });
      return { success: true, messageId: info.messageId };
    } catch (err) {
      console.error('Notification send failed:', err.message);
      return { success: false, error: err.message };
    }
  }
}

module.exports = new SmtpService();
