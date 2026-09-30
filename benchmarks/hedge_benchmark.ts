import http from 'node:http';
import { Pool } from '../src/pool.ts';
import { raceFirstValid } from '../src/racer.ts';

function getSimulatedJitterMs() {
  if (Math.random() < 0.15) {
    return Math.floor(150 + Math.random() * 150);
  }
  return Math.floor(20 + Math.random() * 30);
}

function calculatePercentiles(latencies) {
  const sorted = [...latencies].sort((a, b) => a - b);
  const getP = (p) => {
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((p / 100) * sorted.length)));
    return sorted[idx];
  };

  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const mean = sum / sorted.length;
  const variance = sorted.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) / sorted.length;
  const stddev = Math.sqrt(variance);

  return {
    min: sorted[0],
    p50: getP(50),
    p90: getP(90),
    p95: getP(95),
    p99: getP(99),
    max: sorted[sorted.length - 1],
    mean,
    stddev,
  };
}

async function runBenchmark() {
  console.log('='.repeat(80));
  console.log('   SOVEREIGN KEYPOOL: HEDGED SPECULATIVE RACING VS SEQUENTIAL BENCHMARK');
  console.log('='.repeat(80));
  console.log('Workload: 50 requests simulating upstream inference queue jitter with 15% tail spikes...\n');

  const s1 = http.createServer((req, res) => {
    const delay = getSimulatedJitterMs();
    setTimeout(() => {
      if (!res.writableEnded) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ server: 1, latency: delay }));
      }
    }, delay);
  });

  const s2 = http.createServer((req, res) => {
    const delay = getSimulatedJitterMs();
    setTimeout(() => {
      if (!res.writableEnded) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ server: 2, latency: delay }));
      }
    }, delay);
  });

  await new Promise(r => s1.listen(0, '127.0.0.1', () => r()));
  await new Promise(r => s2.listen(0, '127.0.0.1', () => r()));
  const p1 = (s1.address() as any).port;
  const p2 = (s2.address() as any).port;

  const pool = new Pool('bench-pool', {
    upstream: 'http://127.0.0.1',
    keys: ['KEY_ALPHA', 'KEY_BETA'],
  }, { KEY_ALPHA: 'sec1', KEY_BETA: 'sec2' });

  const ITERATIONS = 50;
  const sequentialLatencies = [];
  const raceLatencies = [];

  const executeDirect = (port, signal) => {
    return new Promise((resolve, reject) => {
      const req = http.request(`http://127.0.0.1:${port}/chat`, { method: 'POST', signal }, (res) => {
        res.resume();
        res.on('end', () => resolve({ statusCode: 200 }));
      });
      req.on('error', reject);
      req.end();
    });
  };

  process.stdout.write(`Running ${ITERATIONS} sequential baseline iterations... `);
  const tSeqStart = performance.now();
  for (let i = 0; i < ITERATIONS; i++) {
    const t0 = performance.now();
    await executeDirect(p1);
    sequentialLatencies.push(performance.now() - t0);
  }
  const tSeqTotal = performance.now() - tSeqStart;
  console.log('Done.');

  process.stdout.write(`Running ${ITERATIONS} hedged speculative race iterations (N=2)... `);
  const tRaceStart = performance.now();
  for (let i = 0; i < ITERATIONS; i++) {
    const candidates = pool.raceCandidates(null, 2);
    const outcome = await raceFirstValid({
      pool,
      candidates,
      executeRequest: (ks, signal) => {
        const port = ks.name === 'KEY_ALPHA' ? p1 : p2;
        return executeDirect(port, signal);
      },
    });
    raceLatencies.push((outcome as any).latencyMs);
  }
  const tRaceTotal = performance.now() - tRaceStart;
  console.log('Done.\n');

  s1.close();
  s2.close();

  const seqStats = calculatePercentiles(sequentialLatencies);
  const raceStats = calculatePercentiles(raceLatencies);

  const formatMs = (n) => `${n.toFixed(1)} ms`;
  const formatDiff = (seq, race) => {
    const diff = ((seq - race) / seq) * 100;
    const sign = diff >= 0 ? '-' : '+';
    return `${sign}${Math.abs(diff).toFixed(1)}%`;
  };

  console.log('LATENCY PERFORMANCE PROFILE (50 iterations):');
  console.log('-'.repeat(80));
  console.log(
    `${'Metric'.padEnd(16)} | ${'Sequential (1 Key)'.padEnd(20)} | ${'Hedged Race (2 Keys)'.padEnd(22)} | Latency Delta`
  );
  console.log('-'.repeat(80));
  console.log(`${'Min Latency'.padEnd(16)} | ${formatMs(seqStats.min).padEnd(20)} | ${formatMs(raceStats.min).padEnd(22)} | ${formatDiff(seqStats.min, raceStats.min)}`);
  console.log(`${'p50 (Median)'.padEnd(16)} | ${formatMs(seqStats.p50).padEnd(20)} | ${formatMs(raceStats.p50).padEnd(22)} | ${formatDiff(seqStats.p50, raceStats.p50)}`);
  console.log(`${'p90'.padEnd(16)} | ${formatMs(seqStats.p90).padEnd(20)} | ${formatMs(raceStats.p90).padEnd(22)} | ${formatDiff(seqStats.p90, raceStats.p90)}`);
  console.log(`${'p95'.padEnd(16)} | ${formatMs(seqStats.p95).padEnd(20)} | ${formatMs(raceStats.p95).padEnd(22)} | ${formatDiff(seqStats.p95, raceStats.p95)}`);
  console.log(`${'p99 (Tail)'.padEnd(16)} | ${formatMs(seqStats.p99).padEnd(20)} | ${formatMs(raceStats.p99).padEnd(22)} | ${formatDiff(seqStats.p99, raceStats.p99)}`);
  console.log(`${'Max Latency'.padEnd(16)} | ${formatMs(seqStats.max).padEnd(20)} | ${formatMs(raceStats.max).padEnd(22)} | ${formatDiff(seqStats.max, raceStats.max)}`);
  console.log(`${'Mean (Avg)'.padEnd(16)} | ${formatMs(seqStats.mean).padEnd(20)} | ${formatMs(raceStats.mean).padEnd(22)} | ${formatDiff(seqStats.mean, raceStats.mean)}`);
  console.log(`${'Std Deviation'.padEnd(16)} | ${formatMs(seqStats.stddev).padEnd(20)} | ${formatMs(raceStats.stddev).padEnd(22)} | ${formatDiff(seqStats.stddev, raceStats.stddev)}`);
  console.log('-'.repeat(80));
  console.log(`Throughput:       Sequential: ${(ITERATIONS / (tSeqTotal / 1000)).toFixed(1)} req/s  |  Hedged Race: ${(ITERATIONS / (tRaceTotal / 1000)).toFixed(1)} req/s`);
  console.log(`Races recorded:   ${pool.raceStats.races} (Wins: ${pool.raceStats.wins}, Failed: ${pool.raceStats.failed})`);
  console.log('='.repeat(80));
  console.log('CONCLUSION: Hedged speculative racing dampens tail latency spikes, stabilizing');
  console.log('agent response time by taking the min-latency arrival across parallel connections.\n');
}

runBenchmark().catch(console.error);
