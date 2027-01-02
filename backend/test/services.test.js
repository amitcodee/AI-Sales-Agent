const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const dns = require('dns').promises;
process.env.SCRAPER_ALLOW_PRIVATE_HOSTS = 'false';
const scraper = require('../src/services/scraper');
const verifier = require('../src/services/email-verifier');
const imap = require('../src/services/imap');
const { scoreLead } = require('../src/services/pipeline');
const { normalizeWebsite } = require('../src/services/leads');
const { buildQuery } = require('../src/services/discovery');

test('robots.txt: longest rule wins, own group overrides *', () => {
  const allowed = scraper.parseRobots('User-agent: *\nDisallow: /private\nAllow: /private/ok\nDisallow: /*.pdf$');
  assert.equal(allowed('/'), true);
  assert.equal(allowed('/private/x'), false);
  assert.equal(allowed('/private/ok'), true);
  assert.equal(allowed('/a.pdf'), false);
  assert.equal(allowed('/a.pdf.html'), true);
  assert.equal(scraper.parseRobots('User-agent: *\nDisallow: /')('/'), false);
  assert.equal(scraper.parseRobots('User-agent: *\nDisallow:')('/'), true);
  const own = scraper.parseRobots('User-agent: *\nDisallow:\n\nUser-agent: SalesAgentBot\nDisallow: /');
  assert.equal(own('/'), false);
});

test('scraper refuses internal addresses', async () => {
  for (const url of ['http://127.0.0.1/', 'http://169.254.169.254/latest', 'http://10.0.0.5/', 'http://[::1]/',
    'http://[::ffff:127.0.0.1]/', 'http://localhost/', 'file:///etc/passwd']) {
    await assert.rejects(scraper.fetchPage(url), /private address|Only http/, url);
  }
});

test('business info survives stripping of scripts, headers and footers', () => {
  const info = scraper.extractBusinessInfo(`<html><head><title>Acme</title><script src="/wp-content/a.js"></script></head>
    <body><header><a href="https://www.linkedin.com/company/acme">in</a><a href="https://netflix.com/x">n</a></header>
    <p>We build</p><footer><form></form></footer></body></html>`, 'http://acme.test/');
  assert.deepEqual(info.technologies, ['WordPress']);
  assert.deepEqual(info.socialLinks, { linkedin: 'https://www.linkedin.com/company/acme' });
  assert.equal(info.hasContactForm, true);
  assert.equal(info.hasViewport, false);
  assert.equal(info.bodyText, 'We build');
});

test('contact emails: adjacent cells, mailto, junk filtered, names only when plausible', () => {
  const found = scraper.extractContactEmails(`<table><tr><td>Jane Miller</td><td>jane@acme.test</td></tr></table>
    <a href="mailto:Info@Acme.test?subject=x">Write</a> logo@2x.png you@example.com <script>"a@b.com"</script>`);
  assert.deepEqual(found, [
    { email: 'info@acme.test', name: null }, { email: 'jane@acme.test', name: 'Jane Miller' },
  ]);
});

test('hostile and broken HTML is read quickly', () => {
  const started = Date.now();
  assert.deepEqual(scraper.extractContactEmails(`${'<div>'.repeat(1000)}jane@acme.test`).map((c) => c.email), ['jane@acme.test']);
  for (const part of ['<div>', 'a', 'a.', 'a@', '1', '<']) {
    const html = part.repeat(Math.floor(1024 * 1024 / part.length));
    scraper.extractContactEmails(html);
    scraper.extractBusinessInfo(html, 'https://a.test');
  }
  assert.ok(Date.now() - started < 10000);
  const info = scraper.extractBusinessInfo('<title>A &amp; B</title><META NAME="Viewport" content="x"><h1>One <b>two</b><p>Un<br>closed', 'https://a.test');
  assert.equal(info.title, 'A & B');
  assert.equal(info.hasViewport, true);
  assert.equal(info.bodyText, 'One two Un closed');
});

test('email verification distinguishes good, bad and unknown', async (t) => {
  const status = async (mx, a) => {
    t.mock.method(dns, 'resolveMx', mx);
    t.mock.method(dns, 'resolve', a || (async () => { throw Object.assign(new Error(), { code: 'ENOTFOUND' }); }));
    return verifier.statusFor(await verifier.verify('jane@acme.test'));
  };
  const error = (code) => async () => { throw Object.assign(new Error(code), { code }); };
  assert.equal(await status(async () => [{ priority: 1, exchange: 'mx.acme.test' }]), 'verified');
  assert.equal(await status(async () => [{ priority: 0, exchange: '' }]), 'invalid');
  assert.equal(await status(error('ENOTFOUND')), 'invalid');
  assert.equal(await status(error('ENODATA'), async () => ['1.2.3.4']), 'discovered');
  assert.equal(await status(error('ETIMEOUT')), 'discovered');
  assert.equal(verifier.statusFor(await verifier.verify('not-an-email')), 'invalid');
});

