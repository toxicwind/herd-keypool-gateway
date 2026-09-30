import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { KeyState, getCooldownSeconds, DEFAULT_COOLDOWNS } from '../src/cooldown.ts';

describe('Cooldown Module - Status-Aware Backoff & State Machine', () => {
  test('getCooldownSeconds maps HTTP statuses to calibrated backoff windows', () => {
    assert.equal(getCooldownSeconds(400), 60);
    assert.equal(getCooldownSeconds(401), 300);
    assert.equal(getCooldownSeconds(402), 300);
    assert.equal(getCooldownSeconds(403), 300);
    assert.equal(getCooldownSeconds(404), 10);
    assert.equal(getCooldownSeconds(429), 60);
    assert.equal(getCooldownSeconds(503), 60);
    assert.equal(getCooldownSeconds(500), 30);
    assert.equal(getCooldownSeconds(502), 30);
    assert.equal(getCooldownSeconds(999), 120); // Default
  });

  test('getCooldownSeconds respects pool-specific overrides', () => {
    const overrides = { 429: 15, 503: 180, default: 45 };
    assert.equal(getCooldownSeconds(429, overrides), 15);
    assert.equal(getCooldownSeconds(503, overrides), 180);
    assert.equal(getCooldownSeconds(401, overrides), 300); // Falls back to default map
    assert.equal(getCooldownSeconds(999, overrides), 45);  // Falls back to custom default
  });

  test('KeyState state transitions: unknown -> down -> recovered healthy', () => {
    const key = new KeyState('TEST_KEY', 'sk-test-secret-value-12345');
    assert.equal(key.state, 'unknown');
    assert.equal(key.isEligible(), true);

    const now = 1700000000;
    // Mark down on 429 (60s cooldown)
    const cd = key.markDown(429, {}, now);
    assert.equal(cd, 60);
    assert.equal(key.state, 'down');
    assert.equal(key.lastError, '429');
    assert.equal(key.downUntil, now + 60);
    assert.equal(key.failedRequests, 1);

    // Ineligible during active cooldown window
    assert.equal(key.isEligible(null, now + 30), false);

    // Eligible again once cooldown window elapses
    assert.equal(key.isEligible(null, now + 61), true);

    // Mark healthy after successful probe
    key.markHealthy(45.2);
    assert.equal(key.state, 'healthy');
    assert.equal(key.latencyMs, 45.2);
    assert.equal(key.lastError, '');
    assert.equal(key.downUntil, 0);
    assert.equal(key.successfulRequests, 1);
  });

  test('KeyState toJSON serializes accurate telemetry and recovery ETA', () => {
    const key = new KeyState('SERIALIZE_KEY', 'sk-test-secret');
    const now = 2000;
    key.markDown(401, {}, now); // 300s cooldown

    const json = key.toJSON(now + 100);
    assert.equal(json.name, 'SERIALIZE_KEY');
    assert.equal(json.state, 'down');
    assert.equal(json.last_error, '401');
    assert.equal(json.recover_in_s, 200); // 300 - 100
    assert.equal(json.fingerprint.length, 12);
  });
});
