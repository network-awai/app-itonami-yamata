import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { sameListKey } from "../deployed.mts";
import { evaluateKekkaiGate, KekkaiGateTracker, verifySignedNetmapV2Envelope } from "../kekkai-gate.mts";
import { daysLeft, GOOD_DAYS, isDue, KEY_SERVICE, keyExists, makeKey, nextVersion, readList, RENEW_DAYS, signedList, storedSigner, throwawaySigner, WARN_DAYS, type Machines, type Run, type Signer } from "./list.mts";
import { onRouter, type RouterLook, type RouterPlace } from "./on-router.mts";
import { JOB_FILES, main, REAL, type World } from "./owner.mts";

const root = join(dirname(fileURLToPath(import.meta.url)), ".."), DAY = 86_400_000;
const MACHINES = JSON.parse(readFileSync(join(root, "signed-list/machines.json"), "utf8")) as Machines;
const home = mkdtempSync(join(tmpdir(), "signed-list-home-")); process.env.HOME = home; after(() => rmSync(home, { recursive: true, force: true }));

/** A key store in memory that answers like `security`. */
function store(): { run: Run; seen: string[]; items: Map<string, string> } {
  const items = new Map<string, string>(), seen: string[] = [];
  const run: Run = (args, input = "") => {
    seen.push(args.join(" "));
    if (args[0] === "-i") { const m = /^add-generic-password -s (\S+) .* -w (\S+)\n$/.exec(input); if (m && !items.has(m[1]!)) items.set(m[1]!, m[2]!); return { status: 0, stdout: "" }; }
    const v = items.get(args[args.indexOf("-s") + 1]!); if (v === undefined) return { status: 44, stdout: "" };
    return { status: 0, stdout: args.includes("-w") ? `${v}\n` : "attributes" };
  };
  return { run, seen, items };
}
const portOf = (s: Server): number => (s.address() as AddressInfo).port;
const listen = async (s: Server): Promise<number> => { await new Promise<void>((r) => s.listen(0, "127.0.0.1", r)); return portOf(s); };

