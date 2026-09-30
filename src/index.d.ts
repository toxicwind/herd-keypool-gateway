export type KeyStatus = 'healthy' | 'down' | 'unknown';

export interface KeyConfig {
  name: string;
  free_only?: boolean;
}

export interface KeyState {
  name: string;
  value: string;
  freeOnly: boolean;
  fp: string;
  state: KeyStatus;
  latencyMs: number;
  lastError: string;
  downUntil: number;
  lastProbeOk: boolean;
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  markDown(statusCode: number | string, customCooldowns?: Record<string | number, number>, nowSec?: number): number;
  markHealthy(latencyMs?: number): void;
  isEligible(modelId?: string | null, nowSec?: number): boolean;
  toJSON(nowSec?: number): Record<string, unknown>;
}

export interface PoolConfig {
  upstream: string;
  health?: {
    method?: string;
    path?: string;
    ok?: number[];
  };
  fail_status?: number[];
  probe_timeout?: number;
  request_timeout?: number;
  cooldown?: Record<string | number, number>;
  keys: Array<string | KeyConfig>;
}

export class Pool {
  constructor(name: string, cfg: PoolConfig, secrets?: Record<string, string>, auditPath?: string);
  name: string;
  upstream: string;
  keys: KeyState[];
  pick(modelId?: string | null, nowSec?: number): KeyState | null;
  raceCandidates(modelId?: string | null, n?: number, nowSec?: number): KeyState[];
  getStatus(nowSec?: number): Record<string, unknown>;
  getHealthSummary(nowSec?: number): Record<string, unknown>;
}

export function fingerprint(value: string | null | undefined): string;
export function looksLikeSecret(value: unknown): boolean;
export function scrubAuditDetail<T>(detail: T): T;
export function getCooldownSeconds(statusCode: number | string, customOverrides?: Record<string | number, number>): number;
export function isFreeModel(modelId: string | null): boolean;
export function extractModel(raw: unknown): string | null;
export function applyOpenAICompat(poolName: string, modelId: string | null, raw: Buffer | string): Buffer | string;
export function applyAuthHeaders(headers: Record<string, unknown>, upstream: string, keyValue: string): Record<string, unknown>;
export function raceFirstValid(options: Record<string, unknown>): Promise<Record<string, unknown>>;
export function createKeyPoolServer(options?: Record<string, unknown>): import('node:http').Server;