const raw = (lines) => Buffer.from(lines.join('\r\n'));

test('reply parsing decodes the body and drops the quoted original', async () => {
  const mail = await imap.parseMessage(raw([
    'From: Jane <Jane@Acme.test>', 'Subject: Re: Hi', 'Message-ID: <r1@acme.test>', 'In-Reply-To: <m1@seller.test>',
    'Content-Type: multipart/alternative; boundary=b', '', '--b', 'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64', '',
    Buffer.from('Sounds góod!\n\nOn Mon, Sam wrote:\n> reply "unsubscribe"').toString('base64'), '--b--', '']));
  assert.equal(mail.body_text, 'Sounds góod!');
  assert.equal(mail.from_email, 'jane@acme.test');
  assert.equal(mail.in_reply_to, '<m1@seller.test>');
  assert.equal(mail.is_auto_reply || mail.is_bounce, false);
});

test('HTML-only replies are converted to text', async () => {
  const mail = await imap.parseMessage(raw(['From: j@acme.test', 'Content-Type: text/html; charset=utf-8', '',
    '<div>Yes &amp; thanks<br>Call me</div><blockquote>old</blockquote>']));
  assert.match(mail.body_text, /^Yes & thanks\nCall me/);
});

test('auto-replies and bounces are recognised from headers', async () => {
  const auto = await imap.parseMessage(raw(['From: j@acme.test', 'Auto-Submitted: auto-replied', '', 'Away']));
  assert.equal(auto.is_auto_reply, true);
  const bounce = (code) => imap.parseMessage(raw(['From: MAILER-DAEMON@mx.test',
    'Content-Type: multipart/report; report-type=delivery-status; boundary=b', '', '--b', 'Content-Type: message/delivery-status', '',
    `Status: ${code}`, '', '--b', 'Content-Type: text/rfc822-headers', '', 'Message-ID: <m1@seller.test>', '', '--b--', '']));
  const hard = await bounce('5.1.1');
  assert.equal(hard.is_hard_bounce, true);
  assert.ok(hard.bounced_ids.includes('<m1@seller.test>'));
  assert.equal((await bounce('4.4.1')).is_hard_bounce, false);
});

test('lead scoring and website normalisation', () => {
  const lead = { website: 'https://a.test', industry: 'Furniture', location_city: 'Berlin', source: 'openstreetmap' };
  assert.equal(scoreLead(lead, [], []).verdict, 'qualified');
  assert.equal(scoreLead(lead, ['furniture'], ['berlin']).score, 100);
  assert.equal(scoreLead(lead, ['bakery'], ['paris']).verdict, 'needs_review');
  assert.equal(scoreLead({ source: 'x' }, [], []).verdict, 'disqualified');
  assert.equal(normalizeWebsite(' Acme.com/ '), 'https://acme.com');
  assert.equal(normalizeWebsite(''), null);
  assert.throws(() => normalizeWebsite('javascript:alert(1)'), /Invalid website/);
  assert.match(buildQuery('X"];out;', ['shop=a"b'], 5), /"X\\"\];out;".*"shop"="a\\"b"/);
});

test('SQL files in db/ and backend/sql are identical', () => {
  for (const file of ['init.sql', 'seed.sql', ...fs.readdirSync(path.join(__dirname, '../../db/migrations')).map((f) => `migrations/${f}`)]) {
    const read = (dir) => fs.readFileSync(path.join(__dirname, dir, file), 'utf8').replace(/\r\n/g, '\n');
    assert.equal(read('../sql'), read('../../db'), file);
  }
});

test('a name counts only when the address is built from it', () => {
  const scraper = require('../src/services/scraper');
  const guess = (email, text) => scraper.guessName(email, text);
  for (const email of ['jane@a.test', 'jane.smith@a.test', 'jsmith@a.test', 'smith_jane2@a.test']) {
    assert.equal(guess(email, 'Owner Bob Stone or Jane Smith'), 'Jane Smith', email);
  }
  assert.equal(guess('phoenixpaversandturf@gmail.test', 'Phoenix Pavers, 12 Belmont Ave'), null);
  assert.equal(guess('smithroofing@smithroofing.test', 'Smith Roofing'), null);
  assert.equal(guess('info@a.test', 'Jane Smith'), null);
  assert.equal(guess('contact@a.test', 'Message Contact'), null);
});
