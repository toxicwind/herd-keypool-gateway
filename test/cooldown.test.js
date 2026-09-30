import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { KeyState, getCooldownSeconds } from '../src/cooldown.js';

describe('Cooldown and KeyState Management', () => {
  test('getCooldownSeconds returns status-specific cooldowns', () => {
    assert.equal(getCooldownSeconds(401), 300);
    assert.equal(getCooldownSeconds(402), 300);
    assert.equal(getCooldownSeconds(403), 300);
    assert.equal(getCooldownSeconds(404), 10);
    assert.equal(getCooldownSeconds(429), 60);
    assert.equal(getCooldownSeconds(503), 60);
    assert.equal(getCooldownSeconds(500), 30);
    assert.equal(getCooldownSeconds(418), 120); // default
  });

  test('getCooldownSeconds honors custom cooldown overrides', () => {
    const custom = { 429: 15, 503: 180, default: 45 };
    assert.equal(getCooldownSeconds(429, custom), 15);
    assert.equal(getCooldownSeconds(503, custom), 180);
    assert.equal(getCooldownSeconds(401, custom), 300);
    assert.equal(getCooldownSeconds(999, custom), 45);
  });

  test('KeyState initializes in unknown state and tracks eligibility', () => {
    const key = new KeyState('GEMINI_1', 'AIzaSyExampleKey1234567890');
    assert.equal(key.name, 'GEMINI_1');
    assert.equal(key.state, 'unknown');
    assert.equal(key.isEligible(), true);
  });

  test('markDown assigns state=down, records lastError and expiry', () => {
    const key = new KeyState('OR_KEY', 'sk-or-v1-abcdef12345678901234567890');
    const baseNow = 1700000000;

    const cd = key.markDown(429, {}, baseNow);
    assert.equal(cd, 60);
    assert.equal(key.state, 'down');
    assert.equal(key.lastError, '429');
    assert.equal(key.downUntil, baseNow + 60);

    assert.equal(key.isEligible(null, baseNow + 10), false);
    assert.equal(key.isEligible(null, baseNow + 60), true);
  });

  test('markHealthy restores healthy state', () => {
    const key = new KeyState('KEY_A', 'sk-ant-12345678901234567890');
    key.markDown(401, {}, 1000);
    assert.equal(key.state, 'down');

    key.markHealthy(42.5);
    assert.equal(key.state, 'healthy');
    assert.equal(key.latencyMs, 42.5);
    assert.equal(key.downUntil, 0);
    assert.equal(key.lastProbeOk, true);
    assert.equal(key.isEligible(null, 1001), true);
  });
});
