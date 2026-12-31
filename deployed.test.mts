/** The deploy tool with a machine as its argument, against made-up machines: `ssh` is a stand-in that runs the command in a folder. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { filesOf, parseTunnels } from "./dan-fleet-supervisor.mts";
import { deployedFilesOf, freeMiBOf, LAUNCH_AGENT, MIN_FREE_MIB, neededBefore, notReadyFor, ROUTER_DIR, type NewMachine } from "./deployed.mts";

const here = dirname(fileURLToPath(import.meta.url)), read = (p: string): string => readFileSync(join(here, p), "utf8");
type Peer = { node: string; baseUrl: string; transport: string };
type Settings = { routerId: string; port: number; kekkaiGate: Record<string, unknown>; peers: Peer[] };
const dan = JSON.parse(read("deploy/dan-lan/fleet-dan-lan.json")) as Settings, levi = JSON.parse(read("deploy/levi-lan/fleet-levi-lan.json")) as Settings;

test("the second router has the same eight Macs under the same names; only its own place differs", () => {
  const bare = (s: Settings) => ({ ...s, routerId: "", kekkaiGate: { ...s.kekkaiGate, selfNodeId: "", keepNewest: true }, peers: s.peers.filter((p) => !p.node.startsWith("7735hs")).map((p) => ({ ...p, baseUrl: "", transport: "" })) });
  assert.deepEqual(bare(levi), bare(dan)); assert.equal(levi.peers.length, 8); assert.notEqual(levi.routerId, dan.routerId); assert.equal(levi.kekkaiGate.selfNodeId, "levi");
  assert.deepEqual(levi.peers.filter((p) => p.transport === "local").map((p) => [p.node, new URL(p.baseUrl).port]), [["levi", "18235"]]);
  const tunnels = parseTunnels(read("deploy/levi-lan/tunnels-levi-lan.example.json")), away = levi.peers.filter((p) => p.transport !== "local");
  assert.deepEqual(tunnels.map((t) => [t.node, String(t.localPort)]).sort(), away.map((p) => [p.node, new URL(p.baseUrl).port]).sort());
  for (const t of tunnels) assert.match(t.host, /^192\.0\.2\.\d+$/, "documentation addresses only");
  assert.doesNotMatch(read("deploy/levi-lan/fleet-levi-lan.json"), /\b(?:10|192\.168)\.\d+\.\d+(?:\.\d+)?\b|\b8788\b/);
});

test("the LaunchAgent names the machine, and without a name the supervisor is dan's as before", () => {
  const name = "\t\t<string>levi-lan</string>\n", plist = read("deploy/levi-lan/network.awai.yamata.router.plist");
  assert.ok(plist.includes(name)); assert.equal(plist.replace(name, ""), read("deploy/dan-lan/network.awai.yamata.router.plist"));
  assert.deepEqual(filesOf(), { tunnels: "tunnels-dan-lan.json", fleet: "fleet-dan-lan.json" }); assert.equal(filesOf("levi-lan").fleet, "fleet-levi-lan.json");
  for (const bad of ["", "../x", "a/b", "A", "-a", "a b"]) assert.throws(() => filesOf(bad), /bad machine name/);
});

const fine: NewMachine = { names: neededBefore("levi-lan"), present: [], loaded: false, portTaken: false, freeMiB: 2800, expected: 8 };
test("the router is not put where something is missing, taken or short of memory", () => {
  assert.deepEqual(notReadyFor("levi-lan", fine), []);
  for (const [change, why] of [[{ names: ["ssh-key"] }, /missing on the machine: origin-token, known_hosts, tunnels-levi-lan\.json/], [{ present: ["x"] }, /there already/], [{ loaded: true }, /there already/], [{ portTaken: true }, /port 18230 is taken/], [{ freeMiB: MIN_FREE_MIB - 1 }, /of memory/], [{ expected: 0 }, /nothing could be compared/]] as const) {
    const said = notReadyFor("levi-lan", { ...fine, ...change }); assert.equal(said.length, 1); assert.match(said[0]!, why);
  }
  assert.match(notReadyFor("dan-lan", fine)[0]!, /use deploy/);
});

const VM = (free: number, inactive = 99859): string => `Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free: ${" ".repeat(20)}${free}.\nPages active:  104995.\nPages inactive:   ${inactive}.\nPages speculative:  6696.\nPages wired down:  618529.\nPages purgeable:  3222.\n`;
test("the memory that can be had is read from vm_stat, and an answer of another form is no number", () => {
  assert.equal(freeMiBOf(VM(26168)), Math.floor(((26168 + 99859 + 6696 + 3222) * 16384) / 1024 / 1024)); assert.throws(() => freeMiBOf("Pages free: 1."), /cannot be read/);
});

/** dan answers with eight machines. levi has a folder of its own; its router "runs" while the file `loaded` is there. */
function lan(o: { lanes?: number; bootstrap?: "fails"; bootout?: "error" | "stays"; cut?: "after start" | "at the end"; secrets?: readonly string[]; free?: number } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "yamata-lan-")), bin = join(dir, "bin"), at = (host: string, p: string): string => p.replace("/Users/node", join(dir, host));
  const health = (n: number): string => JSON.stringify({ peers: Object.fromEntries([...levi.peers.slice(0, n).map((p) => p.node), "7735hs-mq-220"].map((n2) => [n2, { lanes: { a: { ready: true } } }])) });
  for (const h of ["dan-lan", "levi-lan"]) { mkdirSync(at(h, dirname(LAUNCH_AGENT)), { recursive: true }); mkdirSync(at(h, ROUTER_DIR), { recursive: true }); writeFileSync(join(dir, h, "vm"), VM(o.free ?? 90_000, o.free)); }
  writeFileSync(join(dir, "dan-lan/health"), health(8)); writeFileSync(join(dir, "dan-lan/loaded"), ""); writeFileSync(join(dir, "levi-lan/health"), health(o.lanes ?? 8));
  for (const n of o.secrets ?? neededBefore("levi-lan")) writeFileSync(join(at("levi-lan", ROUTER_DIR), n), `made-up-secret-${n}`);
  mkdirSync(bin); const put = (n: string, text: string): void => { writeFileSync(join(bin, n), `#!/bin/sh\n${text}\n`); chmodSync(join(bin, n), 0o755); };
  put("ssh", `while :; do case "$1" in -o|-J) shift 2;; *) break;; esac; done; h=$1; shift; echo "$h $*" >> '${dir}/log'\n${o.cut === "after start" ? `if test $h = levi-lan && test -f '${dir}/levi-lan/loaded'; then exit 255; fi\n` : o.cut ? `if test "$*" = vm_stat && test -f '${dir}/levi-lan/loaded'; then exit 255; fi\n` : ""}c=$(printf '%s' "$*" | sed "s#/Users/node#${dir}/$h#g; s#/usr/sbin/lsof#lsof#g")\nH='${dir}'/$h sh -c "$c" > '${dir}/out'; r=$?; sed "s#${dir}/$h#/Users/node#g" '${dir}/out'; exit $r`);
  put("launchctl", `case "$1" in print) test -f "$H/loaded";; bootstrap) ${o.bootstrap === "fails" ? "exit 5" : `test -f "$3" && touch "$H/loaded"`};; bootout) ${o.bootout === "stays" ? "exit 5" : `rm -f "$H/loaded"${o.bootout ? "; exit 36" : ""}`};; esac`);
  put("lsof", `test -f "$H/loaded"`); put("id", "echo 501"); put("vm_stat", `cat "$H/vm"`); put("shasum", `shift 2; sha256sum "$@"`); put("curl", `cat > /dev/null; test -f "$H/loaded" && cat "$H/health"`);
  const run = (...args: string[]) => { const r = spawnSync(process.execPath, ["--no-warnings", join(here, "deployed.mts"), ...args], { encoding: "utf8", env: { PATH: `${bin}:${process.env.PATH}`, HOME: dir, YAMATA_INSTALL_WAIT_SEC: "2" } }); return { code: r.status, out: r.stdout, err: r.stderr, json: () => JSON.parse(r.stdout) as { digest: string; notReady: string[]; expected: number; lanes: number; mode: string } }; };
  const left = (): string[] => [...readdirSync(at("levi-lan", ROUTER_DIR)), ...readdirSync(at("levi-lan", dirname(LAUNCH_AGENT)))].sort();
  return { dir, run, left, log: () => readFileSync(join(dir, "log"), "utf8"), loaded: () => existsSync(join(dir, "levi-lan/loaded")), break: () => writeFileSync(at("levi-lan", `${ROUTER_DIR}/router.mts`), "other"), done: () => rmSync(dir, { recursive: true, force: true }) };
}
const L = ["--machine", "levi-lan"], before = [...neededBefore("levi-lan")].sort();

