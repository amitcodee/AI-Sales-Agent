const cheerio = require('cheerio');

class ScraperService {
  constructor() {
    this.userAgent = 'Mozilla/5.0 (compatible; SalesAgentBot/1.0; +https://example.com/bot)';
    this.timeout = 15000;
  }

  async fetchPage(url) {
    try {
      const response = await fetch(url, {
        headers: {
          'User-Agent': this.userAgent,
          'Accept': 'text/html,application/xhtml+xml',
          'Accept-Language': 'en-US,en;q=0.9',
        },
        redirect: 'follow',
        signal: AbortSignal.timeout(this.timeout),
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }

      const contentType = response.headers.get('content-type') || '';
      if (!contentType.includes('text/html') && !contentType.includes('text/plain')) {
        throw new Error(`Unexpected content type: ${contentType}`);
      }

      return await response.text();
    } catch (err) {
      throw new Error(`Failed to fetch ${url}: ${err.message}`);
    }
  }

  async checkRobotsTxt(baseUrl) {
    try {
      const response = await fetch(`${baseUrl}/robots.txt`, {
        headers: { 'User-Agent': this.userAgent },
        signal: AbortSignal.timeout(5000),
      });

      if (!response.ok) return { allowed: true, content: '' };

      const text = await response.text();
      // Basic robots.txt check - respect Disallow for all agents
      const lines = text.split('\n');
      let inAllAgents = false;
      const disallowed = [];

      for (const line of lines) {
        const trimmed = line.trim().toLowerCase();
        if (trimmed.startsWith('user-agent: *')) {
          inAllAgents = true;
        } else if (trimmed.startsWith('user-agent:')) {
          inAllAgents = false;
        } else if (inAllAgents && trimmed.startsWith('disallow:')) {
          const path = trimmed.substring(9).trim();
          if (path) disallowed.push(path);
        }
      }

      return { allowed: true, disallowed, content: text };
    } catch {
      return { allowed: true, content: '' };
    }
  }

  extractBusinessInfo(html, url) {
    const $ = cheerio.load(html);

    // Remove scripts, styles, nav, footer
    $('script, style, nav, footer, header, .cookie-banner, .popup').remove();

    const info = {
      title: $('title').text().trim(),
      description: $('meta[name="description"]').attr('content') || '',
      headings: [],
      bodyText: '',
      emails: [],
      phones: [],
      socialLinks: {},
      technologies: [],
      hasContactForm: false,
      hasSSL: url.startsWith('https'),
      metaTags: {},
    };

    // Extract headings
    $('h1, h2, h3').each((_, el) => {
      const text = $(el).text().trim();
      if (text) info.headings.push(text);
    });

    // Extract body text (limited)
    info.bodyText = $('body').text().replace(/\s+/g, ' ').trim().substring(0, 5000);

    // Extract emails from page
    const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
    const pageText = $.html();
    const emails = pageText.match(emailRegex) || [];
    info.emails = [...new Set(emails.filter(e => !e.includes('example.com') && !e.includes('wixpress')))];

    // Extract phones
    const phoneRegex = /(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/g;
    const phones = info.bodyText.match(phoneRegex) || [];
    info.phones = [...new Set(phones)].slice(0, 5);

    // Social media links
    $('a[href]').each((_, el) => {
      const href = $(el).attr('href') || '';
      if (href.includes('facebook.com')) info.socialLinks.facebook = href;
      if (href.includes('twitter.com') || href.includes('x.com')) info.socialLinks.twitter = href;
      if (href.includes('linkedin.com')) info.socialLinks.linkedin = href;
      if (href.includes('instagram.com')) info.socialLinks.instagram = href;
      if (href.includes('youtube.com')) info.socialLinks.youtube = href;
    });

    // Check for contact form
    info.hasContactForm = $('form').length > 0 ||
      $('input[type="email"]').length > 0 ||
      $('[class*="contact"]').find('form, input').length > 0;

    // Detect technologies from meta/scripts
    const htmlLower = pageText.toLowerCase();
    const techDetect = {
      'WordPress': ['wp-content', 'wp-includes', 'wordpress'],
      'Shopify': ['shopify', 'cdn.shopify'],
      'Wix': ['wixsite', 'wix.com', '_wix'],
      'Squarespace': ['squarespace'],
      'React': ['react', '_next', '__next'],
      'Angular': ['ng-version', 'angular'],
      'Vue.js': ['vue', '__vue'],
      'jQuery': ['jquery'],
      'Bootstrap': ['bootstrap'],
      'Google Analytics': ['google-analytics', 'gtag', 'googletagmanager'],
      'Google Tag Manager': ['googletagmanager'],
      'Facebook Pixel': ['facebook.com/tr', 'fbq('],
      'Hotjar': ['hotjar'],
      'Cloudflare': ['cloudflare'],
    };

    for (const [tech, patterns] of Object.entries(techDetect)) {
      if (patterns.some(p => htmlLower.includes(p))) {
        info.technologies.push(tech);
      }
    }

    // Meta tags
    $('meta').each((_, el) => {
      const name = $(el).attr('name') || $(el).attr('property');
      const content = $(el).attr('content');
      if (name && content) info.metaTags[name] = content;
    });

    return info;
  }

  extractContactEmails(html) {
    const $ = cheerio.load(html);
    const contacts = [];
    const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

    // Look in contact/about sections
    const relevantText = $('body').text();
    const emails = relevantText.match(emailRegex) || [];

    for (const email of [...new Set(emails)]) {
      if (email.includes('example.com') || email.includes('wixpress') || email.includes('sentry.io')) continue;

      const contact = { email, name: null, role: null };

      // Try to find associated name
      const emailEscaped = email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const surroundingText = relevantText.match(new RegExp(`.{0,100}${emailEscaped}.{0,100}`));
      if (surroundingText) {
        // Simple name extraction from surrounding text
        const nameMatch = surroundingText[0].match(/([A-Z][a-z]+ [A-Z][a-z]+)/);
        if (nameMatch) contact.name = nameMatch[1];
      }

      contacts.push(contact);
    }

    return contacts;
  }
}

module.exports = new ScraperService();
