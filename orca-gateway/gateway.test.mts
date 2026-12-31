import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { gatewayFiles, PLIST_TEMPLATE, renderPlist, targets } from "./install.mts";

const here = dirname(fileURLToPath(import.meta.url));
const read = (name: string): string => readFileSync(join(here, name), "utf8");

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

  const freePort = async (): Promise<number> => {
    const s = createServer();
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
    const { port } = s.address() as AddressInfo;
    await new Promise<void>((r) => s.close(() => r()));
    return port;
  };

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
    assert.deepEqual(h.route_prefer, ["public"], "without a line to the router it can go outside, so it does not name the word closed");
    assert.deepEqual(h.legacy_names, { MURAKUMO_DAN_SSH_HOST: 1, "x-murakumo-route-prefer": 1 });
  });
});
