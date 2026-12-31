/**
 * What runs on dan-lan (and, with a second router, on levi-lan) for the yamata fleet router, and whether it equals git.
 *
 *   node deployed.mts manifest      # repo sha256 of every deployed file
 *   node deployed.mts verify        # ssh dan-lan, compare sha256 (read-only)
 *   node deployed.mts deploy        # VALIDATE_ONLY: lists the files that differ and the plan digest
 *   node deployed.mts deploy <digest>  # backs up, copies those files, restarts, probes; restores the backup on failure
 *   node deployed.mts switch-label  # load network.awai.yamata.router in place of the old label
 *   node deployed.mts legacy        # old router names seen in the router log (read-only)
 *
 * The second router (AWAI-5082). `--machine levi-lan` works with manifest, verify, deploy and these two:
 *   node deployed.mts install --machine levi-lan [digest]    # first time: shows the plan, or copies, starts and waits for the lanes
 *   node deployed.mts uninstall --machine levi-lan [digest]  # stops it and removes what install copied; secrets stay
 * Without --machine everything is about dan-lan, as before. dan-lan is never installed or uninstalled.
 *
 * switch-label unloads cloud.murakumo.inference.router and loads the yamata label
 * (both bind :18230, so they cannot run side by side), waits for :18230, and on
 * failure loads the old label again. The old plist stays on the host as rollback.
 *
 * `verify` only runs `shasum -a 256` on the host. It never reads token, key or
 * known_hosts files and never copies anything (ADR-0093). Exit 1 on any mismatch.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { filesOf } from "./dan-fleet-supervisor.mts";
import { sshRoutes, type SshRoute } from "./orca-gateway/ssh-route.mts";
import { LAUNCH_AGENT_LABEL, LEGACY_LAUNCH_AGENT_LABEL, summarizeLegacyLog, WINDOW_OPENED } from "./names.mts";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = here;

export const HOST = "dan-lan";
/** Machines that may run the router. All have the same user and the same folders. */
export const MACHINES = [HOST, "levi-lan"] as const;
export type Machine = (typeof MACHINES)[number];
export const ROUTER_DIR = "/Users/node/Library/Application Support/MurakumoInference/router";
export const LAUNCH_AGENT = `/Users/node/Library/LaunchAgents/${LAUNCH_AGENT_LABEL}.plist`;
export const ROUTER_PORT = 18230;

export interface DeployedFile {
  readonly repoPath: string;
  readonly hostPath: string;
}

const settingsOf = (m: Machine): string => `deploy/${m}/${filesOf(m).fleet}`;

/** Every file the running router loads, mapped to its committed source. */
export const deployedFilesOf = (m: Machine): readonly DeployedFile[] => [
  { repoPath: "dan-fleet-supervisor.mts", hostPath: `${ROUTER_DIR}/dan-fleet-supervisor.mts` },
  { repoPath: "router-service.mts", hostPath: `${ROUTER_DIR}/router-service.mts` },
  { repoPath: "router.mts", hostPath: `${ROUTER_DIR}/router.mts` },
  { repoPath: "door.mts", hostPath: `${ROUTER_DIR}/door.mts` },
  { repoPath: "kekkai-gate.mts", hostPath: `${ROUTER_DIR}/kekkai-gate.mts` },
  { repoPath: "node-7735hs.mts", hostPath: `${ROUTER_DIR}/node-7735hs.mts` },
  { repoPath: settingsOf(m), hostPath: `${ROUTER_DIR}/${filesOf(m).fleet}` },
  { repoPath: "names.mts", hostPath: `${ROUTER_DIR}/names.mts` },
  { repoPath: `deploy/${m}/network.awai.yamata.router.plist`, hostPath: LAUNCH_AGENT },
];
export const deployedFiles = deployedFilesOf(HOST);

/**
 * Rollback copy kept on the host during the dual-name window: the plist under the
 * old label, unchanged since kotoba-lang/murakumo#727 (same program and paths).
 * Its bytes are no longer in git; verify checks the host copy still has them.
 */
