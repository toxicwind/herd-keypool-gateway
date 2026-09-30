import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Pool } from '../src/pool.js';
import { createKeyPoolServer } from '../src/server.js';

describe('KeyPool HTTP Server Integration', () => {
  let mockUpstream;
  let mockPort;
  let proxyServer;
  let proxyPort;

  before(async () => {
    mockUpstream = http.createServer((req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'mock-model' }] }));
      } else if (req.url === '/v1/chat/completions') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: 'pong' } }] }));
      } else {
        res.writeHead(404);
        res.end();
      }
    });
    await new Promise(r => mockUpstream.listen(0, '127.0.0.1', r));
    mockPort = mockUpstream.address().port;

    const testPool = new Pool('testpool', {
      upstream: `http://127.0.0.1:${mockPort}`,
      health: { path: '/v1/models', ok: [200] },
      fail_status: [401, 429],
      keys: ['TEST_KEY'],
    }, { TEST_KEY: 'mock_secret_value_12345' });

    proxyServer = createKeyPoolServer({
      pools: { testpool: testPool },
      raceKeys: 1,
    });
    await new Promise(r => proxyServer.listen(0, '127.0.0.1', r));
    proxyPort = proxyServer.address().port;
  });

  after(() => {
    mockUpstream.close();
    proxyServer.close();
  });

  test('GET /health returns health summary JSON', async () => {
    const res = await fetch(`http://127.0.0.1:${proxyPort}/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(Boolean(body.pools.testpool), true);
    assert.equal(body.pools.testpool.keys_loaded, 1);
  });

  test('GET /status returns scrubbed telemetry', async () => {
    const res = await fetch(`http://127.0.0.1:${proxyPort}/status`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.pools.testpool.keys[0].name, 'TEST_KEY');
    assert.equal(body.pools.testpool.keys[0].fingerprint.length, 12);
  });

  test('Proxy route forward /testpool/v1/models', async () => {
    const res = await fetch(`http://127.0.0.1:${proxyPort}/testpool/v1/models`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.data[0].id, 'mock-model');
  });
});
