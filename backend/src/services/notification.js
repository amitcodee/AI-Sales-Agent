const config = require('../config/env');
const db = require('../config/database');
const smtpService = require('./smtp');
const whatsapp = require('./whatsapp');

// Only what needs a person goes to WhatsApp. Problems can repeat every few minutes, so at most one an hour of each kind.
const PROBLEMS = ['smtp_error', 'workflow_failure', 'system_alert'];
const WHATSAPP_TYPES = ['meeting_request', 'meeting_confirmed', 'meeting_cancelled', ...PROBLEMS];

class NotificationService {
  getRecipients() {
    const emails = [];
    if (config.notifications.email1) emails.push(config.notifications.email1);
    if (config.notifications.email2) emails.push(config.notifications.email2);
    return emails;
  }

  async send(type, title, body, payload = {}, referenceType = null, referenceId = null) {
    const recipients = this.getRecipients();
    let onWhatsapp = WHATSAPP_TYPES.includes(type) && whatsapp.isReady();
    // Check notification preferences
    try {
      const prefResult = await db.query(
        "SELECT value FROM settings WHERE key = 'notification_preferences'"
      );
      if (prefResult.rows.length > 0) {
        const prefs = typeof prefResult.rows[0].value === 'string'
          ? JSON.parse(prefResult.rows[0].value)
          : prefResult.rows[0].value;
        if (prefs[type] === false) {
          return; // Notification type disabled
        }
      }
    } catch {}

    if (onWhatsapp && PROBLEMS.includes(type)) {
      const recent = await db.query("SELECT 1 FROM notifications WHERE type = $1 AND created_at > NOW() - INTERVAL '1 hour' LIMIT 1", [type]);
      onWhatsapp = recent.rows.length === 0;
    }

    // Record notification
    const notifResult = await db.query(
      `INSERT INTO notifications (type, title, body, payload, reference_type, reference_id, notified_emails, delivery_status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending') RETURNING id`,
      [type, title, body, payload, referenceType, referenceId, recipients]
    );
    const notifId = notifResult.rows[0].id;

    // The email says when WhatsApp failed, or nobody would notice.
    const chat = onWhatsapp ? await whatsapp.send(title, body) : null;
    const chatError = chat && !chat.success ? `WhatsApp: ${chat.error}` : null;
    if (chatError) console.error(chatError);

    if (recipients.length === 0 && chat?.success) {
      await db.query("UPDATE notifications SET delivery_status = 'sent', sent_at = NOW() WHERE id = $1", [notifId]);
      return chat;
    }
    if (recipients.length === 0) {
      await db.query(
        "UPDATE notifications SET delivery_status = 'skipped', error_message = 'No recipients configured' WHERE id = $1",
        [notifId]
      );
      return { success: false, error: 'No recipients configured' };
    }

    // Send email notification
    const result = await smtpService.sendNotification(recipients, title, chatError ? `${body}\n\nThis alert did not reach your WhatsApp. ${chat.error}` : body);

    // Update delivery status
    await db.query(
      `UPDATE notifications SET delivery_status = $1, error_message = $2, sent_at = $3
       WHERE id = $4`,
      [result.success ? 'sent' : 'failed', [result.error, chatError].filter(Boolean).join('; ') || null, result.success ? new Date() : null, notifId]
    );

    return result;
  }

  async notifyNewLead(lead) {
    return this.send(
      'new_lead',
      `New Lead: ${lead.company_name}`,
      `A new lead has been discovered.\n\nCompany: ${lead.company_name}\nWebsite: ${lead.website || 'N/A'}\nIndustry: ${lead.industry || 'N/A'}\nSource: ${lead.source}`,
      { lead_id: lead.id, company_name: lead.company_name },
      'lead', lead.id
    );
  }

