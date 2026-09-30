import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { Pool } from '../src/pool.ts';

describe('Pool Module - Key Rotation, Free-Tier Filtering & State Aggregation', () => {
  test('hydrates keys from secrets map matching pool config', () => {
    const cfg = {
      upstream: 'https://api.openai.com/v1',
      keys: ['KEY_A', 'KEY_B', 'KEY_MISSING'],
    };
    const secrets = {
      KEY_A: 'sk-val-a',
      KEY_B: 'sk-val-b',
      KEY_UNUSED: 'sk-val-unused',
    };

    const pool = new Pool('openai', cfg, secrets);
    assert.equal(pool.keys.length, 2);
    assert.equal(pool.keys[0].name, 'KEY_A');
    assert.equal(pool.keys[0].value, 'sk-val-a');
    assert.equal(pool.keys[1].name, 'KEY_B');
    assert.equal(pool.keys[1].value, 'sk-val-b');
  });

  test('enforces free-tier isolation (free_only keys rejected for paid models)', () => {
    const cfg = {
      upstream: 'https://openrouter.ai/api/v1',
      keys: [
        { name: 'KEY_FREE', free_only: true },
        { name: 'KEY_PAID', free_only: false },
      ],
    };
    const secrets = {
      KEY_FREE: 'sk-free',
      KEY_PAID: 'sk-paid',
    };

    const pool = new Pool('openrouter', cfg, secrets);

    // Paid model must strictly pick KEY_PAID
    const pickedPaid = pool.pick('openai/gpt-4o');
    assert.equal(pickedPaid?.name, 'KEY_PAID');

    // Free model can pick KEY_FREE
    const pickedFree = pool.pick('openrouter/free');
    assert.equal(pickedFree?.name, 'KEY_FREE');

    const candidates = pool.raceCandidates('meta-llama/llama-3-8b:free', 2);
    assert.equal(candidates.length, 2);
  });

  test('prioritizes healthy keys over unknown, and honors priority weighting', () => {
    const cfg = {
      upstream: 'https://example.com',
      keys: [
        { name: 'KEY_LOW_PRIORITY', priority: 1 },
        { name: 'KEY_HIGH_PRIORITY', priority: 10 },
      ],
    };
    const secrets = {
      KEY_LOW_PRIORITY: 'v1',
      KEY_HIGH_PRIORITY: 'v2',
    };

    const pool = new Pool('priority-pool', cfg, secrets);

    // Both unknown -> picks high priority first
    const pickedFirst = pool.pick();
    assert.equal(pickedFirst?.name, 'KEY_HIGH_PRIORITY');

    // Mark low priority healthy -> healthy takes precedence over unknown
    pool.keys[0].markHealthy(20);
    const pickedHealthy = pool.pick();
    assert.equal(pickedHealthy?.name, 'KEY_LOW_PRIORITY');
  });

  test('getHealthSummary accurately computes counts and pool health status', () => {
    const cfg = {
      upstream: 'https://example.com',
      keys: ['K1', 'K2', 'K3'],
    };
    const secrets = { K1: 'v1', K2: 'v2', K3: 'v3' };
    const pool = new Pool('test', cfg, secrets);

    // Cold start: 3 unknown -> healthy is true because not all are down
    const hCold = pool.getHealthSummary();
    assert.equal(hCold.keys_loaded, 3);
    assert.equal(hCold.unknown_count, 3);
    assert.equal(hCold.ok_count, 0);
    assert.equal(hCold.healthy, true);

    // 1 healthy, 1 down, 1 unknown
    pool.keys[0].markHealthy(30);
    pool.keys[1].markDown(429, {}, Date.now() / 1000);
    const hPartial = pool.getHealthSummary();
    assert.equal(hPartial.ok_count, 1);
    assert.equal(hPartial.down_count, 1);
    assert.equal(hPartial.healthy, true);

    // All down
    pool.keys[0].markDown(401, {}, Date.now() / 1000);
    pool.keys[2].markDown(402, {}, Date.now() / 1000);
    const hAllDown = pool.getHealthSummary();
    assert.equal(hAllDown.ok_count, 0);
    assert.equal(hAllDown.down_count, 3);
    assert.equal(hAllDown.healthy, false);
  });
});
