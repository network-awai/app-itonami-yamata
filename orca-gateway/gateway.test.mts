import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { gatewayFiles, PLIST_TEMPLATE, renderPlist, targets } from "./install.mts";

const here = dirname(fileURLToPath(import.meta.url));
const read = (name: string): string => readFileSync(join(here, name), "utf8");

const freePort = async (): Promise<number> => {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const { port } = s.address() as AddressInfo;
  await new Promise<void>((r) => s.close(() => r()));
  return port;
};

const SECRET_PATTERNS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bBearer\s+[A-Za-z0-9._-]{16,}/,
  /\b(?:ghp|gho|github_pat|sk|xox[bp])_[A-Za-z0-9_]{16,}/,
  /\b(?:10|192\.168)\.\d+\.\d+\.\d+\b/,
];

describe("orca local gateway files", () => {
  it("embed no secrets, no LAN addresses, no port 8788", () => {
    for (const name of [...gatewayFiles, PLIST_TEMPLATE]) {
      const text = read(name);
      for (const p of SECRET_PATTERNS) assert.doesNotMatch(text, p, name);
      assert.doesNotMatch(text, /\b8788\b/, name);
    }
  });

  it("plist template has no user path and renders to the deployed layout", () => {
    const t = read(PLIST_TEMPLATE);
    assert.doesNotMatch(t, /\/Users\/[a-z]/);
    const p = renderPlist(t, "/Users/example");
    assert.match(p, /<string>\/Users\/example\/\.orca\/tools\/murakumo-qwen4-mcp\/http-mcp\.mts<\/string>/);
    assert.match(p, /<string>127\.0\.0\.1<\/string>/);
    assert.match(p, /<string>18236<\/string>/);
    assert.throws(() => renderPlist(t, "/Users/x; rm -rf"));
    assert.equal(targets("/Users/example").length, gatewayFiles.length + 1);
  });
});

describe("orca local gateway process (stub upstream, no egress)", () => {
  let upstream: Server;
  let gateway: ChildProcess;
  let base = "";

  before(async () => {
    upstream = createServer((req, res) => {
      if (req.url?.startsWith("/ready")) {
        res.writeHead(200, { "content-type": "application/json" }).end('{"ok":true}');
        return;
      }
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            id: "stub",
            object: "chat.completion",
            model: "qwen4-35b-a3b",
            choices: [{ index: 0, message: { role: "assistant", content: "stub-ok" }, finish_reason: "stop" }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          }),
        );
      });
    });
    await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", r));
    const up = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
    const port = await freePort();
    base = `http://127.0.0.1:${port}`;
    gateway = spawn(process.execPath, [join(here, "http-mcp.mts")], {
      env: {
        PATH: process.env.PATH ?? "",
        YAMATA_MCP_HOST: "127.0.0.1",
        YAMATA_MCP_PORT: String(port),
        // Dual-name window: the yamata name wins over the old one ...
        MURAKUMO_MCP_PORT: "1",
        YAMATA_QWEN4_BASE_URL: `${up}/v1`,
        YAMATA_QWEN4_READY_URL: `${up}/ready`,
        YAMATA_QWEN4_CLOSED_FALLBACK: "0",
        YAMATA_QWEN4_PREFER_LOCAL: "0",
        // ... and an old name alone still works, and is counted.
        MURAKUMO_DAN_SSH_HOST: "invalid.invalid",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    await new Promise<void>((resolveListen, reject) => {
      const t = setTimeout(() => reject(new Error("gateway did not listen")), 10_000);
      gateway.stdout?.on("data", (c: Buffer) => {
        if (c.toString().includes("murakumo_qwen4_gateway_listening")) {
          clearTimeout(t);
          resolveListen();
        }
      });
      gateway.once("exit", (code) => reject(new Error(`gateway exited ${code}`)));
    });
  });

  after(async () => {
    gateway?.kill("SIGTERM");
    await new Promise<void>((r) => upstream.close(() => r()));
  });

  it("serves /health and /v1/models", async () => {
    const h = (await (await fetch(`${base}/health`)).json()) as { ok: boolean; service: string };
    assert.equal(h.ok, true);
    assert.equal(h.service, "murakumo-qwen4-mcp-http");
    const m = (await (await fetch(`${base}/v1/models`)).json()) as { data: { id: string }[] };
    assert.equal(m.data[0].id, "qwen4-35b-a3b");
  });

  it("lists the MCP tools", async () => {
    const r = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    const j = (await r.json()) as { result: { tools: { name: string }[] } };
    const names = j.result.tools.map((t) => t.name).sort();
    assert.deepEqual(names, ["murakumo_qwen4_chat", "murakumo_qwen4_health"]);
  });

  it("proxies /v1/chat/completions to the public base", async () => {
    const r = await fetch(`${base}/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "qwen4-35b-a3b", messages: [{ role: "user", content: "hi" }], max_tokens: 4 }),
    });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("x-yamata-route"), "murakumo.cloud");
    assert.equal(r.headers.get("x-murakumo-route"), "murakumo.cloud");
    const j = (await r.json()) as { choices: { message: { content: string } }[] };
    assert.equal(j.choices[0].message.content, "stub-ok");
  });

  it("accepts both route-prefer names and counts the old ones in /health", async () => {
    for (const header of ["x-yamata-route-prefer", "x-murakumo-route-prefer"]) {
      const r = await fetch(`${base}/v1/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", [header]: "public" },
        body: JSON.stringify({ model: "qwen4-35b-a3b", messages: [{ role: "user", content: "hi" }], max_tokens: 4 }),
      });
      assert.equal(r.status, 200, header);
      assert.equal(r.headers.get("x-yamata-route"), "murakumo.cloud", header);
      await r.body?.cancel();
    }
    const h = (await (await fetch(`${base}/health`)).json()) as { legacy_names: Record<string, number>; route_prefer: string[] };
    assert.deepEqual(h.route_prefer, ["public", "closed"]);
    assert.deepEqual(h.legacy_names, { MURAKUMO_DAN_SSH_HOST: 1, "x-murakumo-route-prefer": 1 });
  });
});

