#!/usr/bin/env -S /opt/homebrew/opt/node@24/bin/node
/**
 * murakumo-qwen4-mcp Streamable HTTP + OpenAI-Compatible /v1 Gateway v2.0 (zero-dependency Node 24 .mts)
 * Single shared localhost process (127.0.0.1:18236) serving all 21mbp Orca bots (Codex / Claude / OpenCode):
 *   - POST /mcp                  : Streamable HTTP MCP (murakumo_qwen4_chat, murakumo_qwen4_health)
 *   - GET  /v1/models            : OpenAI-compatible model listing (qwen4-35b-a3b, 64K context)
 *   - POST /v1/chat/completions  : OpenAI-compatible Chat Completions (stream & non-stream, tools)
 *   - POST /v1/responses         : OpenAI-compatible Responses API (native Splash 1.7.7 SSE + tools)
 *   - GET  /health, GET /ready   : Gateway + tunnel + queue telemetry
 *
 * Stability features (v2.0):
 *   - Single persistent auto-reconnecting SSH port-forward (127.0.0.1:18237 -> dan-lan:127.0.0.1:18230)
 *     eliminating 1.1s cold-SSH + python3 fork overhead per request and SSH MaxStartups drops.
 *   - Router bearer token kept strictly in process RAM (never written to disk or printed).
 *   - Bounded FIFO concurrency semaphore (default 3 slots; the LaunchAgent sets YAMATA_MAX_CONCURRENT to the fleet's qwen4 lane count) + bounded admission
 *     wait & jittered retry on 503 no_ready_capacity / transient tunnel reconnects.
 *   - True HTTP status / header propagation and client-disconnect AbortController propagation so
 *     dan-lan immediately frees Mac mini slots when a bot aborts.
 *   - Strict res.headersSent guards (eliminating ERR_HTTP_HEADERS_SENT crashes).
 */
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { brotliDecompressSync, gunzipSync, inflateSync, zstdDecompressSync } from "node:zlib";
import {
  bothHeaders,
  GATEWAY_ENV,
  GATEWAY_REQUEST_HEADERS,
  GATEWAY_RESPONSE_HEADERS,
  legacyNameCounts,
  readEnv,
  readHeader,
} from "./names.mts";
import { DEFAULT_SSH_JUMP, SshRouteSelector, sshRoutes } from "./ssh-route.mts";

const HOST = readEnv(process.env, GATEWAY_ENV.mcpHost) || "127.0.0.1";
const PORT = Number(readEnv(process.env, GATEWAY_ENV.mcpPort) || 18236);
const TUNNEL_PORT = Number(readEnv(process.env, GATEWAY_ENV.danTunnelPort) || 18237);
const PUBLIC_BASE_URL = (readEnv(process.env, GATEWAY_ENV.qwen4BaseUrl) || "https://api.murakumo.cloud/v1").replace(/\/+$/, "");
const PUBLIC_READY_URL =
  readEnv(process.env, GATEWAY_ENV.qwen4ReadyUrl) || "https://api.murakumo.cloud/ready?model=qwen4-35b-a3b";
const DEFAULT_MODEL = readEnv(process.env, GATEWAY_ENV.qwen4Model) || "qwen4-35b-a3b";
const ALLOW_CLOSED_FALLBACK = (readEnv(process.env, GATEWAY_ENV.qwen4ClosedFallback) ?? "1") !== "0";
const PREFER_LOCAL = (readEnv(process.env, GATEWAY_ENV.qwen4PreferLocal) ?? "1") !== "0";
const DAN_SSH_HOST = readEnv(process.env, GATEWAY_ENV.danSshHost) || "dan-lan";
const sshRoute = new SshRouteSelector(sshRoutes(DAN_SSH_HOST, readEnv(process.env, GATEWAY_ENV.danSshJump) || DEFAULT_SSH_JUMP));
const DAN_TOKEN_PATH = "/Users/node/Library/Application Support/MurakumoInference/router/origin-token";
/**
 * Where the router's machine offers its door here itself (door.mts), the gateway needs no ssh: the port is already on
 * this machine and the key is in this file. It then only asks the router, never murakumo.cloud, and it says at once when
 * the router cannot be reached, because whoever asks has a second way.
 */
const LINE_KEY_FILE = process.env.YAMATA_ROUTER_KEY_FILE || "";
const LOCAL_ROUTE = LINE_KEY_FILE ? "router-line" : "dan-lan-persistent-tunnel";
const LINE_WATCH_MS = Math.max(200, Number(process.env.YAMATA_LINE_WATCH_MS) || 10_000);
let lineLost = new AbortController();
const MAX_CONCURRENT = Math.max(1, Number(readEnv(process.env, GATEWAY_ENV.maxConcurrent) || 3));
const MAX_QUEUE = Math.max(4, Number(readEnv(process.env, GATEWAY_ENV.maxQueue) || 64));
const ADMISSION_WAIT_MS = Math.max(5_000, Number(readEnv(process.env, GATEWAY_ENV.admissionWaitMs) || 180_000));
const UPSTREAM_TIMEOUT_MS = Math.max(30_000, Number(readEnv(process.env, GATEWAY_ENV.upstreamTimeoutMs) || 905_000));
// Long prompts hold a Mac mini for minutes; keep some slots free of them so short calls are never starved (AWAI-4366).
const LONG_BODY_BYTES = Math.max(1, Number(readEnv(process.env, GATEWAY_ENV.longBodyBytes) || 80_000));
const MAX_LONG = Math.max(1, Number(readEnv(process.env, GATEWAY_ENV.maxLong) || Math.max(1, MAX_CONCURRENT - 2)));
const MAX_BODY_BYTES = 8 * 1024 * 1024;
const CONTEXT_WINDOW = 65536;
const STARTED_AT_MS = Date.now();

for (const k of ["log", "error"] as const) {
  const raw = console[k].bind(console);
  console[k] = (line: unknown, ...rest: unknown[]) =>
    raw(typeof line === "string" && line.startsWith('{"event"') ? `{"at":"${new Date().toISOString()}",${line.slice(1)}` : line, ...rest);
}

process.on("uncaughtException", (err) => {
  console.error(JSON.stringify({ event: "uncaught_exception", err: err?.message ?? String(err) }));
});
process.on("unhandledRejection", (reason) => {
  console.error(
    JSON.stringify({
      event: "unhandled_rejection",
      err: reason instanceof Error ? reason.message : String(reason),
    }),
  );
});

// ---------------------------------------------------------------------------
// Telemetry & Bounded FIFO Concurrency Semaphore
// ---------------------------------------------------------------------------
const metrics = {
  requestsTotal: 0,
  publicRequests: 0,
  completedOk: 0,
  failed: 0,
  retries503: 0,
  tunnelReconnects: 0,
  totalLatencyMs: 0,
  lastNode: null as string | null,
  lastRoute: null as string | null,
  lastError: null as string | null,
};

