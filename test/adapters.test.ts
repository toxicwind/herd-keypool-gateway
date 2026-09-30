import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { detectProvider, applyAuthHeaders, HOP_HEADERS, REQ_STRIP_HEADERS } from '../src/adapters.ts';

describe('Adapters Module - Provider Header & Auth Routing', () => {
  test('detectProvider identifies provider endpoints correctly', () => {
    assert.equal(detectProvider('https://generativelanguage.googleapis.com'), 'google-native');
    assert.equal(detectProvider('https://generativelanguage.googleapis.com/v1beta/openai'), 'google-openai');
    assert.equal(detectProvider('https://api.anthropic.com/v1'), 'anthropic');
    assert.equal(detectProvider('https://api.openai.com/v1'), 'standard');
    assert.equal(detectProvider('https://api.groq.com/openai/v1'), 'standard');
    assert.equal(detectProvider('https://openrouter.ai/api/v1'), 'standard');
  });

  test('applyAuthHeaders routes Google Native with x-goog-api-key ONLY (Omission of Bearer token)', () => {
    const upstream = 'https://generativelanguage.googleapis.com';
    const rawHeaders = {
      'content-type': 'application/json',
      authorization: 'Bearer old-stale-user-token',
      host: 'localhost:25109',
      connection: 'keep-alive',
    };

    const routed = applyAuthHeaders(rawHeaders, upstream, 'AIzaSyGoogleNativeKey123');

    // Crucial: Google OAuth gateway treats Authorization: Bearer as OAuth2 and rejects API keys with 401
    assert.equal('authorization' in routed, false);
    assert.equal('Authorization' in routed, false);
    assert.equal(routed['x-goog-api-key'], 'AIzaSyGoogleNativeKey123');
    assert.equal('host' in routed, false);
    assert.equal('connection' in routed, false);
    assert.equal(routed['content-type'], 'application/json');
  });

  test('applyAuthHeaders routes Google OpenAI compat with Bearer and x-goog-api-key', () => {
    const upstream = 'https://generativelanguage.googleapis.com/v1beta/openai';
    const routed = applyAuthHeaders({}, upstream, 'AIzaSyGoogleOpenAIKey');

    assert.equal(routed['Authorization'], 'Bearer AIzaSyGoogleOpenAIKey');
    assert.equal(routed['x-goog-api-key'], 'AIzaSyGoogleOpenAIKey');
  });

  test('applyAuthHeaders routes Anthropic with x-api-key and anthropic-version', () => {
    const upstream = 'https://api.anthropic.com/v1';
    const routed = applyAuthHeaders({}, upstream, 'sk-ant-api03-secret');

    assert.equal(routed['x-api-key'], 'sk-ant-api03-secret');
    assert.equal(routed['anthropic-version'], '2023-06-01');
  });

  test('applyAuthHeaders routes standard providers with Authorization: Bearer and x-api-key', () => {
    const upstream = 'https://api.openai.com/v1';
    const routed = applyAuthHeaders({}, upstream, 'sk-proj-openai-secret');

    assert.equal(routed['Authorization'], 'Bearer sk-proj-openai-secret');
    assert.equal(routed['x-api-key'], 'sk-proj-openai-secret');
  });

  test('HOP_HEADERS contains all RFC hop-by-hop headers', () => {
    assert.ok(HOP_HEADERS.has('connection'));
    assert.ok(HOP_HEADERS.has('keep-alive'));
    assert.ok(HOP_HEADERS.has('transfer-encoding'));
    assert.ok(REQ_STRIP_HEADERS.has('authorization'));
  });
});