export const legacyLaunchAgent = {
  hostPath: `/Users/node/Library/LaunchAgents/${LEGACY_LAUNCH_AGENT_LABEL}.plist`,
  sha256: "0f6859a97433350b12d1c6c960e1d9df8f6b7d49ac77d056a0fe5dfdcda0147f",
} as const;

/** Router logs that carry legacy_name_seen lines (no bodies, values or callers). */
export const ROUTER_LOG = `${ROUTER_DIR}/service.stdout.log`;

/**
 * Host-local, not secret, not in git: LAN tunnel targets. Its shape is
 * deploy/dan-lan/tunnels-dan-lan.example.json (documentation addresses).
 */
export const hostLocalFiles: readonly string[] = ["tunnels-dan-lan.json", "kekkai-netmap.signed.v2.json", "backups-pre-list", "door.json"];

/**
 * Host files with secrets: they stay on the host and are never read by tools here.
 * The supervisor and config reference them by path only.
 */
export const hostSecretFiles: readonly string[] = [
  "origin-token",
  "cloudflare-tunnel-token",
  "ssh-key",
  "ssh-key.pub",
  "known_hosts",
];

/** What has to lie on a new machine before the router is installed. The owner's step puts it there (AWAI-5082); only the names are looked at. */
export const neededBefore = (m: Machine): readonly string[] => ["origin-token", "ssh-key", "known_hosts", filesOf(m).tunnels, "kekkai-netmap.signed.v2.json"];

export interface DeadFile {
  readonly name: string;
  readonly sha256: string;
  readonly backupInGit: boolean;
  readonly note: string;
}

/**
 * Dead code observed on dan-lan 2026-12-16 (no process runs it; launchd runs the
 * supervisor above). None has a byte copy in git: they are .mjs (zero .sh/.mjs) and
 * router-service.mjs* hardcode the LAN addresses that tunnels-dan-lan.json keeps out
 * of git, and scrubbing them would change the bytes these sha256 values pin. So none
 * is removed from the host. Recorded here so a later removal can check bytes first.
 */
export const deadFiles: readonly DeadFile[] = [
  { name: "router-service.mjs", sha256: "a8831b64a520429f664525ada78c3773050e3b6642cad22ae4b8e9fd0b64e7b6", backupInGit: false, note: "replaced by router-service.mts (#720)" },
  { name: "router-service.mjs.bak-20261207", sha256: "dad6fde7c1a26ea34ffe1a87f6eb7974a268673a5d7682b0126a8299eb3b75a9", backupInGit: false, note: "dated edit-in-place copy" },
  { name: "router-service.mjs.bak-20261207-item866", sha256: "355d2f5b3f31d534a429f83af0ecd32d617ac176c9718a3807d5ef5be915d8f3", backupInGit: false, note: "dated edit-in-place copy" },
  { name: "router-service.mjs.bak-20261208-pre5", sha256: "73c5d97cb41f1d68fc99e3b385ed761dfb0d2be7de62b505e284efb088780ed7", backupInGit: false, note: "dated edit-in-place copy" },
  { name: "router-service.mjs.bak-20261208-pre8", sha256: "ca52a14a447364d34a404a94a154fa8c1d4af8014b4249774827603bcb886c14", backupInGit: false, note: "dated edit-in-place copy" },
  { name: "mac-mini-router.mjs", sha256: "6449c09f6b19bd4654dc4c91e2abd122aaf3a6052eb7f2feae4a600339751163", backupInGit: false, note: "replaced by router.mts (#720)" },
  { name: "mac-mini-router.mjs.bak-20261207", sha256: "c7f7dd8e2bd4fa52be8ee603ba01377756a1c32eb8151e2891d8fd927da1fe4d", backupInGit: false, note: "dated edit-in-place copy" },
  { name: "mac-mini-router.mjs.bak-20261208", sha256: "dbf8fd628b169fa9ba80d7df8abcc92858ac0b77c641619680d51fcf3ae7b7c3", backupInGit: false, note: "dated edit-in-place copy" },
  { name: "mac-mini-router.mjs.bak-20261210-awai4366", sha256: "a1b79a710864ab2276bcfd4a672831d798e3d64a93ad183e0bc71f466e66c38e", backupInGit: false, note: "dated edit-in-place copy" },
];