// Outcomes of the last hour. The totals above only ever grow, so an old outage would hide today's state.
type Outcome = "ok" | "failed" | "client_aborted";
const recent: { at: number; outcome: Outcome; reason: string }[] = [];
const WINDOW_MS = 3_600_000;
function record(outcome: Outcome, reason = "") {
  recent.push({ at: Date.now(), outcome, reason });
  while (recent.length && (recent.length > 20_000 || recent[0].at < Date.now() - WINDOW_MS)) recent.shift();
}
function lastHour() {
  const rows = recent.filter((r) => r.at >= Date.now() - WINDOW_MS);
  const n = (o: Outcome) => rows.filter((r) => r.outcome === o).length;
  const reasons: Record<string, number> = {};
  for (const r of rows) if (r.outcome === "failed") reasons[r.reason] = (reasons[r.reason] ?? 0) + 1;
  const ok = n("ok"), failed = n("failed");
  return { ok, failed, client_aborted: n("client_aborted"), success_rate: ok + failed > 0 ? Math.round((ok / (ok + failed)) * 1000) / 1000 : null, failure_reasons: reasons };
}

interface QueueWaiter {
  resolve: (release: () => void) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  signal: AbortSignal;
  onAbort: () => void;
  long: boolean;
}

let inFlight = 0;
let longInFlight = 0;
const waitQueue: QueueWaiter[] = [];

class QueueFullError extends Error {
  constructor() {
    super("Qwen4 gateway admission queue is full");
  }
}

class AdmissionTimeoutError extends Error {
  constructor() {
    super("Timed out waiting for a free Qwen4 Mac mini inference slot");
  }
}

function makeRelease(long: boolean): () => void {
  let released = false;
  return () => {
    if (released) return;
    released = true;
    inFlight = Math.max(0, inFlight - 1);
    if (long) longInFlight = Math.max(0, longInFlight - 1);
    admitWaiting();
  };
}

const admissible = (long: boolean) => inFlight < MAX_CONCURRENT && (!long || longInFlight < MAX_LONG);

function take(long: boolean): () => void {
  inFlight++;
  if (long) longInFlight++;
  return makeRelease(long);
}

/** First waiter that fits, in arrival order: a long one waiting for a long slot does not hold back the short ones behind it. */
function admitWaiting() {
  for (let i = 0; i < waitQueue.length && inFlight < MAX_CONCURRENT; ) {
    const next = waitQueue[i];
    if (!admissible(next.long)) {
      i++;
      continue;
    }
    waitQueue.splice(i, 1);
    clearTimeout(next.timer);
    next.signal.removeEventListener("abort", next.onAbort);
    if (next.signal.aborted) continue;
    next.resolve(take(next.long));
  }
}

function acquireSlot(signal: AbortSignal, timeoutMs = ADMISSION_WAIT_MS, long = false): Promise<() => void> {
  if (signal.aborted) {
    return Promise.reject(new Error("Client disconnected before admission"));
  }
  if (admissible(long)) return Promise.resolve(take(long));
  if (waitQueue.length >= MAX_QUEUE) {
    return Promise.reject(new QueueFullError());
  }
  return new Promise((resolve, reject) => {
    const waiter: QueueWaiter = {
      resolve,
      reject,
      signal,
      long,
      timer: setTimeout(() => {
        const idx = waitQueue.indexOf(waiter);
        if (idx >= 0) waitQueue.splice(idx, 1);
        signal.removeEventListener("abort", waiter.onAbort);
        reject(new AdmissionTimeoutError());
      }, timeoutMs),
      onAbort: () => {
        const idx = waitQueue.indexOf(waiter);
        if (idx >= 0) waitQueue.splice(idx, 1);
        clearTimeout(waiter.timer);
        reject(new Error("Client disconnected while queued"));
      },
    };
    signal.addEventListener("abort", waiter.onAbort, { once: true });
    waitQueue.push(waiter);
  });
}

function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error("Client disconnected"));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("Client disconnected"));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

// ---------------------------------------------------------------------------
// Persistent Auto-Reconnecting SSH Tunnel + RAM-Only Router Token
// ---------------------------------------------------------------------------
let tunnelChild: ChildProcess | null = null;
let tunnelUp = false;
let tunnelWasReady = false; // this ssh process answered /health at least once
let tunnelBackoffMs = 1_000;
let tunnelRestartTimer: ReturnType<typeof setTimeout> | null = null;
let shuttingDown = false;
let danOriginTokenRam: string | null = null;
let tokenFetchInFlight: Promise<string> | null = null;

function fetchDanTokenIntoRam(forceRefresh = false): Promise<string> {
  if (LINE_KEY_FILE) {
    try {
      return Promise.resolve((danOriginTokenRam = readFileSync(LINE_KEY_FILE, "utf8").trim()));
    } catch {
      return Promise.reject(new Error("the key of this gateway cannot be read"));
    }
  }
  if (danOriginTokenRam && !forceRefresh) return Promise.resolve(danOriginTokenRam);
  if (tokenFetchInFlight && !forceRefresh) return tokenFetchInFlight;
  const inFlight = (async () => {
    let lastError: unknown;
    for (const route of sshRoute.inOrder) {
      try {
        return (danOriginTokenRam = await readDanToken(route.args));
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError;
  })();
  tokenFetchInFlight = inFlight;
  const clear = () => {
    if (tokenFetchInFlight === inFlight) tokenFetchInFlight = null;
  };
  inFlight.then(clear, clear);
  return inFlight;
}

function readDanToken(routeArgs: readonly string[]): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    execFile(
      "/usr/bin/ssh",
      [
        "-o",
        "BatchMode=yes",
        "-o",
        "ConnectTimeout=5",
        ...routeArgs,
        `tr -d '\\r\\n' < "${DAN_TOKEN_PATH}"`,
      ],
      { timeout: 45_000, maxBuffer: 4096 },
      (err, stdout) => {
        if (err) {
          reject(new Error(`Failed to fetch dan-lan token: ${err.message}`));
          return;
        }
        const tok = stdout.trim();
        if (tok.length < 32) {
          reject(new Error("dan-lan origin token missing or too short"));
          return;
        }
        resolve(tok);
      },
    );
  });
}

function setTunnelHealth(ok: boolean) {
  tunnelUp = ok;
  if (ok) tunnelWasReady = true;
}

