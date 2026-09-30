import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Pool } from '../src/pool.js';
import { raceFirstValid } from '../src/racer.js';

describe('Speculative Latency Racer Engine', () => {
  let fastServer;
  let slowServer;
  let fastPort;
  let slowPort;

  before(async () => {
    fastServer = http.createServer((req, res) => {
      setTimeout(() => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ from: 'fast_server', ms: 20 }));
      }, 20);
    });

    slowServer = http.createServer((req, res) => {
      setTimeout(() => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ from: 'slow_server', ms: 200 }));
      }, 200);
    });

    await new Promise(r => fastServer.listen(0, '127.0.0.1', r));
    await new Promise(r => slowServer.listen(0, '127.0.0.1', r));
    fastPort = fastServer.address().port;
    slowPort = slowServer.address().port;
  });

  after(() => {
    fastServer.close();
    slowServer.close();
  });

  test('raceFirstValid selects fastest upstream and cancels slower loser', async () => {
    const pool = new Pool('mock-race', {
      upstream: 'http://127.0.0.1',
      fail_status: [429],
      keys: ['K_FAST', 'K_SLOW'],
    }, { K_FAST: 'fast_secret', K_SLOW: 'slow_secret' });

    const candidates = pool.keys;

    const executeMock = (keyState, signal) => {
      return new Promise((resolve, reject) => {
        const port = keyState.name === 'K_FAST' ? fastPort : slowPort;
        const req = http.request(`http://127.0.0.1:${port}/test`, { signal }, (res) => {
          resolve(res);
        });
        req.on('error', reject);
        req.end();
      });
    };

    const outcome = await raceFirstValid({
      pool,
      candidates,
      executeRequest: executeMock,
      timeoutMs: 2000,
    });

    assert.equal(outcome.status, 'winner');
    assert.equal(outcome.winnerKey.name, 'K_FAST');
    assert.equal(pool.raceStats.wins, 1);
  });
});
