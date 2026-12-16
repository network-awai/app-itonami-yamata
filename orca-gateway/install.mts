/**
 * Orca local gateway (murakumo-qwen4-mcp, 127.0.0.1:18236) on 21mbp: deploy from git, check by sha256.
 *
 *   node packages/api/tools/orca-local-gateway/install.mts verify            # read-only
 *   node packages/api/tools/orca-local-gateway/install.mts install [--restart]
 *
 * install copies every repo file whose bytes differ, after saving the deployed
 * copy to <deploy dir>/rollback/<name>.<sha8>. It restarts the LaunchAgent only
 * with --restart and only when a file the running process loads changed.
 * Rollback: copy rollback/<name>.<sha8> back and kickstart the agent.
 * No secrets live in these files (ADR-0093): the router token is read into RAM
 * over ssh at runtime and MURAKUMO_API_KEY, if set, comes from the environment.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

export const LABEL = "cloud.murakumo.qwen4-mcp-http";
export const PLIST_TEMPLATE = "cloud.murakumo.qwen4-mcp-http.plist.template";

/** Files the gateway deploys, by name; all go to ~/.orca/tools/murakumo-qwen4-mcp/. */
export const gatewayFiles: readonly string[] = ["http-mcp.mts", "server.mts", "call.mts", "verify-stability.mts"];

/** The file launchd runs; a change here needs a restart. */
export const runningFiles: ReadonlySet<string> = new Set(["http-mcp.mts", PLIST_TEMPLATE]);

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
    for (const t of list) {
      const want = sha256(t.source);
      const got = deployedSha(t.dest);
      if (got !== want) bad += 1;
      console.log(`${got === want ? "match   " : "MISMATCH"} ${want} ${t.name}${got === want ? "" : ` deployed=${got}`}`);
    }
    process.exit(bad ? 1 : 0);
  } else if (cmd === "install") {
    let needsRestart = false;
    for (const t of list) {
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
      const uid = process.getuid?.() ?? 0;
      execFileSync("launchctl", ["kickstart", "-k", `gui/${uid}/${LABEL}`], { stdio: "inherit" });
      console.log(`restarted ${LABEL}`);
    } else if (needsRestart) {
      console.log(`restart needed: launchctl kickstart -k gui/$(id -u)/${LABEL}`);
    }
  } else {
    console.error("usage: install.mts verify | install [--restart]");
    process.exit(2);
  }
}