async function probeTunnelHealth(timeoutMs = 3_000): Promise<boolean> {
  try {
    const tok = await fetchDanTokenIntoRam();
    const res = await fetch(`http://127.0.0.1:${TUNNEL_PORT}/health`, {
      headers: { authorization: `Bearer ${tok}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status === 401) {
      await res.body?.cancel().catch(() => {});
      const fresh = await fetchDanTokenIntoRam(true);
      const retry = await fetch(`http://127.0.0.1:${TUNNEL_PORT}/health`, {
        headers: { authorization: `Bearer ${fresh}` },
        signal: AbortSignal.timeout(timeoutMs),
      });
      const ok = retry.ok;
      await retry.body?.cancel().catch(() => {});
      setTunnelHealth(ok);
      return ok;
    }
    const ok = res.ok;
    await res.body?.cancel().catch(() => {});
    setTunnelHealth(ok);
    return ok;
  } catch {
    tunnelUp = false;
    return false;
  }
}

function scheduleTunnelStart(delayMs: number) {
  if (LINE_KEY_FILE || shuttingDown || !ALLOW_CLOSED_FALLBACK) return;
  if (tunnelRestartTimer) clearTimeout(tunnelRestartTimer);
  tunnelRestartTimer = setTimeout(() => {
    tunnelRestartTimer = null;
    startTunnel();
  }, delayMs);
}

function startTunnel() {
  if (LINE_KEY_FILE || shuttingDown || !ALLOW_CLOSED_FALLBACK) return;
  if (tunnelChild && !tunnelChild.killed && tunnelChild.exitCode === null) return;

  const route = sshRoute.current;
  tunnelWasReady = false;
  const child = spawn(
    "/usr/bin/ssh",
    [
      "-N",
      "-o",
      "BatchMode=yes",
      "-o",
      "ExitOnForwardFailure=yes",
      "-o",
      "ServerAliveInterval=15",
      "-o",
      "ServerAliveCountMax=3",
      "-o",
      "ConnectTimeout=5",
      "-o",
      "TCPKeepAlive=yes",
      "-L",
      `127.0.0.1:${TUNNEL_PORT}:127.0.0.1:18230`,
      ...route.args,
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  tunnelChild = child;

  let stderrTail = "";
  child.stderr?.on("data", (chunk: Buffer) => {
    stderrTail = (stderrTail + chunk.toString("utf8")).slice(-300);
  });

  // Poll after spawn to mark tunnelUp once sshd completes handshake (even if reverse-DNS adds 20-35s)
  for (const delayMs of [1_200, 6_000, 18_000, 38_000]) {
    setTimeout(() => {
      if (tunnelChild === child && !tunnelUp) {
        probeTunnelHealth(5_000).then((ok) => {
          if (ok) {
            tunnelBackoffMs = 1_000;
            console.log(JSON.stringify({ event: "dan_tunnel_ready", tunnel_port: TUNNEL_PORT, ssh_route: route.name }));
          }
        });
      }
    }, delayMs);
  }

  const onStop = (reason: string) => {
    if (tunnelChild !== child) return;
    tunnelChild = null;
    const next = sshRoute.tunnelStopped(tunnelWasReady);
    tunnelUp = false;
    if (shuttingDown) return;
    metrics.tunnelReconnects++;
    console.error(
      JSON.stringify({
        event: "dan_tunnel_down",
        reason,
        ssh_route: route.name,
        next_ssh_route: next.name,
        backoff_ms: tunnelBackoffMs,
        stderr: stderrTail.trim(),
      }),
    );
    const delay = tunnelBackoffMs;
    tunnelBackoffMs = Math.min(10_000, tunnelBackoffMs * 2);
    scheduleTunnelStart(delay);
  };

  child.once("error", (err) => onStop(`error:${err.message}`));
  child.once("exit", (code, sig) => onStop(`exit:${code ?? sig ?? "unknown"}`));
}

async function ensureTunnelReady(signal: AbortSignal, maxWaitMs = 8_000): Promise<string> {
  const tok = await fetchDanTokenIntoRam();
  if (tunnelUp) return tok;
  if (LINE_KEY_FILE) {
    if (await probeTunnelHealth(2_000)) return danOriginTokenRam ?? tok;
    throw new Error("the router cannot be reached over its line");
  }
  startTunnel();
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    if (signal.aborted) throw new Error("Client disconnected");
    if (await probeTunnelHealth(2_000)) return danOriginTokenRam ?? tok;
    await sleepAbortable(400, signal);
  }
  throw new Error("dan-lan SSH tunnel unavailable");
}

// Periodic keepalive check for tunnel health (every 30s)
const healthInterval = setInterval(() => {
  if (shuttingDown || !ALLOW_CLOSED_FALLBACK) return;
  probeTunnelHealth(3_000).then((ok) => {
    if (!ok && (!tunnelChild || tunnelChild.exitCode !== null)) {
      startTunnel();
    }
  });
}, 30_000);
healthInterval.unref();

// A line can hang without closing. After two looks without an answer the open questions are given up, so that they go the other way.
if (LINE_KEY_FILE) {
  let missed = 0;
  setInterval(() => {
    void probeTunnelHealth(3_000).then((ok) => {
      missed = ok ? 0 : missed + 1;
      if (missed !== 2) return;
      lineLost.abort();
      lineLost = new AbortController();
    });
  }, LINE_WATCH_MS).unref();
}

let publicReadyCache: { ok: boolean; checkedAtMs: number } = { ok: false, checkedAtMs: 0 };

async function isPublicQwen4Ready(): Promise<boolean> {
  if (LINE_KEY_FILE) return false;
  const now = Date.now();
  if (now - publicReadyCache.checkedAtMs < 30_000) return publicReadyCache.ok;
  try {
    const r = await fetch(PUBLIC_READY_URL, { signal: AbortSignal.timeout(3_000) });
    const ok = r.ok;
    await r.body?.cancel().catch(() => {});
    publicReadyCache = { ok, checkedAtMs: now };
    return ok;
  } catch {
    publicReadyCache = { ok: false, checkedAtMs: now };
    return false;
  }
}

async function fetchDanJson(path: string, signal: AbortSignal): Promise<unknown> {
  const tok = await ensureTunnelReady(signal);
  const res = await fetch(`http://127.0.0.1:${TUNNEL_PORT}${path}`, {
    headers: { authorization: `Bearer ${tok}` },
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
  });
  if (!res.ok) {
    const txt = (await res.text().catch(() => "")).slice(0, 400);
    throw new Error(`dan-lan ${path} HTTP ${res.status}: ${txt}`);
  }
  return res.json();
}

/**
 * Call dan-lan closed router over persistent local tunnel with bounded admission
 * concurrency (one slot per qwen4 lane, YAMATA_MAX_CONCURRENT) and clean retry on 503 no_ready_capacity or
 * transient tunnel reconnect before headers are sent.
 */
async function callDanRouterWithAdmission(
  endpointPath: "/chat/completions" | "/responses",
  bodyStr: string,
  signal: AbortSignal,
): Promise<{ response: Response; attempts: number }> {
  const deadline = Date.now() + ADMISSION_WAIT_MS;
  const release = await acquireSlot(signal, ADMISSION_WAIT_MS, Buffer.byteLength(bodyStr) > LONG_BODY_BYTES);
  let attempts = 0;

  try {
    for (;;) {
      if (signal.aborted) throw new Error("Client disconnected");
      attempts++;
      const tok = await ensureTunnelReady(signal, Math.min(10_000, Math.max(1_500, deadline - Date.now())));

      let res: Response;
      try {
        res = await fetch(`http://127.0.0.1:${TUNNEL_PORT}/v1${endpointPath}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${tok}`,
          },
          body: bodyStr,
          signal: AbortSignal.any([signal, lineLost.signal, AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)]),
        });
      } catch (err) {
        if (signal.aborted) throw new Error("Client disconnected");
        tunnelUp = false;
        if (Date.now() + 2_000 >= deadline) throw err;
        metrics.retries503++;
        await sleepAbortable(1_000 + Math.floor(Math.random() * 800), signal);
        continue;
      }

      if (res.status === 401 && attempts <= 2) {
        await res.body?.cancel().catch(() => {});
        await fetchDanTokenIntoRam(true);
        continue;
      }

      if (res.status === 503 || res.status === 429) {
        const text = await res.text().catch(() => "");
        let retryable = res.status === 503;
        try {
          const parsed = JSON.parse(text) as { executed?: boolean; error?: string };
          retryable = parsed.executed === false && parsed.error === "no_ready_capacity";
        } catch {
          // treat plain 503 as retryable only if unexecuted
        }
        if (retryable && Date.now() + 1_500 < deadline) {
          metrics.retries503++;
          const waitMs = Math.min(deadline - Date.now(), 1_200 + Math.floor(Math.random() * 1_300));
          await sleepAbortable(waitMs, signal);
          continue;
        }
        release();
        return {
          response: new Response(text || JSON.stringify({ error: "no_ready_capacity", executed: false }), {
            status: res.status,
            headers: res.headers,
          }),
          attempts,
        };
      }

      // Wrap response body so slot is released only AFTER streaming finishes or aborts
      if (res.body) {
        const reader = res.body.getReader();
        const wrapped = new ReadableStream<Uint8Array>({
          async pull(controller) {
            try {
              const { value, done } = await reader.read();
              if (done) {
                release();
                controller.close();
              } else {
                controller.enqueue(value);
              }
            } catch (e) {
              release();
              controller.error(e);
            }
          },
          async cancel(reason) {
            try {
              await reader.cancel(reason);
            } finally {
              release();
            }
          },
        });
        return {
          response: new Response(wrapped, { status: res.status, headers: res.headers }),
          attempts,
        };
      }

      release();
      return { response: res, attempts };
    }
  } catch (err) {
    release();
    throw err;
  }
}

