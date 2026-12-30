const dns = require('dns').promises;
const net = require('net');
const { Parser } = require('htmlparser2');
const config = require('../config/env');
const { ROLE_PREFIXES } = require('./email-verifier');

const MAX_PAGE_BYTES = 1024 * 1024;
const CONTACT_PATHS = ['/contact', '/contact-us', '/about', '/about-us', '/team', '/impressum'];

const privateRanges = new net.BlockList();
for (const [ip, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16], ['224.0.0.0', 3]]) {
  privateRanges.addSubnet(ip, bits, 'ipv4');
}
for (const [ip, bits] of [['::', 127], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]]) {
  privateRanges.addSubnet(ip, bits, 'ipv6');
}

const assertPublicUrl = async (url) => {
  const { protocol, hostname } = new URL(url);
  if (protocol !== 'http:' && protocol !== 'https:') throw new Error('Only http(s) URLs are allowed');
  if (config.scraper.allowPrivateHosts) return;
  const addresses = await dns.lookup(hostname.replace(/^\[|\]$/g, ''), { all: true });
  if (addresses.some(({ address, family }) => privateRanges.check(address, family === 6 ? 'ipv6' : 'ipv4'))) {
    throw new Error('URL points to a private address');
  }
};

const HIDDEN_TAGS = new Set(['script', 'style', 'noscript', 'template', 'title']);
const CHROME_TAGS = new Set(['nav', 'header', 'footer']);
const HEADING_TAGS = new Set(['h1', 'h2', 'h3']);

const collapse = (text) => text.replace(/\s+/g, ' ').trim();

// The parser slows down quadratically with depth. Real pages stay far below this, so the rest
// of a page that goes deeper is ignored.
const MAX_DEPTH = 5000;
const CHUNK = 16 * 1024;

// Reads what we need in one streaming pass, without building a document tree.
const readPage = (html) => {
  const page = { title: '', text: '', mainText: '', headings: [], links: [], meta: {}, hasContactForm: false };
  const open = [];
  let hidden = 0;
  let chrome = 0;
  let heading = null;
  let inTitle = false;

  const parser = new Parser({
    onopentag(name, attrs) {
      const isHidden = HIDDEN_TAGS.has(name);
      const isChrome = CHROME_TAGS.has(name) || /(^|\s)(cookie-banner|popup)(\s|$)/.test(attrs.class || '');
      open.push({ isHidden, isChrome });
      hidden += isHidden;
      chrome += isChrome;
      // Without a separator, "<td>Jane</td><td>jane@x.com</td>" would read "Janejane@x.com".
      page.text += ' ';
      page.mainText += ' ';

      if (name === 'title' && !page.title) inTitle = true;
      if (HEADING_TAGS.has(name) && !chrome) heading = '';
      if (name === 'a' && attrs.href) page.links.push(attrs.href.trim());
      if (name === 'form' || (name === 'input' && attrs.type?.toLowerCase() === 'email')) page.hasContactForm = true;
      const key = name === 'meta' && (attrs.name || attrs.property);
      if (key && attrs.content) page.meta[key.toLowerCase()] = attrs.content;
    },
    ontext(text) {
      if (inTitle) page.title += text;
      if (hidden) return;
      page.text += text;
      if (!chrome) page.mainText += text;
      if (heading !== null) heading += text;
    },
    onclosetag(name) {
      const element = open.pop();
      hidden -= element?.isHidden || 0;
      chrome -= element?.isChrome || 0;
      page.text += ' ';
      page.mainText += ' ';
      if (name === 'title') inTitle = false;
      if (HEADING_TAGS.has(name) && heading !== null) {
        if (collapse(heading)) page.headings.push(collapse(heading));
        heading = null;
      }
    },
  });
  for (let i = 0; i < html.length && open.length < MAX_DEPTH; i += CHUNK) parser.write(html.slice(i, i + CHUNK));
  parser.end();

  page.title = collapse(page.title);
  page.text = collapse(page.text);
  page.mainText = collapse(page.mainText);
  return page;
};

