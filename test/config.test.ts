import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { parseSimpleYaml, validateConfig, parseConfig, loadSecrets } from '../src/config.ts';

describe('Config Module - Parsing & Schema Validation', () => {
  test('parseSimpleYaml correctly parses YAML multi-pool structure', () => {
    const yaml = `
pools:
  openai-pool:
    upstream: https://api.openai.com/v1
    health:
      method: GET
      path: /models
      ok: [200]
    fail_status: [401, 429]
    probe_timeout: 5
    request_timeout: 60
    cooldown:
      401: 300
      429: 60
      default: 120
    keys:
      - OPENAI_KEY_1
      - name: OPENAI_KEY_BACKUP
        free_only: false
        priority: 10
`;
    const parsed = parseSimpleYaml(yaml);
    assert.ok(parsed.pools);
    assert.ok(parsed.pools['openai-pool']);
    const pool = parsed.pools['openai-pool'];
    assert.equal(pool.upstream, 'https://api.openai.com/v1');
    assert.equal(pool.health?.method, 'GET');
    assert.equal(pool.health?.path, '/models');
    assert.deepEqual(pool.health?.ok, [200]);
    assert.deepEqual(pool.fail_status, [401, 429]);
    assert.equal(pool.keys.length, 2);
    assert.equal(pool.keys[0], 'OPENAI_KEY_1');
    assert.equal(typeof pool.keys[1], 'object');
  });

  test('validateConfig catches missing pools, invalid URLs, and empty keys', () => {
    // Missing pools
    const res1 = validateConfig({});
    assert.equal(res1.valid, false);
    assert.match(res1.errors[0], /must define at least one pool/);

    // Invalid upstream URL
    const res2 = validateConfig({
      pools: {
        bad: { upstream: 'not-a-url', keys: ['KEY'] },
      },
    });
    assert.equal(res2.valid, false);
    assert.match(res2.errors[0], /invalid upstream URL/);

    // Empty keys
    const res3 = validateConfig({
      pools: {
        nokey: { upstream: 'https://api.openai.com', keys: [] },
      },
    });
    assert.equal(res3.valid, false);
    assert.match(res3.errors[0], /must define at least one key/);
  });

  test('parseConfig throws descriptive error on invalid config string', () => {
    assert.throws(() => {
      parseConfig('invalid: yaml');
    }, /Invalid KeyPool configuration/);
  });

  test('loadSecrets extracts environment variables correctly', () => {
    process.env.TEST_HARNESS_KEY_ALPHA = 'test-secret-alpha';
    const secrets = loadSecrets();
    assert.equal(secrets['TEST_HARNESS_KEY_ALPHA'], 'test-secret-alpha');
    delete process.env.TEST_HARNESS_KEY_ALPHA;
  });
});