// ---------------------------------------------------------------------------
// MCP Tool Definitions
// ---------------------------------------------------------------------------
interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

const TOOLS = [
  {
    name: "murakumo_qwen4_chat",
    description:
      "Call Qwen4-35B-A3B (Splash 1.7.7 + DFlash2 on the Mac mini M4 16GB fleet behind the dan-lan router, 64K context) via the shared FIFO-queued Murakumo gateway (local dan-lan primary with murakumo.cloud failover). Supports coding, long context (64K), reasoning_effort, and OpenAI tool calling.",
    inputSchema: {
      type: "object",
      properties: {
        messages: {
          type: "array",
          description: "OpenAI chat messages array [{role, content, ...}]",
          items: { type: "object" },
        },
        model: { type: "string", default: DEFAULT_MODEL },
        max_tokens: { type: "integer", default: 1024, minimum: 1, maximum: 16384 },
        temperature: { type: "number", default: 0.0, minimum: 0, maximum: 2 },
        reasoning_effort: {
          type: "string",
          enum: ["none", "low", "medium", "high"],
          default: "none",
        },
        tools: {
          type: "array",
          description: "Optional OpenAI function tools definitions",
          items: { type: "object" },
        },
        tool_choice: {
          description: "Optional tool_choice ('auto', 'none', or object)",
        },
        require_public: {
          type: "boolean",
          default: false,
          description: "If true, route strictly via https://api.murakumo.cloud/v1 (fail if unavailable)",
        },
      },
      required: ["messages"],
    },
  },
  {
    name: "murakumo_qwen4_health",
    description:
      "Check readiness, capacity, and gateway queue/tunnel telemetry of the Qwen4-35B-A3B Splash 1.7.7 + DFlash2 fleet.",
    inputSchema: {
      type: "object",
      properties: {
        include_closed_router: { type: "boolean", default: true },
      },
    },
  },
];

// ---------------------------------------------------------------------------
// Request Normalization & Handlers
// ---------------------------------------------------------------------------
function normalizeRequestBody(
  bodyObj: Record<string, unknown>,
  endpointPath: "/chat/completions" | "/responses",
): string {
  const reqModel = typeof bodyObj.model === "string" ? bodyObj.model.trim() : "";
  if (
    !reqModel ||
    reqModel === "murakumo/qwen4-35b-a3b" ||
    reqModel === "murakumo-default" ||
    /^(gpt-|o1|o3|o4|codex|chatgpt)/i.test(reqModel)
  ) {
    bodyObj.model = DEFAULT_MODEL;
  } else if (reqModel.startsWith("murakumo/")) {
    bodyObj.model = reqModel.slice("murakumo/".length);
  }
  if (
    endpointPath === "/chat/completions" &&
    bodyObj.max_completion_tokens !== undefined &&
    bodyObj.max_tokens === undefined
  ) {
    bodyObj.max_tokens = bodyObj.max_completion_tokens;
    delete bodyObj.max_completion_tokens;
  }
  // Splash 1.7.7 /v1/responses supports client-run 'function' and 'custom' tools, not OpenAI server-side tools
  if (endpointPath === "/responses" && Array.isArray(bodyObj.tools)) {
    bodyObj.tools = bodyObj.tools.filter((t) => {
      if (!t || typeof t !== "object") return false;
      const typ = String((t as Record<string, unknown>).type ?? "");
      return typ === "function" || typ === "custom";
    });
  }
  // Splash 1.7.7 /v1/responses accepts only 6 input item types; drop unsupported OpenAI-specific items (e.g. gpt-6.2-sol extras)
  if (endpointPath === "/responses" && Array.isArray(bodyObj.input)) {
    const allowedInputTypes = new Set([
      "message",
      "reasoning",
      "function_call",
      "function_call_output",
      "custom_tool_call",
      "custom_tool_call_output",
    ]);
    bodyObj.input = bodyObj.input.filter((item) => {
      if (!item || typeof item !== "object") return true;
      const rec = item as Record<string, unknown>;
      const typ = typeof rec.type === "string" ? rec.type : "";
      if (!typ) return typeof rec.role === "string";
      return allowedInputTypes.has(typ);
    });
  }
  return JSON.stringify(bodyObj);
}

