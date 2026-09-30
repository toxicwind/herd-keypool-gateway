import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { isFreeModel, extractModel, applyOpenAICompat, applyAuthHeaders } from '../src/compat.js';

describe('OpenAI Compatibility & Parameter Sanitization', () => {
  test('isFreeModel recognizes free model variants', () => {
    assert.equal(isFreeModel('openrouter/free'), true);
    assert.equal(isFreeModel('meta-llama/llama-3-8b-instruct:free'), true);
    assert.equal(isFreeModel('openai/gpt-4o'), false);
  });

  test('extractModel extracts model id from JSON payload', () => {
    const raw = JSON.stringify({ model: 'google/gemini-2.5-flash', messages: [] });
    assert.equal(extractModel(raw), 'google/gemini-2.5-flash');
    assert.equal(extractModel(Buffer.from(raw)), 'google/gemini-2.5-flash');
    assert.equal(extractModel('not-json'), null);
  });

  test('applyOpenAICompat clamps reasoning tokens to floor >= 512', () => {
    const payload = {
      model: 'deepseek/ling-3.0-flash',
      messages: [{ role: 'user', content: 'test' }],
      max_tokens: 100,
    };
    const res = applyOpenAICompat('pool', 'deepseek/ling-3.0-flash', Buffer.from(JSON.stringify(payload)));
    const doc = JSON.parse(res.toString());
    assert.equal(doc.max_tokens, 512);
  });

  test('applyOpenAICompat removes temperature and top_p on o1/o3/gpt-5', () => {
    const payload = {
      model: 'openai/o3-mini',
      messages: [{ role: 'user', content: 'test' }],
      temperature: 0.7,
      top_p: 0.9,
    };
    const res = applyOpenAICompat('pool', 'openai/o3-mini', Buffer.from(JSON.stringify(payload)));
    const doc = JSON.parse(res.toString());
    assert.equal('temperature' in doc, false);
    assert.equal('top_p' in doc, false);
  });

  test('applyAuthHeaders handles Google Native vs standard Bearer', () => {
    const nativeHeaders = applyAuthHeaders({}, 'https://generativelanguage.googleapis.com', 'AIzaSy123');
    assert.equal(nativeHeaders['x-goog-api-key'], 'AIzaSy123');
    assert.equal('Authorization' in nativeHeaders, false);

    const openaiHeaders = applyAuthHeaders({}, 'https://openrouter.ai/api/v1', 'sk-or-v1-abc');
    assert.equal(openaiHeaders['Authorization'], 'Bearer sk-or-v1-abc');
    assert.equal(openaiHeaders['x-api-key'], 'sk-or-v1-abc');
  });
});
