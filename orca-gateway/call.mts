#!/usr/bin/env -S /opt/homebrew/opt/node@24/bin/node
/**
 * murakumo-qwen4 CLI client v2.0 (zero-dependency Node 24 .mts)
 * Invokes Qwen4-35B-A3B (Splash 1.7.7 + DFlash2 on the Mac mini M4 16GB fleet behind the dan-lan router, 64K context)
 * via the shared local FIFO-queued gateway (127.0.0.1:18236), with automatic failover to
 * murakumo.cloud (https://api.murakumo.cloud/v1) or direct dan-lan closed router.
 * Never stores or prints credentials on 21mbp.
 */
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import net from "node:net";
import { GATEWAY_ENV, GATEWAY_REQUEST_HEADERS, GATEWAY_RESPONSE_HEADERS, readEnv, readResponseHeader } from "./names.mts";

// Overseas / high-RTT networks where IPv6 fails with EHOSTUNREACH can exceed Node's
// 250ms Happy Eyeballs default before IPv4 TLS connects to Cloudflare.
net.setDefaultAutoSelectFamilyAttemptTimeout(5_000);

const LOCAL_GATEWAY_URL = (readEnv(process.env, GATEWAY_ENV.mcpHttpBase) || "http://127.0.0.1:18236").replace(/\/+$/, "");
const PUBLIC_BASE_URL = (readEnv(process.env, GATEWAY_ENV.qwen4BaseUrl) || "https://api.murakumo.cloud/v1").replace(/\/+$/, "");
const PUBLIC_READY_URL =
  readEnv(process.env, GATEWAY_ENV.qwen4ReadyUrl) || "https://api.murakumo.cloud/ready?model=qwen4-35b-a3b";
const DEFAULT_MODEL = readEnv(process.env, GATEWAY_ENV.qwen4Model) || "qwen4-35b-a3b";
const DAN_SSH_HOST = readEnv(process.env, GATEWAY_ENV.danSshHost) || "dan-lan";
const DAN_CLIENT_PY = "/Users/node/Library/Application Support/MurakumoInference/router/orca-client.py";

function callClosedRouterDirect(cmd: "health" | "chat", payload?: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      "/usr/bin/ssh",
      ["-o", "BatchMode=yes", "-o", "ConnectTimeout=5", DAN_SSH_HOST, `python3 "${DAN_CLIENT_PY}" ${cmd}`],
      { timeout: 190_000, maxBuffer: 8 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error(`closed-router(${cmd}) failed: ${stderr || stdout || err.message}`));
          return;
        }
        try {
          resolve(JSON.parse(stdout));
        } catch {
          resolve({ raw: stdout.trim() });
        }
      },
    );
    if (payload && child.stdin) {
      child.stdin.write(payload);
      child.stdin.end();
    } else if (child.stdin) {
      child.stdin.end();
    }
  });
}

function readStdinAll(): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    process.stdin.on("data", (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    process.stdin.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    process.stdin.on("error", reject);
  });
}

function parseFlags(argv: string[]) {
  const flags: Record<string, string | boolean> = {};
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq !== -1) {
        flags[a.slice(2, eq)] = a.slice(eq + 1);
      } else if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) {
        flags[a.slice(2)] = argv[++i];
      } else {
        flags[a.slice(2)] = true;
      }
    } else {
      positional.push(a);
    }
  }
  return { flags, positional };
}

function printChatResult(
  data: Record<string, unknown>,
  rawOut: boolean,
  meta: { route: string; endpoint?: string; node?: string | null; elapsed_ms: number; fallback_reason?: string | null },
) {
  if (rawOut) {
    console.log(JSON.stringify(data, null, 2));
    return;
  }
  const choices = Array.isArray(data.choices) ? (data.choices as Array<Record<string, unknown>>) : [];
  const msg = (choices[0]?.message ?? {}) as Record<string, unknown>;
  console.log(
    JSON.stringify(
      {
        ...meta,
        usage: data.usage ?? null,
        content: msg.content ?? null,
        tool_calls: msg.tool_calls ?? null,
      },
      null,
      2,
    ),
  );
}