/**
 * `closed` (AWAI-5053): the pool and the public address are stand-ins that count what arrives, and `ssh` is a stand-in
 * that hands out a made-up token and holds the forward (the gateway runs from a copy whose only change is that path). The question must never reach the public address.
 */
describe("a request that says closed", () => {
  const dir = mkdtempSync(join(tmpdir(), "relay-closed-")), gateways: ChildProcess[] = [], servers: Server[] = [];
  const BROKEN = 0; // the pool breaks the connection; this is what sends a request outside when it does not say closed
  let pool = 0, outside = 0, poolStatus = 200, poolPort = 0, publicPort = 0;
  const answer = JSON.stringify({ choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }] });
  const standIn = async (count: () => void, status: () => number): Promise<number> => {
    const s = createServer((q, r) => { if (q.method === "POST") count(); q.resume(); if (q.method === "POST" && status() === BROKEN) { q.socket.destroy(); return; } r.writeHead(q.method === "POST" ? status() : 200, { "content-type": "application/json" }); r.end(answer); });
    servers.push(s); await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
    return (s.address() as AddressInfo).port;
  };
  const start = async (more: Record<string, string>): Promise<{ base: string; log: () => string }> => {
    const port = await freePort(); let log = "";
    const g = spawn(process.execPath, [join(dir, "http-mcp.mts")], {
      env: {
        PATH: process.env.PATH ?? "", HOME: dir, YAMATA_MCP_HOST: "127.0.0.1", YAMATA_MCP_PORT: String(port), YAMATA_DAN_TUNNEL_PORT: String(poolPort), YAMATA_ADMISSION_WAIT_MS: "2000",
        YAMATA_QWEN4_BASE_URL: `http://127.0.0.1:${publicPort}/v1`, YAMATA_QWEN4_READY_URL: `http://127.0.0.1:${publicPort}/ready`, ...more,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    gateways.push(g); g.stdout?.on("data", (c: Buffer) => (log += c.toString()));
    for (let i = 0; i < 100 && !log.includes("gateway_listening"); i++) await new Promise((ok) => setTimeout(ok, 100));
    return { base: `http://127.0.0.1:${port}`, log: () => log };
  };
  const seen = async (send: () => Promise<Response>): Promise<{ status: number; text: string; pool: number; outside: number }> => {
    const from = [pool, outside], r = await send(), text = await r.text();
    return { status: r.status, text, pool: pool - from[0]!, outside: outside - from[1]! };
  };
  const messages = [{ role: "user", content: "made up" }];
  const chat = (base: string, headers: Record<string, string>) => seen(() => fetch(`${base}/v1/chat/completions`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ model: "qwen4-35b-a3b", messages }) }));
  const tool = (base: string, headers: Record<string, string>, args = {}) => seen(() => fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "murakumo_qwen4_chat", arguments: { messages, ...args } } }) }));
  const closed = { "x-yamata-route-prefer": "closed" };

  before(async () => {
    writeFileSync(join(dir, "ssh"), `#!${process.execPath}\nif (process.argv.includes("-N")) setInterval(() => {}, 1000); else console.log("x".repeat(40));\n`, { mode: 0o755 });
    for (const name of ["http-mcp.mts", "names.mts", "ssh-route.mts"]) writeFileSync(join(dir, name), read(name).replaceAll('"/usr/bin/ssh"', JSON.stringify(join(dir, "ssh"))));
    poolPort = await standIn(() => pool++, () => poolStatus); publicPort = await standIn(() => outside++, () => 200);
  });
  after(() => { for (const g of gateways) g.kill("SIGTERM"); for (const s of servers) { s.close(); s.closeAllConnections(); } rmSync(dir, { recursive: true, force: true }); });

  it("is answered by the pool, or gets the error of the pool, and never goes outside", async () => {
    const g = await start({});
    poolStatus = 200; assert.deepEqual([(await chat(g.base, closed)), (await tool(g.base, closed))].map((r) => [r.status, r.pool, r.outside]), [[200, 1, 0], [200, 1, 0]]);
    poolStatus = BROKEN;
    const names = [closed, { "x-murakumo-route-prefer": "Closed" }, { "x-yamata-route-prefer": "closed, closed" }, { "x-yamata-route-prefer": "public", "x-murakumo-route-prefer": "closed" }], from = outside;
    const [chats, tools] = await Promise.all([Promise.all(names.map((h) => chat(g.base, h))), Promise.all([{}, { require_public: true }].map((args) => tool(g.base, closed, args)))]);
    assert.equal(outside - from, 0, "nothing went outside"); assert.ok(chats.every((r) => r.status >= 500), chats.map((r) => r.status).join());
    for (const r of tools) assert.match(r.text, /"isError":true/);
    assert.ok(!g.log().includes("public_request"));
    const without = await chat(g.base, {}), toolWithout = await tool(g.base, {}), line = g.log().split("\n").filter((l) => l.includes("public_request")).map((l) => JSON.parse(l) as Record<string, string>);
    assert.deepEqual([without.status, without.outside, toolWithout.status, toolWithout.outside], [200, 1, 200, 1], "without the word a request goes outside when the pool fails, as before");
    assert.deepEqual(line.map(({ at: _, ...l }) => l), ["/v1/chat/completions", "/mcp"].map((path) => ({ event: "public_request", path, why: "pool_failed" })));
    assert.ok(!g.log().includes("made up"), "the log names no content");
  });

  it("is refused where the gateway asks only the public address, or asks it first", async () => {
    poolStatus = 200;
    const only = await start({ YAMATA_QWEN4_CLOSED_FALLBACK: "0" }), first = await start({ YAMATA_QWEN4_PREFER_LOCAL: "0" });
    const [a, b] = [await chat(only.base, closed), await tool(only.base, closed)];
    assert.deepEqual([a.status, a.outside, b.outside], [502, 0, 0]); assert.match(b.text, /may not leave the closed network/);
    for (const r of [await chat(first.base, { ...closed, authorization: "Bearer made-up" }), await tool(first.base, closed)]) assert.deepEqual([r.status, r.pool, r.outside], [200, 1, 0]);
  });
});
