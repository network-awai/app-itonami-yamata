#!/usr/bin/env -S /opt/homebrew/opt/node@24/bin/node
/**
 * End-to-end stability & concurrency verification suite for the Murakumo Qwen4-35B-A3B
 * Orca Itonami Bots inference stack (127.0.0.1:18236 + dan-lan router + its qwen4 fleet).
 *
 * Read-only on the fleet: it sends inference requests but never restarts anything.
 * The expected nodes come from the router's fleet config (YAMATA_VERIFY_FLEET_CONFIG,
 * host-local) or the router's /health; see fleet-expect.mts for the minimum-ready rule.
 */
import assert from "node:assert/strict";
import { describeReadiness, evaluateFromEnv, type RouterHealthPeers } from "./fleet-expect.mts";
import { GATEWAY_ENV, readEnv } from "./names.mts";

const BASE = (readEnv(process.env, GATEWAY_ENV.mcpHttpBase) || "http://127.0.0.1:18236").replace(/\/+$/, "");

async function main() {
  const tStart = performance.now();

  // 1. Gateway /health & /ready & /v1/models
  const readyRes = await fetch(`${BASE}/ready`, { signal: AbortSignal.timeout(10_000) });
  assert.equal(readyRes.status, 200, "/ready must return 200");
  const readyJson = (await readyRes.json()) as {
    ok: boolean;
    version: string;
    context_length: number;
    tunnel: { up: boolean };
    pool: { max_concurrent: number; in_flight: number; queued: number };
  };
  assert.equal(readyJson.ok, true);
  assert.equal(readyJson.tunnel.up, true, "persistent dan-lan tunnel must be up");
  assert.equal(readyJson.context_length, 65536, "local gateway context must be 64K");

  const modelsRes = await fetch(`${BASE}/v1/models`, { signal: AbortSignal.timeout(5_000) });
  assert.equal(modelsRes.status, 200);
  const modelsJson = (await modelsRes.json()) as { data: Array<{ id: string; max_model_len: number }> };
  const q4 = modelsJson.data.find((m) => m.id === "qwen4-35b-a3b");
  assert.ok(q4, "qwen4-35b-a3b must appear in /v1/models");
  assert.equal(q4.max_model_len, 65536);

  // 2. Codex analytics endpoint returns 204 (no noisy 404s)
  const analyticsRes = await fetch(`${BASE}/v1/analytics/codex/turn-costs`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
    signal: AbortSignal.timeout(5_000),
  });
  assert.equal(analyticsRes.status, 204);

  // 3. murakumo_qwen4_health: enough of the router's expected qwen4 nodes are ready
  const healthRpc = await fetch(`${BASE}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "murakumo_qwen4_health", arguments: { include_closed_router: true } },
    }),
    signal: AbortSignal.timeout(15_000),
  });
  assert.equal(healthRpc.status, 200);
  const healthRpcJson = (await healthRpc.json()) as { result: { content: Array<{ text: string }> } };
  const healthPayload = JSON.parse(healthRpcJson.result.content[0].text) as {
    closed_router: RouterHealthPeers & { error?: string };
    public_murakumo_cloud?: { status?: number };
  };
  assert.ok(healthPayload.closed_router?.peers, `closed router /health must list peers (${healthPayload.closed_router?.error ?? "no peers"})`);
  const fleet = evaluateFromEnv(process.env, healthPayload.closed_router, "qwen4-35b-a3b");
  assert.ok(fleet.ok, describeReadiness(fleet));

  // 4. 6-way concurrent burst across chat JSON, chat SSE tools, responses SSE, MCP
  const burst = await Promise.all([
    fetch(`${BASE}/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: "qwen4-35b-a3b",
        max_tokens: 24,
        temperature: 0,
        messages: [{ role: "user", content: "Reply with exactly: VERIFY_CHAT_1" }],
      }),
    }).then(async (r) => ({ kind: "chat_1", status: r.status, node: r.headers.get("x-murakumo-node"), body: await r.json() })),
    fetch(`${BASE}/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: "murakumo/qwen4-35b-a3b",
        stream: true,
        max_tokens: 64,
        temperature: 0,
        tools: [
          {
            type: "function",
            function: {
              name: "check_bot",
              description: "Check bot",
              parameters: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
            },
          },
        ],
        tool_choice: { type: "function", function: { name: "check_bot" } },
        messages: [{ role: "user", content: "Check itonami-bots" }],
      }),
    }).then(async (r) => ({ kind: "chat_sse_tool", status: r.status, node: r.headers.get("x-murakumo-node"), text: await r.text() })),
    fetch(`${BASE}/v1/responses`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: "qwen4-35b-a3b",
        stream: true,
        max_output_tokens: 64,
        temperature: 0,
        tools: [{ type: "web_search" }],
        input: [{ role: "user", content: [{ type: "input_text", text: "Reply with exactly: VERIFY_RESP_1" }] }],
      }),
    }).then(async (r) => ({ kind: "responses_sse_1", status: r.status, node: r.headers.get("x-murakumo-node"), text: await r.text() })),
    fetch(`${BASE}/v1/responses`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: "qwen4-35b-a3b",
        stream: false,
        max_output_tokens: 24,
        input: [{ role: "user", content: [{ type: "input_text", text: "Reply with exactly: VERIFY_RESP_2" }] }],
      }),
    }).then(async (r) => ({ kind: "responses_json_2", status: r.status, node: r.headers.get("x-murakumo-node"), body: await r.json() })),
    fetch(`${BASE}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "murakumo_qwen4_chat",
          arguments: { messages: [{ role: "user", content: "Reply with exactly: VERIFY_MCP_1" }], max_tokens: 24 },
        },
      }),
    }).then(async (r) => {
      const j = (await r.json()) as { result: { isError?: boolean; content: Array<{ text: string }> } };
      const inner = JSON.parse(j.result.content[0].text) as { node?: string };
      return { kind: "mcp_1", status: r.status, isError: Boolean(j.result.isError), node: inner.node ?? null };
    }),
    fetch(`${BASE}/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: "qwen4-35b-a3b",
        max_tokens: 24,
        temperature: 0,
        messages: [{ role: "user", content: "Reply with exactly: VERIFY_CHAT_2" }],
      }),
    }).then(async (r) => ({ kind: "chat_2", status: r.status, node: r.headers.get("x-murakumo-node"), body: await r.json() })),
  ]);

  for (const item of burst) {
    assert.equal(item.status, 200, `${item.kind} must return HTTP 200`);
    if ("isError" in item) assert.equal(item.isError, false, "MCP call must not return isError");
    if ("text" in item && item.kind === "chat_sse_tool") {
      assert.ok(item.text.includes("check_bot"), "SSE tool call must include check_bot");
      assert.ok(item.text.includes("[DONE]"), "SSE stream must end with [DONE]");
    }
    if ("text" in item && item.kind === "responses_sse_1") {
      assert.ok(item.text.includes("response.completed"), "Responses SSE must complete");
    }
  }

  // 5. Prefix-cache affinity stickiness check: two sequential calls with same prompt_cache_key land on the SAME node
  const stickyKey = `verify-affinity-${Date.now()}`;
  const stickyNodes: Array<string | null> = [];
  for (let i = 0; i < 2; i++) {
    const r = await fetch(`${BASE}/v1/responses`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: "qwen4-35b-a3b",
        stream: false,
        prompt_cache_key: stickyKey,
        max_output_tokens: 16,
        input: [{ role: "user", content: [{ type: "input_text", text: `Sticky turn ${i + 1}: reply OK` }] }],
      }),
    });
    assert.equal(r.status, 200);
    await r.json();
    stickyNodes.push(r.headers.get("x-murakumo-node"));
  }
  assert.equal(stickyNodes[0], stickyNodes[1], `prefix affinity must keep same session on same node (${stickyNodes.join(" -> ")})`);

  const finalHealth = (await (await fetch(`${BASE}/health`)).json()) as {
    pool: { in_flight: number; queued: number };
    tunnel: { up: boolean };
    metrics: { completed_ok: number; failed: number };
  };
  assert.equal(finalHealth.pool.in_flight, 0, "no leaked in_flight slots");
  assert.equal(finalHealth.pool.queued, 0, "no stuck queued waiters");
  assert.equal(finalHealth.tunnel.up, true, "tunnel remains up");

  console.log(
    JSON.stringify(
      {
        ok: true,
        elapsed_ms: Math.round(performance.now() - tStart),
        fleet: { ...fleet, summary: describeReadiness(fleet) },
        public_ready_status: healthPayload.public_murakumo_cloud?.status ?? null,
        burst_nodes: burst.map((b) => `${b.kind}:${b.node}`),
        sticky_nodes: stickyNodes,
        gateway_metrics: finalHealth.metrics,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error("STABILITY VERIFY FAILED:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