/** The real program of the router, with two made-up machines behind it, and a restart like that of launchd. */
async function router(o: { signer?: Signer; signedAgoDays?: number; keepNewest?: boolean } = {}) {
  const ended = (o.signedAgoDays ?? 0) > GOOD_DAYS;
  const dir = mkdtempSync(join(tmpdir(), "signed-list-router-")), old = o.signer ?? throwawaySigner();
  const machine = createServer((_, s) => { s.setHeader("content-type", "application/json"); s.end(JSON.stringify({ status: "ok" })); }), m = await listen(machine);
  const free = createServer(), port = await listen(free); await new Promise((r) => free.close(r));
  for (const f of ["router-service.mts", "router.mts", "door.mts", "names.mts", "kekkai-gate.mts", "node-7735hs.mts"]) copyFileSync(join(root, f), join(dir, f));
  const settings = { schemaVersion: 1, routerId: "made-up", host: "127.0.0.1", port, defaultTierPolicy: "any",
    kekkaiGate: { enabled: true, selfNodeId: "dan", snapshotPath: join(dir, "kekkai-netmap.signed.v2.json"), format: "signed-netmap-v2", requireSignature: true, authoritySpki: old.spki, clockSkewSec: 300, ...(o.keepNewest ? { keepNewest: true } : {}) },
    limits: { probeIntervalMs: 200, probeTimeoutMs: 1_000, staleAfterMs: 5_000 },
    peers: ["dan", "joseph"].map((node) => ({ node, baseUrl: `http://127.0.0.1:${m}`, hardwareClass: "mac-mini-m4", engine: "llama-server", transport: "local", healthPath: "/health", models: ["qwen4-35b-a3b"], laneName: "qwen4-35b-a3b", tier: "interactive", maxContext: 4096, maxConcurrent: 1, enabled: true })) };
  const at = (n: string): string => join(dir, n), raw = signedList(MACHINES, 1, old, Date.now() - (o.signedAgoDays ?? 0) * DAY);
  writeFileSync(at("fleet.json"), `${JSON.stringify(settings, null, 2)}\n`); writeFileSync(at("kekkai-netmap.signed.v2.json"), raw); writeFileSync(at("origin-token"), "made-up-token-0123456789abcdef0123456789", { mode: 0o600 });
  // Ends the running one, starts the next one and leaves: launchd does the same.
  writeFileSync(at("restart.mts"), `import { spawn } from "node:child_process"; import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
if (existsSync(${JSON.stringify(at("pid"))})) try { process.kill(Number(readFileSync(${JSON.stringify(at("pid"))}, "utf8")), "SIGKILL"); } catch { /* gone */ }
await new Promise((r) => setTimeout(r, 200)); appendFileSync(${JSON.stringify(at("restarts"))}, "x");
const c = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", ${JSON.stringify(at("router-service.mts"))}, "--config", ${JSON.stringify(at("fleet.json"))}, "--token-file", ${JSON.stringify(at("origin-token"))}], { detached: true, stdio: "ignore" }); writeFileSync(${JSON.stringify(at("pid"))}, String(c.pid)); c.unref();\n`);
  const restart = [process.execPath, "--experimental-strip-types", "--no-warnings", at("restart.mts")];
  const place: RouterPlace = { node: process.execPath, dir, settings: "fleet.json", port, restart, quietMs: 2_000, readyMs: 12_000 };
  await new Promise<void>((ok) => spawn(restart[0]!, restart.slice(1), { stdio: "ignore" }).on("close", () => ok()));
  for (let i = 0; ; i++) { try { if ((await onRouter("look", place) as RouterLook).ready.length === (ended ? 0 : 2)) break; } catch { /* not yet */ } if (i > 60) throw new Error("the made-up router does not start"); await new Promise((r) => setTimeout(r, 200)); }
  return { dir, place, old, raw, at, restarts: () => readFileSync(at("restarts"), "utf8").length, look: async () => await onRouter("look", place) as RouterLook,
    done: async () => { try { process.kill(Number(readFileSync(at("pid"), "utf8")), "SIGKILL"); } catch { /* gone */ } machine.close(); machine.closeAllConnections(); await new Promise((r) => setTimeout(r, 100)); rmSync(dir, { recursive: true, force: true }); } };
}
type Router = Awaited<ReturnType<typeof router>>;

test("a list is good for 90 days, is due after a week, and two weeks of a closed Mac leave more than two months", () => {
  const s = throwawaySigner(), t = Date.now(), end = readList(signedList(MACHINES, 2, s, t), s.spki).endSec;
  assert.equal(isDue(end, t + (RENEW_DAYS - 0.1) * DAY), false); assert.equal(isDue(end, t + (RENEW_DAYS + 0.1) * DAY), true);
  assert.ok(daysLeft(end, t + (RENEW_DAYS + 14) * DAY) > 68.9 && WARN_DAYS === 10);
});

test("the list is what the router reads: every machine admitted, none after the end, and no change survives the signature", () => {
  const now = Date.now(), s = throwawaySigner(), raw = signedList(MACHINES, 2, s, now), f = readList(raw, s.spki);
  assert.deepEqual([f.version, f.names], [2, [...MACHINES.peers].sort()]); assert.equal(Math.round(daysLeft(f.endSec, now)), GOOD_DAYS);
  const loaded = { valid: true, snapshot: verifySignedNetmapV2Envelope(raw, s.spki), error: null, loadedAtMs: now };
  assert.equal(evaluateKekkaiGate("dan", loaded, { enabled: true }, now + (GOOD_DAYS - 1) * DAY).allowed, true); assert.equal(evaluateKekkaiGate("dan", loaded, { enabled: true }, now + (GOOD_DAYS + 1) * DAY).allowed, false);
  assert.throws(() => readList(raw.replace("joseph", "somebody"), s.spki)); assert.throws(() => readList(raw, throwawaySigner().spki));
  assert.throws(() => signedList({ ...MACHINES, peers: ["dan", "dan"] }, 1, s, now)); assert.throws(() => signedList({ ...MACHINES, peers: [] }, 1, s, now));
});

