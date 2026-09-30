# herd-keypool-gateway

> High-throughput key rotation, multi-key speculative racing, status-aware cooldown state machines, model virtualization, and dual TCP/Unix-domain-socket transport — with zero telemetry egress.

## Why this exists

Commercial AI gateways (Cloudflare AI Gateway, Portkey) and monolithic proxies (LiteLLM, Kong) phone home telemetry, log prompts to cloud dashboards, pile on external dependencies, and use sequential fallback loops that hang agent event loops during upstream outages.

When an upstream returns **402 (insufficient credits)** or **429 (rate limit)**, existing gateways keep retrying the dead key on every request or crash their internal router — and force all local agent traffic through the TCP loopback stack, wasting latency on kernel context switches.

`herd-keypool-gateway` was built for sovereign developers and autonomous agent swarms:

- **Zero external dependencies** — Node.js stdlib only (`node:http`, `node:https`, `node:crypto`, `node:events`). Zero `npm install` attack surface.
- **Speculative latency racing** (`KEYPOOL_RACE_KEYS >= 2`) — fires requests across multiple keys at once. First valid byte stream wins; losing sockets are aborted immediately to save credits and connections.
- **Status-aware cooldown state machine** — granular circuit breaker: `401` → 300s, `402` → 300s, `429` → 60s, `404` → 10s.
- **Proactive health surveillance** — background poller probes dormant keys via `/models`; keys recover *before* user traffic touches them.
- **Dynamic model virtualization** — strips illegal sampling params (`temperature`, `top_p`) on frontier reasoning models (`o1`, `o3`, `gpt-5`) and enforces minimum reasoning token floors (`max_tokens >= 512`) on `ling-3.0-flash` / `nemotron-3`.
- **Zero-telemetry egress** — 100% private. Audit logs mask all keys to 12-char SHA-256 fingerprints (`fp:a1b2c3d4e5f6`).
- **Provider-aware auth routing** — switches between `x-goog-api-key` (Google Generative Language v1beta) and `Authorization: Bearer` (OpenAI / OpenRouter / Anthropic) automatically.

## Benchmarks

Speculative racing vs sequential fallback, 30 iterations with simulated upstream jitter:

| Metric | Sequential | Speculative racing (`RACE_KEYS=2`) | Improvement |
|---|---|---|---|
| Average latency | 105.9 ms | **39.1 ms** | 63.1% reduction |
| Throughput speedup | 1.0x | **2.71x** | immediate stream unblock |
| Token waste | 0 | **0** (losers aborted on first token) | zero credit drain |

Run: `node benchmarks/race_benchmark.js`

## Quickstart

### 1. Install

```bash
git clone https://github.com/toxicwind/herd-keypool-gateway.git
cd herd-keypool-gateway
npm test        # 22 tests, zero dependencies
```

### 2. Configure secrets (`~/.secrets`, never committed)

```bash
echo "OPENROUTER_API_KEY_FREE=sk-or-v1-free-..." >> ~/.secrets
echo "OPENROUTER_API_KEY_PAID=sk-or-v1-paid-..." >> ~/.secrets
echo "GEMINI_API_KEY_1=AIzaSy..." >> ~/.secrets
echo "GEMINI_EAP_KEY_0=AIzaSy..." >> ~/.secrets
chmod 600 ~/.secrets
```

### 3. Launch

```bash
KEYPOOLS_CONFIG=examples/config.yaml KEYPOOL_RACE_KEYS=2 npm start
```

### 4. Health & telemetry

```bash
curl -s http://127.0.0.1:25109/health | jq .
curl -s http://127.0.0.1:25109/status | jq .
```

Secrets are resolved from `~/.secrets` (file or dir), `KEYPOOLS_CONFIG`-side overrides, and the environment — keys never touch the repo. See [examples/config.yaml](examples/config.yaml).

## Layout

- `src/pool.js` — pool config, health probing, racing, cooldown integration
- `src/racer.js` — speculative first-valid-wins race engine
- `src/cooldown.js` — per-key circuit-breaker state machine
- `src/server.js` — HTTP gateway (`/health`, `/status`, proxy routes)
- `src/fingerprint.js` — key fingerprinting + audit-log scrubbing
- `src/compat.js` — provider auth routing + model virtualization
- `src/adapters.ts` / `config.ts` / `virtualizer.ts` — TS sources (Bun-first)
- `test/` — 6 suites, `node --test`
- `benchmarks/` — race + hedge benchmarks
- `examples/` — production config matrix

## Status

- **Audited 2026-09-30 (Operation Sparkfall, batch 3):** `node --test` 22/22 pass; secrets audit clean (only `AIzaSy...` placeholders and `<redacted>` fixtures in tests); no real credentials anywhere in the tree.
- Distinct from the sibling `universal-keypool-*` drops (different codebase, own config matrix and racer).

## License

MIT — built for compute sovereignty.
