const nodemailer = require('nodemailer');
const config = require('../config/env');
const db = require('../config/database');

class SmtpService {
  constructor() {
    this.transporter = null;
  }

  getTransporter() {
    if (!this.transporter && config.smtp.host) {
      this.transporter = nodemailer.createTransport({
        host: config.smtp.host,
        port: config.smtp.port,
        secure: config.smtp.secure,
        auth: {
          user: config.smtp.user,
          pass: config.smtp.password,
        },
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

  async checkDailyLimit() {
    const result = await db.query(
      `SELECT COUNT(*) FROM email_send_log WHERE sent_at >= CURRENT_DATE`,
    );
    return parseInt(result.rows[0].count) < config.rateLimit.dailyEmailLimit;
  }

  async checkDomainLimit(domain) {
    const result = await db.query(
      `SELECT COUNT(*) FROM email_send_log
       WHERE to_domain = $1 AND sent_at >= NOW() - INTERVAL '1 hour'`,
      [domain],
    );
    return parseInt(result.rows[0].count) < config.rateLimit.perDomainHourlyLimit;
  }

  async checkSuppression(email) {
    const result = await db.query(
      'SELECT id FROM email_suppressions WHERE email = $1',
      [email.toLowerCase()],
    );
    return result.rows.length > 0;
  }

  async checkDuplicate(messageId) {
    if (!messageId) return false;
    const result = await db.query(
      'SELECT id FROM email_send_log WHERE message_id = $1',
      [messageId],
    );
    return result.rows.length > 0;
  }

  async sendEmail(messageRecord) {
    const transporter = this.getTransporter();
    if (!transporter) {
      throw new Error('SMTP not configured. Set SMTP_HOST in .env');
    }

    const { id, to_email, subject, body, body_html, from_name, from_email } = messageRecord;
    const domain = to_email.split('@')[1];

    // Safety checks
    const isSuppressed = await this.checkSuppression(to_email);
    if (isSuppressed) {
      throw new Error(`Email ${to_email} is on suppression list`);
    }

    const isDuplicate = await this.checkDuplicate(id);
    if (isDuplicate) {
      throw new Error(`Message ${id} already sent`);
    }

    const withinDailyLimit = await this.checkDailyLimit();
    if (!withinDailyLimit) {
      throw new Error(`Daily email limit (${config.rateLimit.dailyEmailLimit}) reached`);
    }

    const withinDomainLimit = await this.checkDomainLimit(domain);
    if (!withinDomainLimit) {
      throw new Error(`Hourly domain limit for ${domain} reached`);
    }

    // Prepare and send
    const senderName = from_name || config.smtp.fromName || 'Sales Team';
    const senderEmail = from_email || config.smtp.fromEmail;

    const mailOptions = {
      from: `"${senderName}" <${senderEmail}>`,
      to: to_email,
      subject,
      text: body,
      html: body_html || undefined,
      headers: {
        'X-Campaign-ID': messageRecord.campaign_id || '',
        'X-Message-ID': id || '',
        'List-Unsubscribe': `<mailto:${senderEmail}?subject=unsubscribe>`,
      },
    };

    const info = await transporter.sendMail(mailOptions);

    // Log the send
    await db.query(
      `INSERT INTO email_send_log (message_id, to_email, to_domain, status)
       VALUES ($1, $2, $3, $4)`,
      [id, to_email, domain, 'sent'],
    );

    // Update message status
    if (id) {
      await db.query(
        `UPDATE email_messages SET status = 'sent', sent_at = NOW(), message_id = $1, smtp_response = $2
         WHERE id = $3`,
        [info.messageId, JSON.stringify(info.response), id],
      );
    }

    return {
      success: true,
      messageId: info.messageId,
      response: info.response,
    };
  }

  async sendTestEmail(toEmail) {
    const transporter = this.getTransporter();
    if (!transporter) {
      throw new Error('SMTP not configured');
    }

    const info = await transporter.sendMail({
      from: `"${config.smtp.fromName || 'Test'}" <${config.smtp.fromEmail}>`,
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
        from: `"AI Sales Agent" <${config.smtp.fromEmail}>`,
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