test("install shows its plan, runs only that plan, and uninstall leaves what was there before", () => {
  const l = lan();
  try {
    const plan = l.run("install", ...L); assert.equal(plan.code, 0, plan.err); assert.equal(plan.json().mode, "VALIDATE_ONLY"); assert.equal(plan.json().expected, 8, "the node that the second router does not serve is not counted"); assert.deepEqual(l.left(), before);
    assert.equal(l.run("install", ...L, "0".repeat(64)).code, 1); assert.deepEqual(l.left(), before); assert.ok(!l.loaded());
    const done = l.run("install", ...L, plan.json().digest); assert.equal(done.code, 0, done.err); assert.equal(done.json().lanes, 8); assert.ok(l.loaded()); assert.equal(l.left().length, before.length + deployedFilesOf("levi-lan").length);
    const verify = l.run("verify", ...L); assert.equal(verify.code, 0, verify.out); assert.doesNotMatch(verify.out, /MISMATCH/);
    const twice = l.run("install", ...L); assert.equal(twice.code, 1); assert.match(twice.json().notReady.join(), /there already/);
    l.break(); const other = l.run("verify", ...L); assert.equal(other.code, 1); assert.match(other.out, /MISMATCH .* router\.mts/);
    const away = l.run("uninstall", ...L); assert.equal(away.code, 0); assert.ok(l.loaded(), "the plan alone stops nothing");
    assert.equal(l.run("uninstall", ...L, away.json().digest).code, 0); assert.ok(!l.loaded()); assert.deepEqual(l.left(), before);
    assert.doesNotMatch(l.log(), /made-up-secret/); for (const line of l.log().split("\n").filter((x) => x.startsWith("dan-lan"))) assert.match(line, /^dan-lan (true$|printf 'header)/, "dan is only asked");
  } finally { l.done(); }
});

test("a router that does not start, or sees fewer machines than the first one, is taken away again", () => {
  for (const [o, why] of [[{ bootstrap: "fails" }, /a command on levi-lan failed/], [{ lanes: 6 }, /only 6 of 8 machines are ready/]] as const) {
    const l = lan(o);
    try { const { digest } = l.run("install", ...L).json(), r = l.run("install", ...L, digest); assert.equal(r.code, 1); assert.match(r.err, why); assert.match(r.err, /removed again/); assert.ok(!l.loaded()); assert.deepEqual(l.left(), before); } finally { l.done(); }
  }
});

test("a take-back that cannot be finished says NOT-BACK and names no command, and an error of bootout alone does not matter", () => {
  for (const [o, code, why] of [[{ cut: "after start" }, 2, /NOT-BACK: no answer from levi-lan; run: node deployed\.mts uninstall --machine levi-lan/], [{ lanes: 1, bootout: "stays" }, 2, /NOT-BACK: the router still runs/], [{ lanes: 1, bootout: "error" }, 1, /copied files are removed again/]] as const) {
    const l = lan(o);
    try { const { digest } = l.run("install", ...L).json(), r = l.run("install", ...L, digest); assert.equal(r.code, code, r.err); assert.match(r.err, why); assert.doesNotMatch(r.err, /Command failed|BatchMode|\n\s+at /); if (code === 1) assert.deepEqual(l.left(), before); else assert.doesNotMatch(r.err, /removed again/); } finally { l.done(); }
  }
  const l = lan({ cut: "at the end" });
  try { const { digest } = l.run("install", ...L).json(), r = l.run("install", ...L, digest); assert.equal(r.code, 0, r.err); assert.match(r.out, /"freeMiBAfter": "unmeasured"/); assert.ok(l.loaded()); } finally { l.done(); }
});

test("the machine given with an equals sign is refused and does not mean the first router", () => {
  const l = lan(); try { for (const c of ["deploy", "switch-label", "install"]) { const r = l.run(c, "--machine=levi-lan"); assert.notEqual(r.code, 0); assert.match(r.err, /two words/); } assert.ok(!existsSync(join(l.dir, "log")), "nobody was asked"); } finally { l.done(); }
});

test("install stops before it copies when a secret is missing or the memory is short, and never touches the first router", () => {
  for (const [o, why] of [[{ secrets: ["ssh-key"] }, /missing on the machine/], [{ free: 1 }, /of memory/]] as const) {
    const l = lan(o); try { const p = l.run("install", ...L), j = p.json(); assert.equal(p.code, 1); assert.match(j.notReady.join(), why); assert.equal(l.run("install", ...L, j.digest).code, 1); assert.deepEqual(l.left(), "secrets" in o ? ["ssh-key"] : before); } finally { l.done(); }
  }
  const l = lan();
  try { assert.equal(l.run("uninstall").code, 1); assert.match(l.run("install").out, /use deploy/); assert.notEqual(l.run("legacy", ...L).code, 0); assert.notEqual(l.run("verify", "--machine", "gad").code, 0); assert.doesNotMatch(l.log(), /dan-lan .*(bootout|rm -f|cat >)/); } finally { l.done(); }
});
