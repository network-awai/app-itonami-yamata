/**
 * Which fleet nodes verify-stability expects to be ready, and whether enough are.
 *
 * The expected set is never hard-coded. It comes from, in order:
 *   1. a host-local router fleet config named by YAMATA_VERIFY_FLEET_CONFIG
 *      (same schema as deploy/dan-lan/fleet-dan-lan.json: enabled peers that serve the model), or
 *   2. the router's own /health: every configured peer with a lane for the model,
 *      ready or not (the router lists all configured peers).
 * Node names only. Addresses stay in the host-local config and are never read here.
 *
 * Headroom rule: up to IDLE_ALLOWANCE (default 2) expected nodes may be deliberately idle,
 * so the default minimum is expected - 2 (at least 1). YAMATA_VERIFY_MIN_READY overrides it.
 */
import { readFileSync } from "node:fs";

export const VERIFY_ENV = {
  fleetConfig: "YAMATA_VERIFY_FLEET_CONFIG",
  minReady: "YAMATA_VERIFY_MIN_READY",
  idleAllowance: "YAMATA_VERIFY_IDLE_ALLOWANCE",
} as const;

export const DEFAULT_IDLE_ALLOWANCE = 2;

export interface FleetConfigPeer {
  node: string;
  models?: string[];
  laneName?: string;
  enabled?: boolean;
}

export interface RouterHealthPeers {
  peers?: Record<string, { lanes?: Record<string, { model?: string; ready?: boolean }> }>;
}

export interface FleetReadiness {
  ok: boolean;
  source: "fleet-config" | "router-health";
  model: string;
  expected: string[];
  ready: string[];
  idle: string[];
  unexpectedReady: string[];
  minReady: number;
}

const sorted = (xs: Iterable<string>): string[] => [...new Set(xs)].sort();

const laneFor = (
  lanes: Record<string, { model?: string; ready?: boolean }> | undefined,
  model: string,
): { ready?: boolean } | undefined => lanes?.[model] ?? Object.values(lanes ?? {}).find((l) => l?.model === model);

/** Enabled peers in a router fleet config that serve `model`. */
export function expectedFromFleetConfig(config: { peers?: FleetConfigPeer[] }, model: string): string[] {
  if (!Array.isArray(config?.peers)) throw new Error("fleet config has no peers array");
  return sorted(
    config.peers
      .filter((p) => p && p.enabled !== false && (p.models?.includes(model) || p.laneName === model))
      .map((p) => p.node),
  );
}

/** Configured peers in the router's /health that have a lane for `model`, ready or not. */
export function expectedFromRouterHealth(health: RouterHealthPeers, model: string): string[] {
  return sorted(Object.entries(health?.peers ?? {}).filter(([, p]) => laneFor(p?.lanes, model)).map(([n]) => n));
}

/** Peers in the router's /health whose lane for `model` is ready. */
export function readyFromRouterHealth(health: RouterHealthPeers, model: string): string[] {
  return sorted(Object.entries(health?.peers ?? {}).filter(([, p]) => laneFor(p?.lanes, model)?.ready === true).map(([n]) => n));
}

const intOr = (raw: string | undefined, fallback: number, name: string): number => {
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a non-negative integer, got ${JSON.stringify(raw)}`);
  return n;
};

/** Decide readiness. Pure: pass the expected set (or null to take it from health). */
export function evaluateFleetReadiness(opts: {
  health: RouterHealthPeers;
  model: string;
  expected?: string[] | null;
  minReady?: number;
  idleAllowance?: number;
}): FleetReadiness {
  const source = opts.expected ? "fleet-config" : "router-health";
  const expected = sorted(opts.expected ?? expectedFromRouterHealth(opts.health, opts.model));
  if (expected.length === 0) throw new Error(`no expected nodes serve ${opts.model}`);
  const readyAll = readyFromRouterHealth(opts.health, opts.model);
  const ready = readyAll.filter((n) => expected.includes(n));
  const idle = expected.filter((n) => !ready.includes(n));
  const unexpectedReady = readyAll.filter((n) => !expected.includes(n));
  const idleAllowance = opts.idleAllowance ?? DEFAULT_IDLE_ALLOWANCE;
  const minReady = Math.min(expected.length, opts.minReady ?? Math.max(1, expected.length - idleAllowance));
  return { ok: ready.length >= minReady, source, model: opts.model, expected, ready, idle, unexpectedReady, minReady };
}

/** Read the env knobs and the optional host-local fleet config, then evaluate. */
export function evaluateFromEnv(env: NodeJS.ProcessEnv, health: RouterHealthPeers, model: string): FleetReadiness {
  const path = env[VERIFY_ENV.fleetConfig];
  const expected = path ? expectedFromFleetConfig(JSON.parse(readFileSync(path, "utf8")), model) : null;
  const idleAllowance = intOr(env[VERIFY_ENV.idleAllowance], DEFAULT_IDLE_ALLOWANCE, VERIFY_ENV.idleAllowance);
  const rawMin = env[VERIFY_ENV.minReady];
  const minReady = rawMin === undefined || rawMin === "" ? undefined : Math.max(1, intOr(rawMin, 1, VERIFY_ENV.minReady));
  return evaluateFleetReadiness({ health, model, expected, minReady, idleAllowance });
}

export function describeReadiness(r: FleetReadiness): string {
  return `${r.ready.length}/${r.expected.length} expected ${r.model} nodes ready (min ${r.minReady}, source ${r.source}); idle: ${r.idle.join(",") || "none"}`;
}
