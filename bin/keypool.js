#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { loadSecrets, parseSimpleYaml, Pool } from '../src/pool.js';
import { createKeyPoolServer } from '../src/server.js';
import { HealthPoller } from '../src/health.js';

const HOST = process.env.KEYPOOL_HOST || '127.0.0.1';
const PORT = Number(process.env.KEYPOOL_PORT || 25109);
const CONFIG_PATH = process.env.KEYPOOLS_CONFIG || 'config/keypools.yaml';
const SECRETS_PATH = process.env.KEYPOOL_SECRETS || '';
const AUDIT_PATH = process.env.KEYPOOL_AUDIT || '';
const RACE_KEYS = Math.max(1, Number(process.env.KEYPOOL_RACE_KEYS || 1));

let pools = {};

function initPools() {
  const secrets = loadSecrets(SECRETS_PATH);
  if (!fs.existsSync(CONFIG_PATH)) {
    console.error(`[keypool] warning: config not found at ${CONFIG_PATH}`);
    return {};
  }
  const rawYaml = fs.readFileSync(CONFIG_PATH, 'utf8');
  const doc = parseSimpleYaml(rawYaml);
  const loaded = {};
  for (const [pname, pcfg] of Object.entries(doc.pools || {})) {
    loaded[pname] = new Pool(pname, pcfg, secrets, AUDIT_PATH);
    console.error(`[keypool] pool ${pname}: ${loaded[pname].keys.length} keys loaded`);
  }
  return loaded;
}

pools = initPools();
process.on('SIGHUP', () => {
  console.error('[keypool] SIGHUP received: reloading configuration & secrets');
  pools = initPools();
});

const poller = new HealthPoller(() => pools, 10000);
poller.start(500);

const server = createKeyPoolServer({
  pools,
  raceKeys: RACE_KEYS,
});

server.listen(PORT, HOST, () => {
  console.error(`[keypool] listening on http://${HOST}:${PORT} (pools: ${Object.keys(pools).sort().join(', ') || 'none'}, race_keys=${RACE_KEYS})`);
});
