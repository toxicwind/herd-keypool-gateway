import { fingerprint } from './fingerprint.js';

export const DEFAULT_COOLDOWNS = Object.freeze({
  400: 60,      // Parameter or payload schema error
  401: 300,     // Bad credential / token revoked: 5 min
  402: 300,     // Payment required / credit exhausted: 5 min
  403: 300,     // Forbidden / geo-blocked: 5 min
  404: 10,      // Model route not found / unhydrated: 10 sec
  429: 60,      // Rate limit backoff: 1 min
  500: 30,
  502: 30,
  503: 60,      // Capacity overload: 1 min
  504: 30,
  default: 120, // Default circuit trip: 2 min
});

export function getCooldownSeconds(statusCode, customOverrides = {}) {
  const code = String(statusCode);
  if (customOverrides && code in customOverrides) return Number(customOverrides[code]);
  const numCode = Number(statusCode);
  if (customOverrides && numCode in customOverrides) return Number(customOverrides[numCode]);
  if (code in DEFAULT_COOLDOWNS) return DEFAULT_COOLDOWNS[code];
  if (numCode in DEFAULT_COOLDOWNS) return DEFAULT_COOLDOWNS[numCode];
  return (customOverrides && customOverrides.default) ?? DEFAULT_COOLDOWNS.default;
}

export class KeyState {
  constructor(name, value, { freeOnly = false } = {}) {
    this.name = name;
    this.value = value;
    this.freeOnly = Boolean(freeOnly);
    this.fp = fingerprint(value);
    this.state = 'unknown'; // 'unknown' | 'healthy' | 'down'
    this.latencyMs = 0.0;
    this.lastError = '';
    this.downUntil = 0.0;
    this.lastProbeOk = false;
    this.totalRequests = 0;
    this.successfulRequests = 0;
    this.failedRequests = 0;
  }

  markDown(statusCode, customCooldowns = {}, nowSec = Date.now() / 1000) {
    this.state = 'down';
    this.lastError = String(statusCode);
    const cooldown = getCooldownSeconds(statusCode, customCooldowns);
    this.downUntil = nowSec + cooldown;
    this.lastProbeOk = false;
    this.failedRequests++;
    this.totalRequests++;
    return cooldown;
  }

  markHealthy(latencyMs = 0.0) {
    this.state = 'healthy';
    this.latencyMs = latencyMs;
    this.lastError = '';
    this.downUntil = 0.0;
    this.lastProbeOk = true;
    this.successfulRequests++;
    this.totalRequests++;
  }

  isEligible(modelId = null, nowSec = Date.now() / 1000) {
    if (this.freeOnly) {
      const isFree = Boolean(modelId) && (modelId === 'openrouter/free' || modelId.endsWith(':free'));
      if (!isFree) return false;
    }
    if (this.state === 'healthy') return true;
    if (this.state === 'unknown') return true;
    if (this.state === 'down' && nowSec >= this.downUntil) return true;
    return false;
  }

  toJSON(nowSec = Date.now() / 1000) {
    return {
      name: this.name,
      free_only: this.freeOnly,
      fingerprint: this.fp,
      state: this.state,
      latency_ms: Math.round(this.latencyMs),
      last_error: this.lastError,
      recover_in_s: this.state === 'down' ? Math.max(0, Math.round(this.downUntil - nowSec)) : 0,
      total_requests: this.totalRequests,
      successful_requests: this.successfulRequests,
      failed_requests: this.failedRequests,
    };
  }
}