  async notifyQualifiedLead(lead, reasons) {
    return this.send(
      'qualified_lead',
      `Qualified Lead: ${lead.company_name}`,
      `Score: ${lead.qualification_score}\nWebsite: ${lead.website || 'N/A'}\n\n${reasons.join('\n')}`,
      { lead_id: lead.id }, 'lead', lead.id
    );
  }

  async notifyBounce(message, reason) {
    return this.send(
      'email_bounced',
      `Email Bounced: ${message.to_email}`,
      `The email "${message.subject}" to ${message.to_email} bounced.\nThe address will not be emailed again.\n\nReason: ${reason}`,
      { message_id: message.id }, 'message', message.id
    );
  }

  async notifyMeetingCancelled(meeting) {
    return this.send(
      'meeting_cancelled',
      `Meeting Cancelled: ${meeting.company_name || meeting.contact_name}`,
      `The meeting with ${meeting.contact_name} (${meeting.contact_email}) was cancelled.`,
      { meeting_id: meeting.id }, 'meeting', meeting.id
    );
  }

  async notifyDailyReport(stats) {
    return this.send(
      'daily_report',
      'Daily Report',
      `Last 24 hours\n- New leads: ${stats.new_leads}\n- Emails sent: ${stats.emails_sent}\n- Replies: ${stats.replies} (${stats.positive_replies} positive)\n- Meetings: ${stats.meetings}\n\nNow\n- Awaiting approval: ${stats.awaiting_approval}\n- Follow-ups scheduled: ${stats.pending_followups}\n- Total leads: ${stats.total_leads}`,
      stats
    );
  }

  async notifyPositiveReply(reply, contact, company) {
    return this.send(
      'positive_reply',
      `Positive Reply from ${company || reply.from_email}`,
      `A positive reply has been received!\n\nFrom: ${reply.from_name || reply.from_email}\nCompany: ${company || 'Unknown'}\nSubject: ${reply.subject}\n\nReply Preview:\n${(reply.body_text || '').substring(0, 500)}`,
      { reply_id: reply.id, from_email: reply.from_email },
      'reply', reply.id
    );
  }

  async notifyMeetingRequest(meeting) {
    return this.send(
      'meeting_request',
      `Meeting Request: ${meeting.company_name || meeting.contact_name}`,
      `A meeting has been requested! Confirm it on the Meetings page.\n\n${meeting.notes ? `${meeting.notes}\n` : ''}Contact: ${meeting.contact_name || 'N/A'}\nEmail: ${meeting.contact_email}\nCompany: ${meeting.company_name || 'N/A'}\nType: ${meeting.meeting_type || 'TBD'}\nProposed: ${[].concat(meeting.proposed_dates || []).join(', ') || 'TBD'} ${meeting.time_zone || ''}\nLink: ${meeting.meeting_link || 'TBD'}`,
      { meeting_id: meeting.id },
      'meeting', meeting.id
    );
  }

  async notifyMeetingConfirmed(meeting) {
    return this.send(
      'meeting_confirmed',
      `Meeting Confirmed: ${meeting.company_name || meeting.contact_name}`,
      `A meeting has been confirmed!\n\nContact: ${meeting.contact_name}\nEmail: ${meeting.contact_email}\nCompany: ${meeting.company_name || 'N/A'}\nDate: ${meeting.confirmed_date}\nTimezone: ${meeting.time_zone || 'N/A'}\nLink: ${meeting.meeting_link || 'TBD'}`,
      { meeting_id: meeting.id },
      'meeting', meeting.id
    );
  }

  async notifyError(errorType, errorMessage, details = {}) {
    return this.send(
      errorType === 'smtp' ? 'smtp_error' : 'workflow_failure',
      `Error: ${errorType}`,
      `An error occurred.\n\nType: ${errorType}\nMessage: ${errorMessage}\nDetails: ${JSON.stringify(details, null, 2)}`,
      { error_type: errorType, error_message: errorMessage, ...details }
    );
  }
}

module.exports = new NotificationService();
