const config = require('../config/env');
const settings = require('./settings');
const providers = require('./ai-providers');

const CLASSIFICATIONS = [
  'positive', 'negative', 'interested', 'not_interested', 'more_info', 'pricing_request',
  'meeting_request', 'out_of_office', 'unsubscribe', 'bounce', 'spam', 'unknown',
];
const RESEARCH_LISTS = [
  'services_offered', 'pain_points', 'opportunities', 'tech_stack',
  'website_issues', 'seo_issues', 'mobile_issues', 'missing_features',
];

// Ollama enforces these. Asked only for "JSON", small models leave out fields.
const TEXT = { type: 'string' };
const LIST = { type: 'array', items: TEXT };
const FLAG = { type: 'boolean' };
const schema = (properties) => ({ type: 'object', properties, required: Object.keys(properties) });
const EMAIL_SCHEMA = schema({ subject: TEXT, body: TEXT });
const MESSAGE_SCHEMA = schema({ message: TEXT });
const RESEARCH_SCHEMA = schema({ summary: TEXT, ...Object.fromEntries(RESEARCH_LISTS.map((key) => [key, LIST])) });
const REPLY_SCHEMA = schema({
  classification: { type: 'string', enum: CLASSIFICATIONS },
  sentiment: { type: 'string', enum: ['positive', 'neutral', 'negative'] },
  has_meeting_intent: FLAG,
  summary: TEXT,
});
const MEETING_SCHEMA = schema({
  has_meeting: FLAG, meeting_type: TEXT, status: TEXT, proposed_dates: LIST,
  time_zone: { type: ['string', 'null'] }, meeting_link: { type: ['string', 'null'] }, notes: TEXT,
});

const upstreamError = (message) => Object.assign(new Error(message), { status: 502 });

// Models return stray text around the JSON, or values of the wrong type. Nothing below trusts the shape.
const parseJson = (text) => {
  for (const candidate of [text, (text || '').match(/\{[\s\S]*\}/)?.[0]]) {
    try {
      const value = JSON.parse(candidate);
      if (value && typeof value === 'object' && !Array.isArray(value)) return value;
    } catch {}
  }
  return null;
};

const toText = (value) => (typeof value === 'string' ? value.trim() : '');
const toList = (value) => (Array.isArray(value) ? value : value ? [value] : [])
  .map((v) => (typeof v === 'string' ? v : JSON.stringify(v)).trim())
  .filter(Boolean);

// The app adds the real signature. Models write their own anyway, often with "[Your Name]".
// It may start on a line of its own or right after the last sentence: "...by email? Best, [Your Name]".
const SIGN_OFF = /(?:\n|(?<=[.!?]))\s*(?:(?:best|kind|warm) regards|best|regards|sincerely|cheers|thanks|thank you),?[ \t]*(?:\[[^\]\n]{2,40}\])?\s*(?:\n[^\n]{0,60}){0,4}$/i;

// Small models ignore the length limit and put half the email into the subject.
const shortSubject = (subject, max = 70) => {
  if (subject.length <= max) return subject;
  const first = subject.split(/\s+[-–—|]\s+|(?<=[?!])\s+/)[0];
  if (first.length <= max && first.length >= 15) return first;
  return subject.substring(0, max + 1).replace(/\s+\S*$/, '')
    // Not "... for Diana Bakery in"
    .replace(/(?:[\s,;:&–—-]+(?:in|on|at|for|of|to|with|by|from|and|or|the|a|an|our|your|&))*[\s,;:&–—-]*$/i, '');
};

// What gets a cold email deleted: talking about the reader as "they", admitting there is nothing to say,
// and subjects that read like an advert.
// Also follow-up filler, and "Here's a new reason:", which repeats the instruction instead of following it.
const WEAK_BODY = /\btheir (website|site|homepage|business|company|market)\b|\bthey (could|offer|emphasi[sz]e|speciali[sz]e|provide)\b|did(n.t| not) find any|hope (this|you)|\b(new|another) reason\b|\b(circle|circling) back\b|\btouch(ing)? base\b|\bjust (following up|checking in)\b/i;
const WEAK_SUBJECT = /\b(enhance|elevate|boost|discover|unlock|transform|opportunit|revolutioni[sz]e|skyrocket|let.s|we noticed|we.d like)\b/i;
const isWeak = (email) => WEAK_BODY.test(email.body) || WEAK_SUBJECT.test(email.subject);

