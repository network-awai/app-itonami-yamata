import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { connect, createServer as createTcp, type AddressInfo, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { doorIn } from "./dan-fleet-supervisor.mts";
import { parseDoor } from "./door.mts";
import { createFleetRouter, type FleetRouter } from "./router.mts";

const here = dirname(fileURLToPath(import.meta.url));
const digest = (s: string): string => createHash("sha256").update(s).digest("hex");
const port = async (s: Server | ReturnType<typeof createTcp>): Promise<number> => {
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return (s.address() as AddressInfo).port;
};
const freePort = async (): Promise<number> => {
  const s = createTcp();
  const p = await port(s);
  await new Promise<void>((r) => s.close(() => r()));
  return p;
};
const MAIN = randomBytes(32).toString("hex");
const KEY = randomBytes(32).toString("hex");
const good = { name: "other", port: 18232, sha256: digest(KEY), offer: { user: "someone", host: "192.0.2.22", port: 18331 } };

describe("door.json", () => {
  it("takes the shape it names and nothing else", () => {
    assert.deepEqual(parseDoor(JSON.stringify(good)), good);
    const { offer: _, ...alone } = good;
    assert.deepEqual(parseDoor(JSON.stringify(alone)), alone);
    for (const bad of [
      { ...good, key: KEY }, { ...good, sha256: KEY.slice(1) }, { ...good, port: 80 }, { ...good, name: "A b" },
      { ...good, offer: { ...good.offer, host: "-oProxyCommand=x" } }, { ...good, offer: { ...good.offer, user: "a b" } }, { ...good, offer: null },
    ]) assert.throws(() => parseDoor(JSON.stringify(bad)), JSON.stringify(bad));
  });

  it("does not stop the supervisor when it is missing or broken", () => {
    const dir = mkdtempSync(join(tmpdir(), "door-"));
    try {
      assert.equal(doorIn(dir), null);
      writeFileSync(join(dir, "door.json"), "{");
      assert.equal(doorIn(dir), null);
      writeFileSync(join(dir, "door.json"), JSON.stringify(good));
      assert.equal(doorIn(dir)?.door.offer?.port, 18331);
    } finally {
      rmSync(dir, { recursive: true });
    }
  });
});

describe("the door of a running router, and a gateway that comes through it", () => {
  const dir = mkdtempSync(join(tmpdir(), "door-"));
  const file = join(dir, "door.json");
  const asked: string[] = [];
  let node: Server;
  let router: FleetRouter;
  let main = "";
  let door = "";
  let doorPort = 0;
  let hold = false;
  const open = (): void => writeFileSync(file, JSON.stringify({ name: "other", port: doorPort, sha256: digest(KEY) }));
  const get = (url: string, key: string, init: RequestInit = {}): Promise<Response> => fetch(url, { ...init, headers: { authorization: `Bearer ${key}`, "content-type": "application/json" } });
  const question = { method: "POST", body: JSON.stringify({ model: "m", messages: [{ role: "user", content: "hi" }] }) };

  before(async () => {
    node = createServer((req, res) => {
      if (req.method === "GET") return void res.writeHead(200, { "content-type": "application/json" }).end('{"ok":true,"status":"ok"}');
      let body = "";
      req.on("data", (c) => (body += c)).on("end", () => {
        asked.push(body);
        if (!hold) res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ choices: [{ message: { content: "yes" } }] }));
      });
    });
    doorPort = await freePort();
    router = createFleetRouter({
      authToken: MAIN,
      door: { port: doorPort, file },
      peers: [{ node: "n1", baseUrl: `http://127.0.0.1:${await port(node)}`, hardwareClass: "mac-mini-m4", engine: "splash", transport: "local", tier: "interactive", models: ["m", "qwen4-35b-a3b"], maxContext: 65536, enabled: true, maxConcurrent: 2 }],
    } as never);
    main = (await router.start()).url;
    door = `http://127.0.0.1:${doorPort}`;
    open();
  });
  after(async () => {
    node.closeAllConnections();
    await router.close();
    await new Promise<void>((r) => node.close(() => r()));
    rmSync(dir, { recursive: true });
  });

  it("takes its own key only at the door, and the router's token only at the router's port", async () => {
    assert.equal((await get(`${door}/v1/chat/completions`, KEY, question)).status, 200);
    assert.equal((await get(`${main}/v1/chat/completions`, MAIN, question)).status, 200);
    assert.equal((await get(`${main}/v1/chat/completions`, KEY, question)).status, 401);
    assert.equal((await get(`${main}/health`, KEY)).status, 401);
    assert.equal((await get(`${door}/v1/chat/completions`, MAIN, question)).status, 401);
    assert.equal((await fetch(`${door}/health`)).status, 401);
    // Also when somebody writes the digest of the router's own token into the file.
    writeFileSync(file, JSON.stringify({ name: "other", port: doorPort, sha256: digest(MAIN) }));
    assert.equal((await get(`${door}/health`, MAIN)).status, 401);
    open();
  });

  it("answers at the door which node is ready, and nothing else about the router", async () => {
    const r = await get(`${door}/health`, KEY);
    assert.equal(r.status, 200);
    const body = (await r.json()) as { peers: Record<string, { lanes: object }> };
    assert.deepEqual(Object.keys(body), ["peers"]);
    assert.deepEqual(Object.keys(body.peers.n1!), ["lanes"]);
    for (const path of ["/", "/metrics", "/v1/models", "/v1/embeddings", "/admin"]) assert.equal((await get(`${door}${path}`, KEY)).status, 404, path);
    assert.equal((await get(`${door}/health`, KEY, { method: "DELETE" })).status, 405);
  });

  it("is shut from the moment the file is gone, without a restart, and the router goes on", async () => {
    rmSync(file);
    assert.equal((await get(`${door}/v1/chat/completions`, KEY, question)).status, 401);
    assert.equal((await get(`${main}/v1/chat/completions`, MAIN, question)).status, 200);
    open();
    assert.equal((await get(`${door}/health`, KEY)).status, 200);
  });

  it("a router whose door port is taken starts without the door", async () => {
    const second = createFleetRouter({ authToken: MAIN, door: { port: doorPort, file }, peers: router.peers.map((p) => ({ ...p })) as never });
    const { url } = await second.start();
    assert.equal((await get(`${url}/health`, MAIN)).status, 200);
    await second.close();
  });

  it("a gateway with a key file asks over the line, says at once when it is down, and gives up one that hangs", async () => {
    // The line: what comes in is passed on to the door, held back, or refused.
    let state: "open" | "hanging" = "open";
    const sockets = new Set<Socket>();
    const line = createTcp((a) => {
      const b = connect(doorPort, "127.0.0.1");
      for (const s of [a, b]) { sockets.add(s); s.on("error", () => {}); s.on("close", () => { sockets.delete(s); a.destroy(); b.destroy(); }); }
      a.on("data", (d) => { if (state === "open") b.write(d); });
      b.on("data", (d) => { if (state === "open") a.write(d); });
    });
    const linePort = await port(line), gatePort = await freePort(), keyFile = join(dir, "key");
    writeFileSync(keyFile, `${KEY}\n`, { mode: 0o600 });
    let gateway: ChildProcess | null = null;
    let said = "";
    try {
      gateway = spawn(process.execPath, [join(here, "orca-gateway", "http-mcp.mts")], {
        // A PATH without ssh and public addresses that refuse: neither may be needed.
        env: { PATH: "/nonexistent", YAMATA_MCP_PORT: String(gatePort), YAMATA_DAN_TUNNEL_PORT: String(linePort), YAMATA_ROUTER_KEY_FILE: keyFile, YAMATA_LINE_WATCH_MS: "300", YAMATA_QWEN4_BASE_URL: "http://127.0.0.1:1/v1", YAMATA_QWEN4_READY_URL: "http://127.0.0.1:1/ready" },
        stdio: ["ignore", "pipe", "pipe"],
      });
      gateway.stderr!.on("data", (c: Buffer) => (said += c));
      await new Promise<void>((ok) => gateway!.stdout!.on("data", (c: Buffer) => { said += c; if (said.includes("gateway_listening")) ok(); }));
      const base = `http://127.0.0.1:${gatePort}`;
      const ask = (): Promise<Response> => fetch(`${base}/v1/chat/completions`, { ...question, headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(20_000) });
      const ok = await ask();
      assert.equal(ok.status, 200);
      assert.equal(ok.headers.get("x-yamata-route"), "router-line");
      assert.equal(ok.headers.get("x-murakumo-node"), "n1");
      assert.equal((await fetch(`${base}/ready`)).status, 200);
      // Whoever asks for "closed" looks here first whether the gateway keeps that word.
      assert.deepEqual(((await (await fetch(`${base}/health`)).json()) as { route_prefer: string[] }).route_prefer, ["closed"]);

      // The node is at work and the line hangs: the open question ends instead of waiting for minutes.
      hold = true;
      const n = asked.length, open = ask();
      while (asked.length === n) await new Promise((r) => setTimeout(r, 20));
      state = "hanging";
      assert.equal((await open).status, 502);
      hold = false;

      // The line is down: an answer comes at once, and the next one after it is back needs no restart.
      state = "open";
      for (const s of sockets) s.destroy();
      await new Promise<void>((r) => line.close(() => r()));
      const t = performance.now();
      assert.equal((await ask()).status, 502);
      assert.ok(performance.now() - t < 2_500, "says so soon");
      await new Promise<void>((r) => line.listen(linePort, "127.0.0.1", r));
      assert.equal((await ask()).status, 200);
      assert.ok(!said.includes(KEY), "the key is in no log line");
      assert.ok(!said.includes("ENOENT"), "nothing outside the gateway was started");
    } finally {
      gateway?.kill("SIGKILL");
      for (const s of sockets) s.destroy();
      line.close();
    }
  });
});
