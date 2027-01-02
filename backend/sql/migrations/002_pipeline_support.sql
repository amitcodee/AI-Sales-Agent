-- Migration 002: Pipeline support
-- Idempotent. Applied automatically by the backend on startup (see backend/src/config/database.js).

-- Rejected or withdrawn messages need a terminal state so the send queue never picks them up.
ALTER TABLE email_messages DROP CONSTRAINT IF EXISTS email_messages_status_check;
ALTER TABLE email_messages ADD CONSTRAINT email_messages_status_check CHECK (status IN (
    'draft', 'pending_approval', 'approved', 'queued', 'sending',
    'sent', 'delivered', 'opened', 'replied', 'bounced', 'failed', 'cancelled'
));

-- Keep the send log (it backs the rate limits) but let leads with sent emails be deleted.
ALTER TABLE email_send_log DROP CONSTRAINT IF EXISTS email_send_log_message_id_fkey;
ALTER TABLE email_send_log ADD CONSTRAINT email_send_log_message_id_fkey
    FOREIGN KEY (message_id) REFERENCES email_messages(id) ON DELETE SET NULL;

-- Empty strings collided on the unique website index, so only one lead could lack a website.
UPDATE leads SET website = NULL WHERE website = '';

INSERT INTO settings (key, value, description) VALUES
('target_industries', '[]', 'Industries that raise a lead''s qualification score'),
('target_locations', '[]', 'Cities or countries that raise a lead''s qualification score'),
('lead_discovery_config', '{"enabled": false, "areas": [], "categories": [], "limit": 25}', 'OpenStreetMap lead discovery')
ON CONFLICT (key) DO NOTHING;
