// Paid AI platforms that can search the web. Used to find leads and, if chosen, instead of Ollama.
const { default: Anthropic } = require('@anthropic-ai/sdk');
const config = require('../config/env');

const MAX_TOKENS = 16000;
const TIMEOUT = 8 * 60 * 1000;
const MAX_SEARCHES = 10;

const fail = (message, status = 502) => Object.assign(new Error(message), { status });

const request = async (provider, path, { headers, body, timeout = 30000 }) => {
  const { label, base } = PROVIDERS[provider];
  let response;
  try {
    response = await fetch(base + path, {
      method: body ? 'POST' : 'GET',
      headers: { ...headers, ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    });
  } catch (err) {
    throw fail(err.name === 'TimeoutError' ? `${label} did not answer in time` : `Cannot reach ${label}`);
  }
  const text = await response.text();
  let data = null;
  try { data = JSON.parse(text); } catch {}
  if (!response.ok || !data) {
    // Gemini wraps some errors in a list.
    const reason = [data].flat()[0]?.error?.message || (typeof data?.error === 'string' && data.error) || text.substring(0, 200);
    throw fail(`${label} error (${response.status}): ${String(reason).substring(0, 300)}`);
  }
  return data;
};

const bearer = (key) => ({ Authorization: `Bearer ${key}` });

// OpenAI, OpenRouter and Perplexity share this format.
const responsesApi = (path, searchTool, extra = {}) => async (provider, { key, model, system, prompt, search }) => {
  const data = await request(provider, path, {
    headers: bearer(key),
    timeout: TIMEOUT,
    body: {
      model, instructions: system, input: prompt, max_output_tokens: MAX_TOKENS,
      ...(search && { tools: [searchTool], ...extra }),
    },
  });
  if (data.status === 'failed') throw fail(`${PROVIDERS[provider].label} error: ${data.error?.message || 'request failed'}`);
  const message = (data.output || []).filter((item) => item.type === 'message').at(-1);
  return (message?.content || []).filter((part) => part.type === 'output_text').map((part) => part.text).join('');
};

const claude = (key, timeout) => new Anthropic({ apiKey: key, baseURL: PROVIDERS.anthropic.base, timeout });
const claudeCall = async (run) => {
  try {
    return await run();
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) throw fail('Anthropic error (401): the API key is not valid');
    if (err instanceof Anthropic.APIError) throw fail(`Anthropic error${err.status ? ` (${err.status})` : ''}: ${err.message.substring(0, 300)}`);
    throw err;
  }
};

const PROVIDERS = {
  gemini: {
    label: 'Google Gemini',
    base: 'https://generativelanguage.googleapis.com',
    defaultModel: 'gemini-helium',
    async ask(provider, { key, model, system, prompt, search }) {
      const data = await request(provider, '/v1beta/interactions', {
        headers: { 'x-goog-api-key': key, 'Api-Revision': '2026-05-20' },
        timeout: TIMEOUT,
        body: { model, input: `${system}\n\n${prompt}`, ...(search && { tools: [{ type: 'google_search' }] }) },
      });
      const step = (data.steps || []).filter((s) => s.type === 'model_output').at(-1);
      return (step?.content || []).filter((part) => part.type === 'text').map((part) => part.text).join('');
    },
    async models(provider, key) {
      const { models = [] } = await request(provider, '/v1beta/models?pageSize=1000', { headers: { 'x-goog-api-key': key } });
      return models.filter((m) => /^models\/gemini-/.test(m.name) && !/image|tts|audio|embedding|live|robotics|computer/.test(m.name)
        && (m.supportedGenerationMethods || []).includes('generateContent')).map((m) => m.name.replace('models/', ''));
    },
  },
  openai: {
    label: 'OpenAI',
    base: 'https://api.openai.com',
    defaultModel: 'gpt-6.3-astra',
    ask: responsesApi('/v1/responses', { type: 'web_search' }),
    async models(provider, key) {
      const { data = [] } = await request(provider, '/v1/models', { headers: bearer(key) });
      return data.map((m) => m.id).filter((id) => /^(gpt-|o\d)/.test(id)
        && !/image|audio|realtime|transcribe|tts|search|instruct|codex|gpt-3|gpt-4(?!\.1|o)/.test(id));
    },
  },
  anthropic: {
    label: 'Anthropic Claude',
    base: 'https://api.anthropic.com',
    defaultModel: 'claude-opus-5-6',
    ask: (_provider, { key, model, system, prompt, search }) => claudeCall(async () => {
      const client = claude(key, TIMEOUT);
      const messages = [{ role: 'user', content: prompt }];
      const params = {
        model, max_tokens: MAX_TOKENS, system, messages,
        // The basic version works on every Claude model.
        ...(search && { tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: MAX_SEARCHES }] }),
      };
      let response = await client.messages.create(params);
      // A long search pauses. Sending the answer so far back resumes it.
      for (let i = 0; i < 5 && response.stop_reason === 'pause_turn'; i++) {
        messages.push({ role: 'assistant', content: response.content });
        response = await client.messages.create(params);
      }
      if (response.stop_reason === 'refusal') throw fail('Claude declined this request');
      return response.content.filter((block) => block.type === 'text').map((block) => block.text).join('');
    }),
    models: (_provider, key) => claudeCall(async () => {
      const ids = [];
      for await (const model of claude(key, 30000).models.list()) ids.push(model.id);
      return ids;
    }),
  },
  perplexity: {
    label: 'Perplexity',
    base: 'https://api.perplexity.ai',
    defaultModel: 'perplexity/sonar',
    ask: responsesApi('/v1/agent', { type: 'web_search' }, { max_steps: MAX_SEARCHES }),
    async models(provider, key) {
      const { data = [] } = await request(provider, '/v1/models', { headers: bearer(key) });
      return data.map((m) => m.id);
    },
  },
  openrouter: {
    label: 'OpenRouter (all other models)',
    base: 'https://openrouter.ai/api',
    defaultModel: 'openai/gpt-6.3-astra',
    ask: responsesApi('/v1/responses', { type: 'openrouter:web_search' }, { max_tool_calls: MAX_SEARCHES }),
    async models(provider, key) {
      // The model list is public, so it says nothing about the key.
      await request(provider, '/v1/key', { headers: bearer(key) });
      const { data = [] } = await request(provider, '/v1/models', { headers: bearer(key) });
      return data.map((m) => m.id).filter((id) => !id.endsWith(':batch'));
    },
  },
};

const current = () => {
  const { provider, model, keys } = config.ai;
  const key = keys[provider];
  return PROVIDERS[provider] && key ? { provider, key, model: model || PROVIDERS[provider].defaultModel } : null;
};

// Sends one question to the platform chosen in Settings.
const ask = async ({ system, prompt, search = false }) => {
  const chosen = current();
  if (!chosen) throw fail('Choose an AI platform and add its key in Settings > Connections', 503);
  const text = await PROVIDERS[chosen.provider].ask(chosen.provider, { ...chosen, system, prompt, search });
  if (!text) throw fail(`${PROVIDERS[chosen.provider].label} returned an empty answer`);
  return { text, model: chosen.model };
};

const listModels = async (provider, key) => [...new Set(await PROVIDERS[provider].models(provider, key))].sort();

module.exports = { PROVIDERS, current, ask, listModels };
