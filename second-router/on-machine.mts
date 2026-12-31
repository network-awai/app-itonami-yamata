/**
 * What the owner's line for the keys of the second router does on one machine (AWAI-5082). It arrives there over ssh's
 * stdin, so it imports nothing of this repository and no secret stands in an argument list.
 */
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { connect, createServer, type AddressInfo } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";

export interface Place { readonly home?: string; readonly hostKey?: string; readonly launchctl?: string; readonly ssh?: string; readonly keygen?: string; readonly waitMs?: number }
/** `open`: a port on the other machine that this key may reach. `offer`: a port there that this key may open. `closed`: socket files there that it must not reach. */
export interface Target { readonly node: string; readonly user: string; readonly host: string; readonly open?: number; readonly offer?: number; readonly closed?: readonly string[] }
export type Ask =
  | { readonly step: "facts"; readonly mark: string; readonly dir?: string; readonly labels?: readonly string[] }
  | { readonly step: "share"; readonly dir: string }
  | { readonly step: "prepare"; readonly dir: string; readonly labels: readonly string[]; readonly mark: string; readonly files: Readonly<Record<string, string>> }
  | { readonly step: "put"; readonly dir: string; readonly name: string; readonly text: string }
  | { readonly step: "admit"; readonly line: string; readonly mark: string }
  | { readonly step: "forget"; readonly mark: string }
  | { readonly step: "try"; readonly dir: string; readonly targets: readonly Target[] }
  | { readonly step: "remove"; readonly dir: string; readonly labels: readonly string[]; readonly names: readonly string[] };
export interface Facts { readonly hostKey: string; readonly admitted: boolean; readonly names: readonly string[]; readonly loaded: readonly string[] }

