/**
 * The tunnel of the second router (AWAI-5082). An agent runs this after the owner's line (keys.mts) and after
 * `deployed.mts install --machine levi-lan`.
 *
 *   node second-router/tunnel.mts look     # changes nothing
 *   node second-router/tunnel.mts start    # fetches cloudflared by its digest, starts it, waits for a connection; or takes it back
 *   node second-router/tunnel.mts stop     # stops it and removes the program; the token stays for keys.mts back
 *
 * A tunnel that stands lets nobody in by itself: only the API can use it, and only when a version of it is bound to it.
 */
import { readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { LAUNCH_AGENT_LABEL } from "../names.mts";
import { send } from "../signed-list/owner.mts";
import { REAL, TUNNEL_LABEL, wayTo } from "./keys.mts";
import type { TunnelPlace } from "./on-tunnel.mts";

const VERSION = "2026.12.2";
export const TUNNEL: TunnelPlace = {
  dir: REAL.dir, label: TUNNEL_LABEL, router: LAUNCH_AGENT_LABEL, port: 18231, readyMs: 60_000, version: VERSION,
  // The digest of the .tgz. The release notes name another one: that of the program inside it. With a new version, check the signature of Cloudflare once (codesign).
  url: `https://github.com/cloudflare/cloudflared/releases/download/${VERSION}/cloudflared-darwin-arm64.tgz`, sha256: "9a01239dc2fbdb1af4b7ea7230db612069ae2e6a2ca4466ee70e18b04b7156e3",
};
if (import.meta.main ?? (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))) {
  const step = process.argv[2] ?? "look"; if (!["look", "start", "stop"].includes(step) || process.argv.length > 3) { console.error("usage: tunnel.mts look|start|stop"); process.exit(2); }
  try {
    const m = REAL.second, program = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "on-tunnel.mts"), "utf8");
    console.log(JSON.stringify({ machine: m, step, ...(await send(await wayTo(REAL.ways(m)), REAL.node(m), program, `onTunnel(${JSON.stringify(step)}, ${JSON.stringify(TUNNEL)})`, 300_000) as object) }, null, 2));
  } catch (e) { console.error(e instanceof Error ? e.message : "failed"); process.exit(1); }
}
