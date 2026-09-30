export type KeyStatus = 'healthy' | 'down' | 'unknown';

export interface KeyConfig {
  name: string;
  free_only?: boolean;
  priority?: number;
}

export interface KeyStateJSON {
  name: string;
  free_only: boolean;
  fingerprint: string;
  state: KeyStatus;
  latency_ms: number;
  last_error: string;
  recover_in_s: number;
  total_requests: number;
  successful_requests: number;
  failed_requests: number;
}

export interface HealthProbeConfig {
  method?: string;
  path: string;
  ok?: number[];
}

export interface PoolConfig {
  upstream: string;
  health?: HealthProbeConfig;
  fail_status?: number[];
  probe_timeout?: number;
  request_timeout?: number;
  cooldown?: Record<string | number, number>;
  aliases?: Record<string, string>;
  keys: Array<string | KeyConfig>;
}

export interface KeyPoolConfigDoc {
  pools: Record<string, PoolConfig>;
  global?: {
    default_pool?: string;
    race_keys?: number;
    audit_path?: string;
  };
}

export interface RaceStats {
  races: number;
  wins: number;
  failed: number;
}

export interface HealthPoolSummary {
  keys_loaded: number;
  ok_count: number;
  down_count: number;
  unknown_count: number;
  healthy: boolean;
}

export interface HealthResponse {
  ok: boolean;
  pools: Record<string, HealthPoolSummary>;
}

export interface StatusResponse {
  ts: number;
  race_keys: number;
  pools: Record<string, {
    upstream: string;
    keys: KeyStateJSON[];
    race: RaceStats;
  }>;
}

export interface RaceWinner {
  status: 'winner';
  winnerKey: any;
  response: any;
  latencyMs: number;
  tried: string[];
}

export interface RaceFailure {
  status: 'failed';
  error: string;
  statusCode?: number;
  tried: string[];
}

export type RaceOutcome = RaceWinner | RaceFailure;