test("the key is made once, goes to the key store over stdin only, and a key that is there is never replaced", () => {
  const k = store(); assert.equal(keyExists(k.run), false); assert.throws(() => storedSigner(k.run));
  const a = makeKey(k.run), secret = k.items.get(KEY_SERVICE)!; assert.equal(a.made, true); assert.ok(secret.length > 40);
  for (const line of k.seen) assert.ok(!line.includes(secret), "never an argument");
  const b = makeKey(k.run); assert.deepEqual([b.made, b.signer.spki], [false, a.signer.spki]); assert.equal(k.items.get(KEY_SERVICE), secret);
  assert.throws(() => keyExists(() => ({ status: 51, stdout: "" })), /gives no answer/); // locked is not the same as missing
  assert.throws(() => makeKey((args) => (args.includes("-w") ? { status: 0, stdout: "AAAA" } : { status: 44, stdout: "" })), /not usable/);
});

test("the program names no address, and the settings on the router's machine are the ones of this repository", () => {
  for (const f of ["list.mts", "on-router.mts", "owner.mts"]) assert.doesNotMatch(readFileSync(join(root, "signed-list", f), "utf8"), /\b(?:10|100|192)\.\d+\.\d+\.\d+\b|\b8788\b/);
  const s = JSON.parse(readFileSync(join(root, "deploy/dan-lan/fleet-dan-lan.json"), "utf8")) as { peers: { node: string }[]; port: number };
  assert.deepEqual(s.peers.map((p) => p.node).sort(), [...MACHINES.peers].sort(), "every machine of the router is on the list, and no other"); assert.equal(REAL.routers[0]!.place.port, s.port);
});

test("on the router: a list from a new key comes with one restart, the next one with none, and back is the old state to the letter", async () => {
  const r = await router(), s = throwawaySigner(), before = readFileSync(r.at("fleet.json"), "utf8");
  try {
    const text = signedList(MACHINES, 2, s, Date.now()); assert.deepEqual(await onRouter("trial", r.place, { text, spki: s.spki }), { reads: true }); assert.equal(r.restarts(), 1); assert.equal(readFileSync(r.at("fleet.json"), "utf8"), before);
    assert.deepEqual(await onRouter("change", r.place, { text, spki: s.spki }), { ready: 2 }); assert.equal(r.restarts(), 2);
    assert.equal(readFileSync(r.at("fleet.json"), "utf8"), before.replace(r.old.spki, s.spki), "only the public half"); const l = await r.look(); assert.deepEqual([l.spki, l.admitted, l.refused, l.kept?.spki], [s.spki, 2, [], r.old.spki]);
    const next = signedList(MACHINES, 3, s, Date.now() + 1_000); assert.deepEqual(await onRouter("renew", r.place, { text: next, spki: s.spki }), { admitted: 2 }); assert.equal(r.restarts(), 2); assert.equal((await r.look()).list, next);
    await assert.rejects(onRouter("renew", r.place, { text, spki: throwawaySigner().spki }), /another key/);
    const fewer = signedList({ ...MACHINES, peers: MACHINES.peers.filter((n) => n !== "joseph") }, 4, s, Date.now()); await onRouter("renew", r.place, { text: fewer, spki: s.spki });
    assert.deepEqual((({ admitted, refused }) => [admitted, refused])(await r.look()), [1, ["joseph"]], "a machine that is taken off is refused at once, without a restart"); assert.equal(r.restarts(), 2);
    assert.deepEqual(await onRouter("back", r.place), { restarted: true }); assert.equal(readFileSync(r.at("fleet.json"), "utf8"), before); assert.equal(readFileSync(r.at("kekkai-netmap.signed.v2.json"), "utf8"), r.raw);
    assert.equal((await r.look()).admitted, 2); assert.deepEqual(await onRouter("back", r.place), { restarted: false }); assert.ok(!existsSync(r.at("door.lock")));
    assert.equal(statSync(r.at("origin-token")).mode & 0o777, 0o600);
  } finally { await r.done(); }
});

