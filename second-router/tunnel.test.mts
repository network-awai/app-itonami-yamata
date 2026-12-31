/** The tunnel of the second router against a made-up launchd: "running" is a small server on the port that cloudflared would have. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { onTunnel, type TunnelPlace } from "./on-tunnel.mts";
import { TUNNEL } from "./tunnel.mts";

async function levi(o: { token?: false; router?: false; reaches?: false; stays?: true; mute?: true; version?: string } = {}) {
  const home = mkdtempSync(join(tmpdir(), "second-tunnel-")), dir = join(home, "Router Folder"), f = (n: string): string => join(home, n); mkdirSync(dir);
  if (o.token !== false) writeFileSync(join(dir, "cloudflare-tunnel-token"), "made-up-tunnel-token"); if (o.router !== false) writeFileSync(f("the.router"), "");
  mkdirSync(f("pack")); writeFileSync(f("pack/cloudflared"), `#!/bin/sh\necho "cloudflared version ${o.version ?? "1.2.3"} (built today)"\n`); chmodSync(f("pack/cloudflared"), 0o755); const packed = execFileSync("tar", ["-czf", "-", "-C", f("pack"), "cloudflared"]);
  const files = createServer((_, s) => { s.end(packed); }), ready = createServer((_, s) => { const n = existsSync(f("the.tunnel")) && o.reaches !== false ? 4 : 0; s.statusCode = n ? 200 : 503; s.end(JSON.stringify({ readyConnections: n })); });
  const port = async (s: typeof files): Promise<number> => { await new Promise<void>((r) => s.listen(0, "127.0.0.1", r)); return (s.address() as AddressInfo).port; };
  writeFileSync(f("launchctl"), `#!/bin/sh\nl=\${2##*/}\ncase "$1" in print) ${o.mute ? 'test "$l" != the.tunnel && ' : ""}test -f '${home}'/$l;; bootstrap) test -f "$3" && touch '${home}/the.tunnel';; bootout) ${o.stays ? "exit 5" : `rm -f '${home}'/$l`};; esac\n`); chmodSync(f("launchctl"), 0o755);
  const place: TunnelPlace = { dir: "~/Router Folder", label: "the.tunnel", router: "the.router", port: await port(ready), url: `http://127.0.0.1:${await port(files)}/`, sha256: createHash("sha256").update(packed).digest("hex"), version: "1.2.3", readyMs: 1_500, home, launchctl: f("launchctl") };
  return { place, dir, plist: f("Library/LaunchAgents/the.tunnel.plist"), runs: () => existsSync(f("the.tunnel")), left: () => readdirSync(dir), done: () => { for (const s of [files, ready]) { s.close(); s.closeAllConnections(); } rmSync(home, { recursive: true, force: true }); } };
}

test("start waits for a connection, a second start is refused, stop leaves only the token", async () => {
  const l = await levi();
  try {
    assert.deepEqual(await onTunnel("look", l.place), { token: true, router: true, loaded: false, files: [], connections: 0 }); assert.deepEqual(l.left(), ["cloudflare-tunnel-token"]);
    const on = await onTunnel("start", l.place); assert.deepEqual(on, { token: true, router: true, loaded: true, files: ["cloudflared", "the.tunnel.plist"], connections: 4 });
    const plist = readFileSync(l.plist, "utf8"); assert.match(plist, /<string>--protocol<\/string><string>quic<\/string>/); assert.match(plist, /<string>--token-file<\/string>/); assert.doesNotMatch(plist, /made-up-tunnel-token/);
    await assert.rejects(onTunnel("start", l.place), /there already/); assert.ok(l.runs());
    assert.equal((await onTunnel("stop", l.place)).loaded, false); assert.deepEqual(l.left(), ["cloudflare-tunnel-token"]); assert.ok(!existsSync(l.plist)); await onTunnel("stop", l.place);
  } finally { l.done(); }
});

test("a start that does not work is taken back, and one that must not begin does not", async () => {
  for (const [o, change, why] of [[{ reaches: false }, {}, /does not reach Cloudflare/], [{}, { sha256: "0".repeat(64) }, /not the one that was named/], [{ version: "9" }, {}, /another version/], [{ token: false }, {}, /has no token/], [{ router: false }, {}, /router does not run/]] as const) {
    const l = await levi(o); try { const before = l.left(); await assert.rejects(onTunnel("start", { ...l.place, ...change }), why); assert.ok(!l.runs()); assert.deepEqual(l.left(), before); assert.ok(!existsSync(l.plist)); } finally { l.done(); }
  }
});

test("a tunnel that does not stop says NOT-BACK", async () => { const l = await levi({ reaches: false, stays: true }); try { await assert.rejects(onTunnel("start", l.place), /^Error: NOT-BACK/); } finally { l.done(); } });

test("a launchd that gives no answer does not make stop believe that the tunnel is gone", async () => { const l = await levi({ mute: true, stays: true }); try { writeFileSync(join(l.dir, "../the.tunnel"), ""); writeFileSync(join(l.dir, "cloudflared"), ""); await assert.rejects(onTunnel("stop", l.place), /^Error: NOT-BACK/); assert.ok(existsSync(join(l.dir, "cloudflared"))); } finally { l.done(); } });

test("the program is a named version with its digest", () => { assert.match(TUNNEL.sha256, /^[0-9a-f]{64}$/); assert.ok(TUNNEL.url.includes(`/${TUNNEL.version}/`) && TUNNEL.url.startsWith("https://github.com/cloudflare/cloudflared/")); });
