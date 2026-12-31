/**
 * The part of the signed list that runs on a router's machine (AWAI-5084). It is sent over ssh and lies in no file there.
 * It gets a finished list and the public half of the key, never the key. Once it has begun to change something it goes on
 * to the end by itself, also when the connection breaks: either every machine is admitted again, or the old state is back.
 *
 *   look     reads only
 *   trial    the router's own code reads the settings with this list in a place of its own; nothing is replaced
 *   change   a list from another key: settings and list together, then one restart in a quiet moment
 *   renew    a list from the same key: only the file, no restart, the router reads it by itself
 *   back     the list and the public half from before the first change, one restart
 *   settle   what became of a step whose answer never arrived; one that has not begun yet will not begin any more
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

export interface RouterPlace { readonly node: string; readonly dir: string; readonly settings: string; readonly port: number; readonly restart: readonly string[]; readonly quietMs: number; readonly readyMs: number }
export type RouterStep = "look" | "trial" | "change" | "renew" | "back" | "settle";
export type Settled = { readonly state: "running" | "cancelled" } | { readonly state: "ok"; readonly result: unknown } | { readonly state: "error"; readonly error: string };
export interface NewList { readonly text: string; readonly spki: string }
export interface RouterLook { readonly spki: string; readonly list: string; readonly ready: readonly string[]; readonly busy: readonly string[]; readonly reads: boolean; readonly admitted: number; readonly refused: readonly string[]; readonly kept: { readonly spki: string; readonly list: string } | null }

const LIST = "kekkai-netmap.signed.v2.json", KEPT = "backups-pre-list", RUN = "signed-list-run-", SPKI = /("authoritySpki"\s*:\s*")([A-Za-z0-9+/=]+)(")/g;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const spkiIn = (settings: string): string => { const all = [...settings.matchAll(SPKI)]; if (all.length !== 1) throw new Error("the settings do not name one public half"); return all[0]![2]!; };
const withSpki = (settings: string, spki: string): string => { spkiIn(settings); return settings.replace(SPKI, (_, a: string, __, c: string) => `${a}${spki}${c}`); };

/** The longest that one step works once it has the lock. */
export const longest = (w: RouterPlace): number => w.quietMs + 2 * w.readyMs + 180_000;

/**
 * One change at a time. The lock is the one of the other tool that changes this router (model-key), so they wait for each
 * other. `id` names this run: whoever creates its file first decides, this run by beginning or `settle` by calling it off.
 */
export async function onRouter(step: RouterStep, place: RouterPlace, list: NewList | null = null, id: string = crypto.randomUUID()): Promise<unknown> {
  const w: RouterPlace = { ...place, dir: place.dir.replace(/^~(?=\/)/, () => homedir()) }, file = join(w.dir, `${RUN}${id.replace(/[^A-Za-z0-9-]/g, "")}.json`);
  if (step === "look" || step === "trial") return act(step, w, list);
  if (step === "settle") {
    try { writeFileSync(file, JSON.stringify({ state: "cancelled" }), { flag: "wx" }); return { state: "cancelled" } satisfies Settled; } catch { /* it has begun */ }
    const r = JSON.parse(readFileSync(file, "utf8")) as Settled & { pid?: number };
    if (r.state === "running") try { process.kill(r.pid!, 0); } catch { const again = JSON.parse(readFileSync(file, "utf8")) as Settled; return again.state === "running" ? { state: "error", error: "NOT-BACK: the change ended in the middle" } satisfies Settled : again; }
    return r;
  }
  try { writeFileSync(file, JSON.stringify({ state: "running", pid: process.pid }), { flag: "wx" }); } catch { throw new Error("called off"); }
  const tell = (r: Settled): void => { writeFileSync(`${file}.new`, JSON.stringify(r)); renameSync(`${file}.new`, file); };
  try {
    const lock = join(w.dir, "door.lock"), most = longest(w);
    for (const t = Date.now(); ; await sleep(300)) {
      try { mkdirSync(lock); break; } catch { try { if (Date.now() - statSync(lock).mtimeMs > most) rmSync(lock, { recursive: true, force: true }); } catch { /* just released */ } }
      if (Date.now() - t > most) throw new Error("another change is still running");
    }
    try {
      for (const f of readdirSync(w.dir)) if (f.startsWith(RUN) && join(w.dir, f) !== file && Date.now() - statSync(join(w.dir, f)).mtimeMs > 86_400_000) rmSync(join(w.dir, f), { force: true });
      const result = await act(step, w, list); tell({ state: "ok", result }); return result;
    } finally { rmSync(lock, { recursive: true, force: true }); }
  } catch (e) { tell({ state: "error", error: e instanceof Error ? e.message.split("\n")[0]! : "failed" }); throw e; }
}