test("on the router: a list that its program does not read is never put in place, and a router that stays away gets the old state back", async () => {
  const r = await router(), s = throwawaySigner(), before = readFileSync(r.at("fleet.json"), "utf8"), text = signedList(MACHINES, 2, s, Date.now());
  try {
    await assert.rejects(onRouter("change", r.place, { text, spki: throwawaySigner().spki }), /does not read the new list/); assert.equal(r.restarts(), 1);
    // The restart works only while the old public half stands in the settings, as if the new state could not start.
    writeFileSync(r.at("picky.mts"), `import { execFileSync } from "node:child_process"; import { readFileSync } from "node:fs"; if (readFileSync(${JSON.stringify(r.at("fleet.json"))}, "utf8").includes(${JSON.stringify(r.old.spki)})) execFileSync(process.execPath, ["--experimental-strip-types", "--no-warnings", ${JSON.stringify(r.at("restart.mts"))}]); else process.kill(Number(readFileSync(${JSON.stringify(r.at("pid"))}, "utf8")), "SIGKILL");`);
    const picky = { ...r.place, readyMs: 4_000, restart: [...r.place.restart.slice(0, 3), r.at("picky.mts")] };
    await assert.rejects(onRouter("change", picky, { text, spki: s.spki }), (e: Error) => /^not back: /.test(e.message) && !e.message.includes("NOT-BACK"));
    assert.equal(readFileSync(r.at("fleet.json"), "utf8"), before); assert.equal((await r.look()).admitted, 2);
  } finally { await r.done(); }
});

/** Everything the owner's command touches, made up: a router, the three ways, launchd, Orca and gad's folder. */
async function world(r: Router, o: { answers?: () => boolean; job?: "silent" | "fails"; way?: string[]; names?: string } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "signed-list-world-")), log = join(dir, "log");
  const model = createServer((q, s) => { q.resume(); s.statusCode = (o.answers?.() ?? true) ? 200 : 400; s.end(JSON.stringify({ choices: [{}] })); }), port = await listen(model);
  const said1 = o.job === "silent" ? ":" : `mkdir -p '${dir}/job'; printf '{"at":"%s","faults":[${o.job === "fails" ? '\"one: no answer\"' : ""}]}' "$(date -u -d '+1 second' +%Y-%m-%dT%H:%M:%S.000Z)" > '${dir}/job/state.json'`;
  writeFileSync(join(dir, "launchctl"), `#!/bin/sh\ncase "$1" in\n  print) test -f '${dir}/on'; exit $?;;\n  bootstrap) touch '${dir}/on'; ${said1};;\n  bootout) rm -f '${dir}/on';;\nesac\necho launchctl "$@" >> '${log}'\n`);
  writeFileSync(join(dir, "orca"), `#!/bin/sh\nprintf '%s ' orca "$@" >> '${log}'; echo >> '${log}'\n`); for (const n of ["launchctl", "orca"]) chmodSync(join(dir, n), 0o755);
  const here = [["/bin/sh", "-c"]], w: World = {
    routers: [{ name: "one", ways: [["/nonexistent"], ...(o.way ? [o.way] : here)], place: r.place }], asks: [{ name: "a", url: `http://127.0.0.1:${port}/` }, { name: "b", url: `http://127.0.0.1:${port}/`, inside: here, node: process.execPath }],
    pauseMs: 50, notes: { ways: here, node: process.execPath, file: `notes-${port}/latest.json` }, merged: [["/bin/cat", o.names ?? join(root, "signed-list/machines.json")]], job: { waitMs: 3_000, label: "made.up", dir: join(dir, "job"), agents: join(dir, "agents"), node: process.execPath, launchctl: join(dir, "launchctl") },
    warn: { orca: join(dir, "orca"), issue: "AWAI-0", mailTo: "nobody" } };
  const said: string[] = [], log0 = console.log;
  const call = async (command: string, run: Run, now?: () => number): Promise<{ code: number; text: string }> => { said.length = 0; console.log = (s: string) => { said.push(s); }; try { const code = await main(command, w, run, now); return { code, text: said.join("\n") }; } finally { console.log = log0; } };
  return { w, call, log: () => (existsSync(log) ? readFileSync(log, "utf8") : ""), note: () => JSON.parse(readFileSync(join(home, w.notes.file), "utf8")) as { endSec: number }, plist: join(dir, "agents/made.up.plist"), done: () => { model.close(); model.closeAllConnections(); rmSync(dir, { recursive: true, force: true }); } };
}

