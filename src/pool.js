import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import https from 'node:https';
import { URL } from 'node:url';

import { KeyState } from './cooldown.js';
import { applyAuthHeaders, isFreeModel } from './compat.js';
import { scrubAuditDetail } from './fingerprint.js';

export function loadSecrets(customPath = '') {
  const secrets = {};
  const pathsToCheck = [
    customPath,
    path.join(os.homedir(), '.secrets'),
    path.join(os.homedir(), '.secrets.dir'),
    path.join(os.homedir(), '.secrets.d'),
  ];

  const seen = new Set();
  for (const p of pathsToCheck) {
    if (!p || seen.has(p)) continue;
    seen.add(p);
    if (!fs.existsSync(p)) continue;

    try {
      const stat = fs.statSync(p);
      if (stat.isFile()) {
        const content = fs.readFileSync(p, 'utf8');
        for (const line of content.split('\n')) {
          const t = line.trim();
          if (!t || t.startsWith('#')) continue;
          if (t.includes('=')) {
            const idx = t.indexOf('=');
            const k = t.slice(0, idx).trim();
            const v = t.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
            if (k) secrets[k] = v;
          } else if (t.includes(':')) {
            const idx = t.indexOf(':');
            const k = t.slice(0, idx).trim();
            const v = t.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
            if (k) secrets[k] = v;
          }
        }
      } else if (stat.isDirectory()) {
        for (const fname of fs.readdirSync(p)) {
          const fpath = path.join(p, fname);
          try {
            const fstat = fs.statSync(fpath);
            if (fstat.isFile()) {
              const fileContent = fs.readFileSync(fpath, 'utf8').trim();
              if (fileContent.includes('=') && fileContent.split('\n').length > 1) {
                for (const line of fileContent.split('\n')) {
                  const t = line.trim();
                  if (!t || t.startsWith('#') || !t.includes('=')) continue;
                  const idx = t.indexOf('=');
                  const k = t.slice(0, idx).trim();
                  const v = t.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
                  if (k) secrets[k] = v;
                }
              } else {
                secrets[fname] = fileContent;
              }
            }
          } catch {}
        }
      }
    } catch {}
  }

  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && !(k in secrets)) {
      secrets[k] = v;
    }
  }

  return secrets;
}

export function parseSimpleYaml(text) {
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && parsed.pools) return parsed;
  } catch {}

  const rawLines = text.split('\n');
  const lines = [];
  for (const r of rawLines) {
    let clean = '';
    let quote = null;
    for (let i = 0; i < r.length; i++) {
      const c = r[i];
      if (quote) {
        clean += c;
        if (c === quote) quote = null;
      } else if (c === '"' || c === "'") {
        quote = c;
        clean += c;
      } else if (c === '#') {
        break;
      } else {
        clean += c;
      }
    }
    clean = clean.trimEnd();
    if (clean.trim()) lines.push(clean);
  }

  const indentOf = s => s.length - s.trimStart().length;
  let pos = 0;

  function parseBlock(minIndent) {
    let items = null;
    while (pos < lines.length) {
      const line = lines[pos];
      const ind = indentOf(line);
      if (ind < minIndent) break;

      const stripped = line.trim();
      if (stripped.startsWith('- ')) {
        if (items === null) items = [];
        if (!Array.isArray(items)) break;
        pos++;
        const rest = stripped.slice(2).trim();
        if (!rest) {
          items.push(parseBlock(ind + 1));
        } else if (rest.includes(':') && !rest.startsWith('[') && !rest.startsWith('{')) {
          const idx = rest.indexOf(':');
          const k = rest.slice(0, idx).trim();
          const v = rest.slice(idx + 1).trim();
          const d = {};
          if (v) d[k] = parseScalar(v);
          else d[k] = parseBlock(ind + 1);
          items.push(d);
        } else {
          items.push(parseScalar(rest));
        }
      } else if (stripped.includes(':')) {
        if (items === null) items = {};
        if (Array.isArray(items) || typeof items !== 'object') break;
        const idx = stripped.indexOf(':');
        const k = stripped.slice(0, idx).trim();
        const v = stripped.slice(idx + 1).trim();
        pos++;
        if (v) {
          items[k] = parseScalar(v);
        } else {
          if (pos < lines.length && indentOf(lines[pos]) > ind) {
            items[k] = parseBlock(indentOf(lines[pos]));
          } else {
            items[k] = null;
          }
        }
      } else {
        pos++;
      }
    }
    return items ?? {};
  }

  function parseScalar(val) {
    const v = val.trim();
    if (v === 'true' || v === 'True') return true;
    if (v === 'false' || v === 'False') return false;
    if (v === 'null' || v === '~' || v === '') return null;
    if (v.length >= 2 && v[0] === v[v.length - 1] && (v[0] === '"' || v[0] === "'")) {
      return v.slice(1, -1);
    }
    if (v.startsWith('[') && v.endsWith(']')) {
      const inner = v.slice(1, -1).trim();
      if (!inner) return [];
      return inner.split(',').map(s => parseScalar(s.trim()));
    }
    const num = Number(v);
    if (!Number.isNaN(num) && /^-?\d+(\.\d+)?$/.test(v)) return num;
    return v;
  }

  const result = parseBlock(0);
  return result?.pools ? result : { pools: {} };
}

