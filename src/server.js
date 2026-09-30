import http from 'node:http';
import https from 'node:https';
import { URL } from 'node:url';

import { extractModel, applyOpenAICompat, applyAuthHeaders, HOP_HEADERS } from './compat.js';
import { raceFirstValid } from './racer.js';

export function createKeyPoolServer({
  pools = {},
  raceKeys = 1,
} = {}) {
  return http.createServer(async (req, res) => {
    const parsedUrl = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
    const pathname = parsedUrl.pathname;

    if (pathname === '/health' || pathname === '/health/') {
      const summary = { ok: true, pools: {} };
      for (const [pname, pool] of Object.entries(pools)) {
        summary.pools[pname] = pool.getHealthSummary();
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(summary));
      return;
    }

    if (pathname === '/status' || pathname === '/status/') {
      const statusObj = {
        ts: Date.now() / 1000,
        race_keys: raceKeys,
        pools: {},
      };
      for (const [pname, pool] of Object.entries(pools)) {
        statusObj.pools[pname] = pool.getStatus();
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(statusObj));
      return;
    }

    const segments = pathname.replace(/^\/+/, '').split('/');
    const poolName = segments[0];
    const pool = pools[poolName];

    if (!pool) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: `unknown keypool route: '${poolName}'` }));
      return;
    }

    const restPath = '/' + segments.slice(1).join('/') + parsedUrl.search;

    const chunks = [];
    for await (const chunk of req) {
      chunks.push(chunk);
    }
    let bodyBuffer = Buffer.concat(chunks);
    const modelId = extractModel(bodyBuffer);
    bodyBuffer = applyOpenAICompat(pool.name, modelId, bodyBuffer);

    const forwardRequest = (keyState, signal) => {
      return new Promise((resolve, reject) => {
        const targetUrl = new URL(pool.upstream + restPath);
        const transport = targetUrl.protocol === 'https:' ? https : http;

        const forwardedHeaders = {};
        for (const [k, v] of Object.entries(req.headers)) {
          if (!HOP_HEADERS.has(k.toLowerCase())) {
            forwardedHeaders[k] = v;
          }
        }
        if (bodyBuffer.length > 0) {
          forwardedHeaders['content-length'] = String(bodyBuffer.length);
        }

        const authedHeaders = applyAuthHeaders(forwardedHeaders, pool.upstream, keyState.value);

        const clientReq = transport.request(targetUrl, {
          method: req.method,
          headers: authedHeaders,
          signal,
          timeout: pool.requestTimeout * 1000,
        }, (upstreamRes) => {
          if (upstreamRes.statusCode && pool.failStatus.has(upstreamRes.statusCode)) {
            const err = new Error(`Upstream error: HTTP ${upstreamRes.statusCode}`);
            err.statusCode = upstreamRes.statusCode;
            upstreamRes.resume();
            reject(err);
            return;
          }
          resolve(upstreamRes);
        });

        clientReq.on('error', (err) => reject(err));
        clientReq.on('timeout', () => {
          clientReq.destroy(new Error('Request timeout'));
        });

        if (bodyBuffer.length > 0) {
          clientReq.write(bodyBuffer);
        }
        clientReq.end();
      });
    };

    if (raceKeys > 1) {
      const candidates = pool.raceCandidates(modelId, raceKeys);
      if (candidates.length === 0) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: `keypool '${pool.name}': no healthy key`, tried: [] }));
        return;
      }

      const raceResult = await raceFirstValid({
        pool,
        candidates,
        executeRequest: forwardRequest,
        timeoutMs: pool.requestTimeout * 1000,
      });

      if (raceResult.status === 'winner') {
        const upstreamRes = raceResult.response;
        const respHeaders = {};
        for (const [k, v] of Object.entries(upstreamRes.headers)) {
          if (!['connection', 'transfer-encoding'].includes(k.toLowerCase())) {
            respHeaders[k] = v;
          }
        }
        res.writeHead(upstreamRes.statusCode || 200, respHeaders);
        upstreamRes.pipe(res);
      } else {
        res.writeHead(raceResult.statusCode || 502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: raceResult.error, tried: raceResult.tried }));
      }
    } else {
      const tried = [];
      while (true) {
        const ks = pool.pick(modelId);
        if (!ks || tried.includes(ks.name)) {
          res.writeHead(502, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: `keypool '${pool.name}': keys exhausted`, tried }));
          return;
        }
        tried.push(ks.name);

        const ctrl = new AbortController();
        const t0 = performance.now();
        try {
          const upstreamRes = await forwardRequest(ks, ctrl.signal);
          ks.markHealthy(performance.now() - t0);
          const respHeaders = {};
          for (const [k, v] of Object.entries(upstreamRes.headers)) {
            if (!['connection', 'transfer-encoding'].includes(k.toLowerCase())) {
              respHeaders[k] = v;
            }
          }
          res.writeHead(upstreamRes.statusCode || 200, respHeaders);
          upstreamRes.pipe(res);
          return;
        } catch (err) {
          const code = Number(err.statusCode || 502);
          if (pool.failStatus.has(code)) {
            pool.markDown(ks, code);
            continue;
          }
          res.writeHead(code, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: err.message, tried }));
          return;
        }
      }
    }
  });
}