export function repoSha256(repoPath: string): string {
  return createHash("sha256").update(readFileSync(join(repoRoot, repoPath))).digest("hex");
}

let machine: Machine = HOST;
const routes = new Map<Machine, SshRoute>();
/** The first route that answers: the Lab LAN, or through the jump host when this Mac is elsewhere. */
function hostRoute(): SshRoute {
  const known = routes.get(machine);
  if (known) return known;
  for (const r of sshRoutes(machine)) {
    try {
      // Through the jump host a sign-in took 6 to 12 seconds on 31 December, so only the direct route is given up early.
      execFileSync("ssh", ["-o", "BatchMode=yes", "-o", `ConnectTimeout=${r.name === "direct" ? 5 : 20}`, ...r.args, "true"], { stdio: "ignore" });
      routes.set(machine, r);
      return r;
    } catch {}
  }
  throw new Error(`${machine} cannot be reached on any route`);
}

function ssh(...args: string[]): string {
  return execFileSync("ssh", ["-o", "BatchMode=yes", "-o", "ConnectTimeout=20", ...hostRoute().args, ...args], { encoding: "utf8" });
}

export interface DeployPlan {
  readonly host: string;
  readonly files: readonly { readonly repoPath: string; readonly from: string; readonly to: string }[];
}
/** Files whose host copy differs from git. `from` is part of the plan, so a host changed in between voids it. */
export function planDeploy(hostSha: ReadonlyMap<string, string>, repoSha: (repoPath: string) => string = repoSha256, m: Machine = HOST): { readonly plan: DeployPlan; readonly digest: string } {
  const files = deployedFilesOf(m)
    .map((f) => ({ repoPath: f.repoPath, from: hostSha.get(f.hostPath) ?? "missing", to: repoSha(f.repoPath) }))
    .filter((f) => f.from !== f.to);
  const plan = { host: m, files };
  return { plan, digest: createHash("sha256").update(JSON.stringify(plan)).digest("hex") };
}

/**
 * The public half that the router trusts for its signed list changes on the host first (signed-list/owner.mts) and comes
 * into git afterwards. In between, a deploy of the settings would put the old one back, and the router would refuse every
 * machine until the backup is restored. So the two have to agree before the settings are copied.
 */
export function sameListKey(hostSettings: string, repoSettings: string): boolean {
  const key = (text: string): unknown => (JSON.parse(text) as { kekkaiGate?: { authoritySpki?: unknown } }).kekkaiGate?.authoritySpki;
  return key(hostSettings) === key(repoSettings);
}

