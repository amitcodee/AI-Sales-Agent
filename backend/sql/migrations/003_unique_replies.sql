-- Migration 003: One stored row per incoming mail
-- Idempotent. Applied automatically by the backend on startup.

-- The same mail delivered twice at the same moment was stored twice. Keep the first copy.
UPDATE meetings m SET reply_id = keep.id
FROM replies dup JOIN LATERAL (
    SELECT id FROM replies k WHERE k.imap_message_id = dup.imap_message_id ORDER BY k.created_at, k.id LIMIT 1
) keep ON true
WHERE m.reply_id = dup.id AND dup.id <> keep.id;

DELETE FROM replies dup USING replies k
WHERE dup.imap_message_id = k.imap_message_id AND (dup.created_at, dup.id) > (k.created_at, k.id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_replies_imap_message_unique ON replies(imap_message_id) WHERE imap_message_id IS NOT NULL;
