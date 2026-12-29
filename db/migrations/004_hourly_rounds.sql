-- Migration 004: Send every hour
-- Idempotent. Applied automatically by the backend on startup.

-- 3 was the default that the Sending page stored on every save. Without a number, one round goes out each hour.
UPDATE settings SET value = value - 'rounds'
WHERE key = 'working_hours' AND jsonb_typeof(value) = 'object' AND value->>'rounds' = '3';