/**
 * Whether the caller told a person that the text stays in the closed network. It then never goes to the public address,
 * whatever happens to the pool, and the caller gets the error of the pool (AWAI-5053). Both names of the header are read:
 * when they contradict each other, `closed` wins. A header sent twice arrives as "closed, closed".
 */
function wantsClosed(headers: IncomingMessage["headers"]): boolean {
  return GATEWAY_REQUEST_HEADERS.routePrefer.some((name) =>
    String(headers[name] ?? "").split(",").some((word) => word.trim().toLowerCase() === "closed"),
  );
}

/** One line for each request that leaves for the public address: when, which path and why. Nothing of its content. */
function notePublic(path: string, why: "asked" | "pool_failed" | "preferred"): void {
  metrics.publicRequests++;
  console.log(JSON.stringify({ event: "public_request", at: new Date().toISOString(), path, why }));
}

async function handleChatMcp(args: Record<string, unknown>, closed: boolean) {
  metrics.requestsTotal++;
  const t0 = performance.now();
  const bodyObj: Record<string, unknown> = {
    model: typeof args.model === "string" && args.model.trim() ? args.model.trim() : DEFAULT_MODEL,
    messages: args.messages,
    max_tokens: typeof args.max_tokens === "number" ? args.max_tokens : 1024,
    temperature: typeof args.temperature === "number" ? args.temperature : 0.0,
    reasoning_effort: typeof args.reasoning_effort === "string" ? args.reasoning_effort : "none",
    stream: false,
  };
  if (Array.isArray(args.tools) && args.tools.length > 0) {
    bodyObj.tools = args.tools;
    if (args.tool_choice !== undefined) bodyObj.tool_choice = args.tool_choice;
  }
  const bodyStr = normalizeRequestBody(bodyObj, "/chat/completions");
  const requirePublic = Boolean(args.require_public);
  if (closed && (requirePublic || !ALLOW_CLOSED_FALLBACK)) {
    metrics.failed++;
    record("failed", "closed asked, but only the public address is left");
    throw new Error("this request may not leave the closed network, and only the public address is left for it");
  }
  const preferPublic = !closed && (requirePublic || !PREFER_LOCAL || !ALLOW_CLOSED_FALLBACK);

  const publicHeaders: Record<string, string> = { "content-type": "application/json" };
  const apiKey = (process.env.MURAKUMO_API_KEY || "").trim();
  if (apiKey) publicHeaders["authorization"] = `Bearer ${apiKey}`;

  const tryPublic = async (): Promise<{ ok: true; payload: Record<string, unknown> } | { ok: false; err: string }> => {
    if (closed || LINE_KEY_FILE) return { ok: false, err: "this request asks only the router" };
    const pubReady = requirePublic || (await isPublicQwen4Ready());
    if (!pubReady) return { ok: false, err: "public /ready?model=qwen4-35b-a3b not ready" };
    notePublic("/mcp", requirePublic ? "asked" : preferPublic ? "preferred" : "pool_failed");
    try {
      const res = await fetch(`${PUBLIC_BASE_URL}/chat/completions`, {
        method: "POST",
        headers: publicHeaders,
        body: bodyStr,
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
      if (res.ok) {
        const data = (await res.json()) as Record<string, unknown>;
        const elapsedMs = Math.round(performance.now() - t0);
        metrics.completedOk++;
      record("ok");
        metrics.totalLatencyMs += elapsedMs;
        metrics.lastRoute = "murakumo.cloud";
        metrics.lastNode = res.headers.get("x-murakumo-node");
        return {
          ok: true,
          payload: {
            route: "murakumo.cloud",
            endpoint: `${PUBLIC_BASE_URL}/chat/completions`,
            status: res.status,
            node: res.headers.get("x-murakumo-node"),
            elapsed_ms: elapsedMs,
            response: data,
          },
        };
      }
      return { ok: false, err: `HTTP ${res.status}: ${(await res.text().catch(() => "")).slice(0, 400)}` };
    } catch (e) {
      return { ok: false, err: e instanceof Error ? e.message : String(e) };
    }
  };

  if (preferPublic) {
    const pub = await tryPublic();
    if (pub.ok) return pub.payload;
    if (requirePublic || !ALLOW_CLOSED_FALLBACK) {
      metrics.failed++;
      record("failed", pub.err.slice(0, 80));
      metrics.lastError = pub.err;
      throw new Error(`murakumo.cloud request failed (${pub.err})`);
    }
  }

  try {
    const { response, attempts } = await callDanRouterWithAdmission(
      "/chat/completions",
      bodyStr,
      AbortSignal.timeout(ADMISSION_WAIT_MS + UPSTREAM_TIMEOUT_MS),
    );
    const text = await response.text();
    const elapsedMs = Math.round(performance.now() - t0);
    if (!response.ok) {
      throw new Error(`dan-lan HTTP ${response.status}: ${text.slice(0, 400)}`);
    }
    const data = JSON.parse(text) as Record<string, unknown>;
    metrics.completedOk++;
      record("ok");
    metrics.totalLatencyMs += elapsedMs;
    metrics.lastRoute = LOCAL_ROUTE;
    metrics.lastNode = response.headers.get("x-murakumo-node");
    return {
      route: LOCAL_ROUTE,
      node: response.headers.get("x-murakumo-node"),
      attempts,
      elapsed_ms: elapsedMs,
      response: data,
    };
  } catch (localErr) {
    const errMsg = localErr instanceof Error ? localErr.message : String(localErr);
    if (!preferPublic) {
      const pub = await tryPublic();
      if (pub.ok) return pub.payload;
    }
    metrics.failed++;
    record("failed", errMsg.slice(0, 80));
    metrics.lastError = errMsg;
    throw new Error(`qwen4 inference failed: ${errMsg}`);
  }
}

async function handleOpenAiProxy(
  req: IncomingMessage,
  res: ServerResponse,
  endpointPath: "/chat/completions" | "/responses",
) {
  metrics.requestsTotal++;
  const t0 = performance.now();
  let bodyObj: Record<string, unknown>;
  try {
    const raw = await readBody(req);
    bodyObj = JSON.parse(raw) as Record<string, unknown>;
  } catch (e) {
    metrics.failed++;
    record("failed", "invalid JSON body");
    const msg = e instanceof Error ? e.message : String(e);
    console.log(JSON.stringify({ event: "parse_error", endpointPath, enc: req.headers["content-encoding"] ?? null, err: msg }));
    safeSendJson(res, 400, { error: { message: `Invalid JSON body: ${msg}`, type: "invalid_request_error" } });
    return;
  }

  const wantStream = Boolean(bodyObj.stream);
  const bodyStr = normalizeRequestBody(bodyObj, endpointPath);

  const clientAbort = new AbortController();
  let upstreamCut = false; // set before the response is destroyed because the upstream stream broke
  const onClose = () => {
    if (!res.writableEnded && !upstreamCut) clientAbort.abort();
  };
  res.on("close", onClose);

  const routeHeader = String(readHeader(req.headers, GATEWAY_REQUEST_HEADERS.routePrefer) || "").toLowerCase().trim();
  const closed = wantsClosed(req.headers);
  const authHeader = req.headers.authorization;
  const hasRealCallerAuth =
    typeof authHeader === "string" &&
    authHeader.trim().length > 0 &&
    !authHeader.includes("dummy") &&
    !authHeader.includes("murakumo-local-gateway");

  // /v1/responses is native to Splash 1.7.7 on dan-lan (64K context).
  // For /v1/chat/completions, prefer local 64K persistent tunnel by default unless caller explicitly requests public.
  const tryPublicFirst =
    !closed &&
    endpointPath === "/chat/completions" &&
    (routeHeader === "public" || (!ALLOW_CLOSED_FALLBACK) || (!PREFER_LOCAL && hasRealCallerAuth));

  const tryPublicProxy = async (): Promise<boolean> => {
    if (closed || LINE_KEY_FILE || endpointPath !== "/chat/completions") return false;
    const pubReady = routeHeader === "public" || !ALLOW_CLOSED_FALLBACK || (await isPublicQwen4Ready());
    if (!pubReady) return false;
    notePublic(`/v1${endpointPath}`, routeHeader === "public" ? "asked" : tryPublicFirst ? "preferred" : "pool_failed");
    const publicHeaders: Record<string, string> = { "content-type": "application/json" };
    if (hasRealCallerAuth && typeof authHeader === "string") {
      publicHeaders["authorization"] = authHeader;
    } else if ((process.env.MURAKUMO_API_KEY || "").trim()) {
      publicHeaders["authorization"] = `Bearer ${(process.env.MURAKUMO_API_KEY || "").trim()}`;
    }
    try {
      const up = await fetch(`${PUBLIC_BASE_URL}${endpointPath}`, {
        method: "POST",
        headers: publicHeaders,
        body: bodyStr,
        signal: AbortSignal.any([clientAbort.signal, AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)]),
      });
      if (up.ok && up.body) {
        if (res.headersSent || res.writableEnded || res.destroyed) {
          await up.body.cancel().catch(() => {});
          return true;
        }
        const node = up.headers.get("x-murakumo-node");
        res.writeHead(up.status, {
          "content-type": up.headers.get("content-type") || (wantStream ? "text/event-stream; charset=utf-8" : "application/json"),
          "cache-control": "no-store",
          ...bothHeaders(GATEWAY_RESPONSE_HEADERS.route, "murakumo.cloud"),
          ...(node ? { "x-murakumo-node": node } : {}),
        });
        await pipeline(Readable.fromWeb(up.body as unknown as import("node:stream/web").ReadableStream), res);
        const elapsedMs = Math.round(performance.now() - t0);
        metrics.completedOk++;
      record("ok");
        metrics.totalLatencyMs += elapsedMs;
        metrics.lastRoute = "murakumo.cloud";
        metrics.lastNode = node;
        return true;
      }
      await up.body?.cancel().catch(() => {});
      return false;
    } catch {
      return false;
    }
  };

  try {
    if (tryPublicFirst && (await tryPublicProxy())) return;

    if (!ALLOW_CLOSED_FALLBACK) {
      metrics.failed++;
      const message = closed ? "the closed pool is switched off in this gateway" : "murakumo.cloud upstream failed";
      record("failed", message);
      safeSendJson(res, 502, { error: { message, type: "upstream_error" } });
      return;
    }

    const { response: up, attempts } = await callDanRouterWithAdmission(endpointPath, bodyStr, clientAbort.signal);
    if (res.headersSent || res.writableEnded || res.destroyed) {
      await up.body?.cancel().catch(() => {});
      return;
    }

    const node = up.headers.get("x-murakumo-node");
    const outHeaders: Record<string, string> = {
      "content-type":
        up.headers.get("content-type") ||
        (up.ok && wantStream ? "text/event-stream; charset=utf-8" : "application/json"),
      "cache-control": "no-store",
      ...bothHeaders(GATEWAY_RESPONSE_HEADERS.route, LOCAL_ROUTE),
      ...bothHeaders(GATEWAY_RESPONSE_HEADERS.attempts, String(attempts)),
      ...(node ? { "x-murakumo-node": node } : {}),
    };
    if (up.headers.get("retry-after")) {
      outHeaders["retry-after"] = up.headers.get("retry-after")!;
    }
    res.writeHead(up.status, outHeaders);

    if (up.body) {
      const source = Readable.fromWeb(up.body as unknown as import("node:stream/web").ReadableStream);
      source.once("error", () => {
        if (!clientAbort.signal.aborted && !res.destroyed) upstreamCut = true;
      });
      await pipeline(source, res);
    } else {
      res.end();
    }

    const elapsedMs = Math.round(performance.now() - t0);
    if (up.ok) {
      metrics.completedOk++;
      record("ok");
      metrics.totalLatencyMs += elapsedMs;
      metrics.lastRoute = LOCAL_ROUTE;
      metrics.lastNode = node;
    } else {
      metrics.failed++;
      record("failed", `dan-lan HTTP ${up.status}`);
      metrics.lastError = `dan-lan HTTP ${up.status}`;
    }
    console.log(JSON.stringify({ event: "done", path: `/v1${endpointPath}`, status: up.status, node, ms: elapsedMs, attempts }));
  } catch (err) {
    if (clientAbort.signal.aborted) {
      record("client_aborted");
      console.log(JSON.stringify({ event: "client_aborted", path: `/v1${endpointPath}`, ms: Math.round(performance.now() - t0) }));
      if (!res.writableEnded && !res.destroyed) res.end();
      return;
    }
    // Failover to public murakumo.cloud if local tunnel failed for /chat/completions
    if (!tryPublicFirst && !res.headersSent && endpointPath === "/chat/completions") {
      if (await tryPublicProxy()) return;
    }
    metrics.failed++;
    const msg = upstreamCut ? "upstream cut the response" : err instanceof Error ? err.message : String(err);
    record("failed", msg.slice(0, 80));
    metrics.lastError = msg;
    console.error(JSON.stringify({ event: "failed", path: `/v1${endpointPath}`, ms: Math.round(performance.now() - t0), err: msg }));
    const status = err instanceof QueueFullError || err instanceof AdmissionTimeoutError ? 503 : 502;
    const headers: Record<string, string> = status === 503 ? { "retry-after": "5" } : {};
    safeSendJson(
      res,
      status,
      {
        error: {
          message: msg,
          type: status === 503 ? "rate_limit_error" : "upstream_error",
          code: status === 503 ? "fleet_capacity_unavailable" : "upstream_error",
        },
      },
      headers,
    );
  } finally {
    res.off("close", onClose);
  }
}

async function handleHealthMcp(args: Record<string, unknown>) {
  const out: Record<string, unknown> = {
    gateway: getGatewayHealthSnapshot(),
  };
  if (!LINE_KEY_FILE) try {
    const res = await fetch(PUBLIC_READY_URL, { signal: AbortSignal.timeout(8_000) });
    out.public_murakumo_cloud = {
      url: PUBLIC_READY_URL,
      status: res.status,
      body: await res.json().catch(async () => await res.text()),
    };
  } catch (e) {
    out.public_murakumo_cloud = { url: PUBLIC_READY_URL, error: e instanceof Error ? e.message : String(e) };
  }
  if (args.include_closed_router !== false && ALLOW_CLOSED_FALLBACK) {
    try {
      out.closed_router = await fetchDanJson("/health", AbortSignal.timeout(10_000));
    } catch (e) {
      out.closed_router = { error: e instanceof Error ? e.message : String(e) };
    }
  }
  return out;
}

function getGatewayHealthSnapshot() {
  return {
    ok: true,
    service: "murakumo-qwen4-mcp-http",
    version: "2.1.0",
    model: DEFAULT_MODEL,
    context_length: CONTEXT_WINDOW,
    public_base: PUBLIC_BASE_URL,
    prefer_local: PREFER_LOCAL,
    // The words of x-yamata-route-prefer that this gateway keeps. A program that needs `closed` looks here before it sends
    // anything. With a line to the router there is no public way at all.
    route_prefer: LINE_KEY_FILE ? ["closed"] : ["public", "closed"],
    endpoints: ["/mcp", "/v1/models", "/v1/chat/completions", "/v1/responses", "/health", "/ready"],
    legacy_names: legacyNameCounts(),
    tunnel: {
      up: tunnelUp,
      ssh_route: LINE_KEY_FILE ? "none" : sshRoute.current.name,
      port: TUNNEL_PORT,
      reconnects: metrics.tunnelReconnects,
    },
    pool: {
      max_concurrent: MAX_CONCURRENT,
      in_flight: inFlight,
      long_in_flight: longInFlight,
      max_long: MAX_LONG,
      queued: waitQueue.length,
      max_queue: MAX_QUEUE,
      admission_wait_ms: ADMISSION_WAIT_MS,
    },
    last_hour: lastHour(),
    metrics: {
      requests_total: metrics.requestsTotal,
      public_requests: metrics.publicRequests,
      completed_ok: metrics.completedOk,
      failed: metrics.failed,
      retries_503: metrics.retries503,
      avg_latency_ms: metrics.completedOk > 0 ? Math.round(metrics.totalLatencyMs / metrics.completedOk) : null,
      last_node: metrics.lastNode,
      last_route: metrics.lastRoute,
      last_error: metrics.lastError,
      uptime_s: Math.round((Date.now() - STARTED_AT_MS) / 1000),
    },
  };
}

async function handleRpc(req: JsonRpcRequest, closed: boolean): Promise<Record<string, unknown> | null> {
  if (!req || typeof req !== "object") {
    return { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request" } };
  }
  if (req.id === undefined || req.method === "notifications/initialized" || req.method?.startsWith("notifications/")) {
    return null;
  }
  try {
    if (req.method === "initialize") {
      const clientVersion =
        typeof req.params?.protocolVersion === "string" ? req.params.protocolVersion : "2025-03-26";
      return {
        jsonrpc: "2.0",
        id: req.id,
        result: {
          protocolVersion: clientVersion,
          capabilities: { tools: {} },
          serverInfo: { name: "murakumo-qwen4", version: "2.1.0" },
        },
      };
    }
    if (req.method === "ping") {
      return { jsonrpc: "2.0", id: req.id, result: {} };
    }
    if (req.method === "tools/list") {
      return { jsonrpc: "2.0", id: req.id, result: { tools: TOOLS } };
    }
    if (req.method === "tools/call") {
      const name = String(req.params?.name ?? "");
      const args = (req.params?.arguments ?? {}) as Record<string, unknown>;
      let payload: unknown;
      if (name === "murakumo_qwen4_chat") payload = await handleChatMcp(args, closed);
      else if (name === "murakumo_qwen4_health") payload = await handleHealthMcp(args);
      else throw new Error(`Unknown tool: ${name}`);
      return {
        jsonrpc: "2.0",
        id: req.id,
        result: { content: [{ type: "text", text: JSON.stringify(payload, null, 2) }] },
      };
    }
    return { jsonrpc: "2.0", id: req.id, error: { code: -32601, message: `Method not found: ${req.method}` } };
  } catch (e) {
    return {
      jsonrpc: "2.0",
      id: req.id,
      result: { isError: true, content: [{ type: "text", text: e instanceof Error ? e.message : String(e) }] },
    };
  }
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let bytes = 0;
    let settled = false;
    req.on("data", (chunk: Buffer) => {
      if (settled) return;
      bytes += chunk.length;
      if (bytes > MAX_BODY_BYTES) {
        settled = true;
        reject(new Error(`Payload too large (> ${MAX_BODY_BYTES} bytes)`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      try {
        let buf = Buffer.concat(chunks);
        const enc = String(req.headers["content-encoding"] || "").toLowerCase().trim();
        if (enc === "zstd") buf = Buffer.from(zstdDecompressSync(buf));
        else if (enc === "gzip") buf = Buffer.from(gunzipSync(buf));
        else if (enc === "br") buf = Buffer.from(brotliDecompressSync(buf));
        else if (enc === "deflate") buf = Buffer.from(inflateSync(buf));
        resolve(buf.toString("utf8"));
      } catch (e) {
        reject(e);
      }
    });
    req.on("error", (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function safeSendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  extraHeaders: Record<string, string> = {},
) {
  if (res.headersSent || res.writableEnded || res.destroyed) return;
  res.writeHead(status, {
    "content-type": "application/json",
    "cache-control": "no-store",
    ...extraHeaders,
  });
  res.end(JSON.stringify(body));
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${HOST}:${PORT}`);
    if (url.pathname !== "/health" && url.pathname !== "/ready") {
      console.log(JSON.stringify({ event: "req", method: req.method, path: url.pathname }));
    }
    if (req.method === "GET" && url.pathname === "/health") {
      safeSendJson(res, 200, getGatewayHealthSnapshot());
      return;
    }
    if (req.method === "GET" && url.pathname === "/ready") {
      const ok = tunnelUp || (await probeTunnelHealth(2_500)) || (await isPublicQwen4Ready());
      safeSendJson(res, ok ? 200 : 503, { ...getGatewayHealthSnapshot(), ok });
      return;
    }
    if (req.method === "GET" && url.pathname === "/v1/models") {
      safeSendJson(res, 200, {
        object: "list",
        data: [
          {
            id: DEFAULT_MODEL,
            object: "model",
            created: 0,
            owned_by: "murakumo",
            context_length: CONTEXT_WINDOW,
            max_model_len: CONTEXT_WINDOW,
          },
        ],
        // Codex reads `models` (ModelInfo) from this endpoint; without it Codex
        // falls back to generic metadata ("Model metadata ... not found").
        models: [
          {
            "slug": DEFAULT_MODEL,
            "display_name": "Murakumo Qwen4-35B-A3B",
            "description": "Local Murakumo pool (Mac mini fleet behind the dan-lan router, Splash + DFlash2), 64K context.",
            "default_reasoning_level": null,
            "supported_reasoning_levels": [],
            "shell_type": "shell_command",
            "visibility": "list",
            "supported_in_api": true,
            "priority": 100,
            "additional_speed_tiers": [],
            "service_tiers": [],
            "availability_nux": null,
            "upgrade": null,
            "model_messages": null,
            "include_skills_usage_instructions": false,
            "include_plugin_usage_instructions": false,
            "include_apps_usage_instructions": false,
            "default_reasoning_summary": "none",
            "support_verbosity": false,
            "default_verbosity": null,
            "apply_patch_tool_type": null,
            "web_search_tool_type": "text",
            "truncation_policy": {
              "mode": "tokens",
              "limit": 10000
            },
            "supports_image_detail_original": false,
            "context_window": CONTEXT_WINDOW,
            "max_context_window": CONTEXT_WINDOW,
            "effective_context_window_percent": 95,
            "experimental_supported_tools": [],
            "input_modalities": [
              "text"
            ],
            "supports_search_tool": false,
            "supports_parallel_tool_calls": false,
            "use_responses_lite": false,
            "supports_reasoning_effort_updates": false,
            "base_instructions": "You are Codex, a coding agent running in the user's terminal, powered by the local Murakumo Qwen4-35B-A3B model. Work with the user in their workspace: read files, run shell commands with the provided tools, and edit code to complete the task. Keep going until the request is resolved, then report concisely what you did and what you verified. Prefer small, precise changes; do not invent file contents or command output; ask only when a decision genuinely belongs to the user. Reply in the user's language."
          },
        ],
      });
      return;
    }
    if (req.method === "POST" && url.pathname === "/v1/chat/completions") {
      await handleOpenAiProxy(req, res, "/chat/completions");
      return;
    }
    if (req.method === "POST" && url.pathname.startsWith("/v1/analytics/")) {
      if (!res.headersSent && !res.writableEnded) {
        res.writeHead(204);
        res.end();
      }
      return;
    }
    if (req.method === "POST" && url.pathname === "/v1/responses") {
      await handleOpenAiProxy(req, res, "/responses");
      return;
    }
    if (url.pathname !== "/mcp") {
      safeSendJson(res, 404, { error: "not_found" });
      return;
    }
    if (req.method === "DELETE") {
      if (!res.headersSent && !res.writableEnded) {
        res.writeHead(204);
        res.end();
      }
      return;
    }
    if (req.method !== "POST") {
      if (!res.headersSent && !res.writableEnded) {
        res.writeHead(405, { allow: "POST, DELETE" });
        res.end();
      }
      return;
    }

    let parsed: unknown;
    try {
      const raw = await readBody(req);
      parsed = JSON.parse(raw);
    } catch {
      safeSendJson(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      return;
    }

    const closed = wantsClosed(req.headers);
    const sessionId = (req.headers["mcp-session-id"] as string | undefined) || randomUUID();
    const extraHeaders = { "mcp-session-id": sessionId };

    if (Array.isArray(parsed)) {
      const results = (await Promise.all(parsed.map((item) => handleRpc(item as JsonRpcRequest, closed)))).filter(
        (r): r is Record<string, unknown> => r !== null,
      );
      if (results.length === 0) {
        if (!res.headersSent && !res.writableEnded) {
          res.writeHead(202, extraHeaders);
          res.end();
        }
        return;
      }
      safeSendJson(res, 200, results, extraHeaders);
      return;
    }

    const result = await handleRpc(parsed as JsonRpcRequest, closed);
    if (result === null) {
      if (!res.headersSent && !res.writableEnded) {
        res.writeHead(202, extraHeaders);
        res.end();
      }
      return;
    }
    safeSendJson(res, 200, result, extraHeaders);
  } catch (err) {
    console.error(JSON.stringify({ event: "handler_error", err: err instanceof Error ? err.message : String(err) }));
    safeSendJson(res, 500, { error: { message: "Internal gateway error", type: "server_error" } });
  }
});

function shutdown(sig: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(healthInterval);
  if (tunnelRestartTimer) clearTimeout(tunnelRestartTimer);
  if (tunnelChild && !tunnelChild.killed) {
    try {
      tunnelChild.kill("SIGTERM");
    } catch {
      // ignore
    }
  }
  console.log(JSON.stringify({ event: "murakumo_qwen4_gateway_stopping", sig }));
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2_000).unref();
}

process.once("SIGTERM", () => shutdown("SIGTERM"));
process.once("SIGINT", () => shutdown("SIGINT"));

server.listen(PORT, HOST, () => {
  console.log(
    JSON.stringify({
      event: "murakumo_qwen4_gateway_listening",
      version: "2.1.0",
      mcp: `http://${HOST}:${PORT}/mcp`,
      openai_v1: `http://${HOST}:${PORT}/v1`,
      tunnel_port: TUNNEL_PORT,
      max_concurrent: MAX_CONCURRENT,
    }),
  );
  if (ALLOW_CLOSED_FALLBACK) {
    startTunnel();
  }
});
