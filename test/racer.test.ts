import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Pool } from '../src/pool.ts';
import { raceFirstValid } from '../src/racer.ts';

describe('Racer Module - Hedged Latency Racing & Cancellation', () => {
  let fastServer;
  let slowServer;
  let fastPort;
  let slowPort;
  let slowAborted = false;

  before(async () => {
    fastServer = http.createServer((req, res) => {
      setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ provider: 'fast', latency_ms: 15 }));
        }
      }, 15);
    });

    slowServer = http.createServer((req, res) => {
      req.on('close', () => {
        if (!res.writableEnded) {
          slowAborted = true;
        }
      });
      req.on('aborted', () => {
        slowAborted = true;
      });
      setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ provider: 'slow', latency_ms: 1000 }));
        }
      }, 1000);
    });

    await new Promise(r => fastServer.listen(0, '127.0.0.1', () => r()));
    await new Promise(r => slowServer.listen(0, '127.0.0.1', () => r()));
    fastPort = fastServer.address().port;
    slowPort = slowServer.address().port;
  });

  after(() => {
    fastServer.close();
    slowServer.close();
  });

  test('raceFirstValid dispatches concurrent requests, returns fastest winner, and aborts slower candidate', async () => {
    const pool = new Pool('mock-race-pool', {
      upstream: 'http://127.0.0.1',
      keys: ['KEY_FAST', 'KEY_SLOW'],
    }, {
      KEY_FAST: 'fast-secret-key',
      KEY_SLOW: 'slow-secret-key',
    });

    const candidates = pool.keys;

    const executeRequest = (ks, signal) => {
      const port = ks.name === 'KEY_FAST' ? fastPort : slowPort;
      if (ks.name === 'KEY_SLOW') {
        if (signal.aborted) {
          slowAborted = true;
        } else {
          signal.addEventListener('abort', () => {
            slowAborted = true;
          });
        }
      }
      return new Promise((resolve, reject) => {
        const req = http.request(`http://127.0.0.1:${port}/chat`, { method: 'POST', signal }, (res) => {
          const chunks = [];
          res.on('data', c => chunks.push(c));
          res.on('end', () => {
            const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            resolve({ statusCode: res.statusCode, body });
          });
        });
        req.on('error', (err) => {
          if (signal.aborted || err.name === 'AbortError') {
            slowAborted = true;
          }
          reject(err);
        });
        req.end();
      });
    };

    const outcome = await raceFirstValid({
      pool,
      candidates,
      executeRequest,
      timeoutMs: 3000,
    });

    assert.equal(outcome.status, 'winner');
    assert.equal(outcome.winnerKey.name, 'KEY_FAST');
    assert.equal(outcome.response.body.provider, 'fast');
    assert.ok(outcome.latencyMs < 200);
    assert.equal(pool.raceStats.wins, 1);

    for (let i = 0; i < 25 && !slowAborted; i++) {
      await new Promise(r => setTimeout(r, 20));
    }
    assert.equal(slowAborted, true, 'Slower candidate was aborted');
  });

  test('handles upstream 429 failure by marking failing key down and settling on backup winner', async () => {
    let failServer;
    let backupServer;

    failServer = http.createServer((req, res) => {
      res.writeHead(429, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'rate limited' }));
    });

    backupServer = http.createServer((req, res) => {
      setTimeout(() => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ provider: 'backup-server' }));
      }, 30);
    });

    const pFail = await new Promise(r => failServer.listen(0, '127.0.0.1', () => r(failServer.address().port)));
    const pBackup = await new Promise(r => backupServer.listen(0, '127.0.0.1', () => r(backupServer.address().port)));

    const pool = new Pool('fail-pool', {
      upstream: 'http://127.0.0.1',
      fail_status: [429],
      keys: ['K_FAIL', 'K_BACKUP'],
    }, { K_FAIL: 'kf', K_BACKUP: 'kb' });

    const candidates = pool.keys;

    const executeRequest = (ks, signal) => {
      const port = ks.name === 'K_FAIL' ? pFail : pBackup;
      return new Promise((resolve, reject) => {
        const req = http.request(`http://127.0.0.1:${port}/chat`, { method: 'POST', signal }, (res) => {
          if (res.statusCode === 429) {
            const err = new Error('HTTP 429');
            err.statusCode = 429;
            reject(err);
            return;
          }
          resolve({ statusCode: 200, body: 'ok' });
        });
        req.on('error', reject);
        req.end();
      });
    };

    const outcome = await raceFirstValid({ pool, candidates, executeRequest });

    assert.equal(outcome.status, 'winner');
    assert.equal(outcome.winnerKey.name, 'K_BACKUP');
    assert.equal(pool.keys.find(k => k.name === 'K_FAIL')?.state, 'down');

    failServer.close();
    backupServer.close();
  });
});
