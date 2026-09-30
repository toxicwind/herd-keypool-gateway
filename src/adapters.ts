export const HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailers',
  'transfer-encoding',
  'upgrade',
  'host',
  'content-length',
]);

export const REQ_STRIP_HEADERS = new Set([
  ...HOP_HEADERS,
  'authorization',
  'x-api-key',
  'x-goog-api-key',
]);

export function detectProvider(upstream) {
  const low = upstream.toLowerCase();
  if (low.includes('generativelanguage.googleapis.com')) {
    if (low.includes('/openai')) return 'google-openai';
    return 'google-native';
  }
  if (low.includes('api.anthropic.com')) {
    return 'anthropic';
  }
  return 'standard';
}

export function applyAuthHeaders(headers, upstream, keyValue) {
  const result = {};

  for (const [k, v] of Object.entries(headers)) {
    const low = k.toLowerCase();
    if (!REQ_STRIP_HEADERS.has(low)) {
      result[k] = v;
    }
  }

  const provider = detectProvider(upstream);

  switch (provider) {
    case 'google-native':
      result['x-goog-api-key'] = keyValue;
      break;

    case 'google-openai':
      result['Authorization'] = `Bearer ${keyValue}`;
      result['x-goog-api-key'] = keyValue;
      break;

    case 'anthropic':
      result['x-api-key'] = keyValue;
      if (!result['anthropic-version']) {
        result['anthropic-version'] = '2023-06-01';
      }
      break;

    case 'standard':
    default:
      result['Authorization'] = `Bearer ${keyValue}`;
      result['x-api-key'] = keyValue;
      result['x-goog-api-key'] = keyValue;
      break;
  }

  return result;
}
