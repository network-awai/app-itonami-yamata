/** The owner's line for the keys of the second router, against made-up machines (one folder each) and a made-up Cloudflare. */
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parseTunnels } from "../dan-fleet-supervisor.mts";
import { neededBefore } from "../deployed.mts";
import { parseDoor } from "../door.mts";
import { CLOSED_ON_GAD, LABELS, main, NAMES, REAL, tokenIn, WRANGLER_ENV, type World } from "./keys.mts";
import { onMachine } from "./on-machine.mts";

const OTHERS = 'from="192.0.2.204",restrict ssh-ed25519 AAAAother murakumo-fleet-831-dan\n# a note\nssh-rsa AAAAowner somebody', DIR = "~/Library/Router Folder";
/** Lets a key in when its public half stands in the other machine's file, and speaks as OpenSSH does (lines read from a real `ssh -v`). */
const SSH = `const fs = require("node:fs"), net = require("node:net"), a = process.argv.slice(2), at = (f) => (a.includes(f) ? a[a.indexOf(f) + 1] : null), host = a.at(-1).split("@at-")[1], set = SET, say = (s) => process.stderr.write(s + "\\n");
const lines = fs.readFileSync(DIR + "/" + host + "/.ssh/authorized_keys", "latin1"), key = fs.readFileSync(at("-i") + ".pub", "utf8").split(" ")[1];
if (!lines.includes(key) || host === set.refuses) { say("Permission denied (publickey)."); process.exit(255); }
if (at("-W")) { console.log("HTTP/1.1 503 busy"); process.exit(0); }
const stay = setTimeout(() => {}, 30000);
if (at("-R")) { if (set.noPort) { say("Error: remote port forwarding failed for listen port 18332"); process.exit(255); } say("debug1: Entering interactive session."); say("debug1: remote forward success for: listen " + at("-R").replace(":127.0.0.1:1", "") + ", connect 127.0.0.1:1"); }
if (at("-L")) { const [ip, port, file] = at("-L").split(":"); net.createServer((c) => { if (file === set.wide) c.write("hello"); else { say("channel 1: open failed: connect failed: open failed"); c.destroy(); } }).listen(+port, ip, () => say("debug1: Entering interactive session.")); }
`;
type Fault = { path: RegExp; method: string; after?: boolean };
async function lab(o: { fault?: Fault; refuses?: string; wide?: string; noPort?: boolean; half?: boolean; bound?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "second-keys-")), calls: string[] = [], machines = [...REAL.others, "levi", "gad"], put = (n: string, text: string): string => { const f = join(dir, n); writeFileSync(f, `#!/bin/sh\n${text}\n`); chmodSync(f, 0o755); return f; };
  for (const m of machines) { mkdirSync(join(dir, m, ".ssh"), { recursive: true }); writeFileSync(join(dir, m, ".ssh/authorized_keys"), OTHERS, { mode: 0o600 }); writeFileSync(join(dir, m, "host.pub"), `ssh-ed25519 AAAAhost${m} root@${m}\n`); }
  const inside = (m: string, n: string): string => join(dir, m, "Library/Router Folder", n); mkdirSync(inside("dan", ""), { recursive: true });
  writeFileSync(inside("dan", "door.json"), JSON.stringify({ name: "gad", port: 18232, sha256: "a".repeat(64), offer: { user: "gad", host: "at-gad", port: 18331 } })); writeFileSync(inside("dan", "kekkai-netmap.signed.v2.json"), "the signed list");
  // Lets a key in when its public half stands in the other machine's file, as sshd does.
  const ssh = join(dir, "ssh"); writeFileSync(ssh, `#!${process.execPath}\n${SSH}`.replace("DIR", JSON.stringify(dir)).replace("SET", JSON.stringify({ refuses: o.refuses, wide: o.wide, noPort: o.noPort }))); chmodSync(ssh, 0o755);
  const keygen = put("keygen", `while test $# -gt 1; do test "$1" = -C && c=$2; test "$1" = -f && f=$2; shift; done; echo "made-up private half" > "$f"; echo "ssh-ed25519 AAAAnewkey $c" > "$f.pub"; chmod 600 "$f"`.replace("while test $# -gt 1", 'while test $# -gt 0'));
  const launchctl = put("launchctl", `test -f '${dir}/'"runs-\${2##*/}"`);
  const cloud = { tunnels: [] as { id: string; name: string }[], services: [] as { service_id: string; name: string; body: any }[], secrets: new Map<string, string>([["OTHER", "x"]]) };
  if (o.bound) cloud.services.push({ service_id: "s-1", name: REAL.cloudflare.name, body: {} });
  const server = createServer(async (q, s) => {
    let body = ""; for await (const c of q) body += c; const path = q.url!, method = q.method!, b = body ? JSON.parse(body) : null; calls.push(`${method} ${path}`);
    const end = (code: number, result: unknown): void => { s.statusCode = code; s.end(JSON.stringify({ success: code < 400, result, errors: code < 400 ? [] : [{ code: 7003 }] })); };
    if (q.headers.authorization !== "Bearer made-up-token") return end(401, null); const f = o.fault && o.fault.method === method && o.fault.path.test(path); if (f && !o.fault!.after) return end(500, null);
    const answer = ((): [number, unknown] => {
      if (path.startsWith("/accounts?")) return [200, [{ id: "x", name: "another" }, { id: "acc", name: REAL.cloudflare.account }]]; if (!path.startsWith("/accounts/acc/")) return [404, null];
      const id = path.split("/").at(-1)!;
      if (path.includes("/cfd_tunnel")) { if (method === "POST") { cloud.tunnels.push({ id: "t-1", name: b.name }); return [200, { id: "t-1" }]; } if (method === "DELETE") { const n = cloud.tunnels.length; cloud.tunnels = cloud.tunnels.filter((t) => t.id !== id); return [n === cloud.tunnels.length ? 404 : 200, {}]; } return [200, path.endsWith("/token") ? "made-up-tunnel-token" : cloud.tunnels]; }
      if (path.includes("/connectivity/")) { if (method === "POST") { cloud.services.push({ service_id: "s-1", name: b.name, body: b }); return [200, { service_id: "s-1" }]; } if (method === "DELETE") { cloud.services = cloud.services.filter((t) => t.service_id !== id); return [200, {}]; } return [200, cloud.services]; }
      if (path.endsWith("/settings")) return [200, { bindings: [{ type: "kv" }, ...(o.bound ? [{ type: "vpc_service", service_id: "s-1" }] : [])] }];
      if (method === "PUT") { cloud.secrets.set(b.name, b.text); return [200, {}]; } if (method === "DELETE") return [cloud.secrets.delete(id) ? 200 : 404, {}]; return [200, [...cloud.secrets.keys()].map((name) => ({ name }))];
    })();
    return f ? end(500, null) : end(...answer);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  if (o.half) writeFileSync(join(dir, "judah/.ssh/authorized_keys"), `${OTHERS}\nssh-ed25519 AAAAold ${REAL.mark}\n`);
  const w = { ...REAL, dir: DIR, ways: () => [["/nonexistent"], ["/bin/sh", "-c"]], node: () => process.execPath, address: (m) => `at-${m}`, place: (m) => ({ home: join(dir, m), hostKey: join(dir, m, "host.pub"), launchctl, ssh, keygen, ...(o.wide ? { waitMs: 5_000 } : {}) }), cloudflare: { ...REAL.cloudflare, api: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, token: (): string => "made-up-token" } } satisfies World;
  const said: string[] = [], log = console.log, call = async (command: string, onSay?: (s: string) => void): Promise<{ code: number; text: string }> => { said.length = 0; console.log = (s: string) => { said.push(s); onSay?.(s); }; try { const code = await main(command, w); return { code, text: said.join("\n") }; } finally { console.log = log; } };
  const keys = (m: string): string => readFileSync(join(dir, m, ".ssh/authorized_keys"), "utf8");
  const untouched = (): void => { for (const m of machines) assert.equal(keys(m).trimEnd(), OTHERS, m); assert.ok(!existsSync(inside("levi", ""))); assert.deepEqual([cloud.tunnels, cloud.services, [...cloud.secrets.keys()]], [[], [], ["OTHER"]]); };
  return { world: w as { node: World["node"]; cloudflare: { token: () => string } }, call, calls, cloud, keys, inside, untouched, runs: (label: string) => writeFileSync(join(dir, `runs-${label}`), ""), done: () => { server.close(); server.closeAllConnections(); rmSync(dir, { recursive: true, force: true }); } };
}

test("look changes nothing, make makes every part once, back takes every part away", async () => {
  const l = await lab();
  try {
    const look = await l.call("look"); assert.equal(look.code, 0, look.text); assert.match(look.text, /0 \/ 8\n.*0 \/ 8/); assert.ok(l.calls.every((c) => c.startsWith("GET "))); l.untouched();
    const m = await l.call("make"); assert.equal(m.code, 0, m.text); assert.match(m.text, /担当に渡す番号: s-1/); assert.deepEqual(readdirSync(l.inside("levi", "")).sort(), [...NAMES].sort());
    for (const n of neededBefore("levi-lan")) assert.ok(NAMES.includes(n), `deployed.mts needs ${n}`); for (const n of NAMES.filter((x) => x !== "ssh-key.pub")) assert.equal(statSync(l.inside("levi", n)).mode & 0o777, 0o600, n);
    const password = readFileSync(l.inside("levi", "origin-token"), "utf8"); assert.match(password, /^[0-9a-f]{64}$/); assert.equal(l.cloud.secrets.get("MURAKUMO_MINI_FLEET_2_ORIGIN_TOKEN"), password); assert.equal(readFileSync(l.inside("levi", "cloudflare-tunnel-token"), "utf8"), "made-up-tunnel-token");
    assert.deepEqual(l.cloud.services[0]!.body, { type: "http", name: REAL.cloudflare.name, http_port: 18230, host: { ipv4: "127.0.0.1", network: { tunnel_id: "t-1" } } });
    assert.equal(l.keys("jacob"), `${OTHERS}\nfrom="at-levi",restrict,port-forwarding,permitopen="127.0.0.1:18235",permitlisten="127.0.0.1:1",command="/usr/bin/false" ssh-ed25519 AAAAnewkey ${REAL.mark}\n`);
    assert.ok(l.keys("gad").endsWith(`\nfrom="at-levi",restrict,port-forwarding,permitopen="127.0.0.1:1",permitlisten="127.0.0.1:18332",command="/usr/bin/false" ssh-ed25519 AAAAnewkey ${REAL.mark}\n`));
    // Each of the six limits closes something of its own: without command= the key runs programs, without permitopen= it reaches every port and socket file.
    for (const m of [...REAL.others, "gad"]) { const ours = l.keys(m).split("\n").find((x) => x.endsWith(REAL.mark))!; for (const limit of [/^from="at-levi",/, /,restrict,/, /,port-forwarding,/, /,permitopen="127\.0\.0\.1:\d+",/, /,permitlisten="127\.0\.0\.1:\d+",/, /,command="\/usr\/bin\/false" /]) assert.match(ours, limit, m); } assert.equal(l.keys("levi"), OTHERS);
    const tunnels = parseTunnels(readFileSync(l.inside("levi", "tunnels-levi-lan.json"), "utf8")); assert.equal(tunnels.length, 7); for (const t of tunnels) assert.equal(t.host, `at-${t.node}`);
    const door = parseDoor(readFileSync(l.inside("levi", "door.json"), "utf8")); assert.equal(door.offer!.port, 18332); assert.equal(door.sha256, "a".repeat(64)); assert.equal(readFileSync(l.inside("levi", "known_hosts"), "utf8").trim().split("\n").length, 8); assert.match(readFileSync(l.inside("levi", "known_hosts"), "utf8"), /^at-gad ssh-ed25519 AAAAhostgad$/m);
    for (const secret of [password, "made-up-tunnel-token", "made-up-token", "private half", "at-"]) assert.ok(!m.text.includes(secret), secret); assert.ok(!l.calls.join().includes(password));
    const n = l.calls.filter((c) => !c.startsWith("GET")).length, again = await l.call("make"); assert.equal(again.code, 0); assert.match(again.text, /もう済んでいます/); assert.equal(l.calls.filter((c) => !c.startsWith("GET")).length, n);
    writeFileSync(l.inside("levi", "service.stdout.log"), "a log"); const b = await l.call("back"); assert.equal(b.code, 0, b.text); assert.deepEqual(readdirSync(l.inside("levi", "")), ["service.stdout.log"], "only its own files go"); rmSync(l.inside("levi", ""), { recursive: true }); l.untouched();
    assert.equal((await l.call("back")).code, 0, "twice is fine");
  } finally { l.done(); }
});

test("whatever step fails, everything is as before", async () => {
  const faults: readonly [Parameters<typeof lab>[0], RegExp][] = [[{ refuses: "zebulun" }, /refused: zebulun/], [{ refuses: "gad" }, /refused: gad/], [{ noPort: true }, /refused: gad/], [{ fault: { method: "POST", path: /cfd_tunnel/ } }, /cloudflare: POST cfd_tunnel 500/], [{ fault: { method: "POST", path: /cfd_tunnel/, after: true } }, /POST cfd_tunnel/], [{ fault: { method: "GET", path: /\/token$/ } }, /GET cfd_tunnel/], [{ fault: { method: "POST", path: /connectivity/, after: true } }, /POST connectivity/], [{ fault: { method: "PUT", path: /secrets/, after: true } }, /PUT workers/]];
  for (const [o, why] of faults) { const l = await lab(o); try { const m = await l.call("make"); assert.equal(m.code, 1, m.text); assert.match(m.text, why); assert.match(m.text, /すべて前のままです/); l.untouched(); } finally { l.done(); } }
});

test("a key that reaches a socket file on gad is taken back at once, whichever of them it is", async () => {
  assert.deepEqual(CLOSED_ON_GAD, ["/run/docker.sock", "/run/dbus/system_bus_socket"]);
  for (const wide of CLOSED_ON_GAD) { const l = await lab({ wide }); try { const m = await l.call("make"); assert.equal(m.code, 1, m.text); assert.match(m.text, /許していないところ/); assert.match(m.text, /（socket files: gad）/); assert.match(m.text, /すべて前のままです/); assert.ok(l.calls.every((c) => c.startsWith("GET ") || c.startsWith("DELETE "))); l.untouched(); } finally { l.done(); } }
});

test("a lost levi or an ended sign-in does not keep the key alive on the other machines", async () => {
  const l = await lab();
  try {
    assert.equal((await l.call("make")).code, 0); const node = l.world.node; l.world.node = (m) => (m === "levi" ? "/nonexistent" : node(m)); const token = l.world.cloudflare.token; l.world.cloudflare.token = () => { throw new Error("x"); };
    const b = await l.call("back"); assert.equal(b.code, 2, b.text); assert.match(b.text, /ほかは取り消しました/); assert.match(b.text, /Cloudflare: cloudflare sign-in/); assert.match(b.text, /levi: /); assert.match(b.text, /理由: この Mac の Cloudflare のログインが切れています/);
    for (const m of [...REAL.others, "gad"]) assert.equal(l.keys(m).trimEnd(), OTHERS, m); l.world.node = node; l.world.cloudflare.token = token; assert.equal((await l.call("back")).code, 0); l.untouched();
  } finally { l.done(); }
});

test("the lines of others keep every byte, and a link is left alone", async () => {
  const home = mkdtempSync(join(tmpdir(), "second-line-")), file = join(home, ".ssh/authorized_keys"), before = Buffer.from([...Buffer.from("ssh-rsa AAAA J"), 0xf6, 0x72, 0x67, 0x0a]); mkdirSync(join(home, ".ssh"));
  try {
    writeFileSync(file, before); await onMachine({ step: "admit", mark: "ours", line: "ssh-ed25519 BBBB ours" }, { home }); assert.ok(readFileSync(file).subarray(0, before.length).equals(before)); await onMachine({ step: "forget", mark: "ours" }, { home }); assert.ok(readFileSync(file).equals(before));
    writeFileSync(join(home, "real"), before); rmSync(file); symlinkSync(join(home, "real"), file); await assert.rejects(onMachine({ step: "admit", mark: "ours", line: "ssh-ed25519 BBBB ours" }, { home }), /is a link/); assert.ok(readFileSync(join(home, "real")).equals(before));
  } finally { rmSync(home, { recursive: true }); }
});

test("the sign-in of wrangler is read from its json, and wrangler writes no log of it", () => {
  assert.equal(tokenIn('{\n  "type": "oauth",\n  "token": "abc"\n}\n'), "abc"); for (const bad of ["", "abc", "{}", '{"token":""}']) assert.throws(() => tokenIn(bad)); assert.equal(WRANGLER_ENV.WRANGLER_WRITE_LOGS, "false");
});

test("what could not be taken back is named, and back finishes it", async () => {
  const fault: Fault = { method: "DELETE", path: /cfd_tunnel/ }, l = await lab({ fault });
  try { assert.equal((await l.call("make")).code, 0); const b = await l.call("back"); assert.equal(b.code, 2); assert.match(b.text, /取り消しきれなかった.*\n（Cloudflare: cloudflare: DELETE cfd_tunnel 500/); assert.equal(l.keys("dan").trimEnd(), OTHERS, "the rest is gone all the same"); fault.path = /never/; assert.equal((await l.call("back")).code, 0); l.untouched(); } finally { l.done(); }
});

test("it does not begin over leftovers, and takes nothing back that is in use", async () => {
  const half = await lab({ half: true }); try { const m = await half.call("make"); assert.equal(m.code, 1); assert.match(m.text, /back を付けて片付けて/); assert.ok(!existsSync(half.inside("levi", ""))); assert.equal((await half.call("back")).code, 0); half.untouched(); } finally { half.done(); }
  const bound = await lab({ bound: true }); try { const b = await bound.call("back"); assert.equal(b.code, 1); assert.match(b.text, /もう使われています/); assert.match(b.text, /取り消していません/); assert.ok(bound.calls.every((c) => c.startsWith("GET "))); } finally { bound.done(); }
  for (const label of LABELS) { const runs = await lab(); try { runs.runs(label); for (const c of ["make", "back"]) { const r = await runs.call(c); assert.equal(r.code, 1); assert.match(r.text, /levi でルーターかトンネルが動いています/); } runs.untouched(); } finally { runs.done(); } }
});

test("a stop is followed: everything goes back, and the last step cannot be stopped", async () => {
  const l = await lab(); try { const m = await l.call("make", (s) => { if (s.startsWith("3/4")) process.emit("SIGINT"); }); assert.equal(m.code, 1); assert.match(m.text, /途中で止められました/); l.untouched(); const n = await l.call("make", (s) => { if (s.startsWith("4/4")) process.emit("SIGINT"); }); assert.equal(n.code, 0, n.text); assert.match(n.text, /ここからは止められません/); } finally { l.done(); }
});

test("the repository names no address, and the jump names its user", () => {
  for (const f of ["keys.mts", "on-machine.mts"]) { const text = readFileSync(join(dirname(fileURLToPath(import.meta.url)), f), "utf8"); assert.doesNotMatch(text, /\b(?:10|192\.168|100)\.\d+\.\d+(?:\.\d+)?\b/); assert.doesNotMatch(text, /"-J", "gad"/); }
});
