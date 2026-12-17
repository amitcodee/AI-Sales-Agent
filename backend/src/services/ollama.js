const config = require('../config/env');

class OllamaService {
  constructor() {
    this.baseUrl = config.ollama.baseUrl;
    this.model = config.ollama.model;
    this.timeout = config.ollama.timeout;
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
    const { model, temperature = 0.7, maxTokens = 2048, system } = options;

    const body = {
      model: model || this.model,
      prompt,
      stream: false,
      options: {
        temperature,
        num_predict: maxTokens,
      },
    };

    if (system) {
      body.system = system;
    }

    const response = await fetch(`${this.baseUrl}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeout),
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`Ollama error (${response.status}): ${text}`);
    }

    const data = await response.json();
    return {
      text: data.response,
      model: data.model,
      totalDuration: data.total_duration,
      evalCount: data.eval_count,
    };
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
    });

    try {
      return JSON.parse(result.text);
    } catch {
      // Try to extract JSON from response
      const jsonMatch = result.text.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        return JSON.parse(jsonMatch[0]);
      }
      return { summary: result.text, raw: true };
    }
  }

  async generateColdEmail(data) {
    const prompt = `Write a cold email for B2B outreach.

Recipient: ${data.contactName || 'Business Owner'}
Company: ${data.companyName}
Their Industry: ${data.industry || 'Unknown'}
Their Website: ${data.website || 'N/A'}
Their Problems: ${(data.painPoints || []).join(', ') || 'None identified'}
Opportunities: ${(data.opportunities || []).join(', ') || 'General consultation'}
Our Service: ${data.serviceOffered || 'Web development and digital services'}
Sender: ${data.senderName || 'Sales Representative'}
Sender Company: ${data.senderCompany || ''}

Requirements:
- Subject line under 60 characters
- Body under 150 words
- Professional but conversational tone
- Reference a SPECIFIC observation about their business
- Clear, low-pressure call-to-action
- No generic AI language like "I hope this finds you well"
- No fabricated claims about their business
- Do not use exclamation marks excessively

Respond in this JSON format:
{
  "subject": "Subject line here",
  "body": "Email body here"
}

Respond ONLY with valid JSON.`;

    const result = await this.generate(prompt, {
      system: 'You are a professional B2B sales copywriter. Write concise, genuine emails. Never fabricate business details. Output valid JSON only.',
      temperature: 0.7,
    });

    try {
      return JSON.parse(result.text);
    } catch {
      const jsonMatch = result.text.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        return JSON.parse(jsonMatch[0]);
      }
      throw new Error('Failed to parse email generation response');
    }
  }

  async generateFollowUp(data) {
    const followUpNumber = data.followUpNumber || 1;
    const prompt = `Write follow-up email #${followUpNumber} for a cold outreach campaign.

Original Subject: ${data.originalSubject}
Recipient: ${data.contactName || 'Business Owner'}
Company: ${data.companyName}
Previous Email Summary: ${data.previousEmailSummary || 'Initial outreach about our services'}
Our Service: ${data.serviceOffered || 'Web development and digital services'}
Days Since Last Email: ${data.daysSinceLast || 3}

Requirements:
- Reference the previous email naturally
- Add NEW value or insight (don't just repeat)
- Shorter than the original email
- Keep the same thread (use "Re: " prefix on subject)
- Maintain professional but warm tone
- End with a simple question or CTA
- Under 100 words for body

Respond in this JSON format:
{
  "subject": "Re: Original subject line",
  "body": "Follow-up body here"
}

Respond ONLY with valid JSON.`;

    const result = await this.generate(prompt, {
      system: 'You are a professional B2B sales copywriter. Write brief, value-adding follow-ups. Output valid JSON only.',
      temperature: 0.7,
    });

    try {
      return JSON.parse(result.text);
    } catch {
      const jsonMatch = result.text.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        return JSON.parse(jsonMatch[0]);
      }
      throw new Error('Failed to parse follow-up generation response');
    }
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
    });

    try {
      return JSON.parse(result.text);
    } catch {
      const jsonMatch = result.text.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        return JSON.parse(jsonMatch[0]);
      }
      return { classification: 'unknown', sentiment: 'neutral', has_meeting_intent: false, summary: 'Could not classify' };
    }
  }

  async detectMeeting(replyText) {
    const prompt = `Analyze this email for meeting/call scheduling details.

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
    });

    try {
      return JSON.parse(result.text);
    } catch {
      const jsonMatch = result.text.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        return JSON.parse(jsonMatch[0]);
      }
      return { has_meeting: false, notes: 'Could not parse meeting details' };
    }
  }
}

module.exports = new OllamaService();