test("the owner's line: look changes nothing, make does all of it, a second make nothing more, back takes it back", async () => {
  const r = await router({ signedAgoDays: 77 }), o = await world(r), k = store(), before = readFileSync(r.at("fleet.json"), "utf8");
  try {
    const l = await o.call("look", k.run); assert.equal(l.code, 0, l.text); assert.match(l.text, /あと 1[23] 日/); assert.match(l.text, /何も変えていません/);
    const none = await o.call("back", k.run); assert.equal(none.code, 0); assert.match(none.text, /戻すものはありませんでした/); rmSync(join(dirname(o.plist), "../log"), { force: true });
    assert.equal(k.items.size, 0); assert.equal(r.restarts(), 1); assert.equal(readFileSync(r.at("fleet.json"), "utf8"), before); assert.equal(o.log(), ""); assert.ok(!existsSync(o.w.job.dir) && !existsSync(r.at("backups-pre-list")));
    const m = await o.call("make", k.run); assert.equal(m.code, 0, m.text); const now = await r.look(), spki = storedSigner(k.run).spki;
    assert.equal(now.spki, spki); assert.ok(readList(now.list, spki).version > 1_700_000_000); assert.equal(o.note().endSec, readList(now.list, spki).endSec); assert.equal(r.restarts(), 2);
    for (const f of JOB_FILES) assert.equal(readFileSync(join(o.w.job.dir, f), "utf8"), readFileSync(join(root, f), "utf8")); assert.match(readFileSync(o.plist, "utf8"), /owner\.mts<\/string><string>renew</); assert.match(o.log(), /launchctl bootstrap/); assert.match(m.text, /1 回目が動いたことを確かめました/);
    const secret = k.items.get(KEY_SERVICE)!; for (const t of [m.text, readFileSync(o.plist, "utf8"), o.log(), now.list, readFileSync(r.at("fleet.json"), "utf8")]) assert.ok(!t.includes(secret));
    const again = await o.call("make", k.run); assert.equal(again.code, 0, again.text); assert.equal(r.restarts(), 2); assert.equal((await r.look()).list, now.list);
    const b = await o.call("back", k.run); assert.equal(b.code, 0, b.text); assert.equal(readFileSync(r.at("fleet.json"), "utf8"), before); assert.ok(!existsSync(o.plist)); assert.equal(k.items.get(KEY_SERVICE), secret, "the key stays");
  } finally { o.done(); await r.done(); }
});

test("the owner's line: when a way gives no answer afterwards, everything goes back; when it gave none before, nothing begins", async () => {
  let ok = true; const r = await router(), o = await world(r, { answers: () => ok || r.restarts() < 2 }), k = store(), before = readFileSync(r.at("fleet.json"), "utf8");
  try {
    ok = false; const m = await o.call("make", k.run); assert.equal(m.code, 1, m.text); assert.match(m.text, /前と同じ状態です/); assert.equal(readFileSync(r.at("fleet.json"), "utf8"), before); assert.equal((await r.look()).admitted, 2); assert.ok(!existsSync(o.plist));
    const n = r.restarts(), again = await o.call("make", k.run); assert.equal(again.code, 1); assert.equal(r.restarts(), n);
  } finally { o.done(); await r.done(); }
});

test("the owner's line: Ctrl-C while the questions are asked afterwards puts the old list back and starts no renewal", async () => {
  const r = await router(), o = await world(r, { answers: () => { if (r.restarts() === 2) process.emit("SIGINT"); return true; } }), k = store(), before = readFileSync(r.at("fleet.json"), "utf8");
  try {
    const m = await o.call("make", k.run); assert.equal(m.code, 1, m.text); assert.match(m.text, /止めます/); assert.match(m.text, /途中で止められました/); assert.match(m.text, /前と同じ状態です/); assert.doesNotMatch(m.text, /できました。|4\/4/);
    assert.equal(readFileSync(r.at("fleet.json"), "utf8"), before); assert.equal(r.restarts(), 3); assert.ok(!existsSync(o.plist));
  } finally { o.done(); await r.done(); }
});

