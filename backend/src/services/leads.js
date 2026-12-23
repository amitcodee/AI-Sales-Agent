const validator = require('validator');
const db = require('../config/database');

const FIELDS = [
  'company_name', 'website', 'industry', 'location_country', 'location_city', 'location_full',
  'company_size', 'business_type', 'source', 'source_url', 'tags', 'notes',
];

const invalid = (message) => Object.assign(new Error(message), { status: 400 });

// Returns a full URL, null for empty input, or throws.
const normalizeWebsite = (value) => {
  const text = typeof value === 'string' ? value.trim() : '';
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

module.exports = { normalizeWebsite, createLead, createLeads };