// Every part is bounded: an open-ended pattern takes hours on one very long word.
const EMAIL_REGEX = /(?<![a-zA-Z0-9._%+-])[a-zA-Z0-9._%+-]{1,64}@[a-zA-Z0-9-]{1,63}(?:\.[a-zA-Z0-9-]{1,63}){0,8}\.[a-zA-Z]{2,24}/g;
// Sample addresses, page-builder telemetry, and image names such as logo@2x.png
const IGNORED_EMAIL = /@(?:.*\.)?(?:example\.(?:com|org|net)|wixpress\.com|sentry\.io|domain\.com|email\.com)$|\.(?:png|jpe?g|gif|svg|webp|avif|css|js)$/i;
const findEmails = (text) => [...new Set((text.match(EMAIL_REGEX) || []).map((e) => e.toLowerCase()))]
  .filter((e) => !IGNORED_EMAIL.test(e));


// A "tel:" link is certainly a phone number, so those come first. Then numbers written out anywhere on the
// page, the header and footer included, where most businesses put theirs. The groups must be separated:
// ten digits in a row are more often an order or tax number.
const WRITTEN_PHONE = /(?<![\d.-])(?:\+?1[-.\s]?)?(?:\(\d{3}\)\s?|\d{3}[-.\s])\d{3}[-.\s]\d{4}(?!\d)/g;
const findPhones = (page) => {
  const linked = page.links.filter((href) => /^tel:/i.test(href)).map((href) => {
    try { return decodeURIComponent(href.slice(4)).trim(); } catch { return ''; }
  });
  const seen = new Set();
  return [...linked, ...(page.text.match(WRITTEN_PHONE) || [])].filter((phone) => {
    const digits = phone.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
    if (digits.length < 7 || digits.length > 15 || /[^\d\s()+.-]/.test(phone) || seen.has(digits)) return false;
    return seen.add(digits);
  }).slice(0, 5);
};

class ScraperService {
  constructor() {
    this.userAgent = 'Mozilla/5.0 (compatible; SalesAgentBot/1.0)';
    this.timeout = 15000;
  }

  // Follows redirects by hand so that every hop is checked, not just the first URL.
  async request(url, timeout) {
    const signal = AbortSignal.timeout(timeout);
    let current = url;
    for (let hop = 0; hop < 5; hop++) {
      await assertPublicUrl(current);
      const response = await fetch(current, {
        headers: {
          'User-Agent': this.userAgent,
          'Accept': 'text/html,application/xhtml+xml',
          'Accept-Language': 'en-US,en;q=0.9',
        },
        redirect: 'manual',
        signal,
      });
      const location = response.headers.get('location');
      if (response.status < 300 || response.status >= 400 || !location) return { response, url: current };
      await response.body?.cancel();
      current = new URL(location, current).href;
    }
    throw new Error('Too many redirects');
  }

