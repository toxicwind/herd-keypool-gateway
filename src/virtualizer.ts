export const REASONING_TOKEN_FLOOR = 512;

const REASONING_FIRST_SUBSTRINGS = [
  'ling-3.0-flash',
  'nemotron-3-nano-omni',
  'north-mini-code',
  'dots-3-note',
  'lfm-2.5',
];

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
  } catch {}
  return null;
}

export function applyModelAliasing(modelId, aliases = {}) {
  if (!modelId) return null;
  if (aliases && modelId in aliases) {
    return aliases[modelId];
  }
  return modelId;
}

export function enforceReasoningFloor(doc, modelId) {
  if (!doc || typeof doc !== 'object') return false;
  let changed = false;
  const mlow = modelId.toLowerCase();

  if (REASONING_FIRST_SUBSTRINGS.some(sub => mlow.includes(sub))) {
    if (typeof doc.max_tokens === 'number' && doc.max_tokens < REASONING_TOKEN_FLOOR) {
      doc.max_tokens = REASONING_TOKEN_FLOOR;
      changed = true;
    }
    if (typeof doc.max_completion_tokens === 'number' && doc.max_completion_tokens < REASONING_TOKEN_FLOOR) {
      doc.max_completion_tokens = REASONING_TOKEN_FLOOR;
      changed = true;
    }
  }
  return changed;
}

export function stripReasoningParameters(doc, modelId) {
  if (!doc || typeof doc !== 'object') return false;
  let changed = false;
  const mlow = modelId.toLowerCase();

  if (NO_SAMPLING_RE.test(mlow)) {
    for (const f of SAMPLING_FIELDS) {
      if (f in doc) {
        delete doc[f];
        changed = true;
      }
    }
  }
  return changed;
}

export function applyOpenAICompat(poolName, modelId, raw, aliases = {}) {
  if (!raw) return raw;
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
  let targetModel = modelId || doc.model;

  if (targetModel && aliases && targetModel in aliases) {
    doc.model = aliases[targetModel];
    targetModel = doc.model;
    changed = true;
  }

  if (targetModel) {
    if (enforceReasoningFloor(doc, targetModel)) changed = true;
    if (stripReasoningParameters(doc, targetModel)) changed = true;
  }

  if (!changed) return raw;
  const serialized = JSON.stringify(doc);
  return isBuffer ? Buffer.from(serialized, 'utf8') : serialized;
}
