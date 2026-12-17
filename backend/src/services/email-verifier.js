const dns = require('dns').promises;
const net = require('net');
const validator = require('validator');

const DISPOSABLE_DOMAINS = new Set([
  'mailinator.com', 'guerrillamail.com', 'tempmail.com', 'throwaway.email',
  'yopmail.com', 'sharklasers.com', 'guerrillamailblock.com', 'grr.la',
  'dispostable.com', 'trashmail.com', 'tempail.com', 'fakeinbox.com',
  'maildrop.cc', 'temp-mail.org', '10minutemail.com',
]);

const FREE_PROVIDERS = new Set([
  'gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'aol.com',
  'icloud.com', 'mail.com', 'protonmail.com', 'zoho.com', 'yandex.com',
]);

const ROLE_PREFIXES = new Set([
  'info', 'admin', 'support', 'sales', 'contact', 'help', 'noreply',
  'no-reply', 'webmaster', 'postmaster', 'abuse', 'billing', 'office',
  'team', 'hello', 'general', 'enquiries', 'inquiries',
]);

class EmailVerifier {
  async verify(email) {
    const result = {
      email: email.toLowerCase().trim(),
      syntax_valid: false,
      domain_valid: false,
      mx_found: false,
      mx_records: [],
      smtp_check_passed: null,
      is_disposable: false,
      is_role_based: false,
      is_free_provider: false,
      confidence_score: 0,
      verification_method: 'full_check',
      error_message: null,
    };

    // Step 1: Syntax validation
    result.syntax_valid = validator.isEmail(result.email);
    if (!result.syntax_valid) {
      result.error_message = 'Invalid email syntax';
      return result;
    }

    const [localPart, domain] = result.email.split('@');

    // Step 2: Check disposable
    result.is_disposable = DISPOSABLE_DOMAINS.has(domain);
    if (result.is_disposable) {
      result.confidence_score = 5;
      result.error_message = 'Disposable email domain';
      return result;
    }

    // Step 3: Role-based check
    result.is_role_based = ROLE_PREFIXES.has(localPart.toLowerCase());

    // Step 4: Free provider check
    result.is_free_provider = FREE_PROVIDERS.has(domain);

    // Step 5: Domain validation
    try {
      await dns.resolve(domain, 'A');
      result.domain_valid = true;
    } catch {
      try {
        await dns.resolve(domain, 'AAAA');
        result.domain_valid = true;
      } catch {
        result.error_message = 'Domain does not resolve';
        result.confidence_score = 10;
        return result;
      }
    }

    // Step 6: MX record check
    try {
      const mxRecords = await dns.resolveMx(domain);
      if (mxRecords && mxRecords.length > 0) {
        result.mx_found = true;
        result.mx_records = mxRecords
          .sort((a, b) => a.priority - b.priority)
          .map(r => ({ priority: r.priority, exchange: r.exchange }));
      }
    } catch {
      // No MX records - try A record as fallback mail server
      result.mx_found = false;
    }

    // Step 7: Calculate confidence score
    let score = 0;
    if (result.syntax_valid) score += 20;
    if (result.domain_valid) score += 20;
    if (result.mx_found) score += 30;
    if (!result.is_disposable) score += 10;
    if (!result.is_role_based) score += 10;
    if (!result.is_free_provider) score += 10;

    result.confidence_score = score;

    return result;
  }

  // Note: SMTP RCPT TO check is available but not used by default
  // as many servers block it. Only call when explicitly needed.
  async smtpCheck(email, mxHost) {
    return new Promise((resolve) => {
      const timeout = setTimeout(() => {
        socket.destroy();
        resolve({ passed: null, error: 'Timeout' });
      }, 10000);

      const socket = net.createConnection(25, mxHost);
      let step = 0;
      let response = '';

      socket.on('data', (data) => {
        response = data.toString();

        if (step === 0 && response.startsWith('220')) {
          socket.write('EHLO verify.local\r\n');
          step = 1;
        } else if (step === 1 && response.startsWith('250')) {
          socket.write(`MAIL FROM:<verify@verify.local>\r\n`);
          step = 2;
        } else if (step === 2 && response.startsWith('250')) {
          socket.write(`RCPT TO:<${email}>\r\n`);
          step = 3;
        } else if (step === 3) {
          socket.write('QUIT\r\n');
          clearTimeout(timeout);
          resolve({ passed: response.startsWith('250'), response: response.trim() });
          socket.destroy();
        } else {
          clearTimeout(timeout);
          resolve({ passed: false, response: response.trim() });
          socket.destroy();
        }
      });

      socket.on('error', (err) => {
        clearTimeout(timeout);
        resolve({ passed: null, error: err.message });
      });
    });
  }

  async verifyBatch(emails) {
    const results = [];
    for (const email of emails) {
      try {
        const result = await this.verify(email);
        results.push(result);
      } catch (err) {
        results.push({
          email,
          confidence_score: 0,
          error_message: err.message,
        });
      }
    }
    return results;
  }
}

module.exports = new EmailVerifier();
