/**
 * Orca local gateway (murakumo-qwen4-mcp, 127.0.0.1:18236) on 21mbp: deploy from git, check by sha256.
 *
 *   node orca-gateway/install.mts verify            # read-only
 *   node orca-gateway/install.mts install [--restart]
 *   node orca-gateway/install.mts switch-label      # load network.awai.yamata.orca-gateway in place of the old label
 *   node orca-gateway/install.mts legacy            # old gateway names seen in the gateway log (read-only)
 *
 * switch-label unloads cloud.murakumo.qwen4-mcp-http and loads the yamata label
 * (both bind :18236, so they cannot run side by side), waits for /health, and on
 * failure loads the old label again. The old plist stays as rollback.
 *
 * install copies every repo file whose bytes differ, after saving the deployed
 * copy to <deploy dir>/rollback/<name>.<sha8>. It restarts the LaunchAgent only
 * with --restart and only when a file the running process loads changed.
 * Rollback: copy rollback/<name>.<sha8> back and kickstart the agent.
 * No secrets live in these files (ADR-0093): the router token is read into RAM
 * over ssh at runtime and MURAKUMO_API_KEY (the api.murakumo.cloud key), if set,
 * comes from the environment.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { summarizeLegacyLog } from "../names.mts";
import { LAUNCH_AGENT_LABEL, LEGACY_LAUNCH_AGENT_LABEL, WINDOW_OPENED } from "./names.mts";

const here = dirname(fileURLToPath(import.meta.url));

export const LABEL = LAUNCH_AGENT_LABEL;
export const PLIST_TEMPLATE = `${LABEL}.plist.template`;
export const PORT = 18236;

/**
 * Rollback copy kept during the dual-name window: the plist under the old label as
 * last installed from cloud-murakumo#375 / yamata#1 (same program, MURAKUMO_* env,
 * which the gateway still reads). Its bytes are no longer in git; verify checks them.
 */
export const LEGACY_PLIST_SHA256 = "6d343b3dab06357fa3dbcd967f5babef6062a50523370c916fd189e638b19b8a";

/** Files the gateway deploys, by name; all go to ~/.orca/tools/murakumo-qwen4-mcp/. */
export const gatewayFiles: readonly string[] = ["http-mcp.mts", "names.mts", "ssh-route.mts", "server.mts", "call.mts", "fleet-expect.mts", "verify-stability.mts"];

/** The files launchd runs; a change here needs a restart. */
export const runningFiles: ReadonlySet<string> = new Set(["http-mcp.mts", "names.mts", "ssh-route.mts", PLIST_TEMPLATE]);

/**
 * The label to restart, from the labels launchd has loaded. While the old label
 * still runs the gateway, install must not write the new plist: both have
 * RunAtLoad and bind :18236, so the next login would start two agents.
 */
export function activeLabel(isLoaded: (label: string) => boolean): string {
  return !isLoaded(LABEL) && isLoaded(LEGACY_LAUNCH_AGENT_LABEL) ? LEGACY_LAUNCH_AGENT_LABEL : LABEL;
}

const launchdDomain = `gui/${process.getuid?.() ?? 0}`;