async function act(step: RouterStep, w: RouterPlace, list: NewList | null): Promise<unknown> {
  process.on("SIGHUP", () => { /* goes on */ }); process.stdout.on("error", () => { /* nobody listens any more */ });
  const at = (n: string): string => join(w.dir, n), read = (n: string): string => readFileSync(at(n), "utf8");
  const put = (n: string, text: string): void => { writeFileSync(at(`${n}.new`), text, { mode: statSync(at(n)).mode & 0o777 }); renameSync(at(`${n}.new`), at(n)); };
  const health = async (): Promise<{ ready: string[]; busy: string[]; reads: boolean; admitted: number; refused: string[] }> => {
    const r = await fetch(`http://127.0.0.1:${w.port}/health`, { headers: { authorization: `Bearer ${read("origin-token").trim()}` }, signal: AbortSignal.timeout(5_000) });
    const b = await r.json() as { kekkaiGate: { snapshotValid: boolean; authorizedCount: number; excludedNodes: { node: string }[] }; peers: Record<string, { lanes: Record<string, { ready: boolean; busy: boolean }> }> };
    const all = Object.entries(b.peers).flatMap(([n, p]) => Object.values(p.lanes).map((l) => ({ n, ...l })));
    return { ready: all.filter((l) => l.ready).map((l) => l.n), busy: all.filter((l) => l.busy).map((l) => l.n), reads: b.kekkaiGate.snapshotValid, admitted: b.kekkaiGate.authorizedCount, refused: b.kekkaiGate.excludedNodes.map((x) => x.node) };
  };
  type Health = Awaited<ReturnType<typeof health>>;
  const namesIn = (text: string): string[] => Object.keys((JSON.parse((JSON.parse(text) as { payload: string }).payload) as { peers: object }).peers);
  /** Waits until the router admits every machine that is on the list, and those that were ready are ready again. Says what is missing. */
  const until = async (ready: readonly string[], text: string, ms: number, some = false): Promise<string[]> => {
    let missing = ["the router"]; const names = namesIn(text);
    for (const t = Date.now(); Date.now() - t < ms; await sleep(300)) try {
      const h = await health(); missing = [...ready.filter((n) => names.includes(n) && !h.ready.includes(n)), ...(!h.reads || h.refused.some((n) => names.includes(n)) ? ["the list"] : []), ...(some && !h.ready.length ? ["every machine"] : [])]; if (!missing.length) return [];
    } catch { /* not up yet */ }
    return missing;
  };
  const quiet = async (): Promise<boolean> => { for (const t = Date.now(); Date.now() - t < w.quietMs; await sleep(50)) if ((await health()).busy.length === 0) return true; return false; };
  const restart = (): void => { execFileSync(w.restart[0]!, w.restart.slice(1).map((a) => a.replace("{uid}", String(process.getuid!()))), { stdio: "ignore", timeout: 30_000 }); };
  /** The settings first: the running router does not read them again, so nothing happens before the list and the restart follow. */
  const swap = async (ready: readonly string[], settings: string, text: string): Promise<string[]> => { put(w.settings, settings); put(LIST, text); restart(); await sleep(1_000); return until(ready, text, w.readyMs, true); };
  const trial = (l: NewList, names: number): void => {
    const dir = mkdtempSync(join(tmpdir(), "signed-list-"));
    try {
      writeFileSync(join(dir, LIST), l.text);
      const s = JSON.parse(withSpki(read(w.settings), l.spki)) as { kekkaiGate: { snapshotPath: string; requireSignature: boolean } };
      if (s.kekkaiGate.requireSignature !== true) throw new Error("the router does not ask for a signature");
      s.kekkaiGate.snapshotPath = join(dir, LIST); writeFileSync(join(dir, "settings.json"), JSON.stringify(s));
      const out = execFileSync(w.node, ["--experimental-strip-types", "--no-warnings", at("router-service.mts"), "--config", join(dir, "settings.json"), "--validate-only"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 20_000, cwd: w.dir });
      const got = (JSON.parse(out) as { kekkaiGate: { authorizedCount?: number } }).kekkaiGate.authorizedCount; if (got !== names) throw new Error("the router does not read the new list");
    } catch (e) { throw new Error(e instanceof Error && /^the /.test(e.message) ? e.message : "the router does not read the new list"); } finally { rmSync(dir, { recursive: true, force: true }); }
  };
  const count = (l: NewList): number => namesIn(l.text).length;
  const kept = existsSync(at(join(KEPT, LIST))) && existsSync(at(join(KEPT, "spki"))) ? { spki: read(join(KEPT, "spki")), list: read(join(KEPT, LIST)) } : null;
  const settings = read(w.settings), before = read(LIST), spki = spkiIn(settings);
  /** A router with `keepNewest` holds the newest list beside the file and stays with it when an older one is put back. */
  const newest = (): string | null => { try { return (JSON.parse(settings) as { kekkaiGate: { keepNewest?: boolean } }).kekkaiGate.keepNewest === true ? read(`${LIST}.newest`) : null; } catch { return null; } };
  const inUse = (): string => {
    const kept = newest(); if (kept === null) return before; const of = (text: string): { by: string; version: number } => { const o = JSON.parse(text) as { signedBy: string; payload: string }; return { by: o.signedBy, version: (JSON.parse(o.payload) as { version: number }).version }; };
    try { const k = of(kept); return k.by === spki && k.version > of(before).version ? kept : before; } catch { return before; }
  };

  switch (step) {
    case "look": { const h = await health(); return { spki, list: inUse(), ...h, kept } satisfies RouterLook; }
    case "trial": trial(list!, count(list!)); return { reads: true };
    case "renew": {
      if (spki !== list!.spki) throw new Error("the router knows another key");
      trial(list!, count(list!)); put(LIST, list!.text);
      // The router reads the file again for every question and for every look, so a refusal shows at once.
      const missing = await until([], list!.text, 15_000); if (!missing.length) return { admitted: (await health()).admitted };
      put(LIST, before); const still = await until([], before, 15_000); throw new Error(`not taken${still.length || newest() === list!.text ? "; NOT-BACK" : ""}`);
    }
    case "change": {
      // When the list in use has ended or cannot be read, no machine is ready, and just then this has to work.
      const was = await health(), dead = !was.reads || was.refused.some((n) => namesIn(before).includes(n)); if (!was.ready.length && !dead) throw new Error("no machine is ready");
      trial(list!, count(list!));
      // What was there before the very first change stays kept, however often this runs.
      if (!kept) { rmSync(at(KEPT), { recursive: true, force: true }); mkdirSync(at(KEPT), { mode: 0o700 }); copyFileSync(at(LIST), at(join(KEPT, LIST))); copyFileSync(at(w.settings), at(join(KEPT, w.settings))); writeFileSync(at(join(KEPT, "spki")), spki); }
      if (!await quiet()) throw new Error("busy");
      let missing: string[]; try { missing = await swap(was.ready, withSpki(settings, list!.spki), list!.text); } catch { missing = ["the restart"]; }
      if (!missing.length) return { ready: was.ready.length };
      const still = await swap(was.ready, settings, before).catch(() => ["the restart"]); if (dead) throw new Error(`still stopped: ${missing.join(", ")}`);
      throw new Error(`not back: ${missing.join(", ")}${still.length ? `; NOT-BACK ${still.join(", ")}` : newest() === list!.text ? "; NOT-BACK the new list" : ""}`);
    }
    case "back": {
      if (!kept) throw new Error("nothing is kept");
      if (kept.spki === spki && kept.list === before) return { restarted: false };
      trial({ text: kept.list, spki: kept.spki }, count({ text: kept.list, spki: kept.spki }));
      const was = await health(); if (!await quiet()) throw new Error("busy");
      const missing = await swap(was.ready, withSpki(settings, kept.spki), kept.list); if (missing.length) throw new Error(`NOT-BACK ${missing.join(", ")}`);
      return { restarted: true };
    }
  }
}