export interface NewMachine {
  /** Names in the router's folder. */
  readonly names: readonly string[];
  /** Files of ours, or a LaunchAgent, that are there already. */
  readonly present: readonly string[];
  readonly loaded: boolean;
  readonly portTaken: boolean;
  readonly freeMiB: number;
  /** Machines of its settings that another router sees ready at this moment. */
  readonly expected: number;
}
/** Under this much memory the models of a machine come first (AWAI-5082). The router and its connections need about 120 MiB. */
export const MIN_FREE_MIB = 1024 + 120;
/** Why the router may not be put on this machine now. Empty: it may. */
export function notReadyFor(m: Machine, at: NewMachine): readonly string[] {
  const why: string[] = [];
  if (m === HOST) why.push(`${HOST} has its router; use deploy`);
  if (at.loaded || at.present.length) why.push("a router, or a part of one, is there already; use deploy or uninstall");
  if (at.portTaken) why.push(`port ${ROUTER_PORT} is taken`);
  const missing = neededBefore(m).filter((n) => !at.names.includes(n));
  if (missing.length) why.push(`missing on the machine: ${missing.join(", ")}`);
  if (at.freeMiB < MIN_FREE_MIB) why.push(`only ${at.freeMiB} MiB of memory can be had, ${MIN_FREE_MIB} are needed`);
  if (at.expected === 0) why.push("no machine is ready at the first router, so nothing could be compared");
  return why;
}
/** Memory that can be had at once, from vm_stat: free, speculative, inactive and purgeable pages. */
export function freeMiBOf(vmStat: string): number {
  const size = Number(/page size of (\d+) bytes/.exec(vmStat)?.[1]);
  const pages = ["free", "speculative", "inactive", "purgeable"].map((n) => Number(new RegExp(`Pages ${n}:\\s+(\\d+)\\.`).exec(vmStat)?.[1]));
  const sum = pages.reduce((a, b) => a + b, 0) * size;
  if (!Number.isFinite(sum)) throw new Error("vm_stat cannot be read");
  return Math.floor(sum / 1024 / 1024);
}

/** Whether a command on the host says yes. A connection that fails (ssh ends with 255) is an error and not a no. */
function sshOk(...args: string[]): boolean {
  try {
    ssh(...args);
    return true;
  } catch (e) {
    if (((e as { status?: unknown }).status ?? 255) === 255) throw new Error(`no answer from ${machine}`);
    return false;
  }
}
/** The words of a failed command would name its arguments and addresses; our own errors do not. */
const wordsOf = (e: unknown): string => (e instanceof Error && !e.message.startsWith("Command failed") ? e.message.split("\n")[0]! : `a command on ${machine} failed`);

