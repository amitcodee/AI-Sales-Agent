const express = require('express');
const db = require('../config/database');
const { authenticateWebhook } = require('../middleware/auth');
const ollamaService = require('../services/ollama');
const emailVerifier = require('../services/email-verifier');
const smtpService = require('../services/smtp');
const notificationService = require('../services/notification');

const router = express.Router();

// All webhook routes require webhook secret
router.use(authenticateWebhook);

// POST /api/webhooks/leads - Receive leads from n8n
router.post('/leads', async (req, res, next) => {
  try {
    const leads = Array.isArray(req.body) ? req.body : [req.body];
    const results = { created: 0, duplicates: 0, errors: [] };

    for (const lead of leads) {
      try {
        if (!lead.company_name) continue;

        if (lead.website) {
          const existing = await db.query('SELECT id FROM leads WHERE website = $1', [lead.website]);
          if (existing.rows.length > 0) { results.duplicates++; continue; }
        }

        const result = await db.query(
          `INSERT INTO leads (company_name, website, industry, location_country, location_city,
            company_size, business_type, source, source_url, tags)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
          [lead.company_name, lead.website, lead.industry, lead.location_country,
           lead.location_city, lead.company_size, lead.business_type,
           lead.source || 'n8n_discovery', lead.source_url, lead.tags || []]
        );
        results.created++;
      } catch (err) {
        if (err.code === '23505') results.duplicates++;
        else results.errors.push(err.message);
      }
    }

    await db.query(
      `INSERT INTO workflow_executions (workflow_name, status, items_processed, completed_at, duration_ms)
       VALUES ('lead_discovery', 'completed', $1, NOW(), 0)`,
      [results.created]
    );

    res.json(results);
  } catch (err) {
    next(err);
  }
});

// POST /api/webhooks/research - Store research results from n8n
router.post('/research', async (req, res, next) => {
  try {
    const { lead_id, ...data } = req.body;

    if (!lead_id) {
      return res.status(400).json({ error: 'lead_id required' });
    }

    const result = await db.query(
      `INSERT INTO research (lead_id, summary, services_offered, pain_points, opportunities,
        tech_stack, website_issues, seo_issues, mobile_issues, missing_features,
        ai_model_used, research_status, researched_at, raw_data)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'completed',NOW(),$12) RETURNING *`,
      [lead_id, data.summary, data.services_offered || [], data.pain_points || [],
       data.opportunities || [], data.tech_stack || [], data.website_issues || [],
       data.seo_issues || [], data.mobile_issues || [], data.missing_features || [],
       data.ai_model_used, data.raw_data || {}]
    );

    await db.query(`UPDATE leads SET status = 'researched' WHERE id = $1 AND status IN ('new','qualified')`, [lead_id]);

    res.json({ research: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

// POST /api/webhooks/verify-email - Verify an email
router.post('/verify-email', async (req, res, next) => {
  try {
    const { contact_id, email } = req.body;

    if (!email) {
      return res.status(400).json({ error: 'email required' });
    }

    const verification = await emailVerifier.verify(email);

    if (contact_id) {
      await db.query(
        `INSERT INTO email_verifications (contact_id, email, syntax_valid, domain_valid,
          mx_found, mx_records, is_disposable, is_role_based, is_free_provider,
          confidence_score, verification_method)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [contact_id, verification.email, verification.syntax_valid, verification.domain_valid,
         verification.mx_found, JSON.stringify(verification.mx_records), verification.is_disposable,
         verification.is_role_based, verification.is_free_provider, verification.confidence_score,
         verification.verification_method]
      );

      const newStatus = verification.confidence_score >= 60 ? 'verified' : 'invalid';
      await db.query('UPDATE contacts SET status = $1 WHERE id = $2', [newStatus, contact_id]);
    }

    res.json({ verification });
  } catch (err) {
    next(err);
  }
});

