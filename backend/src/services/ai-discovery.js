// Finds businesses in a place by letting an AI search the web.
const providers = require('./ai-providers');
const scraper = require('./scraper');

const MAX_PER_AREA = 25;
// Profiles and listings are not the business's own website.
const LISTING = /(^|\.)(facebook|instagram|linkedin|twitter|x|youtube|tiktok|yelp|tripadvisor|booking|google|yellowpages|justdial|indiamart|wikipedia|foursquare|trustpilot)\.[a-z.]{2,6}$/i;

const text = (value, max = 255) => (typeof value === 'string' ? value.trim().substring(0, max) : '');

// Digits and the usual signs only, and long enough to be a phone number.
const phoneOf = (value) => {
  const phone = text(value, 40);
  const digits = phone.replace(/\D/g, '').length;
  return digits >= 7 && digits <= 15 && !/[^\d\s()+.-]/.test(phone) ? phone : null;
};

const parseList = (answer) => {
  for (const candidate of [answer, answer.match(/\{[\s\S]*\}/)?.[0], answer.match(/\[[\s\S]*\]/)?.[0]]) {
    try {
      const value = JSON.parse(candidate);
      const list = Array.isArray(value) ? value : value?.businesses;
      if (Array.isArray(list)) return list.filter((item) => item && typeof item === 'object');
    } catch {}
  }
  throw Object.assign(new Error('The AI did not return a usable list. Try again or choose another model.'), { status: 502 });
};

const hostOf = (website) => {
  try {
    return new URL(/^https?:\/\//i.test(website) ? website : `https://${website}`).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
};

const search = async ({ area, businesses, limit, known }) => {
  const count = Math.min(Math.max(parseInt(limit, 10) || 10, 1), MAX_PER_AREA);
  const { text: answer } = await providers.ask({
    search: true,
    system: 'You research businesses on the web. Report only businesses, websites and email addresses you found in your search results. Never guess or construct an email address. Answer with valid JSON only.',
    prompt: `Search the web for up to ${count} real, currently operating businesses.

Type of business: ${businesses.join(', ')}
Location: ${area}

Rules:
- Each must be located in ${area} and have its own website, not just a social media page or directory listing.
- Prefer independent small and medium businesses over large chains.
- Look on the website, especially its contact page, for a public business email address.
- "email_source_url" is the exact page where the email address is shown. If you did not see an address, use null for both.
- "phone" is the business's phone number as shown on its website or in your search results. If you did not see one, use null. Never guess one.
- Fewer results are better than wrong ones.
${known.length > 0 ? `- Leave out these, we already have them: ${known.join(', ')}\n` : ''}
Answer with this JSON and nothing else:
{"businesses": [{"company_name": "", "website": "https://", "industry": "", "city": "", "country": "", "phone": null, "email": null, "email_source_url": null}]}`,
  });

  return parseList(answer).slice(0, count).map((item) => ({
    company_name: text(item.company_name),
    website: text(item.website, 500),
    industry: text(item.industry) || businesses[0],
    location_city: text(item.city) || area,
    location_country: text(item.country) || null,
    source: 'ai_search',
    phone: phoneOf(item.phone),
    email: text(item.email).toLowerCase(),
    email_source_url: text(item.email_source_url, 1000),
  })).filter((lead) => lead.company_name && hostOf(lead.website) && !LISTING.test(hostOf(lead.website)));
};

// New places and kinds of business to search, like the ones that worked best so far.
// `stats` rows: { place, industry, leads, reachable, interested }.
const suggest = async ({ areas, businesses, stats = [], places = 2, kinds = 1 }) => {
  const { text: answer } = await providers.ask({
    system: 'You plan where a small web design business looks for customers. Answer with valid JSON only.',
    prompt: `We search the web for local businesses and email them an offer. Choose where to search next.

Places we already search:
${areas.join('\n')}

Kinds of business we already search, one line each:
${businesses.join('\n')}

Results so far (reachable = we found a real email address, interested = they answered with interest):
${stats.map((s) => `${s.place || 'unknown place'}, ${s.industry || 'unknown kind'}: ${s.leads} found, ${s.reachable} reachable, ${s.interested} interested`).join('\n') || 'None yet'}

Rules:
- Name ${places} new places in the same country and written in the same form as the ones above. Choose cities of a similar size with many independent local businesses. Prefer places like those with the most interested and reachable results.
- Name ${kinds} new kind of business, written as one line in the same form as the lines above. Choose small local businesses that depend on being found online and often have a weak website. Prefer kinds like those with the most interested and reachable results.
- Nothing that is already in the lists above.

Answer with this JSON and nothing else:
{"locations": [""], "businesses": [""]}`,
  });
  let data;
  try { data = JSON.parse(answer.match(/\{[\s\S]*\}/)?.[0]); } catch {}
  if (!data || typeof data !== 'object') {
    throw Object.assign(new Error('The AI did not return usable places to search.'), { status: 502 });
  }
  const fresh = (list, known, max) => {
    const seen = new Set(known.map((item) => item.toLowerCase()));
    return (Array.isArray(list) ? list : []).map((item) => text(item, 120).replace(/\s+/g, ' '))
      .filter((item) => item.length >= 3 && !/[[\]{}<>]/.test(item) && !seen.has(item.toLowerCase()) && seen.add(item.toLowerCase()))
      .slice(0, max);
  };
  return { areas: fresh(data.locations, areas, places), businesses: fresh(data.businesses, businesses, kinds) };
};

// AI models invent addresses. One counts only if it really is on the page the AI names.
const confirmEmail = async ({ email, email_source_url: page }) => {
  if (!email || !/^https?:\/\//i.test(page)) return null;
  try {
    const { origin, pathname, search: query } = new URL(page);
    const isAllowed = await scraper.loadRobots(origin);
    if (!isAllowed(pathname + query)) return null;
    const { html, url } = await scraper.fetchPage(page);
    const found = scraper.extractContactEmails(html).find((contact) => contact.email === email);
    return found ? { ...found, source_url: url } : null;
  } catch {
    return null;
  }
};

module.exports = { search, suggest, confirmEmail };