// No company name in Settings: the sender is one person.
const FREELANCER = 'None. I am a freelancer who works alone. Write as "I" and "my", never "we", "our team" or "our company", and do not name or invent a company';

// Each follow-up says something the earlier emails did not, and asks for less than the one before:
// ideas by email, then a one-word reply, then nothing at all.
const FOLLOW_UP_ANGLES = [
  'Then one sentence on how people look for a business in their industry today, for example on a phone or with a search for one "near me", and one sentence on what that means for their website. Do not announce it with words like "a new reason". Last sentence: ask whether you may send two or three ideas for their website by email, with no obligation.',
  'Then make the offer smaller than before: offer to send only the one change you would make first on their website, in a few lines, with no obligation. Pick one thing from "Our Service" that the previous email did not talk about. Last sentence: say that replying with the single word "yes" is enough.',
  'This is the last email. Say so in a friendly way, with no pressure and no guilt, and that they are welcome to reply whenever the timing is better. Do not ask a question. Under 50 words.',
];

const parseEmail = (text) => {
  const data = parseJson(text);
  const subject = toText(data?.subject).replace(/[\r\n]+/g, ' ').substring(0, 200);
  const body = toText(data?.body).replace(SIGN_OFF, '').trim();
  return subject && body ? { subject, body } : null;
};


class OllamaService {
  constructor() {
    this.baseUrl = config.ollama.baseUrl;
    this.model = config.ollama.model;
    this.timeout = config.ollama.timeout;
  }

  // True when Settings hands the writing to a paid platform instead.
  isReplaced() {
    return config.ai.writing && Boolean(providers.current());
  }

  async canWrite() {
    return this.isReplaced() || this.isAvailable();
  }

