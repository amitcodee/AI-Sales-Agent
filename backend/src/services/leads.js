const validator = require('validator');
const db = require('../config/database');

const FIELDS = [
  'company_name', 'website', 'industry', 'location_country', 'location_city', 'location_full',
  'company_size', 'business_type', 'source', 'source_url', 'tags', 'notes', 'phone',
];

const invalid = (message) => Object.assign(new Error(message), { status: 400 });

// Returns a full URL, null for empty input, or throws.
const normalizeWebsite = (value) => {
  if (value !== null && value !== undefined && typeof value !== 'string') throw invalid('Invalid website URL');
  const text = (value || '').trim();
  if (!text) return null;
  const url = /^[a-z][a-z\d+.-]*:/i.test(text) && !/^[^/]+:\d+(\/|$)/.test(text) ? text : `https://${text}`;
  if (!validator.isURL(url, { protocols: ['http', 'https'], require_protocol: true })) {
    throw invalid('Invalid website URL');
  }
  return new URL(url).href.replace(/\/$/, '');
};

// http://www.acme.com/ and https://acme.com are the same business.
const SITE_KEY = "regexp_replace(LOWER(website), '^https?://(www\\.)?|/+$', '', 'g')";
const findByWebsite = async (website) => {
  const key = website.toLowerCase().replace(/^https?:\/\/(www\.)?|\/+$/g, '');
  const { rows } = await db.query(`SELECT id FROM leads WHERE ${SITE_KEY} = $1 LIMIT 1`, [key]);
  return rows[0]?.id || null;
};

// Returns { lead } or { duplicateId }.
const createLead = async (input, defaultSource) => {
  const companyName = typeof input?.company_name === 'string' ? input.company_name.trim() : '';
  if (!companyName) throw invalid('company_name is required');

  const website = normalizeWebsite(input.website);
  const duplicateId = website && await findByWebsite(website);
  if (duplicateId) return { duplicateId };

  const data = {
    ...input, company_name: companyName, website, source: input.source || defaultSource, tags: input.tags || [],
    phone: typeof input.phone === 'string' ? input.phone.trim().substring(0, 100) : null,
  };
  const { rows } = await db.query(
    `INSERT INTO leads (${FIELDS.join(', ')}) VALUES (${FIELDS.map((_, i) => `$${i + 1}`).join(', ')})
     ON CONFLICT DO NOTHING RETURNING *`,
    FIELDS.map((f) => (data[f] === '' || data[f] === undefined ? null : data[f]))
  );
  return rows.length > 0 ? { lead: rows[0] } : { duplicateId: await findByWebsite(website) };
};

const createLeads = async (inputs, defaultSource) => {
  const results = { created: 0, duplicates: 0, errors: [], leads: [] };
  for (const input of inputs) {
    try {
      const { lead } = await createLead(input, defaultSource);
      if (lead) {
        results.created++;
        results.leads.push(lead);
      } else {
        results.duplicates++;
      }
    } catch (err) {
      results.errors.push({ lead: input?.company_name, error: err.message });
    }
  }
  return results;
};

// Column sizes in the database. Longer values are cut instead of failing the row.
const IMPORT_FIELDS = {
  company_name: 500, website: 1000, industry: 255, location_country: 100, location_city: 255,
  location_full: 500, company_size: 50, business_type: 255, notes: 10000,
};

const cell = (value, max) => (value === null || value === undefined ? '' : String(value).trim().substring(0, max));

const findByName = async (name, city) => {
  const { rows } = await db.query(
    `SELECT id FROM leads WHERE LOWER(company_name) = LOWER($1)
       AND ($2 = '' OR location_city IS NULL OR LOWER(location_city) = LOWER($2)) LIMIT 1`, [name, city]
  );
  return rows[0]?.id || null;
};

// One spreadsheet row: a company, and optionally a person there. Several rows may name the same company.
const importRow = async (input) => {
  const data = Object.fromEntries(Object.entries(IMPORT_FIELDS).map(([field, max]) => [field, cell(input?.[field], max)]));
  if (!data.company_name && data.website) data.company_name = new URL(normalizeWebsite(data.website)).hostname.replace(/^www\./, '');
  if (!data.company_name) throw invalid('Company name is missing');
  data.tags = cell(input.tags, 1000).split(/[,;]/).map((tag) => tag.trim()).filter(Boolean);

  const sameName = data.website ? null : await findByName(data.company_name, data.location_city);
  const { lead, duplicateId } = sameName ? { duplicateId: sameName } : await createLead({ ...data, source: 'import' });
  const result = { created: Boolean(lead), contact: false };

  const email = cell(input.email, 500).toLowerCase();
  if (!email) return result;
  if (!validator.isEmail(email)) return { ...result, warning: `"${email}" is not a valid email address, so it was left out` };
  const blocked = await db.query('SELECT 1 FROM email_suppressions WHERE email = $1', [email]);
  if (blocked.rows.length > 0) return { ...result, warning: `${email} has opted out or bounced, so it was left out` };
  const { rowCount } = await db.query(
    `INSERT INTO contacts (lead_id, full_name, email, designation, phone, source)
     VALUES ($1, $2, $3, $4, $5, 'import') ON CONFLICT DO NOTHING`,
    [lead?.id || duplicateId, cell(input.contact_name, 500) || null, email,
      cell(input.designation, 255) || null, cell(input.phone, 100) || null]
  );
  return { ...result, contact: rowCount > 0 };
};

const importRows = async (rows) => {
  const results = { created: 0, duplicates: 0, contacts: 0, errors: [], warnings: [] };
  for (const row of rows) {
    const about = { row: row?.row, company: cell(row?.company_name, 500) };
    try {
      const { created, contact, warning } = await importRow(row);
      results[created ? 'created' : 'duplicates']++;
      if (contact) results.contacts++;
      if (warning) results.warnings.push({ ...about, error: warning });
    } catch (err) {
      results.errors.push({ ...about, error: err.message });
    }
  }
  return results;
};

module.exports = { normalizeWebsite, createLead, createLeads, importRows };
