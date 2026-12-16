#!/usr/bin/env -S /opt/homebrew/opt/node@24/bin/node
/**
 * murakumo-qwen4-mcp (zero-dependency Node 24 MCP stdio server)
 * Lets 21mbp Orca bots (Codex / Claude) invoke Qwen4-35B-A3B (the Mac mini M4 fleet behind the dan-lan router, Splash 1.7.7 + DFlash2)
 * via murakumo.cloud (https://api.murakumo.cloud/v1 or https://murakumo.cloud/api/v1),
 * with optional closed-router fallback via dan-lan SSH (never reading or storing secrets on 21mbp).
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import * as readline from "node:readline";
import { GATEWAY_ENV, readEnv } from "./names.mts";

const execFileAsync = promisify(execFile);

const PUBLIC_BASE_URL = (readEnv(process.env, GATEWAY_ENV.qwen4BaseUrl) || "https://api.murakumo.cloud/v1").replace(/\/+$/, "");
const PUBLIC_READY_URL = (readEnv(process.env, GATEWAY_ENV.qwen4ReadyUrl) || "https://api.murakumo.cloud/ready?model=qwen4-35b-a3b");
const DEFAULT_MODEL = readEnv(process.env, GATEWAY_ENV.qwen4Model) || "qwen4-35b-a3b";
const ALLOW_CLOSED_FALLBACK = (readEnv(process.env, GATEWAY_ENV.qwen4ClosedFallback) ?? "1") !== "0";
const DAN_SSH_HOST = readEnv(process.env, GATEWAY_ENV.danSshHost) || "dan-lan";
const DAN_CLIENT_PY = "/Users/node/Library/Application Support/MurakumoInference/router/orca-client.py";

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

const TOOLS = [
  {
    name: "murakumo_qwen4_chat",
    description:
      "Call Qwen4-35B-A3B (Splash 1.7.7 + DFlash2 on the Mac mini M4 16GB fleet behind the dan-lan router) via murakumo.cloud OpenAI-compatible Chat Completions API. Supports coding, long context (16K), reasoning_effort, and OpenAI tool calling.",
    inputSchema: {
      type: "object",
      properties: {
        messages: {
          type: "array",
          description: "OpenAI chat messages array [{role, content, ...}]",
          items: { type: "object" },
        },
        model: { type: "string", default: DEFAULT_MODEL },
        max_tokens: { type: "integer", default: 1024, minimum: 1, maximum: 8192 },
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
          description: "If true, fail rather than falling back to closed dan-lan router if public endpoint is not ready",
        },
      },
      required: ["messages"],
    },
  },
  {
    name: "murakumo_qwen4_health",
    description:
      "Check readiness and capacity of the Qwen4-35B-A3B Splash 1.7.7 + DFlash2 fleet via murakumo.cloud /ready and optionally closed router /health.",
    inputSchema: {
      type: "object",
      properties: {
        include_closed_router: { type: "boolean", default: true },
      },
    },
  },
];

async function callClosedRouter(cmd: "health" | "chat", payload?: string): Promise<unknown> {
  return await new Promise((resolve, reject) => {
    const child = execFile(
      "/usr/bin/ssh",
      [
        "-o", "BatchMode=yes",
        "-o", "ConnectTimeout=5",
        DAN_SSH_HOST,
        `python3 "${DAN_CLIENT_PY}" ${cmd}`,
      ],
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

async function handleChat(args: Record<string, unknown>) {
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
  const bodyStr = JSON.stringify(bodyObj);
  const requirePublic = Boolean(args.require_public);

  const headers: Record<string, string> = { "content-type": "application/json" };
  const apiKey = (process.env.MURAKUMO_API_KEY || "").trim();
  if (apiKey) headers["authorization"] = `Bearer ${apiKey}`;

  let publicErr: string | null = null;
  try {
    const t0 = performance.now();
    const res = await fetch(`${PUBLIC_BASE_URL}/chat/completions`, {
      method: "POST",
      headers,
      body: bodyStr,
      signal: AbortSignal.timeout(185_000),
    });
    const elapsedMs = Math.round(performance.now() - t0);
    if (res.ok) {
      const data = (await res.json()) as Record<string, unknown>;
      return {
        route: "murakumo.cloud",
        endpoint: `${PUBLIC_BASE_URL}/chat/completions`,
        status: res.status,
        node: res.headers.get("x-murakumo-node"),
        elapsed_ms: elapsedMs,
        response: data,
      };
    }
    publicErr = `HTTP ${res.status}: ${(await res.text()).slice(0, 400)}`;
  } catch (e) {
    publicErr = e instanceof Error ? e.message : String(e);
  }

  if (requirePublic || !ALLOW_CLOSED_FALLBACK) {
    throw new Error(`murakumo.cloud request failed (${publicErr})`);
  }

  const t0 = performance.now();
  const data = await callClosedRouter("chat", bodyStr);
  const elapsedMs = Math.round(performance.now() - t0);
  return {
    route: "dan-lan-closed-router-fallback",
    public_error: publicErr,
    elapsed_ms: elapsedMs,
    response: data,
  };
}

async function handleHealth(args: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  try {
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
      out.closed_router = await callClosedRouter("health");
    } catch (e) {
      out.closed_router = { error: e instanceof Error ? e.message : String(e) };
    }
  }
  return out;
}

function send(msg: Record<string, unknown>) {
  process.stdout.write(JSON.stringify(msg) + "\n");
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req: JsonRpcRequest;
  try {
    req = JSON.parse(trimmed) as JsonRpcRequest;
  } catch {
    return;
  }
  if (req.method === "notifications/initialized" || req.id === undefined) return;
  try {
    if (req.method === "initialize") {
      send({
        jsonrpc: "2.0",
        id: req.id,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "murakumo-qwen4", version: "1.0.0" },
        },
      });
      return;
    }
    if (req.method === "tools/list") {
      send({ jsonrpc: "2.0", id: req.id, result: { tools: TOOLS } });
      return;
    }
    if (req.method === "tools/call") {
      const name = String(req.params?.name ?? "");
      const args = (req.params?.arguments ?? {}) as Record<string, unknown>;
      let payload: unknown;
      if (name === "murakumo_qwen4_chat") payload = await handleChat(args);
      else if (name === "murakumo_qwen4_health") payload = await handleHealth(args);
      else throw new Error(`Unknown tool: ${name}`);
      send({
        jsonrpc: "2.0",
        id: req.id,
        result: { content: [{ type: "text", text: JSON.stringify(payload, null, 2) }] },
      });
      return;
    }
    send({ jsonrpc: "2.0", id: req.id, error: { code: -32601, message: `Method not found: ${req.method}` } });
  } catch (e) {
    send({
      jsonrpc: "2.0",
      id: req.id,
      result: { isError: true, content: [{ type: "text", text: e instanceof Error ? e.message : String(e) }] },
    });
  }
});