// POST /api/webhooks/generate-email - Generate email via Ollama
router.post('/generate-email', async (req, res, next) => {
  try {
    const { campaign_id, contact_id, lead_id, email_type } = req.body;

    if (!campaign_id || !contact_id) {
      return res.status(400).json({ error: 'campaign_id and contact_id required' });
    }

    // Gather data
    const [contactR, leadR, researchR] = await Promise.all([
      db.query('SELECT * FROM contacts WHERE id = $1', [contact_id]),
      lead_id ? db.query('SELECT * FROM leads WHERE id = $1', [lead_id]) : { rows: [] },
      lead_id ? db.query('SELECT * FROM research WHERE lead_id = $1 ORDER BY created_at DESC LIMIT 1', [lead_id]) : { rows: [] },
    ]);

    const contact = contactR.rows[0];
    const lead = leadR.rows[0] || {};
    const research = researchR.rows[0] || {};

    const type = email_type || 'initial';
    let emailData;

    if (type === 'initial') {
      emailData = await ollamaService.generateColdEmail({
        contactName: contact.full_name,
        companyName: lead.company_name,
        industry: lead.industry,
        website: lead.website,
        painPoints: research.pain_points,
        opportunities: research.opportunities,
      });
    } else {
      // Get previous email for context
      const prevEmail = await db.query(
        `SELECT subject, body FROM email_messages WHERE campaign_id = $1 ORDER BY created_at DESC LIMIT 1`,
        [campaign_id]
      );

      emailData = await ollamaService.generateFollowUp({
        contactName: contact.full_name,
        companyName: lead.company_name,
        originalSubject: prevEmail.rows[0]?.subject || 'Our services',
        previousEmailSummary: (prevEmail.rows[0]?.body || '').substring(0, 200),
        followUpNumber: type === 'follow_up_1' ? 1 : type === 'follow_up_2' ? 2 : 3,
      });
    }

    // Store the message
    const msg = await db.query(
      `INSERT INTO email_messages (campaign_id, contact_id, email_type, subject, body,
        to_email, ai_model_used, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'pending_approval') RETURNING *`,
      [campaign_id, contact_id, type, emailData.subject, emailData.body,
       contact.email, ollamaService.model]
    );

    res.json({ message: msg.rows[0] });
  } catch (err) {
    next(err);
  }
});

// POST /api/webhooks/send-email - Send an approved email
router.post('/send-email', async (req, res, next) => {
  try {
    const { message_id } = req.body;

    if (!message_id) {
      return res.status(400).json({ error: 'message_id required' });
    }

    const msgResult = await db.query('SELECT * FROM email_messages WHERE id = $1', [message_id]);
    if (msgResult.rows.length === 0) {
      return res.status(404).json({ error: 'Message not found' });
    }

    const msg = msgResult.rows[0];
    if (!['approved', 'queued'].includes(msg.status)) {
      return res.status(400).json({ error: `Message status is ${msg.status}, must be approved or queued` });
    }

    const result = await smtpService.sendEmail(msg);

    // Update campaign
    await db.query(
      `UPDATE email_campaigns SET status = 'sent', total_emails_sent = total_emails_sent + 1
       WHERE id = $1 AND status NOT IN ('replied')`,
      [msg.campaign_id]
    );

    // Update lead status
    const campaign = await db.query('SELECT lead_id FROM email_campaigns WHERE id = $1', [msg.campaign_id]);
    if (campaign.rows[0]?.lead_id) {
      await db.query(
        `UPDATE leads SET status = 'contacted' WHERE id = $1 AND status IN ('new','qualified','researched')`,
        [campaign.rows[0].lead_id]
      );
    }

    res.json(result);
  } catch (err) {
    next(err);
  }
});

// POST /api/webhooks/reply - Process an incoming reply from n8n IMAP
router.post('/reply', async (req, res, next) => {
  try {
    const reply = req.body;

    if (!reply.from_email) {
      return res.status(400).json({ error: 'from_email required' });
    }

    // Check duplicate
    if (reply.imap_message_id) {
      const existing = await db.query('SELECT id FROM replies WHERE imap_message_id = $1', [reply.imap_message_id]);
      if (existing.rows.length > 0) {
        return res.status(409).json({ error: 'Reply already exists' });
      }
    }

    // Try to match to campaign
    const imapService = require('../services/imap');
    const match = await imapService.matchToCampaign(reply);

    const result = await db.query(
      `INSERT INTO replies (campaign_id, message_id, contact_id, lead_id, from_email, from_name,
        subject, body_text, imap_message_id, in_reply_to, references_header, received_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
      [match?.campaign_id, match?.message_id, match?.contact_id, match?.lead_id,
       reply.from_email, reply.from_name, reply.subject, reply.body_text,
       reply.imap_message_id, reply.in_reply_to, reply.references_header,
       reply.received_at || new Date()]
    );

    // If matched, pause follow-ups
    if (match?.campaign_id) {
      await db.query(
        `UPDATE follow_up_schedules SET status = 'cancelled', cancel_reason = 'reply_received'
         WHERE campaign_id = $1 AND status = 'scheduled'`,
        [match.campaign_id]
      );
      await db.query(
        `UPDATE email_campaigns SET status = 'replied' WHERE id = $1`,
        [match.campaign_id]
      );
    }

    res.json({ reply: result.rows[0], matched: !!match });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