  async readText(response) {
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body || []) {
      chunks.push(chunk);
      size += chunk.length;
      if (size > MAX_PAGE_BYTES) break;
    }
    return Buffer.concat(chunks).toString('utf8');
  }

  async fetchPage(url) {
    try {
      const { response, url: finalUrl } = await this.request(url, this.timeout);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const contentType = response.headers.get('content-type') || '';
      if (!contentType.includes('text/html') && !contentType.includes('text/plain')) {
        throw new Error(`Unexpected content type: ${contentType}`);
      }
      return { html: await this.readText(response), url: finalUrl };
    } catch (err) {
      const reason = err.cause?.code || err.message;
      throw Object.assign(new Error(`Failed to fetch ${url}: ${reason}`), { status: 502 });
    }
  }

  // Returns a function telling whether a path may be fetched.
  async loadRobots(origin) {
    let text = '';
    try {
      const { response } = await this.request(`${origin}/robots.txt`, 5000);
      if (response.ok) text = await this.readText(response);
    } catch {}
    return this.parseRobots(text);
  }

  parseRobots(text) {
    const groups = { '*': [], salesagentbot: [] };
    let agents = [];
    let readingAgents = false;
    let named = false;

    for (const line of text.split('\n')) {
      const match = line.replace(/#.*/, '').match(/^\s*(user-agent|allow|disallow)\s*:\s*(.*?)\s*$/i);
      if (!match) continue;
      const field = match[1].toLowerCase();
      if (field === 'user-agent') {
        if (!readingAgents) agents = [];
        readingAgents = true;
        agents.push(match[2].toLowerCase());
        if (agents.includes('salesagentbot')) named = true;
        continue;
      }
      readingAgents = false;
      if (!match[2]) continue;
      for (const agent of agents) groups[agent]?.push({ allow: field === 'allow', path: match[2] });
    }

    const rules = named ? groups.salesagentbot : groups['*'];
    const toRegex = (path) => new RegExp('^' + path
      .replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*+/g, '.*').replace(/\$(?!$)/g, '\\$'));

    // The longest matching rule wins, and allow wins ties.
    return (path) => {
      const best = rules
        .filter((r) => toRegex(r.path).test(path))
        .sort((a, b) => b.path.length - a.path.length || b.allow - a.allow)[0];
      return !best || best.allow;
    };
  }

  async analyzeWebsite(website) {
    const { origin, pathname } = new URL(website);
    const isAllowed = await this.loadRobots(origin);
    if (!isAllowed(pathname)) {
      throw Object.assign(new Error(`${origin} does not allow crawling (robots.txt)`), { status: 422 });
    }
    const { html, url } = await this.fetchPage(website);
    return this.extractBusinessInfo(html, url);
  }

  // Looks for public addresses on the homepage and the usual contact pages.
  async findContacts(website) {
    const { origin, pathname } = new URL(website);
    const isAllowed = await this.loadRobots(origin);
    const paths = [...new Set([pathname, ...CONTACT_PATHS])].filter(isAllowed);
    const pages = await Promise.allSettled(paths.map((path) => this.fetchPage(origin + path)));
    if (pages.length > 0 && pages.every((p) => p.status === 'rejected')) throw pages[0].reason;

    const found = new Map();
    for (const page of pages) {
      if (page.status !== 'fulfilled') continue;
      for (const contact of this.extractContactEmails(page.value.html)) {
        if (!found.get(contact.email)?.name) found.set(contact.email, { ...contact, source_url: page.value.url });
      }
    }
    return [...found.values()];
  }

  extractBusinessInfo(html, url) {
    const page = readPage(html);
    const info = {
      title: page.title,
      description: page.meta.description || '',
      headings: page.headings,
      bodyText: page.mainText.substring(0, 5000),
      emails: findEmails(page.text),
      phones: [],
      socialLinks: {},
      technologies: [],
      hasContactForm: page.hasContactForm,
      hasViewport: Boolean(page.meta.viewport),
      hasSSL: url.startsWith('https'),
      metaTags: page.meta,
    };

    info.phones = findPhones(page);

    for (const href of page.links) {
      const network = href.match(/^https?:\/\/(?:[\w-]+\.)?(facebook|twitter|x|linkedin|instagram|youtube)\.com\//i)?.[1].toLowerCase();
      if (network) info.socialLinks[network === 'x' ? 'twitter' : network] ??= href;
    }

    // Detect technologies from meta/scripts
    const htmlLower = html.toLowerCase();
    const techDetect = {
      'WordPress': ['wp-content', 'wp-includes', 'wordpress'],
      'Shopify': ['shopify', 'cdn.shopify'],
      'Wix': ['wixsite', 'wix.com', '_wix'],
      'Squarespace': ['squarespace'],
      'React': ['react-dom', 'react.production', 'data-reactroot', '/_next/', '__next'],
      'Angular': ['ng-version', 'angular.js', 'angular.min.js'],
      'Vue.js': ['vue.js', 'vue.min.js', 'vue.global', '__vue', 'data-v-app'],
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

    return info;
  }

  extractContactEmails(html) {
    const { text, links } = readPage(html);
    const mailto = links.filter((href) => /^mailto:/i.test(href)).map((href) => {
      const address = href.slice(7).split('?')[0];
      try { return decodeURIComponent(address); } catch { return address; }
    });

    return findEmails(`${mailto.join(' ')} ${text}`).map((email) => {
      const at = text.toLowerCase().indexOf(email);
      const before = at >= 0 ? text.slice(Math.max(0, at - 60), at) : '';
      return { email, name: this.guessName(email, before) };
    });
  }

  // Only trust a nearby name when the address is built from it, such as jane, jane.smith or jsmith.
  // A loose match takes street and company names for people.
  guessName(email, textBefore) {
    const plain = (text) => text.toLowerCase().normalize('NFD').replace(/[^a-z]/g, '');
    const [local, domain] = email.split('@').map(plain);
    if (ROLE_PREFIXES.has(email.split('@')[0])) return null; // a shared mailbox is nobody in particular
    const names = textBefore.match(/\p{Lu}\p{Ll}+ \p{Lu}\p{Ll}+/gu) || [];
    return names.reverse().find((name) => {
      const [first, last] = name.split(' ').map(plain);
      if (first.length < 2 || last.length < 2 || domain.includes(first + last)) return false;
      return [first, last, first + last, last + first, first[0] + last, first + last[0]].includes(local);
    }) || null;
  }
}

module.exports = new ScraperService();