test("the old list is not put back once it has ended", async () => {
  const r = await router({ signedAgoDays: 77 }), o = await world(r), k = store();
  try { assert.equal((await o.call("make", k.run)).code, 0); const n = r.restarts(), b = await o.call("back", k.run, () => Date.now() + 14 * DAY); assert.equal(b.code, 1, b.text); assert.match(b.text, /期限がもう切れている/); assert.equal(r.restarts(), n); assert.ok(existsSync(o.plist), "and the renewal goes on"); } finally { o.done(); await r.done(); }
});

test("the daily job signs a list that is a week old, leaves a younger one alone, and never warns while there is time", async () => {
  const k = store(), { signer } = makeKey(k.run), r = await router({ signer, signedAgoDays: 8 }), o = await world(r);
  try {
    assert.equal((await o.call("renew", k.run)).code, 0); const l = await r.look(), f = readList(l.list, signer.spki); assert.ok(f.version > 1_700_000_000); assert.ok(daysLeft(f.endSec, Date.now()) > 89.9); assert.equal(r.restarts(), 1, "without a restart"); assert.equal(o.note().endSec, f.endSec);
    assert.equal((await o.call("renew", k.run)).code, 0); assert.equal((await r.look()).list, l.list); assert.equal(o.log(), "");
  } finally { o.done(); await r.done(); }
});

test("the daily job warns with a comment and a mail when fewer than ten days are left, once a day, also when the router does not answer", async () => {
  const k = store(); makeKey(k.run); const r = await router({ signedAgoDays: 81 }), o = await world(r); // the router knows another key
  try {
    const a = await o.call("renew", k.run); assert.equal(a.code, 1); assert.match(o.log(), /orca linear comment add AWAI-0 .*あと 8 日/); assert.match(o.log(), /another key/); assert.match(o.log(), /orca orchestration send --from nobody --to nobody/); assert.match(o.log(), /orca linear save-issue AWAI-0 --state Todo/);
    const first = o.log(); await o.call("renew", k.run); assert.equal(o.log(), first, "once a day");
    process.kill(Number(readFileSync(r.at("pid"), "utf8")), "SIGKILL"); await o.call("renew", k.run, () => Date.now() + DAY); assert.match(o.log().slice(first.length), /あと 7 日/, "the last known end counts");
    rmSync(join(o.w.job.dir, "state.json")); const second = o.log(); await o.call("renew", k.run); assert.match(o.log().slice(second.length), /期限が分かりません/);
  } finally { o.done(); await r.done(); }
});

test("the deploy of the router does not put an older public half back", () => {
  const git = readFileSync(join(root, "deploy/dan-lan/fleet-dan-lan.json"), "utf8"), old = /"authoritySpki": "([^"]+)"/.exec(git)![1]!;
  assert.equal(sameListKey(git.replace('"port": 18230', '"port": 1'), git), true); assert.equal(sameListKey(git.replace(old, throwawaySigner().spki), git), false);
});

test("a step whose answer is lost is followed to its end, and one that has not begun is called off", async () => {
  const r = await router(), k = store(), cut = join(r.dir, "cut");
  // Hands a change to a process of its own, waits until it has begun, and ends without a word, as a connection that breaks does.
  writeFileSync(cut, `#!/bin/sh\nf=$(mktemp); cat > $f\nif grep -q '^try.*onRouter("change"' $f; then (setsid sh -c "$1" < $f > /dev/null 2>&1 &); n=0; until ls '${r.at("")}'/signed-list-run-*.json > /dev/null 2>&1 || test $n -gt 150; do n=$((n+1)); sleep 0.1; done; exit 255; fi\nsh -c "$1" < $f\n`); chmodSync(cut, 0o755);
  const o = await world(r, { way: [cut] });
  try {
    const m = await o.call("make", k.run); assert.equal(m.code, 0, m.text); assert.match(m.text, /つながりが切れました/); assert.equal((await r.look()).spki, storedSigner(k.run).spki); assert.equal(r.restarts(), 2);
    assert.deepEqual(await onRouter("settle", r.place, null, "later"), { state: "cancelled" }); await assert.rejects(onRouter("back", r.place, null, "later"), /called off/); assert.equal(r.restarts(), 2);
    writeFileSync(r.at("signed-list-run-dead.json"), JSON.stringify({ state: "running", pid: 2 ** 22 - 3 })); assert.match(JSON.stringify(await onRouter("settle", r.place, null, "dead")), /NOT-BACK/);
  } finally { o.done(); await r.done(); }
});

