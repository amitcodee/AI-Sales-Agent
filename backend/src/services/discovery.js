const config = require('../config/env');

// Finds businesses that publish a website in OpenStreetMap (© OpenStreetMap contributors, ODbL).
// Free, needs no key, and unlike scraping a search engine is allowed by its terms.

const quote = (value) => `"${String(value).replace(/[\\"]/g, '\\$&')}"`;

// Categories are OSM tags: "shop=furniture", or just "craft" for any value.
const buildQuery = (area, categories, limit) => {
  const filters = categories.map((category) => {
    const [key, value] = String(category).split('=').map((s) => s.trim());
    return `nwr[${quote(key)}${value ? `=${quote(value)}` : ''}]["name"][~"^(contact:)?website$"~"."](area.a);`;
  });
  return `[out:json][timeout:60];area["name"=${quote(area)}]["boundary"="administrative"]->.a;(${filters.join('')});out tags ${limit};`;
};

const toLead = (element, area) => {
  const tags = element.tags || {};
  const type = tags.shop || tags.craft || tags.office || tags.amenity || tags.tourism || tags.healthcare;
  return {
    company_name: tags.name,
    website: tags.website || tags['contact:website'],
    industry: type ? type.split(';')[0].replace(/_/g, ' ') : null,
    location_city: tags['addr:city'] || area,
    location_country: tags['addr:country'] || null,
    source: 'openstreetmap',
    source_url: `https://www.openstreetmap.org/${element.type}/${element.id}`,
  };
};

const discover = async ({ areas = [], categories = [], limit = 25 }) => {
  const leads = [];
  for (const area of areas) {
    let response;
    try {
      response = await fetch(config.discovery.overpassUrl, {
        method: 'POST',
        headers: { 'User-Agent': 'SalesAgentBot/1.0', 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ data: buildQuery(area, categories, Math.min(parseInt(limit, 10) || 25, 200)) }),
        signal: AbortSignal.timeout(90000),
      });
    } catch (err) {
      throw Object.assign(new Error(`OpenStreetMap search failed: ${err.message}`), { status: 502 });
    }
    if (!response.ok) {
      throw Object.assign(new Error(`OpenStreetMap search failed: HTTP ${response.status}`), { status: 502 });
    }
    const data = await response.json();
    leads.push(...(data.elements || []).map((element) => toLead(element, area)));
  }
  return leads.filter((lead) => lead.company_name && lead.website);
};

module.exports = { discover, buildQuery };