export class Pool {
  constructor(name, cfg, secrets = {}, auditPath = '') {
    this.name = name;
    this.upstream = (cfg.upstream || '').replace(/\/+$/, '');
    const h = cfg.health || {};
    this.healthMethod = h.method || 'GET';
    this.healthPath = h.path || '/health';
    this.healthOk = new Set((h.ok || [200]).map(Number));
    this.failStatus = new Set((cfg.fail_status || [401, 402, 429]).map(Number));
    this.probeTimeout = Number(cfg.probe_timeout || 5);
    this.requestTimeout = Number(cfg.request_timeout || 180);
    this.cooldown = cfg.cooldown || {};
    this.auditPath = auditPath;
    this.raceStats = { races: 0, wins: 0, failed: 0 };
    this.rrIndex = 0;

    this.keys = [];
    const keyEntries = cfg.keys || [];
    for (const entry of keyEntries) {
      const kname = typeof entry === 'object' && entry !== null ? entry.name : String(entry);
      const kfree = typeof entry === 'object' && entry !== null ? Boolean(entry.free_only) : false;
      const kval = secrets[kname] || '';
      if (kval) {
        this.keys.push(new KeyState(kname, kval, { freeOnly: kfree }));
      }
    }
  }

  audit(event, ks, detail = {}) {
    if (!this.auditPath) return;
    try {
      const line = {
        ts: Date.now() / 1000,
        pool: this.name,
        event,
        key: ks ? ks.name : null,
        fp: ks ? ks.fp : null,
        detail: scrubAuditDetail(detail),
      };
      fs.appendFileSync(this.auditPath, JSON.stringify(line) + '\n');
    } catch {}
  }

  recordRace(won) {
    this.raceStats.races++;
    if (won) this.raceStats.wins++;
    else this.raceStats.failed++;
  }

  markDown(ks, code) {
    const cd = ks.markDown(code, this.cooldown);
    this.audit('mark_down', ks, { code, cooldown: cd });
  }

  async healthProbe(ks) {
    const targetUrl = new URL(this.upstream + (this.healthPath.startsWith('/') ? this.healthPath : '/' + this.healthPath));
    const transport = targetUrl.protocol === 'https:' ? https : http;
    const headers = applyAuthHeaders({}, this.upstream, ks.value);
    const t0 = performance.now();

    return new Promise(resolve => {
      const req = transport.request(targetUrl, {
        method: this.healthMethod,
        headers,
        timeout: this.probeTimeout * 1000,
      }, (res) => {
        const ms = performance.now() - t0;
        const status = res.statusCode || 500;
        const ok = this.healthOk.has(status);
        res.resume();
        resolve({ ok, latencyMs: ms, status });
      });

      req.on('timeout', () => {
        req.destroy();
        resolve({ ok: false, latencyMs: performance.now() - t0, status: 'timeout' });
      });

      req.on('error', err => {
        resolve({ ok: false, latencyMs: performance.now() - t0, status: err.message.slice(0, 30) });
      });

      req.end();
    });
  }

  async probeAndUpdate(ks) {
    const { ok, latencyMs, status } = await this.healthProbe(ks);
    if (ok) {
      ks.markHealthy(latencyMs);
      this.audit('probe_ok', ks, { latencyMs });
      return true;
    } else {
      this.markDown(ks, status);
      return false;
    }
  }

  pick(modelId = null, nowSec = Date.now() / 1000) {
    const eligible = this.keys.filter(k => k.isEligible(modelId, nowSec));
    if (eligible.length === 0) return null;

    const healthy = eligible.filter(k => k.state === 'healthy');
    if (healthy.length > 0) {
      const selected = healthy[this.rrIndex % healthy.length];
      this.rrIndex = (this.rrIndex + 1) % healthy.length;
      return selected;
    }

    const unknown = eligible.filter(k => k.state === 'unknown' || (k.state === 'down' && nowSec >= k.downUntil));
    if (unknown.length > 0) {
      const selected = unknown[this.rrIndex % unknown.length];
      this.rrIndex = (this.rrIndex + 1) % unknown.length;
      return selected;
    }

    return null;
  }

  raceCandidates(modelId = null, n = 2, nowSec = Date.now() / 1000) {
    const eligible = this.keys.filter(k => k.isEligible(modelId, nowSec));
    const healthy = eligible.filter(k => k.state === 'healthy');
    const unknown = eligible.filter(k => k.state !== 'healthy');

    const result = [...healthy];
    for (const k of unknown) {
      if (result.length >= n) break;
      result.push(k);
    }
    return result.slice(0, n);
  }

  getStatus(nowSec = Date.now() / 1000) {
    return {
      upstream: this.upstream,
      keys: this.keys.map(k => k.toJSON(nowSec)),
      race: { ...this.raceStats },
    };
  }

  getHealthSummary(nowSec = Date.now() / 1000) {
    const loaded = this.keys.length;
    const ok = this.keys.filter(k => k.state === 'healthy').length;
    const down = this.keys.filter(k => k.state === 'down' && nowSec < k.downUntil).length;
    const unknown = this.keys.filter(k => k.state === 'unknown').length;
    return {
      keys_loaded: loaded,
      ok_count: ok,
      down_count: down,
      unknown_count: unknown,
      healthy: ok > 0 || (unknown > 0 && down < loaded),
    };
  }
}