test("a list that has already ended is repaired by the same line, and the daily job says at once that the machines are refused", async () => {
  const r = await router({ signedAgoDays: 91 }), k = store(), o = await world(r);
  try {
    makeKey(k.run); const a = await o.call("renew", k.run); assert.equal(a.code, 1); assert.match(o.log(), /comment add AWAI-0 .*断っている/);
    const l = await o.call("look", k.run); assert.equal(l.code, 0, l.text); assert.match(l.text, /断っています/);
    const m = await o.call("make", k.run); assert.equal(m.code, 0, m.text); const now = await r.look(); assert.deepEqual([now.admitted, now.refused, now.ready.length], [2, [], 2]);
    // A power cut between the two files: the new public half with the old list. The same line repairs that too.
    writeFileSync(r.at("kekkai-netmap.signed.v2.json"), r.raw); const again = await o.call("make", k.run); assert.equal(again.code, 0, again.text); assert.deepEqual((await r.look()).refused, []);
  } finally { o.done(); await r.done(); }
});

test("a renewal that does not run is not called a success, and names that are not merged are not signed", async () => {
  for (const job of ["silent", "fails"] as const) {
    const r = await router(), o = await world(r, { job }), k = store();
    try { const m = await o.call("make", k.run); assert.equal(m.code, 1, m.text); assert.match(m.text, /作り直しがまだ動いていません/); assert.match(m.text, job === "silent" ? /has not reported/ : /one: no answer/); assert.doesNotMatch(m.text, /できました。\n/); assert.equal((await r.look()).spki, storedSigner(k.run).spki); } finally { o.done(); await r.done(); }
  }
  for (const [names, reason] of [["/dev/null", /確認の済んだものと違います/], ["/nonexistent", /確認の済んだ一覧を読めませんでした/]] as const) {
  const r = await router(), o = await world(r, { names }), k = store();
  try { const m = await o.call("make", k.run); assert.equal(m.code, 1); assert.match(m.text, reason); assert.equal(k.items.size, 0); assert.equal(r.restarts(), 1); } finally { o.done(); await r.done(); }
  }
});

test("what the owner reads when the old state did not come back never says that it did", () => {
  const source = readFileSync(join(root, "signed-list/owner.mts"), "utf8"), reasons = source.slice(source.indexOf("const REASONS"), source.indexOf("const day ="));
  assert.ok(reasons.indexOf("NOT-BACK") > 0 && reasons.indexOf("NOT-BACK") < reasons.indexOf("/^not back/"));
  // Only the router's own program says "not back", after it has put the old list back itself.
  assert.doesNotMatch(source, /new Error\("not back/); assert.match(source, /new Error\("not confirmed: /); assert.match(reasons, /\^not confirmed\/, "[^"]*確かめられませんでした/);
  assert.doesNotMatch(source, /"-J", "gad"/, "the short name signs in as root (AWAI-5046)");
});

test("the line does its work also through a link and from a read-only copy, and never ends without a word", async () => {
  const dir = mkdtempSync(join(tmpdir(), "signed-list-link-")), link = join(dir, "link.mts"); symlinkSync(join(root, "signed-list/owner.mts"), link);
  try { const c = spawn(process.execPath, ["--no-warnings", link, "no-such-word"], { stdio: ["ignore", "pipe", "ignore"] }); let out = ""; c.stdout.on("data", (d) => { out += d; }); assert.equal(await new Promise((r) => c.on("close", r)), 2); assert.match(out, /look か back/); } finally { rmSync(dir, { recursive: true }); }
});