async function main() {
  const [subcmd, ...rest] = process.argv.slice(2);
  if (!subcmd || subcmd === "--help" || subcmd === "-h") {
    console.log(
      [
        "Usage:",
        "  call.mts health [--closed-only | --public-only]",
        "  call.mts chat --prompt '<text>' [--system '<sys>'] [--max-tokens 1024] [--temperature 0] [--reasoning none|low|medium|high] [--tools-file <path>] [--require-public] [--closed-only] [--raw]",
        "  echo '{\"model\":\"qwen4-35b-a3b\",\"messages\":[...]}' | call.mts chat --stdin [--require-public] [--closed-only] [--raw]",
      ].join("\n"),
    );
    return;
  }

  const { flags } = parseFlags(rest);

  if (subcmd === "health") {
    const out: Record<string, unknown> = {};
    if (!flags["public-only"]) {
      try {
        const r = await fetch(`${LOCAL_GATEWAY_URL}/health`, { signal: AbortSignal.timeout(4_000) });
        if (r.ok) out.local_gateway = await r.json();
      } catch (e) {
        out.local_gateway = { error: e instanceof Error ? e.message : String(e) };
      }
    }
    if (!flags["closed-only"]) {
      try {
        const res = await fetch(PUBLIC_READY_URL, { signal: AbortSignal.timeout(15_000) });
        out.public_murakumo_cloud = {
          url: PUBLIC_READY_URL,
          status: res.status,
          body: await res.json().catch(async () => await res.text()),
        };
      } catch (e) {
        out.public_murakumo_cloud = { url: PUBLIC_READY_URL, error: e instanceof Error ? e.message : String(e) };
      }
    }
    if (!flags["public-only"]) {
      try {
        const rpcRes = await fetch(`${LOCAL_GATEWAY_URL}/mcp`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name: "murakumo_qwen4_health", arguments: { include_closed_router: true } },
          }),
          signal: AbortSignal.timeout(12_000),
        });
        if (rpcRes.ok) {
          const rpc = (await rpcRes.json()) as { result?: { content?: Array<{ text?: string }> } };
          const parsed = JSON.parse(rpc.result?.content?.[0]?.text ?? "{}") as { closed_router?: unknown };
          out.closed_router = parsed.closed_router;
        } else {
          out.closed_router = await callClosedRouterDirect("health");
        }
      } catch {
        try {
          out.closed_router = await callClosedRouterDirect("health");
        } catch (e) {
          out.closed_router = { error: e instanceof Error ? e.message : String(e) };
        }
      }
    }
    console.log(JSON.stringify(out, null, 2));
    return;
  }

  if (subcmd === "chat") {
    let bodyObj: Record<string, unknown>;
    if (flags["stdin"]) {
      const raw = await readStdinAll();
      bodyObj = JSON.parse(raw) as Record<string, unknown>;
      if (!bodyObj.model) bodyObj.model = DEFAULT_MODEL;
    } else {
      const prompt = typeof flags["prompt"] === "string" ? flags["prompt"] : "";
      if (!prompt) {
        console.error("Error: provide --prompt '<text>' or --stdin");
        process.exit(2);
      }
      const messages: Array<{ role: string; content: string }> = [];
      if (typeof flags["system"] === "string" && flags["system"]) {
        messages.push({ role: "system", content: flags["system"] });
      }
      messages.push({ role: "user", content: prompt });
      bodyObj = {
        model: typeof flags["model"] === "string" ? flags["model"] : DEFAULT_MODEL,
        messages,
        max_tokens: flags["max-tokens"] ? Number(flags["max-tokens"]) : 1024,
        temperature: flags["temperature"] !== undefined ? Number(flags["temperature"]) : 0.0,
        reasoning_effort: typeof flags["reasoning"] === "string" ? flags["reasoning"] : "none",
        stream: false,
      };
      if (typeof flags["tools-file"] === "string") {
        bodyObj.tools = JSON.parse(readFileSync(flags["tools-file"], "utf8"));
      }
    }

    const bodyStr = JSON.stringify(bodyObj);
    const requirePublic = Boolean(flags["require-public"]);
    const closedOnly = Boolean(flags["closed-only"]);
    const rawOut = Boolean(flags["raw"]);

    if (requirePublic) {
      const headers: Record<string, string> = { "content-type": "application/json" };
      const apiKey = (process.env.MURAKUMO_API_KEY || "").trim();
      if (apiKey) headers["authorization"] = `Bearer ${apiKey}`;
      const t0 = performance.now();
      const res = await fetch(`${PUBLIC_BASE_URL}/chat/completions`, {
        method: "POST",
        headers,
        body: bodyStr,
        signal: AbortSignal.timeout(185_000),
      });
      const elapsedMs = Math.round(performance.now() - t0);
      if (!res.ok) {
        console.error(`murakumo.cloud request failed: HTTP ${res.status}: ${(await res.text()).slice(0, 400)}`);
        process.exit(1);
      }
      const data = (await res.json()) as Record<string, unknown>;
      printChatResult(data, rawOut, {
        route: "murakumo.cloud",
        endpoint: `${PUBLIC_BASE_URL}/chat/completions`,
        node: res.headers.get("x-murakumo-node"),
        elapsed_ms: elapsedMs,
      });
      return;
    }

    // Primary: shared local FIFO-queued gateway (persistent dan-lan tunnel + retry on 503)
    let localErr: string | null = null;
    try {
      const t0 = performance.now();
      const res = await fetch(`${LOCAL_GATEWAY_URL}/v1/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(closedOnly ? { [GATEWAY_REQUEST_HEADERS.routePrefer[0]]: "local" } : {}),
        },
        body: bodyStr,
        signal: AbortSignal.timeout(360_000),
      });
      const elapsedMs = Math.round(performance.now() - t0);
      if (res.ok) {
        const data = (await res.json()) as Record<string, unknown>;
        printChatResult(data, rawOut, {
          route: readResponseHeader(res.headers, GATEWAY_RESPONSE_HEADERS.route) || "local-gateway",
          endpoint: `${LOCAL_GATEWAY_URL}/v1/chat/completions`,
          node: res.headers.get("x-murakumo-node"),
          elapsed_ms: elapsedMs,
        });
        return;
      }
      localErr = `local gateway HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`;
    } catch (e) {
      localErr = e instanceof Error ? e.message : String(e);
    }

    // Fallback: direct dan-lan closed router if local gateway is down
    const t0 = performance.now();
    const data = (await callClosedRouterDirect("chat", bodyStr)) as Record<string, unknown>;
    const elapsedMs = Math.round(performance.now() - t0);
    printChatResult(data, rawOut, {
      route: "dan-lan-direct-fallback",
      elapsed_ms: elapsedMs,
      fallback_reason: localErr,
    });
    return;
  }

  console.error(`Unknown subcommand: ${subcmd}`);
  process.exit(2);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