  async isAvailable() {
    try {
      const response = await fetch(`${this.baseUrl}/api/version`, {
        signal: AbortSignal.timeout(5000),
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  async generate(prompt, options = {}) {
    // Every prompt that sets a format also describes the JSON it wants.
    if (options.format && this.isReplaced()) {
      return providers.ask({ prompt, system: options.system || 'Answer with valid JSON only.' });
    }

    const { model, temperature = 0.7, maxTokens = 2048, system, format } = options;
    const saved = await settings.getEdited('ollama_config');

    const body = {
      model: model || saved?.model || this.model,
      prompt,
      stream: false,
      options: {
        temperature,
        num_predict: maxTokens,
      },
    };

    if (format) {
      body.format = format;
    }

    if (system) {
      body.system = system;
    }

    let response;
    try {
      response = await fetch(`${this.baseUrl}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeout),
      });
    } catch (err) {
      throw upstreamError(err.name === 'TimeoutError'
        ? `Ollama did not answer within ${this.timeout / 1000}s`
        : `Cannot reach Ollama at ${this.baseUrl}`);
    }

    if (!response.ok) {
      const text = await response.text();
      throw upstreamError(`Ollama error (${response.status}): ${text.substring(0, 300)}`);
    }

    const data = await response.json();
    return {
      text: data.response,
      model: data.model,
      totalDuration: data.total_duration,
      evalCount: data.eval_count,
    };
  }

  async generateEmail(prompt, system) {
    const attempt = async () => {
      const result = await this.generate(prompt, { system, temperature: 0.7, format: EMAIL_SCHEMA, maxTokens: 700 });
      const email = parseEmail(result.text);
      // Small models still greet "[Business Owner]" when there is no name.
      if (email) email.body = email.body.replace(/^\s*(?:hi|hello|hey|dear)\s+(?:\[[^\]\n]*\]|business owner|name unknown)[ \t]*[,:!]?/i, 'Hello,');
      if (email) email.subject = shortSubject(email.subject);
      return { result, email };
    };
    let done = await attempt();
    if (!done.email || isWeak(done.email) || /\[[^\]\n]{2,60}\]/.test(`${done.email.subject} ${done.email.body}`)) {
      const second = await attempt().catch((err) => {
        if (done.email) return done; // better a draft for a human than none
        throw err;
      });
      if (second.email) done = second;
    }
    if (!done.email) throw upstreamError('The AI model did not return a usable email. Try again.');
    return { ...done.email, ai_model_used: done.result.model };
  }

  async generateResearchSummary(businessData) {
    const prompt = `Analyze this business information and provide a structured assessment.

Business: ${businessData.companyName}
Website: ${businessData.website || 'N/A'}
Industry: ${businessData.industry || 'Unknown'}
Website Content: ${(businessData.websiteContent || '').substring(0, 3000)}

Provide your analysis in this exact JSON format:
{
  "summary": "2-3 sentence business overview",
  "services_offered": ["list of services they offer"],
  "pain_points": ["potential business pain points based on evidence"],
  "opportunities": ["specific opportunities where we could help"],
  "tech_stack": ["detected technologies"],
  "website_issues": ["confirmed website problems"],
  "seo_issues": ["potential SEO problems"],
  "mobile_issues": ["mobile usability concerns"],
  "missing_features": ["features their website lacks"]
}

Only include issues you can confirm from the data. Do not fabricate problems.
Respond ONLY with valid JSON, no other text.`;

    const result = await this.generate(prompt, {
      system: 'You are a business analyst. Analyze businesses objectively. Only report confirmed issues, never fabricate problems. Output valid JSON only.',
      temperature: 0.3,
      format: RESEARCH_SCHEMA,
    });

    const data = parseJson(result.text) || { summary: result.text };
    const research = { summary: toText(data.summary), ai_model_used: result.model };
    for (const key of RESEARCH_LISTS) research[key] = toList(data[key]);
    return research;
  }

  async generateColdEmail(data) {
    const prompt = `Write a short first email from us to the owner of a local business. They have never heard of us.

THE READER. Write to them as "you" and "your". Never call them "they" or "their".
Recipient: ${data.contactName || 'Name unknown, so greet with just "Hello,"'}
Company: ${data.companyName}
Their Industry: ${data.industry || 'Unknown'}
Their Website: ${data.website || 'N/A'}
About them: ${data.about || 'Unknown'}
Measured problems on their website: ${(data.problems || []).join(', ') || 'None'}

US, the sender.${data.ourCompany ? ' Write as "I" or "we".' : ''}
Our Service: ${data.serviceOffered || 'Web development and digital services'}
Our Company: ${data.ourCompany || FREELANCER}

How to write it:
- Subject line under 45 characters, plain and specific, the way a customer would write one. Use their company name or what they sell
- The subject must not sound like an advert: no "enhance", "elevate", "boost", "discover", "unlock", "transform", "opportunity"
- First sentence: one specific thing they do, taken from "About them", said to them directly
- ${data.problems?.length ? 'Then the measured problems above, in plain words, and what they mean for people looking for a business like theirs. They are the only faults you may mention' : 'We found no fault with their website. Do not say or hint that anything on it is missing, slow, outdated or not mobile-friendly, and do not say that you looked for problems. Give one concrete idea for how their website could bring in more enquiries'}
- Then one sentence on what we do
- Last sentence: one short question that a yes or no answers, asking whether you may send two or three ideas for their website by email, with no obligation
- Ask for nothing else: no call, no meeting, no link to click
- Body between 50 and 90 words, short sentences, everyday words, no bullet points
- Two or three short paragraphs with an empty line between them, and the question in a paragraph of its own
- No generic AI language like "I hope this finds you well"
- No made-up facts, numbers, clients or results
- No exclamation marks
- No placeholders in square brackets
- Do not write a sign-off or signature, one is added automatically

Respond in this JSON format:
{
  "subject": "Subject line here",
  "body": "Email body here"
}

Respond ONLY with valid JSON.`;

    return this.generateEmail(prompt, 'You write short, plain emails from one small business to another. You speak to the reader directly and never invent business details. Output valid JSON only.');
  }

  // One short WhatsApp message for one business, or null when the model gives nothing usable.
  async generateWhatsApp(data) {
    const prompt = `Write one short WhatsApp message from us to a local business. We sent them an email about their website a little earlier.

THE READER. Write to them as "you" and "your". Never call them "they" or "their".
Company: ${data.companyName}
Their Industry: ${data.industry || 'Unknown'}
About them: ${data.about || 'Unknown'}

US, the sender.
Our Service: ${data.serviceOffered || 'Web development and digital services'}
Our Company: ${data.ourCompany || FREELANCER}

How to write it:
- Start with "Hello," and say in a few words that you sent an email about their website
- Then one specific thing they do, taken from "About them", said to them directly. If "About them" is unknown, name their kind of business instead
- Last sentence: one short question that a yes or no answers, asking whether you may send two or three ideas for their website
- Ask for nothing else: no call, no meeting, no link
- Between 25 and 45 words, one paragraph, everyday words
- Do not praise them and do not say anything on their website is wrong
- No made-up facts, no exclamation marks, no emoji, no placeholders in square brackets, no name at the end

Respond in this JSON format:
{
  "message": "The message here"
}

Respond ONLY with valid JSON.`;
    const attempt = async () => {
      const result = await this.generate(prompt, {
        system: 'You write short, plain messages from one small business to another. You speak to the reader directly and never invent business details. Output valid JSON only.',
        temperature: 0.7, format: MESSAGE_SCHEMA, maxTokens: 300,
      });
      const text = toText(parseJson(result.text)?.message).replace(SIGN_OFF, '').replace(/\s+/g, ' ').trim();
      const usable = text.length >= 60 && text.length <= 500 && text.includes('?')
        && !WEAK_BODY.test(text) && !/[\[\]{}!]|https?:|www\./i.test(text);
      return usable ? text : null;
    };
    return (await attempt()) || attempt();
  }

  async generateFollowUp(data) {
    const followUpNumber = data.followUpNumber || 1;
    const prompt = `Write follow-up email #${followUpNumber} to the owner of a local business who has not answered our earlier email.

THE READER. Write to them as "you" and "your". Never call them "they" or "their".
Recipient: ${data.contactName || 'Name unknown, so greet with just "Hello,"'}
Company: ${data.companyName}
Their Industry: ${data.industry || 'Unknown'}

US, the sender.
Our Service: ${data.serviceOffered || 'Web development and digital services'}
Our Company: ${data.ourCompany || FREELANCER}

Original Subject: ${data.originalSubject}
Previous Email: ${data.previousEmailSummary || 'Initial outreach about our services'}
Days Since Last Email: ${data.daysSinceLast || 3}

How to write it:
- First sentence: say in a few plain words that you wrote to them before about their website. Do not repeat that email and do not praise them
- ${FOLLOW_UP_ANGLES[Math.min(followUpNumber, FOLLOW_UP_ANGLES.length) - 1]}
- Ask for nothing else: no call, no meeting, no link to click
- No made-up facts, numbers, clients or results
- Do not claim any problem with their website that the previous email does not mention
- Keep the same thread (use "Re: " prefix on subject)
- Friendly and plain, the way one small business writes to another
- No generic AI language like "I hope this finds you well" or "just following up"
- No exclamation marks
- Under 70 words for body, short sentences, everyday words
- Two short paragraphs with an empty line between them
- No placeholders in square brackets
- Do not write a sign-off or signature, one is added automatically

Respond in this JSON format:
{
  "subject": "Re: Original subject line",
  "body": "Follow-up body here"
}

Respond ONLY with valid JSON.`;

    return this.generateEmail(prompt, 'You write short, plain emails from one small business to another. You speak to the reader directly and never invent business details. Output valid JSON only.');
  }

  async classifyReply(replyText, originalContext) {
    const prompt = `Classify this email reply.

Original Email Context: ${originalContext || 'B2B cold outreach'}
Reply Text:
${(replyText || '').substring(0, 2000)}

Classify the reply into exactly ONE of these categories:
- positive: Shows interest, wants to learn more
- negative: Explicitly not interested
- interested: Asks questions, wants details
- not_interested: Politely declines
- more_info: Requests specific information
- pricing_request: Asks about pricing/costs
- meeting_request: Wants to schedule a call/meeting
- out_of_office: Auto-reply, vacation, OOO
- unsubscribe: Asks to be removed
- bounce: Delivery failure notification
- unknown: Cannot determine

Also determine:
- sentiment: positive, neutral, or negative
- has_meeting_intent: true if they want to meet/call
- summary: 1 sentence summary

Respond in this JSON format:
{
  "classification": "category",
  "sentiment": "positive/neutral/negative",
  "has_meeting_intent": false,
  "summary": "Brief summary"
}

Respond ONLY with valid JSON.`;

    const result = await this.generate(prompt, {
      system: 'You are an email analyst. Classify email replies accurately. Do not interpret out-of-office as interest. Output valid JSON only.',
      temperature: 0.2,
      format: REPLY_SCHEMA,
    });

    const data = parseJson(result.text) || {};
    const label = toText(data.classification).toLowerCase().replace(/[\s-]+/g, '_');
    const sentiment = toText(data.sentiment).toLowerCase();
    return {
      classification: CLASSIFICATIONS.includes(label) ? label : 'unknown',
      sentiment: ['positive', 'neutral', 'negative'].includes(sentiment) ? sentiment : 'neutral',
      has_meeting_intent: data.has_meeting_intent === true || label === 'meeting_request',
      summary: toText(data.summary) || 'Could not classify',
      ai_model_used: result.model,
    };
  }

  async detectMeeting(replyText, receivedAt) {
    // Small models cannot work out which date "Tuesday" is, so list them.
    const received = new Date(receivedAt || Date.now());
    const day = (offset) => new Date(received.getTime() + offset * 86400000)
      .toLocaleDateString('en-CA', { weekday: 'long', year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'UTC' });
    const prompt = `Analyze this email for meeting/call scheduling details.
The email was received on ${day(0)}. The days after that are:
${[1, 2, 3, 4, 5, 6, 7].map(day).join('\n')}

Email:
${(replyText || '').substring(0, 2000)}

Extract any meeting-related information:
- Is a meeting being proposed?
- Are specific dates/times mentioned?
- Is this a confirmation of a previously proposed meeting?
- Is this a cancellation or reschedule?

Respond in this JSON format:
{
  "has_meeting": true/false,
  "meeting_type": "call/video_call/in_person/unknown",
  "status": "proposed/confirmed/rescheduled/cancelled",
  "proposed_dates": ["ISO date strings if mentioned"],
  "time_zone": "timezone if mentioned or null",
  "meeting_link": "URL if provided or null",
  "notes": "Brief context"
}

Respond ONLY with valid JSON. Only set "confirmed" if there is clear confirmation evidence.`;

    const result = await this.generate(prompt, {
      system: 'You are a scheduling assistant. Extract meeting details accurately. Never assume confirmation without evidence. Output valid JSON only.',
      temperature: 0.2,
      format: MEETING_SCHEMA,
    });

    const data = parseJson(result.text) || {};
    const link = toText(data.meeting_link);
    return {
      has_meeting: data.has_meeting === true,
      status: toText(data.status).toLowerCase(),
      meeting_type: toText(data.meeting_type).substring(0, 100) || 'unknown',
      proposed_dates: toList(data.proposed_dates),
      time_zone: toText(data.time_zone).replace(/^(null|none|unknown)$/i, '').substring(0, 100) || null,
      meeting_link: /^https?:\/\//i.test(link) ? link : null,
      notes: toText(data.notes),
    };
  }
}

module.exports = new OllamaService();
