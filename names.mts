/**
 * Router-owned wire names: yamata names, with the old murakumo names accepted
 * during the dual-name window (rp-router-names, kotoba-lang/kusanagi#4).
 *
 * Window rules:
 *   - Requests and the environment may use either name; the yamata name wins.
 *   - Responses carry the yamata header and the old one.
 *   - Every use of an old name is counted and logged as
 *     {"event":"legacy_name_seen","name":...,"count":...}, at most once per
 *     LEGACY_LOG_INTERVAL_MS per name. The log line has the name and a count only:
 *     never a request body, header value, address or caller identity.
 *
 * The old names are removed once the router and gateway logs show no
 * legacy_name_seen for LEGACY_QUIET_DAYS (planned step rp-router-names-remove).
 *
 * Murakumo network names stay as they are (x-murakumo-node, -tier, -tier-strict,
 * -engine, -hardware-class, -kekkai-gate, MURAKUMO_FLEET_CONFIG, MURAKUMO_KEKKAI_*,
 * MURAKUMO_DEFAULT_TIER_POLICY): they describe nodes, tiers and the fleet, not the router.
 */

/** Router request headers: [yamata name, old name]. */
export const ROUTER_REQUEST_HEADERS = {
  prefixKey: ["x-yamata-prefix-key", "x-murakumo-prefix-key"],
} as const;

/** Router response headers: [yamata name, old name]. Both are sent during the window. */
export const ROUTER_RESPONSE_HEADERS = {
  prefixAffinity: ["x-yamata-prefix-affinity", "x-murakumo-prefix-affinity"],
} as const;

/** Router environment variables: [yamata name, old name]. */
export const ROUTER_ENV = {
  host: ["YAMATA_ROUTER_HOST", "MURAKUMO_ROUTER_HOST"],
  port: ["YAMATA_ROUTER_PORT", "MURAKUMO_ROUTER_PORT"],
  tokenFile: ["YAMATA_ROUTER_TOKEN_FILE", "MURAKUMO_ROUTER_TOKEN_FILE"],
  token: ["YAMATA_ROUTER_TOKEN", "MURAKUMO_ROUTER_TOKEN"],
  tokenSha256: ["YAMATA_ROUTER_TOKEN_SHA256", "MURAKUMO_ROUTER_TOKEN_SHA256"],
} as const;

export const LAUNCH_AGENT_LABEL = "network.awai.yamata.router";
export const LEGACY_LAUNCH_AGENT_LABEL = "cloud.murakumo.inference.router";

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
    console.log(JSON.stringify({ event: "legacy_name_seen", component: "yamata-router", name, count, at: new Date(now).toISOString() }));
  }
}

/** Old-name use since process start, for /health. */
export function legacyNameCounts(): Record<string, number> {
  return Object.fromEntries([...counts.entries()].sort(([a], [b]) => a.localeCompare(b)));
}

export function resetLegacyNameCounts(): void {
  counts.clear();
  lastLogged.clear();
}

/** Read an env var by its yamata name, falling back to the old name. */
export function readEnv(env: NodeJS.ProcessEnv, [name, legacy]: NamePair): string | undefined {
  if (env[name] !== undefined) return env[name];
  if (env[legacy] !== undefined) {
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

/** Both names of a response header with one value. */
export function bothHeaders([name, legacy]: NamePair, value: string): Record<string, string> {
  return { [name]: value, [legacy]: value };
}

export interface LegacyLogSummary {
  /** Old name -> last time a legacy_name_seen line named it. */
  readonly lastSeen: Record<string, string>;
  /** Earliest log line time found, so a caller can tell how far back the log reaches. */
  readonly logStart: string | null;
  /** True when no old name was seen in the last `quietDays` and the log reaches back that far. */
  readonly quiet: boolean;
}

/**
 * Summarize legacy_name_seen lines from router or gateway logs (JSON lines; other
 * lines are skipped). Reads only the event, name and time fields.
 */
export function summarizeLegacyLog(
  text: string,
  logStart: string | null,
  now: number = Date.now(),
  quietDays: number = LEGACY_QUIET_DAYS,
): LegacyLogSummary {
  const lastSeen: Record<string, string> = {};
  for (const line of text.split("\n")) {
    if (!line.includes('"legacy_name_seen"')) continue;
    let rec: { event?: unknown; name?: unknown; at?: unknown };
    try {
      rec = JSON.parse(line) as typeof rec;
    } catch {
      continue;
    }
    if (rec.event !== "legacy_name_seen" || typeof rec.name !== "string" || typeof rec.at !== "string") continue;
    if (!(rec.name in lastSeen) || lastSeen[rec.name]! < rec.at) lastSeen[rec.name] = rec.at;
  }
  const since = now - quietDays * 86_400_000;
  const recent = Object.values(lastSeen).some((at) => Date.parse(at) >= since);
  const reaches = logStart !== null && Date.parse(logStart) <= since;
  return { lastSeen, logStart, quiet: !recent && reaches };
}