export async function onMachine(ask: Ask, place: Place = {}): Promise<unknown> {
  const home = place.home ?? homedir(), at = (p: string): string => (p.startsWith("~/") ? join(home, p.slice(2)) : p), keys = join(home, ".ssh/authorized_keys");
  const isLoaded = (label: string): boolean => {
    try { execFileSync(place.launchctl ?? "/bin/launchctl", ["print", `gui/${process.getuid!()}/${label}`], { stdio: "ignore", timeout: 15_000 }); return true; } catch { return false; }
  };
  const mine = (line: string, mark: string): boolean => line.trimEnd().endsWith(` ${mark}`);
  /** The other lines stay to the letter. Somebody who changes the file in the same moment wins, and we say so. */
  const rewrite = (change: (text: string) => string): boolean => {
    if (lstatSync(keys).isSymbolicLink()) throw new Error("authorized_keys is a link");
    // latin1 keeps every byte, also of a comment that is not valid UTF-8.
    const before = readFileSync(keys, "latin1"), after = change(before); if (after === before) return false;
    const next = `${keys}.awai-5082`; writeFileSync(next, after, { mode: 0o600, encoding: "latin1" }); chmodSync(next, 0o600);
    if (readFileSync(keys, "latin1") !== before) { rmSync(next); throw new Error("authorized_keys changed at the same moment"); }
    renameSync(next, keys); return true;
  };
  switch (ask.step) {
    case "facts": {
      const [type, key] = readFileSync(place.hostKey ?? "/etc/ssh/ssh_host_ed25519_key.pub", "utf8").split(" "), dir = ask.dir ? at(ask.dir) : null;
      return { hostKey: `${type} ${key!.trim()}`, admitted: readFileSync(keys, "utf8").split("\n").some((l) => mine(l, ask.mark)), names: dir && existsSync(dir) ? readdirSync(dir) : [], loaded: (ask.labels ?? []).filter(isLoaded) } satisfies Facts;
    }
    // Neither holds a secret: the door has the digest of a key, and the list is signed and names machines.
    case "share": return { door: JSON.parse(readFileSync(join(at(ask.dir), "door.json"), "utf8")) as unknown, list: readFileSync(join(at(ask.dir), "kekkai-netmap.signed.v2.json"), "utf8") };
    case "prepare": {
      const dir = at(ask.dir), key = join(dir, "ssh-key"); if (ask.labels.some(isLoaded)) throw new Error("the router or its tunnel runs there already");
      const there = [...Object.keys(ask.files), "ssh-key", "ssh-key.pub"].filter((n) => existsSync(join(dir, n))); if (there.length) throw new Error(`there already: ${there.join(", ")}`);
      mkdirSync(dir, { recursive: true, mode: 0o700 }); chmodSync(dir, 0o700);
      execFileSync(place.keygen ?? "/usr/bin/ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", ask.mark, "-f", key], { stdio: "ignore", timeout: 15_000 });
      for (const [n, text] of Object.entries(ask.files)) writeFileSync(join(dir, n), text, { mode: 0o600, flag: "wx" });
      return { publicKey: readFileSync(`${key}.pub`, "utf8").trim() };
    }
    case "put": writeFileSync(join(at(ask.dir), ask.name), ask.text, { mode: 0o600, flag: "wx" }); return {};
    case "admit": return { added: rewrite((text) => { if (text.split("\n").some((l) => mine(l, ask.mark))) throw new Error("a line with this name is there already"); return `${text}${text === "" || text.endsWith("\n") ? "" : "\n"}${ask.line}\n`; }) };
    case "forget": return { removed: rewrite((text) => text.split("\n").filter((l) => !mine(l, ask.mark)).join("\n")) };
    case "try": {
      const dir = at(ask.dir), base = ["-F", "/dev/null", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes", "-o", `UserKnownHostsFile="${join(dir, "known_hosts")}"`, "-o", "IdentitiesOnly=yes", "-o", "ExitOnForwardFailure=yes", "-o", "ConnectTimeout=10", "-i", join(dir, "ssh-key")];
      /** One connection of its own. `seen` gets what ssh says and what the other side answers, and ends it with true or false. No answer in time is a no. */
      const ask1 = (t: Target, more: readonly string[], seen: (log: string, out: string) => boolean | null, write = ""): Promise<boolean> => new Promise((done) => {
        const c = spawn(place.ssh ?? "/usr/bin/ssh", [...base, "-v", ...more, `${t.user}@${t.host}`], { stdio: ["pipe", "pipe", "pipe"] });
        let log = "", out = "", over = false; const end = (ok: boolean): void => { if (over) return; over = true; clearTimeout(late); c.kill(); done(ok); }, look = (): void => { const s = seen(log, out); if (s !== null) end(s); };
        const late = setTimeout(() => end(false), place.waitMs ?? 20_000);
        c.on("error", () => end(false)); c.on("exit", () => setTimeout(() => end(false), 50)); c.stdin.on("error", () => { /* "exit" says it */ });
        c.stdout.on("data", (d) => { out += d; look(); }); c.stderr.on("data", (d) => { log += d; look(); }); if (write) c.stdin.write(write);
      });
      const reaches = (t: Target): Promise<boolean> => t.open
        ? ask1(t, ["-W", `127.0.0.1:${t.open}`], (_, out) => (out.length < 7 ? null : out.startsWith("HTTP/1.")), "GET /ready HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n")
        : ask1(t, ["-N", "-R", `127.0.0.1:${t.offer}:127.0.0.1:1`], (log) => (log.includes(`remote forward success for: listen 127.0.0.1:${t.offer}`) ? true : null));
      // permitopen keeps the key from socket files too. This proves it for this line: only a refusal in words counts as closed.
      const shut = async (t: Target, file: string): Promise<boolean> => {
        const port = await new Promise<number>((r) => { const s = createServer().listen(0, "127.0.0.1", () => { const p = (s.address() as AddressInfo).port; s.close(() => r(p)); }); });
        let asked = false;
        return ask1(t, ["-N", "-L", `127.0.0.1:${port}:${file}`], (log) => {
          if (!asked && log.includes("Entering interactive session")) { asked = true; connect(port, "127.0.0.1").on("error", () => { /* the log says it */ }).resume(); }
          return asked && /channel \d+: open failed: /.test(log) ? true : null;
        });
      };
      const ok = await Promise.all(ask.targets.map(reaches)), wide = await Promise.all(ask.targets.map(async (t, i) => ok[i] && !(await Promise.all((t.closed ?? []).map((f) => shut(t, f)))).every(Boolean)));
      return { refused: ask.targets.filter((_, i) => !ok[i]).map((t) => t.node), wide: ask.targets.filter((_, i) => wide[i]).map((t) => t.node) };
    }
    case "remove": {
      const dir = at(ask.dir); if (ask.labels.some(isLoaded)) throw new Error("the router or its tunnel still runs there"); if (!existsSync(dir)) return { removed: 0 };
      const there = ask.names.filter((n) => existsSync(join(dir, n))); for (const n of there) rmSync(join(dir, n));
      if (readdirSync(dir).length === 0) rmdirSync(dir); return { removed: there.length };
    }
  }
}