function launchdLoaded(label: string): boolean {
  try {
    execFileSync("launchctl", ["print", `${launchdDomain}/${label}`], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

export function sha256(bytes: Buffer | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function renderPlist(template: string, home: string): string {
  if (!/^\/[A-Za-z0-9._/-]+$/.test(home)) throw new Error(`unsafe HOME: ${home}`);
  return template.replaceAll("__HOME__", home);
}

export interface Target {
  readonly name: string;
  readonly source: Buffer;
  readonly dest: string;
}

export function targets(home: string): Target[] {
  const deployDir = join(home, ".orca", "tools", "murakumo-qwen4-mcp");
  const list: Target[] = gatewayFiles.map((name) => ({ name, source: readFileSync(join(here, name)), dest: join(deployDir, name) }));
  const plist = renderPlist(readFileSync(join(here, PLIST_TEMPLATE), "utf8"), home);
  list.push({ name: PLIST_TEMPLATE, source: Buffer.from(plist), dest: join(home, "Library", "LaunchAgents", `${LABEL}.plist`) });
  return list;
}

function deployedSha(dest: string): string {
  return existsSync(dest) ? sha256(readFileSync(dest)) : "missing";
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const cmd = process.argv[2] ?? "verify";
  const home = homedir();
  const list = targets(home);
  if (cmd === "verify") {
    let bad = 0;
    const active = activeLabel(launchdLoaded);
    console.log(`active   ${active}`);
    for (const t of list) {
      if (t.name === PLIST_TEMPLATE && active !== LABEL) {
        console.log(`skipped  ${t.name} (${active} is loaded; switch-label changes that)`);
        continue;
      }
      const want = sha256(t.source);
      const got = deployedSha(t.dest);
      if (got !== want) bad += 1;
      console.log(`${got === want ? "match   " : "MISMATCH"} ${want} ${t.name}${got === want ? "" : ` deployed=${got}`}`);
    }
    const legacy = deployedSha(join(home, "Library", "LaunchAgents", `${LEGACY_LAUNCH_AGENT_LABEL}.plist`));
    const legacyOk = legacy === LEGACY_PLIST_SHA256;
    console.log(`${legacyOk ? "rollback" : "MISMATCH"} ${LEGACY_PLIST_SHA256} ${LEGACY_LAUNCH_AGENT_LABEL}.plist ${active === LABEL ? "(not loaded)" : "(loaded)"}${legacyOk ? "" : ` deployed=${legacy}`}`);
    process.exit(bad || !legacyOk ? 1 : 0);
  } else if (cmd === "install") {
    let needsRestart = false;
    const active = activeLabel(launchdLoaded);
    for (const t of list) {
      if (t.name === PLIST_TEMPLATE && active !== LABEL) continue;
      const want = sha256(t.source);
      const got = deployedSha(t.dest);
      if (got === want) {
        console.log(`unchanged ${want} ${t.name}`);
        continue;
      }
      if (got !== "missing") {
        const rollbackDir = join(dirname(t.dest), t.name === PLIST_TEMPLATE ? ".murakumo-qwen4-mcp-rollback" : "rollback");
        mkdirSync(rollbackDir, { recursive: true });
        const keep = join(rollbackDir, `${t.name}.${got.slice(0, 8)}`);
        copyFileSync(t.dest, keep);
        console.log(`saved    ${got} -> ${keep}`);
      }
      writeFileSync(t.dest, t.source, { mode: 0o755 });
      console.log(`installed ${want} ${t.name}`);
      if (runningFiles.has(t.name)) needsRestart = true;
    }
    if (needsRestart && process.argv.includes("--restart")) {
      execFileSync("launchctl", ["kickstart", "-k", `${launchdDomain}/${active}`], { stdio: "inherit" });
      console.log(`restarted ${active}`);
    } else if (needsRestart) {
      console.log(`restart needed: launchctl kickstart -k gui/$(id -u)/${active}`);
    }
  } else if (cmd === "switch-label") {
    const domain = launchdDomain;
    const loaded = launchdLoaded;
    const plistDir = join(home, "Library", "LaunchAgents");
    const healthy = async (seconds: number): Promise<boolean> => {
      for (let i = 0; i < seconds; i++) {
        try {
          if ((await fetch(`http://127.0.0.1:${PORT}/health`, { signal: AbortSignal.timeout(1000) })).ok) return true;
        } catch {
          /* not up yet */
        }
        await new Promise((r) => setTimeout(r, 1000));
      }
      return false;
    };
    if (loaded(LABEL)) {
      console.log(`already loaded ${LABEL}; nothing to switch`);
      process.exit(0);
    }
    const plist = list.find((t) => t.name === PLIST_TEMPLATE)!;
    if (deployedSha(plist.dest) !== sha256(plist.source)) writeFileSync(plist.dest, plist.source, { mode: 0o755 });
    const t0 = Date.now();
    if (loaded(LEGACY_LAUNCH_AGENT_LABEL)) execFileSync("launchctl", ["bootout", `${domain}/${LEGACY_LAUNCH_AGENT_LABEL}`]);
    execFileSync("launchctl", ["bootstrap", domain, join(plistDir, `${LABEL}.plist`)]);
    if (await healthy(30)) {
      console.log(`switched to ${LABEL}: /health ok after ${Date.now() - t0} ms; rollback plist kept at ${join(plistDir, `${LEGACY_LAUNCH_AGENT_LABEL}.plist`)}`);
      process.exit(0);
    }
    console.error(`${LABEL} /health failed; rolling back`);
    try {
      execFileSync("launchctl", ["bootout", `${domain}/${LABEL}`]);
    } catch {
      /* already gone */
    }
    execFileSync("launchctl", ["bootstrap", domain, join(plistDir, `${LEGACY_LAUNCH_AGENT_LABEL}.plist`)]);
    console.error(`rolled back to ${LEGACY_LAUNCH_AGENT_LABEL}: healthy=${await healthy(30)}`);
    process.exit(1);
  } else if (cmd === "legacy") {
    const log = join(home, ".orca", "tools", "murakumo-qwen4-mcp", "logs", "stdout.log");
    const text = existsSync(log) ? readFileSync(log, "utf8") : "";
    // A log newer than the window (rotated or removed) only covers time since it began.
    const born = existsSync(log) ? statSync(log).birthtime.toISOString() : new Date().toISOString();
    const summary = summarizeLegacyLog(text, born > WINDOW_OPENED ? born : WINDOW_OPENED);
    console.log(JSON.stringify({ log: "logs/stdout.log", windowOpened: WINDOW_OPENED, ...summary }, null, 2));
  } else {
    console.error("usage: install.mts verify | install [--restart] | switch-label | legacy");
    process.exit(2);
  }
}
