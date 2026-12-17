-- ==============================================
-- AI Sales Agent - Seed Data (Development)
-- ==============================================

-- Default admin user (password: admin123 - CHANGE IN PRODUCTION)
-- bcrypt hash of 'admin123' with 12 rounds
INSERT INTO users (email, password_hash, full_name, role) VALUES
('admin@salesagent.local', '$2b$12$LJ3m4ys3Lk0TSwHiVbBDxO8GpWmCnQY9B.m0AOOK0R/JmGsPGMxlO', 'Admin User', 'admin')
ON CONFLICT (email) DO NOTHING;

-- Sample test leads (safe test data)
INSERT INTO leads (company_name, website, industry, location_country, location_city, source, source_url, status, qualification_score) VALUES
('Test Company Alpha', 'https://example-alpha.test', 'Technology', 'United States', 'San Francisco', 'manual_entry', NULL, 'new', 0),
('Test Company Beta', 'https://example-beta.test', 'Marketing', 'United Kingdom', 'London', 'manual_entry', NULL, 'new', 0),
('Test Company Gamma', 'https://example-gamma.test', 'E-commerce', 'Australia', 'Sydney', 'manual_entry', NULL, 'new', 0)
ON CONFLICT DO NOTHING;
