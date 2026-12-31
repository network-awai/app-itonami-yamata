/**
 * Starts and stops the tunnel of the second router, on levi itself (AWAI-5082). It arrives there over ssh's stdin. A start
 * that does not reach Cloudflare is taken back here, so a broken connection to levi leaves no half of it.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface TunnelPlace {
  readonly dir: string; readonly label: string; readonly router: string; readonly port: number;
  readonly url: string; readonly sha256: string; readonly version: string;
  readonly readyMs: number; readonly home?: string; readonly launchctl?: string;
}
export interface TunnelLook { readonly token: boolean; readonly router: boolean; readonly loaded: boolean; readonly files: readonly string[]; readonly connections: number }

export async function onTunnel(step: "look" | "start" | "stop", p: TunnelPlace): Promise<TunnelLook> {
  const home = p.home ?? homedir(), dir = p.dir.startsWith("~/") ? join(home, p.dir.slice(2)) : p.dir, agents = join(home, "Library/LaunchAgents"), plist = join(agents, `${p.label}.plist`), program = join(dir, "cloudflared"), token = join(dir, "cloudflare-tunnel-token"), ours = [program, plist];
  const domain = `gui/${process.getuid!()}`, launchctl = (...a: string[]): boolean => { try { execFileSync(p.launchctl ?? "/bin/launchctl", a, { stdio: "ignore", timeout: 30_000 }); return true; } catch { return false; } };
  const loaded = (label: string): boolean => launchctl("print", `${domain}/${label}`), wait = (ms: number): Promise<void> => new Promise((d) => setTimeout(d, ms));
  /** cloudflared says itself how many of its connections to Cloudflare stand. */
  const connections = async (): Promise<number> => { try { const r = await fetch(`http://127.0.0.1:${p.port}/ready`, { signal: AbortSignal.timeout(3_000) }); return Number(((await r.json()) as { readyConnections?: unknown }).readyConnections) || 0; } catch { return 0; } };
  const look = async (): Promise<TunnelLook> => ({ token: existsSync(token), router: loaded(p.router), loaded: loaded(p.label), files: ours.filter((f) => existsSync(f)).map((f) => f.split("/").at(-1)!), connections: await connections() });
  const stop = async (): Promise<void> => {
    launchctl("bootout", `${domain}/${p.label}`); for (let i = 0; i < 40 && loaded(p.label); i++) await wait(500);
    // launchd that gives no answer looks like "not there", so cloudflared itself is asked too.
    if (loaded(p.label) || await connections()) throw new Error("NOT-BACK: the tunnel still runs"); for (const f of ours) { rmSync(f, { force: true }); rmSync(`${f}.new`, { force: true }); }
  };
  if (step === "look") return look();
  if (step === "stop") { await stop(); return look(); }
  const at = await look(); if (at.loaded || at.files.length) throw new Error("a tunnel, or a part of one, is there already"); if (!at.token) throw new Error("the tunnel has no token: the owner's line has not run");
  if (!at.router) throw new Error("the router does not run there"); if (at.connections) throw new Error(`port ${p.port} is taken`);
  try {
    const r = await fetch(p.url, { signal: AbortSignal.timeout(120_000) }); if (!r.ok) throw new Error(`the program was not delivered: ${r.status}`); const packed = Buffer.from(await r.arrayBuffer());
    if (createHash("sha256").update(packed).digest("hex") !== p.sha256) throw new Error("the program is not the one that was named");
    writeFileSync(`${program}.new`, execFileSync("tar", ["-xzOf", "-", "cloudflared"], { input: packed, maxBuffer: 1 << 28, stdio: ["pipe", "pipe", "ignore"] }), { mode: 0o755 }); renameSync(`${program}.new`, program);
    if (!execFileSync(program, ["--version"], { encoding: "utf8", timeout: 20_000, stdio: ["ignore", "pipe", "ignore"] }).includes(p.version)) throw new Error("the program has another version");
    const x = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;"), args = [program, "tunnel", "--no-autoupdate", "--protocol", "quic", "--metrics", `127.0.0.1:${p.port}`, "run", "--token-file", token];
    mkdirSync(agents, { recursive: true });
    writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n<key>Label</key><string>${p.label}</string>\n<key>ProgramArguments</key><array>${args.map((a) => `<string>${x(a)}</string>`).join("")}</array>\n<key>RunAtLoad</key><true/>\n<key>KeepAlive</key><true/>\n<key>ThrottleInterval</key><integer>30</integer>\n<key>WorkingDirectory</key><string>${x(dir)}</string>\n<key>StandardOutPath</key><string>${x(join(dir, "tunnel.stdout.log"))}</string>\n<key>StandardErrorPath</key><string>${x(join(dir, "tunnel.stderr.log"))}</string>\n</dict></plist>\n`);
    if (!launchctl("bootstrap", domain, plist)) throw new Error("launchd does not take the tunnel");
    for (const from = Date.now(); Date.now() - from < p.readyMs; await wait(1_000)) if (await connections()) return look();
    throw new Error("the tunnel does not reach Cloudflare");
  } catch (e) { await stop(); throw e; }
}