function hostSha256(paths: readonly string[]): Map<string, string> {
  // A file the host does not have yet is left out of the map; shasum then ends with 1.
  const out = ssh("shasum", "-a", "256", ...paths.map((p) => `'${p}'`), "2>/dev/null", "||", "true");
  const map = new Map<string, string>();
  for (const line of out.trim().split("\n")) {
    const m = /^([0-9a-f]{64}) {2}(.+)$/.exec(line);
    if (m) map.set(m[2], m[1]);
  }
  return map;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const named = args.indexOf("--machine");
  if (named >= 0) {
    const m = MACHINES.find((x) => x === args[named + 1]);
    if (!m) throw new Error(`--machine is one of ${MACHINES.join(", ")}`);
    machine = m;
    args.splice(named, 2);
  }
  // `--machine=levi-lan` would otherwise be passed over, and the call would be about dan-lan.
  const unknown = args.find((a) => a.startsWith("--"));
  if (unknown) throw new Error(`unknown argument ${unknown}; the machine is given as two words: --machine levi-lan`);
  const [cmd = "manifest", given] = args;
  if (machine !== HOST && ["switch-label", "legacy"].includes(cmd)) throw new Error(`${cmd} is about ${HOST} only`);
  const files = deployedFilesOf(machine);
  const plannedOn = (sha: ReadonlyMap<string, string>) => planDeploy(sha, repoSha256, machine);
  /** Machines with a ready lane as the router on this host sees them, by name. */
  const readyPeers = (): readonly string[] => {
    try {
      // The host reads its own token into curl's stdin: it is in no argument list and does not come here.
      const body = JSON.parse(ssh(`printf 'header = "authorization: Bearer %s"' "$(cat '${ROUTER_DIR}/origin-token')" | curl -s -m 5 -K - http://127.0.0.1:${ROUTER_PORT}/health`)) as { peers?: Record<string, { lanes: Record<string, { ready: boolean }> }> };
      return Object.entries(body.peers ?? {}).filter(([, p]) => Object.values(p.lanes).some((l) => l.ready)).map(([n]) => n);
    } catch {
      return [];
    }
  };
  const readyLanes = (): number => readyPeers().length;
  const copyFiles = (which: readonly DeployedFile[]): void => {
    for (const f of which) execFileSync("ssh", ["-o", "BatchMode=yes", ...hostRoute().args, `cat > '${f.hostPath}.new' && mv '${f.hostPath}.new' '${f.hostPath}'`], { input: readFileSync(join(repoRoot, f.repoPath)) });
    if (plannedOn(hostSha256(files.map((f) => f.hostPath))).plan.files.length) throw new Error("the host does not equal git after the copy");
  };
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const listening = () => sshOk("/usr/sbin/lsof", "-nP", `-iTCP:${ROUTER_PORT}`, "-sTCP:LISTEN");
  const waitListening = async (seconds: number): Promise<boolean> => {
    for (let i = 0; i < seconds; i++) {
      try {
        if (listening()) return true;
      } catch {} // asked again
      await sleep(1000);
    }
    return false;
  };
  if (cmd === "manifest") {
    for (const f of files) console.log(`${repoSha256(f.repoPath)}  ${f.repoPath} -> ${machine}:${f.hostPath}`);
  } else if (cmd === "verify") {
    const host = hostSha256(files.map((f) => f.hostPath));
    let bad = 0;
    for (const f of files) {
      const want = repoSha256(f.repoPath);
      const got = host.get(f.hostPath) ?? "missing";
      const ok = got === want;
      if (!ok) bad += 1;
      console.log(`${ok ? "match   " : "MISMATCH"} ${want} ${got === want ? "" : `host=${got} `}${relative(".", join(repoRoot, f.repoPath))}`);
    }
    if (machine !== HOST) process.exit(bad ? 1 : 0);
    const legacy = hostSha256([legacyLaunchAgent.hostPath]).get(legacyLaunchAgent.hostPath) ?? "missing";
    const legacyOk = legacy === legacyLaunchAgent.sha256;
    console.log(`${legacyOk ? "rollback" : "MISMATCH"} ${legacyLaunchAgent.sha256} ${legacyOk ? "" : `host=${legacy} `}${LEGACY_LAUNCH_AGENT_LABEL}.plist (not loaded)`);
    process.exit(bad || !legacyOk ? 1 : 0);
  } else if (cmd === "deploy") {
    const { plan, digest } = plannedOn(hostSha256(files.map((f) => f.hostPath)));
    if (plan.files.length === 0) {
      console.log("nothing to deploy: the host equals git");
      process.exit(0);
    }
    if (given !== digest) {
      console.log(JSON.stringify({ mode: "VALIDATE_ONLY", plan, digest }, null, 2));
      process.exit(given ? 1 : 0);
    }
    if (plan.files.some((f) => f.repoPath.endsWith(".plist"))) throw new Error("a changed LaunchAgent is not deployed by this command");
    const settings = settingsOf(machine);
    for (const f of files.filter((d) => d.repoPath === settings && plan.files.some((p) => p.repoPath === settings && p.from !== "missing"))) {
      if (!sameListKey(ssh("cat", `'${f.hostPath}'`), readFileSync(join(repoRoot, f.repoPath), "utf8"))) throw new Error("the host trusts another key for its signed list than git does: bring authoritySpki of the host into git first (signed-list)");
    }
    const service = `gui/${ssh("id", "-u").trim()}/${LAUNCH_AGENT_LABEL}`;
    const restart = async (want: number): Promise<number> => {
      ssh("launchctl", "kickstart", "-k", service);
      let lanes = 0;
      for (let i = 0; i < 30 && lanes < want; i++) {
        await sleep(1000);
        lanes = readyLanes();
      }
      return lanes;
    };
    const before = readyLanes();
    if (before === 0) throw new Error("the running router reports no ready lane; not deploying onto a broken host");
    const changed = files.filter((f) => plan.files.some((p) => p.repoPath === f.repoPath));
    const backup = `${ROUTER_DIR}/backups-pre-${digest.slice(0, 12)}`;
    ssh("mkdir", "-p", `'${backup}'`);
    const isNew = (f: DeployedFile): boolean => plan.files.some((p) => p.repoPath === f.repoPath && p.from === "missing");
    for (const f of changed) if (!isNew(f)) ssh("cp", "-p", `'${f.hostPath}'`, `'${backup}/'`);
    let lanes = 0;
    try {
      copyFiles(changed);
      lanes = await restart(before);
      if (lanes < before) throw new Error(`only ${lanes} of ${before} lanes came back`);
    } catch (e) {
      for (const f of changed) isNew(f) ? ssh("rm", "-f", `'${f.hostPath}'`) : ssh("cp", "-p", `'${backup}/${f.hostPath.split("/").at(-1)}'`, `'${f.hostPath}'`);
      console.error(`${(e as Error).message}; the backup is restored, ${await restart(before)} of ${before} lanes ready`);
      process.exit(1);
    }
    console.log(JSON.stringify({ mode: "VALIDATE_AND_EXECUTE", digest, files: plan.files.map((f) => f.repoPath), lanesBefore: before, lanesAfter: lanes, backup: backup.split("/").at(-1) }, null, 2));
  } else if (cmd === "install" || cmd === "uninstall") {
    const domain = `gui/${ssh("id", "-u").trim()}`;
    const service = `${domain}/${LAUNCH_AGENT_LABEL}`;
    const loaded = (): boolean => sshOk("launchctl", "print", service);
    const remove = async (): Promise<void> => {
      try {
        // bootout may end with an error while the job is still stopping. What is there afterwards decides, not its answer.
        if (loaded()) sshOk("launchctl", "bootout", service);
        for (let i = 0; i < 15 && (loaded() || listening()); i++) await sleep(1000);
        ssh("rm", "-f", ...files.flatMap((f) => [`'${f.hostPath}'`, `'${f.hostPath}.new'`]));
        if (loaded() || listening()) throw new Error("the router still runs");
        if (hostSha256(files.map((f) => f.hostPath)).size) throw new Error("a part of the router is still there");
      } catch (e) {
        throw new Error(`NOT-BACK: ${wordsOf(e)}; run: node deployed.mts uninstall --machine ${machine}`);
      }
    };
    const removeOrEnd = async (): Promise<void> => {
      try {
        await remove();
      } catch (e) {
        console.error(wordsOf(e));
        process.exit(2);
      }
    };
    const sha = hostSha256(files.map((f) => f.hostPath));
    if (cmd === "uninstall") {
      if (machine === HOST) throw new Error(`${HOST} is the first router; it is not removed by this command`);
      const plan = { host: machine, remove: files.map((f) => ({ path: f.hostPath, sha256: sha.get(f.hostPath) ?? "missing" })), loaded: loaded() };
      const digest = createHash("sha256").update(JSON.stringify(plan)).digest("hex");
      if (given !== digest) {
        console.log(JSON.stringify({ mode: "VALIDATE_ONLY", plan, digest }, null, 2));
        process.exit(given ? 1 : 0);
      }
      await removeOrEnd();
      console.log(JSON.stringify({ mode: "VALIDATE_AND_EXECUTE", digest, removed: sha.size, stays: "secrets, tunnel table, signed list, logs and backups of a deploy" }, null, 2));
      process.exit(0);
    }
    const target = machine;
    const own = new Set((JSON.parse(readFileSync(join(repoRoot, settingsOf(machine)), "utf8")) as { peers: { node: string }[] }).peers.map((p) => p.node));
    const names = ssh(`ls -1 '${ROUTER_DIR}' 2>/dev/null || true`).split("\n").filter(Boolean);
    const taken = listening();
    const isLoaded = loaded();
    const freeMiB = freeMiBOf(ssh("vm_stat"));
    machine = HOST; // the first router says how many machines can be expected at this moment
    const expected = readyPeers().filter((n) => own.has(n)).length;
    machine = target;
    const why = notReadyFor(machine, { names, present: [...sha.keys()], loaded: isLoaded, portTaken: taken, freeMiB, expected });
    const { plan, digest } = plannedOn(sha);
    if (given !== digest || why.length) {
      console.log(JSON.stringify({ mode: "VALIDATE_ONLY", plan, freeMiB, expected, notReady: why, digest }, null, 2));
      process.exit(given || why.length ? 1 : 0);
    }
    let lanes = 0;
    try {
      copyFiles(files);
      ssh("launchctl", "bootstrap", domain, `'${LAUNCH_AGENT}'`);
      for (let i = 0; i < Number(process.env.YAMATA_INSTALL_WAIT_SEC || 45) && lanes < expected; i++) {
        await sleep(1000);
        lanes = readyPeers().filter((n) => own.has(n)).length;
      }
      if (lanes < expected) throw new Error(`only ${lanes} of ${expected} machines are ready`);
    } catch (e) {
      console.error(wordsOf(e));
      await removeOrEnd();
      console.error("the router is stopped and the copied files are removed again");
      process.exit(1);
    }
    let freeMiBAfter: number | "unmeasured" = "unmeasured";
    try {
      freeMiBAfter = freeMiBOf(ssh("vm_stat"));
    } catch {} // the router runs; only the figure is missing
    console.log(JSON.stringify({ mode: "VALIDATE_AND_EXECUTE", digest, machine, lanes, expected, freeMiBBefore: freeMiB, freeMiBAfter }, null, 2));
  } else if (cmd === "switch-label") {
    const uid = ssh("id", "-u").trim();
    const domain = `gui/${uid}`;
    const loaded = (label: string) => sshOk("launchctl", "print", `${domain}/${label}`);
    if (loaded(LAUNCH_AGENT_LABEL)) {
      console.log(`already loaded ${LAUNCH_AGENT_LABEL}; nothing to switch`);
      process.exit(0);
    }
    const t0 = Date.now();
    if (loaded(LEGACY_LAUNCH_AGENT_LABEL)) ssh("launchctl", "bootout", `${domain}/${LEGACY_LAUNCH_AGENT_LABEL}`);
    for (let i = 0; i < 15 && listening(); i++) await sleep(1000);
    ssh("launchctl", "bootstrap", domain, `'${LAUNCH_AGENT}'`);
    if (await waitListening(45)) {
      console.log(`switched to ${LAUNCH_AGENT_LABEL}: :${ROUTER_PORT} listening after ${Date.now() - t0} ms; rollback plist kept at ${legacyLaunchAgent.hostPath}`);
      process.exit(0);
    }
    console.error(`${LAUNCH_AGENT_LABEL} did not listen on :${ROUTER_PORT}; rolling back`);
    sshOk("launchctl", "bootout", `${domain}/${LAUNCH_AGENT_LABEL}`);
    ssh("launchctl", "bootstrap", domain, `'${legacyLaunchAgent.hostPath}'`);
    console.error(`rolled back to ${LEGACY_LAUNCH_AGENT_LABEL}: listening=${await waitListening(45)}`);
    process.exit(1);
  } else if (cmd === "legacy") {
    const text = ssh("grep", "-h", "legacy_name_seen", `'${ROUTER_LOG}'`, "||", "true");
    // A log newer than the window (rotated or removed) only covers time since it began.
    const born = new Date(Number(ssh("stat", "-f", "%B", `'${ROUTER_LOG}'`).trim()) * 1000).toISOString();
    const summary = summarizeLegacyLog(text, born > WINDOW_OPENED ? born : WINDOW_OPENED);
    console.log(JSON.stringify({ host: HOST, log: "service.stdout.log", windowOpened: WINDOW_OPENED, ...summary }, null, 2));
  } else {
    console.error("usage: deployed.mts manifest|verify|deploy [digest]|install [digest]|uninstall [digest]|switch-label|legacy [--machine levi-lan]");
    process.exit(2);
  }
}
