/**
 * Orca gateway wire names: yamata names, with the old murakumo names accepted
 * during the dual-name window (rp-router-names, kotoba-lang/kusanagi#4).
 * Same rules as the router's names.mts: the yamata name wins, responses carry
 * both header names, and each old-name use is logged as
 * {"event":"legacy_name_seen","name":...,"count":...} at most once per
 * LEGACY_LOG_INTERVAL_MS per name, with no value, body, address or caller.
 *
 * Kept as murakumo names: x-murakumo-node (the node that served, a network name),
 * MURAKUMO_API_KEY (the api.murakumo.cloud credential), the MCP tool names
 * murakumo_qwen4_chat / murakumo_qwen4_health, and the /health service id
 * "murakumo-qwen4-mcp-http" that Itonami checks.
 */

/** Gateway request headers: [yamata name, old name]. */
export const GATEWAY_REQUEST_HEADERS = {
  routePrefer: ["x-yamata-route-prefer", "x-murakumo-route-prefer"],
} as const;

/** Gateway response headers: [yamata name, old name]. Both are sent during the window. */
export const GATEWAY_RESPONSE_HEADERS = {
  route: ["x-yamata-route", "x-murakumo-route"],
  attempts: ["x-yamata-attempts", "x-murakumo-attempts"],
} as const;

/** Gateway environment variables: [yamata name, old name]. */
export const GATEWAY_ENV = {
  mcpHost: ["YAMATA_MCP_HOST", "MURAKUMO_MCP_HOST"],
  mcpPort: ["YAMATA_MCP_PORT", "MURAKUMO_MCP_PORT"],
  mcpHttpBase: ["YAMATA_MCP_HTTP_BASE", "MURAKUMO_MCP_HTTP_BASE"],
  danTunnelPort: ["YAMATA_DAN_TUNNEL_PORT", "MURAKUMO_DAN_TUNNEL_PORT"],
  danSshHost: ["YAMATA_DAN_SSH_HOST", "MURAKUMO_DAN_SSH_HOST"],
  danSshJump: ["YAMATA_DAN_SSH_JUMP", "MURAKUMO_DAN_SSH_JUMP"],
  qwen4BaseUrl: ["YAMATA_QWEN4_BASE_URL", "MURAKUMO_QWEN4_BASE_URL"],
  qwen4ReadyUrl: ["YAMATA_QWEN4_READY_URL", "MURAKUMO_QWEN4_READY_URL"],
  qwen4Model: ["YAMATA_QWEN4_MODEL", "MURAKUMO_QWEN4_MODEL"],
  qwen4ClosedFallback: ["YAMATA_QWEN4_CLOSED_FALLBACK", "MURAKUMO_QWEN4_CLOSED_FALLBACK"],
  qwen4PreferLocal: ["YAMATA_QWEN4_PREFER_LOCAL", "MURAKUMO_QWEN4_PREFER_LOCAL"],
  maxConcurrent: ["YAMATA_MAX_CONCURRENT", "MURAKUMO_MAX_CONCURRENT"],
  maxQueue: ["YAMATA_MAX_QUEUE", "MURAKUMO_MAX_QUEUE"],
  maxLong: ["YAMATA_MAX_LONG", "MURAKUMO_MAX_LONG"],
  admissionWaitMs: ["YAMATA_ADMISSION_WAIT_MS", "MURAKUMO_ADMISSION_WAIT_MS"],
  upstreamTimeoutMs: ["YAMATA_UPSTREAM_TIMEOUT_MS", "MURAKUMO_UPSTREAM_TIMEOUT_MS"],
  longBodyBytes: ["YAMATA_LONG_BODY_BYTES", "MURAKUMO_LONG_BODY_BYTES"],
} as const;

export const LAUNCH_AGENT_LABEL = "network.awai.yamata.orca-gateway";
export const LEGACY_LAUNCH_AGENT_LABEL = "cloud.murakumo.qwen4-mcp-http";

export const LEGACY_LOG_INTERVAL_MS = 10 * 60_000;
export const LEGACY_QUIET_DAYS = 14;
/**
 * Start of the measured window: after the dual-name deploy to dan-lan and 21mbp
 * (2026-12-16). Old-name quiet time counts from here, never from before the deploy.
 */
export const WINDOW_OPENED = "2026-12-17T00:00:00Z";

export type NamePair = readonly [string, string];

const counts = new Map<string, number>();
const lastLogged = new Map<string, number>();

/** Count one use of an old name; log it at most once per interval per name. */
export function noteLegacyName(name: string, now: number = Date.now()): void {
  const count = (counts.get(name) ?? 0) + 1;
  counts.set(name, count);
  const last = lastLogged.get(name);
  if (last === undefined || now - last >= LEGACY_LOG_INTERVAL_MS) {
    lastLogged.set(name, now);
    console.log(JSON.stringify({ event: "legacy_name_seen", component: "yamata-orca-gateway", name, count, at: new Date(now).toISOString() }));
  }
}

/** Old-name use since process start, for /health. */
export function legacyNameCounts(): Record<string, number> {
  return Object.fromEntries([...counts.entries()].sort(([a], [b]) => a.localeCompare(b)));
}

/** Read an env var by its yamata name, falling back to the old name. Empty counts as unset. */
export function readEnv(env: NodeJS.ProcessEnv, [name, legacy]: NamePair): string | undefined {
  if (env[name] !== undefined && env[name] !== "") return env[name];
  if (env[legacy] !== undefined && env[legacy] !== "") {
    noteLegacyName(legacy);
    return env[legacy];
  }
  return undefined;
}

/** Read a request header by its yamata name, falling back to the old name. */
export function readHeader(
  headers: Readonly<Record<string, string | string[] | undefined>>,
  [name, legacy]: NamePair,
): string | undefined {
  const value = headers[name];
  if (typeof value === "string") return value;
  const old = headers[legacy];
  if (typeof old === "string") {
    noteLegacyName(legacy);
    return old;
  }
  return undefined;
}

/** Read a response header by its yamata name, falling back to the old name (no count: we read our own peer). */
export function readResponseHeader(headers: Headers, [name, legacy]: NamePair): string | null {
  return headers.get(name) ?? headers.get(legacy);
}

/** Both names of a response header with one value. */
export function bothHeaders([name, legacy]: NamePair, value: string): Record<string, string> {
  return { [name]: value, [legacy]: value };
}
