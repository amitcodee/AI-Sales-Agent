-- ==============================================
-- AI Sales Agent - Sample Data (development only)
-- ==============================================
-- Run with: cd backend && npm run db:seed
-- The admin user is NOT created here: the backend creates it on first start
-- from ADMIN_EMAIL / ADMIN_PASSWORD.

INSERT INTO leads (company_name, website, industry, location_country, location_city, source, source_url, status, qualification_score) VALUES
('Test Company Alpha', 'https://example-alpha.test', 'Technology', 'United States', 'San Francisco', 'manual_entry', NULL, 'new', 0),
('Test Company Beta', 'https://example-beta.test', 'Marketing', 'United Kingdom', 'London', 'manual_entry', NULL, 'new', 0),
('Test Company Gamma', 'https://example-gamma.test', 'E-commerce', 'Australia', 'Sydney', 'manual_entry', NULL, 'new', 0)
ON CONFLICT DO NOTHING;
