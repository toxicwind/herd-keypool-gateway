import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Pool } from '../src/pool.ts';
import { createKeyPoolServer } from '../src/server.ts';

describe('Server Module - End-to-End OpenAI Compatible Proxy Integration', () => {
  let mockUpstream;
  let mockPort;
  let gatewayServer;
  let gatewayPort;
  let capturedUpstreamHeaders = null;
  let capturedUpstreamBody = null;

  before(async () => {
    mockUpstream = http.createServer((req, res) => {
      capturedUpstreamHeaders = req.headers;
      const chunks = [];
      req.on('data', c => chunks.push(c));
      req.on('end', () => {
        capturedUpstreamBody = chunks.length ? Buffer.concat(chunks).toString('utf8') : '';
        if (req.url?.includes('/v1/chat/completions')) {
          res.writeHead(200, {
            'Content-Type': 'application/json',
            'X-Upstream-Echo': 'sovereign-verified',
          });
          res.end(JSON.stringify({
            id: 'chatcmpl-sovereign-test',
            object: 'chat.completion',
            choices: [{ message: { role: 'assistant', content: 'sovereign_pong' } }],
          }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok' }));
      });
    });

    await new Promise(r => mockUpstream.listen(0, '127.0.0.1', () => r()));
    mockPort = mockUpstream.address().port;

    const testPool = new Pool('mock-openai', {
      upstream: `http://127.0.0.1:${mockPort}`,
      health: { path: '/models', ok: [200] },
      fail_status: [401, 429],
      aliases: { 'default-chat': 'openai/gpt-4o' },
      keys: ['TEST_KEY_ALPHA'],
    }, { TEST_KEY_ALPHA: 'sk-proj-super-secret-key-12345' });

    gatewayServer = createKeyPoolServer({
      pools: { 'mock-openai': testPool },
      defaultPool: 'mock-openai',
      raceKeys: 1,
    });

    await new Promise(r => gatewayServer.listen(0, '127.0.0.1', () => r()));
    gatewayPort = gatewayServer.address().port;
  });

  after(() => {
    mockUpstream.close();
    gatewayServer.close();
  });

  test('GET /health returns 200 with pool health statistics', async () => {
    const res = await fetch(`http://127.0.0.1:${gatewayPort}/health`);
    assert.equal(res.status, 200);

    const data = await res.json();
    assert.equal(data.ok, true);
    assert.ok(data.pools['mock-openai']);
    assert.equal(data.pools['mock-openai'].keys_loaded, 1);
    assert.equal(data.pools['mock-openai'].healthy, true);
  });

  test('GET /status returns 200 with scrubbed key fingerprint telemetry', async () => {
    const res = await fetch(`http://127.0.0.1:${gatewayPort}/status`);
    assert.equal(res.status, 200);

    const data = await res.json();
    assert.equal(data.race_keys, 1);
    const pool = data.pools['mock-openai'];
    assert.equal(pool.keys[0].name, 'TEST_KEY_ALPHA');
    assert.equal(pool.keys[0].fingerprint.length, 12);
  });

  test('POST /:pool/v1/chat/completions proxies request, rewrites headers, and returns response', async () => {
    const payload = {
      model: 'openai/gpt-4o',
      messages: [{ role: 'user', content: 'ping' }],
      temperature: 0.7,
    };

    const res = await fetch(`http://127.0.0.1:${gatewayPort}/mock-openai/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer client-stale-token',
        'X-Client-Custom-Header': 'preserved-value',
      },
      body: JSON.stringify(payload),
    });

    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-upstream-echo'), 'sovereign-verified');

    const data = await res.json();
    assert.equal(data.id, 'chatcmpl-sovereign-test');
    assert.equal(data.choices[0].message.content, 'sovereign_pong');

    assert.equal(capturedUpstreamHeaders['authorization'], 'Bearer sk-proj-super-secret-key-12345');
    assert.equal(capturedUpstreamHeaders['x-client-custom-header'], 'preserved-value');
  });

  test('POST /v1/chat/completions routes to default pool directly (SDK compatibility)', async () => {
    const payload = {
      model: 'default-chat',
      messages: [{ role: 'user', content: 'test default route' }],
    };

    const res = await fetch(`http://127.0.0.1:${gatewayPort}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.choices[0].message.content, 'sovereign_pong');

    const sentDoc = JSON.parse(capturedUpstreamBody);
    assert.equal(sentDoc.model, 'openai/gpt-4o');
  });

  test('GET /unknown-route returns 404 JSON error', async () => {
    const res = await fetch(`http://127.0.0.1:${gatewayPort}/non-existent-pool/v1/models`);
    assert.equal(res.status, 404);
    const data = await res.json();
    assert.match(data.error, /unknown keypool route/);
  });
});
