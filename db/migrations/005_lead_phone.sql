-- Migration 005: Phone number of a business, and WhatsApp
-- Idempotent. Applied automatically by the backend on startup.

ALTER TABLE leads ADD COLUMN IF NOT EXISTS phone VARCHAR(100);
-- sent, not_on_whatsapp or no_number. Empty: not tried.
ALTER TABLE leads ADD COLUMN IF NOT EXISTS whatsapp_status VARCHAR(30);
ALTER TABLE leads ADD COLUMN IF NOT EXISTS whatsapp_at TIMESTAMPTZ;

-- Research already collected the numbers on each website. The first one becomes the lead's number.
UPDATE leads l SET phone = LEFT(r.raw_data->'phones'->>0, 100)
FROM (SELECT DISTINCT ON (lead_id) lead_id, raw_data FROM research ORDER BY lead_id, created_at DESC) r
WHERE r.lead_id = l.id AND l.phone IS NULL
  AND jsonb_typeof(r.raw_data->'phones') = 'array' AND r.raw_data->'phones'->>0 IS NOT NULL;