test("a router that keeps the newest list goes on with it when an older one comes back, also after a restart", () => {
  const dir = mkdtempSync(join(tmpdir(), "signed-list-newest-")), path = join(dir, "list.json"), s = throwawaySigner(), other = throwawaySigner(), base = JSON.parse(readFileSync(join(root, "signed-list/machines.json"), "utf8")) as Machines, less = { ...base, peers: base.peers.slice(1) }, gone = base.peers[0]!;
  let tick = 0; const put = (text: string): void => { writeFileSync(path, text); utimesSync(path, ++tick, tick); };
  const gate = (o: { keepNewest?: boolean; spki?: string } = {}) => new KekkaiGateTracker({ enabled: true, snapshotPath: path, format: "signed-netmap-v2", requireSignature: true, authoritySpki: o.spki ?? s.spki, keepNewest: o.keepNewest ?? true }, Date.now);
  const old = signedList(base, 1, s, Date.now()), next = signedList(less, 2, s, Date.now()), error = console.error, said: string[] = []; console.error = (x: string) => { said.push(x); };
  try {
    const g = gate(); put(old); assert.equal(g.evaluateNode(gone).allowed, true); put(next); assert.equal(g.evaluateNode(gone).allowed, false);
    put(old); assert.equal(g.evaluateNode(gone).allowed, false, "the older list does not bring the machine back"); assert.equal(g.evaluateNode(less.peers[0]!).allowed, true, "and nobody else is refused"); assert.match(said.join(), /older_list_ignored/);
    assert.equal(gate().evaluateNode(gone).allowed, false, "after a restart"); assert.equal(gate({ keepNewest: false }).evaluateNode(gone).allowed, true, "the first router is as before");
    put("broken"); assert.equal(g.evaluateNode(less.peers[0]!).allowed, false, "a list that cannot be read is not replaced");
    put(signedList(base, 1, other, Date.now())); assert.equal(gate({ spki: other.spki }).evaluateNode(gone).allowed, true, "a new key begins anew");
    assert.ok(nextVersion(2, Date.now()) > 1_700_000_000); assert.equal(nextVersion(9e9, Date.now()), 9e9 + 1);
  } finally { console.error = error; rmSync(dir, { recursive: true }); }
});

test("when the copy cannot be written, an older list still does not count while the router runs", () => {
  const dir = mkdtempSync(join(tmpdir(), "signed-list-memory-")), path = join(dir, "list.json"), s = throwawaySigner(), base = JSON.parse(readFileSync(join(root, "signed-list/machines.json"), "utf8")) as Machines, gone = base.peers[0]!, error = console.error, said: string[] = []; console.error = (x: string) => { said.push(x); };
  try {
    mkdirSync(`${path}.newest.new`); const g = new KekkaiGateTracker({ enabled: true, snapshotPath: path, format: "signed-netmap-v2", requireSignature: true, authoritySpki: s.spki, keepNewest: true }, Date.now);
    writeFileSync(path, signedList({ ...base, peers: base.peers.slice(1) }, 2, s, Date.now())); utimesSync(path, 1, 1); assert.equal(g.evaluateNode(gone).allowed, false); assert.match(said.join(), /newest_list_not_kept/); assert.ok(!existsSync(`${path}.newest`));
    writeFileSync(path, signedList(base, 1, s, Date.now())); utimesSync(path, 2, 2); assert.equal(g.evaluateNode(gone).allowed, false);
  } finally { console.error = error; rmSync(dir, { recursive: true }); }
});

test("look shows the list that the router uses, also when an older file lies there; a first router shows its file", async () => {
  for (const keepNewest of [true, false]) {
    const s = throwawaySigner(), r = await router({ signer: s, keepNewest }), next = signedList(MACHINES, 5, s, Date.now());
    try {
      await onRouter("renew", r.place, { text: next, spki: s.spki }); assert.equal((await r.look()).list, next);
      writeFileSync(r.at("kekkai-netmap.signed.v2.json"), r.raw); const l = await r.look(); assert.equal(l.list, keepNewest ? next : r.raw); assert.deepEqual(l.refused, []);
    } finally { await r.done(); }
  }
});

test("the settings of the second router reach its gate", () => {
  const { kekkaiGate } = JSON.parse(readFileSync(join(root, "deploy/levi-lan/fleet-levi-lan.json"), "utf8")) as { kekkaiGate: { keepNewest?: boolean } }; assert.equal(kekkaiGate.keepNewest, true);
  assert.match(readFileSync(join(root, "router-service.mts"), "utf8"), /keepNewest: topologyKekkai\?\.keepNewest/);
});
