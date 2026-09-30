import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { Pool, parseSimpleYaml } from '../src/pool.js';

describe('Pool Configuration & Selection', () => {
  test('parseSimpleYaml parses pools config correctly', () => {
    const yaml = `
pools:
  test-pool:
    upstream: https://api.openai.com/v1
    health:
      method: GET
      path: /models
      ok: [200]
    fail_status: [401, 429]
    keys:
      - KEY_1
      - name: KEY_FREE
        free_only: true
`;
    const doc = parseSimpleYaml(yaml);
    assert.equal(Boolean(doc.pools['test-pool']), true);
    assert.equal(doc.pools['test-pool'].upstream, 'https://api.openai.com/v1');
    assert.equal(doc.pools['test-pool'].keys.length, 2);
  });

  test('Pool filters free-only keys and isolates models', () => {
    const cfg = {
      upstream: 'https://example.com',
      keys: [
        { name: 'K_FREE', free_only: true },
        { name: 'K_PAID', free_only: false },
      ],
    };
    const secrets = { K_FREE: 'val_free', K_PAID: 'val_paid' };
    const pool = new Pool('test', cfg, secrets);

    assert.equal(pool.keys.length, 2);

    // Free model request: can pick K_FREE
    const freeCandidate = pool.pick('openrouter/free');
    assert.equal(freeCandidate?.name, 'K_FREE');

    // Paid model request: must pick K_PAID
    const paidCandidate = pool.pick('openai/gpt-4o');
    assert.equal(paidCandidate?.name, 'K_PAID');
  });

  test('Pool picks healthy keys over unknown or down keys', () => {
    const cfg = { upstream: 'https://example.com', keys: ['K1', 'K2'] };
    const secrets = { K1: 'v1', K2: 'v2' };
    const pool = new Pool('test', cfg, secrets);

    pool.keys[0].markDown(429, {}, Date.now() / 1000);
    pool.keys[1].markHealthy(35);

    const picked = pool.pick();
    assert.equal(picked?.name, 'K2');
  });
});
