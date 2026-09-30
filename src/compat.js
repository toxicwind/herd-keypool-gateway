export const HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailers',
  'transfer-encoding',
  'upgrade',
]);

export const REQ_STRIP_HEADERS = new Set([
  ...HOP_HEADERS,
  'content-length',
  'host',
  'authorization',
  'x-api-key',
  'x-goog-api-key',
]);

const REASONING_FIRST_SUBSTRINGS = [
  'ling-3.0-flash',
  'nemotron-3-nano-omni',
  'north-mini-code',
  'dots-3-note',
  'lfm-2.5',
];
export const REASONING_TOKEN_FLOOR = 512;
const NO_SAMPLING_RE = /(^|\/)(o1|o3|gpt-5)(\b|[-.])/i;
const SAMPLING_FIELDS = ['temperature', 'top_p', 'frequency_penalty', 'presence_penalty'];

export function isFreeModel(modelId) {
  if (!modelId || typeof modelId !== 'string') return false;
  return modelId === 'openrouter/free' || modelId.endsWith(':free');
}

export function extractModel(raw) {
  if (!raw) return null;
  try {
    const doc = typeof raw === 'string' ? JSON.parse(raw) : (Buffer.isBuffer(raw) ? JSON.parse(raw.toString('utf8')) : raw);
    if (doc && typeof doc === 'object' && typeof doc.model === 'string' && doc.model) {
      return doc.model;
    }
  } catch {
    // Non-JSON payload
  }
  return null;
}

export function applyOpenAICompat(poolName, modelId, raw) {
  if (!raw || !modelId) return raw;
  const isBuffer = Buffer.isBuffer(raw);
  let doc;
  try {
    const text = isBuffer ? raw.toString('utf8') : (typeof raw === 'string' ? raw : null);
    if (!text) return raw;
    doc = JSON.parse(text);
  } catch {
    return raw;
  }

  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.messages)) {
    return raw;
  }

  let changed = false;
  const mlow = modelId.toLowerCase();

  // 1. Enforce reasoning token floor
  if (REASONING_FIRST_SUBSTRINGS.some(sub => mlow.includes(sub))) {
    if (typeof doc.max_tokens === 'number' && doc.max_tokens < REASONING_TOKEN_FLOOR) {
      doc.max_tokens = REASONING_TOKEN_FLOOR;
      changed = true;
    } else if (typeof doc.max_completion_tokens === 'number' && doc.max_completion_tokens < REASONING_TOKEN_FLOOR) {
      doc.max_completion_tokens = REASONING_TOKEN_FLOOR;
      changed = true;
    }
  }

  // 2. Remove unsupported sampling parameters on reasoning models
  if (NO_SAMPLING_RE.test(mlow)) {
    for (const f of SAMPLING_FIELDS) {
      if (f in doc) {
        delete doc[f];
        changed = true;
      }
    }
  }

  if (!changed) return raw;
  const serialized = JSON.stringify(doc);
  return isBuffer ? Buffer.from(serialized, 'utf8') : serialized;
}

export function applyAuthHeaders(headers, upstream, keyValue) {
  const result = { ...headers };

  for (const k of Object.keys(result)) {
    const low = k.toLowerCase();
    if (REQ_STRIP_HEADERS.has(low)) {
      delete result[k];
    }
  }

  const isGoogleNative = upstream.includes('generativelanguage.googleapis.com') && !upstream.includes('/openai');
  if (isGoogleNative) {
    // Native Gemini requires x-goog-api-key ONLY.
    // Supplying Authorization: Bearer triggers OAuth2 access token validation failure.
    result['x-goog-api-key'] = keyValue;
  } else {
    // Standard OpenAI, OpenRouter, Google OpenAI compat, Anthropic, etc.
    result['Authorization'] = `Bearer ${keyValue}`;
    result['x-goog-api-key'] = keyValue;
    result['x-api-key'] = keyValue;
  }

  return result;
}
