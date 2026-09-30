import http from 'node:http';
import { Pool } from '../src/pool.js';
import { raceFirstValid } from '../src/racer.js';

console.log('=== Sovereign KeyPool: Speculative Racing Benchmark ===\n');

// 1. Setup mock upstreams with simulated network jitter
const s1 = http.createServer((req, res) => {
  // Key 1: simulates random queue delay (50 - 150ms)
  const delay = 50 + Math.random() * 100;
  setTimeout(() => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ server: 1 }));
  }, delay);
});

const s2 = http.createServer((req, res) => {
  // Key 2: simulates fast key (20 - 40ms)
  const delay = 20 + Math.random() * 20;
  setTimeout(() => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ server: 2 }));
  }, delay);
});

await new Promise(r => s1.listen(0, '127.0.0.1', r));
await new Promise(r => s2.listen(0, '127.0.0.1', r));
const p1 = s1.address().port;
const p2 = s2.address().port;

const pool = new Pool('bench', {
  upstream: 'http://127.0.0.1',
  keys: ['KEY_JITTER', 'KEY_FAST'],
}, { KEY_JITTER: 'sec1', KEY_FAST: 'sec2' });

const ITERATIONS = 30;

// Benchmark 1: Sequential Fallback (Key 1 first, Key 2 on fail)
console.log(`Running ${ITERATIONS} sequential baseline iterations...`);
let totalSeqMs = 0;
for (let i = 0; i < ITERATIONS; i++) {
  const t0 = performance.now();
  await new Promise(resolve => {
    http.get(`http://127.0.0.1:${p1}/`, res => {
      res.resume();
      res.on('end', resolve);
    });
  });
  totalSeqMs += (performance.now() - t0);
}
const avgSeqMs = totalSeqMs / ITERATIONS;

// Benchmark 2: Speculative Race (Both keys concurrently, earliest wins)
console.log(`Running ${ITERATIONS} speculative race iterations (RACE_KEYS=2)...`);
let totalRaceMs = 0;
for (let i = 0; i < ITERATIONS; i++) {
  const outcome = await raceFirstValid({
    pool,
    candidates: pool.keys,
    executeRequest: (ks, signal) => {
      return new Promise((resolve, reject) => {
        const port = ks.name === 'KEY_JITTER' ? p1 : p2;
        const req = http.get(`http://127.0.0.1:${port}/`, { signal }, resolve);
        req.on('error', reject);
      });
    },
    timeoutMs: 1000,
  });
  totalRaceMs += outcome.latencyMs;
}
const avgRaceMs = totalRaceMs / ITERATIONS;

console.log('\n--- Benchmark Results ---');
console.log(`Sequential Latency (avg):   ${avgSeqMs.toFixed(2)} ms`);
console.log(`Speculative Latency (avg):  ${avgRaceMs.toFixed(2)} ms`);
console.log(`Latency Reduction:          ${((1 - avgRaceMs / avgSeqMs) * 100).toFixed(1)}%`);
console.log(`Throughput Speedup Factor:  ${(avgSeqMs / avgRaceMs).toFixed(2)}x faster\n`);

s1.close();
s2.close();
