/**
 * The signed list of the machines gets a new key, and from then on renews itself (AWAI-5084).
 * The owner runs this once in Terminal on this Mac.
 *
 *   node signed-list/owner.mts look     # changes nothing: shows what stands there and tries a list on the router's machine
 *   node signed-list/owner.mts          # makes the key, puts the new list to use, starts the weekly renewal
 *   node signed-list/owner.mts back     # the old list and the old public half again, and no renewal
 *
 * A machine comes or goes: change machines.json, merge, run the second line again. No restart. A copy of an older list that
 * somebody puts back on the router's machine by hand would still count until its own end: the router looks at the signature
 * and at the end, not at which list is the newer one (AWAI-5082).
 *
 *   node signed-list/owner.mts renew    # what launchd starts every day: signs when the list is a week old, warns when it ends soon
 *
 * No key, no address and no word of a question is printed. The key stays in the key store of this Mac.
 */
import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { daysLeft, nextVersion, isDue, keyExists, makeKey, readList, sameNames, signedList, storedSigner, throwawaySigner, WARN_DAYS, type Machines, type Run, type Signer } from "./list.mts";
import { longest, type NewList, type RouterLook, type RouterPlace, type RouterStep, type Settled } from "./on-router.mts";

type Way = readonly string[];
export interface World {
  /** Every router that reads the list. A second one is one more line here and gets the same list. */
  readonly routers: readonly { readonly name: string; readonly ways: readonly Way[]; readonly place: RouterPlace }[];
  /** One question on each way that people and bots use. `inside` is asked on gad, the others from here. */
  readonly asks: readonly { readonly name: string; readonly url: string; readonly inside?: readonly Way[]; readonly node?: string }[];
  /** Between two tries of one question. */
  readonly pauseMs: number;
  /** gad keeps the end date, so that its own check can warn while this Mac is closed. */
  readonly notes: { readonly ways: readonly Way[]; readonly node: string; readonly file: string };
  /** This program may lie in a read-only copy of one commit, so the shared checkout is asked; nothing in its files changes. Says which names are merged: the owner's line signs no others. The last command prints them. */
  readonly merged: readonly Way[];
  readonly job: { readonly waitMs: number; readonly label: string; readonly dir: string; readonly agents: string; readonly node: string; readonly launchctl: string };
  readonly warn: { readonly orca: string; readonly issue: string; readonly mailTo: string };
}
export const SSH = ["/usr/bin/ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=8", "-o", "ServerAliveInterval=15"], NODE22 = "/opt/itonami-node-v22.23.3/bin/node", GAD: Way = [...SSH, "gad@gad"];
const here = dirname(fileURLToPath(import.meta.url)), MERGED = join(homedir(), "github/network-awai/app-itonami-yamata");
export const REAL: World = {
  routers: [{ name: "dan", ways: [[...SSH, "dan-lan"], [...SSH, "-J", "gad@gad", "dan-lan"]], place: { node: "/opt/homebrew/bin/node", dir: "~/Library/Application Support/MurakumoInference/router", settings: "fleet-dan-lan.json", port: 18230, restart: ["launchctl", "kickstart", "-k", "gui/{uid}/network.awai.yamata.router"], quietMs: 300_000, readyMs: 120_000 } }],
  asks: [
    { name: "公開 API", url: "https://api.murakumo.cloud/v1/chat/completions" },
    { name: "gad のボットの道", url: "http://127.0.0.1:18236/v1/chat/completions", inside: [GAD], node: NODE22 },
    { name: "この Mac の道", url: "http://127.0.0.1:18236/v1/chat/completions" },
  ],
  pauseMs: 5_000,
  notes: { ways: [GAD], node: NODE22, file: ".local/state/awai-signed-list/latest.json" },
  merged: [["/usr/bin/git", "-C", MERGED, "fetch", "-q", "origin", "main"], ["/usr/bin/git", "-C", MERGED, "show", "origin/main:signed-list/machines.json"]],
  job: { waitMs: 120_000, label: "network.awai.yamata.signed-list", dir: join(homedir(), "Library/Application Support/yamata-signed-list"), agents: join(homedir(), "Library/LaunchAgents"), node: "/opt/homebrew/opt/node@24/bin/node", launchctl: "/bin/launchctl" },
  warn: { orca: "/Applications/Orca.app/Contents/Resources/bin/orca", issue: "AWAI-5084", mailTo: "bot:Software Engineer" },
};
export const JOB_FILES = ["kekkai-gate.mts", "signed-list/list.mts", "signed-list/on-router.mts", "signed-list/owner.mts", "signed-list/machines.json"];
const say = (s: string): void => { console.log(s); }, words = (e: unknown): string => (e instanceof Error ? e.message.split("\n")[0]! : "failed");

/** Sends a program over a connection and gets its one line of JSON. Its own process group: Ctrl-C here does not cut a step in half. */
export function send(way: Way, node: string, program: string, call: string, limitMs: number): Promise<unknown> {
  return new Promise((ok, no) => {
    const c = spawn(way[0]!, [...way.slice(1), `'${node}' --experimental-strip-types --no-warnings --input-type=module-typescript -`], { detached: true, stdio: ["pipe", "pipe", "pipe"] });
    let out = ""; const late = setTimeout(() => { c.kill("SIGKILL"); no(new Error("no answer in time")); }, limitMs);
    c.stdout.on("data", (d) => { out += d; }); c.stderr.resume(); c.stdin.on("error", () => { /* "close" says why */ });
    c.on("error", () => { clearTimeout(late); no(new Error("no answer")); });
    c.on("close", (code) => {
      clearTimeout(late); let r: { ok?: unknown; error?: string };
      try { r = JSON.parse(out.trim().split("\n").at(-1)!) as typeof r; } catch { no(new Error(`no answer (${code})`)); return; /* the words of ssh would name an address */ }
      if (r.error !== undefined) no(new Error(r.error)); else ok(r.ok);
    });
    c.stdin.end(`${program}\ntry { console.log(JSON.stringify({ ok: await ${call} })); } catch (e) { console.log(JSON.stringify({ error: e instanceof Error ? e.message.split("\\n")[0] : "failed" })); }\nprocess.exit(0);\n`);
  });
}
function wayTo(ways: readonly Way[]): Way {
  for (const w of ways) try { execFileSync(w[0]!, [...w.slice(1), "true"], { stdio: "ignore", timeout: 30_000 }); return w; } catch { /* the next */ }
  throw new Error("no way to the machine");
}
/** Runs here and on gad alike. A question that finds every machine busy is asked again; the words of the answer are not kept. */
const ASK = `async function ask(url, pauseMs) {
  let last = "no answer";
  for (let i = 0; i < 4; i++) {
    const from = performance.now();
    try {
      const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: "qwen4-35b-a3b", messages: [{ role: "user", content: "1+1?" }], max_tokens: 8, reasoning_effort: "none" }), signal: AbortSignal.timeout(90_000) });
      const b = await r.json().catch(() => null);
      if (r.ok && b?.choices?.length) return { ms: Math.round(performance.now() - from) };
      last = "status " + r.status;
    } catch { last = "no answer"; }
    await new Promise((d) => setTimeout(d, pauseMs));
  }
  throw new Error("a question got no answer: " + last);
}`;

const REASONS: readonly [RegExp, string][] = [
  [/NOT-BACK/, "ルーターが元の状態に戻っていません。モデルが止まっているかもしれません。"], [/^unknown:/, "ルーターの作業がどう終わったか、確かめられませんでした。"], [/^still stopped/, "新しい一覧でもルーターが動きませんでした。前と同じく、止まったままです。"], [/^not confirmed/, "新しい一覧を渡しましたが、ルーターで確かめられませんでした。"], [/^the merged names cannot be read/, "確認の済んだ一覧を読めませんでした。"], [/^the names are not merged/, "機械の名前の一覧が、確認の済んだものと違います。"],
  [/^a question got no answer/, "モデルへの道の 1 つから答えが返りませんでした。"], [/^busy$/, "モデルがずっと使われていて、止めてよい時間が見つかりませんでした。あとでもう一度お試しください。"],
  [/^not back/, "新しい一覧でルーターがうまく動かなかったので、前の一覧に戻しました。"], [/names differ/, "一覧の機械の名前が、予定と違っていました。"], [/key store|the key in/, "この Mac の鍵の保管場所が使えませんでした。"],
  [/^the old list has ended/, "古い一覧の期限がもう切れているので、戻すと機械が止まります。何もしていません。"], [/no way to|no answer/, "相手の機械につながりませんでした。"], [/another change/, "ほかの作業がルーターで動いています。終わってからもう一度お試しください。"], [/launchd|job/, "毎週の作り直しを始められませんでした。"],
];
const day = (sec: number): string => new Date(sec * 1000).toLocaleDateString("ja-JP", { timeZone: "Australia/Brisbane", year: "numeric", month: "long", day: "numeric" });

export async function main(command: string, w: World, run?: Run, now: () => number = Date.now): Promise<number> {
  const machines = JSON.parse(readFileSync(join(here, "machines.json"), "utf8")) as Machines, program = readFileSync(join(here, "on-router.mts"), "utf8"), ways = new Map<string, Way>();
  type Router = World["routers"][number];
  const once = (r: Router, step: RouterStep, list: NewList | null, id: string): Promise<unknown> => {
    let way = ways.get(r.name); if (!way) ways.set(r.name, way = wayTo(r.ways));
    return send(way, r.place.node, program, `onRouter(${JSON.stringify(step)}, ${JSON.stringify(r.place)}, ${JSON.stringify(list)}, ${JSON.stringify(id)})`, step === "look" || step === "trial" || step === "settle" ? 60_000 : 2 * longest(r.place) + 60_000);
  };
  /** A step that changes something goes on without us when the connection breaks. Then we ask until it says how it ended. */
  const on = async (r: Router, step: RouterStep, list: NewList | null = null): Promise<unknown> => {
    const id = randomUUID(), lost = (e: unknown): boolean => /^no answer/.test(words(e));
    try { return await once(r, step, list, id); } catch (e) { if (step === "look" || step === "trial" || !lost(e)) throw e; }
    say("    つながりが切れました。ルーターの作業がどう終わるか、確かめています…");
    for (const t = Date.now(); Date.now() - t < 2 * longest(r.place); await new Promise((d) => setTimeout(d, w.pauseMs))) {
      let s: Settled; try { s = await once(r, "settle", null, id) as Settled; } catch { ways.delete(r.name); continue; }
      if (s.state === "ok") return s.result; if (s.state === "error") throw new Error(s.error); if (s.state === "cancelled") throw new Error("no answer: the step did not begin");
    }
    throw new Error("unknown: the router's machine cannot be reached any more");
  };
  const look = async (r: Router): Promise<RouterLook> => await on(r, "look") as RouterLook;
  const askAll = async (): Promise<string[]> => { const out: string[] = []; for (const a of w.asks) { const r = await send(a.inside ? wayTo(a.inside) : ["/bin/sh", "-c"], a.node ?? process.execPath, ASK, `ask(${JSON.stringify(a.url)}, ${w.pauseMs})`, 420_000) as { ms: number }; out.push(`${a.name}: ${(r.ms / 1000).toFixed(1)} 秒`); } return out; };
  /** What gad needs to warn by itself: when the list ends and when somebody last looked. */
  const note = async (endSec: number): Promise<void> => { await send(wayTo(w.notes.ways), w.notes.node, `import { mkdirSync, renameSync, writeFileSync } from "node:fs"; import { homedir } from "node:os"; import { dirname, join } from "node:path";\nconst keep = (rel, text) => { const f = join(homedir(), rel); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f + ".new", text); renameSync(f + ".new", f); return true; };`, `keep(${JSON.stringify(w.notes.file)}, ${JSON.stringify(`${JSON.stringify({ endSec, readAt: new Date(now()).toISOString() })}\n`)})`, 60_000); };

  /** The router reads its list and refuses no machine that stands on it. */
  const works = (l: RouterLook): boolean => { try { const f = readList(l.list, l.spki); return l.reads && !l.refused.some((n) => f.names.includes(n)); } catch { return false; } };

  const plist = join(w.job.agents, `${w.job.label}.plist`), domain = `gui/${process.getuid!()}`;
  const launchctl = (...a: string[]): boolean => { try { execFileSync(w.job.launchctl, a, { stdio: "ignore", timeout: 30_000 }); return true; } catch { return false; } };
  const state = join(w.job.dir, "state.json"), jobRuns = (): boolean => launchctl("print", `${domain}/${w.job.label}`);
  const stopJob = (): void => { launchctl("bootout", `${domain}/${w.job.label}`); rmSync(plist, { force: true }); };
  /** Every day at 13:23, and at every sign-in. launchd makes up for a time that passed while the Mac slept. */
  const startJob = async (): Promise<void> => {
    if (!existsSync(w.job.node)) throw new Error("the job has no node");
    for (const f of JOB_FILES) { const to = join(w.job.dir, f); mkdirSync(dirname(to), { recursive: true }); copyFileSync(join(here, "..", f), `${to}.new`); renameSync(`${to}.new`, to); }
    const x = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;"), log = x(join(w.job.dir, "run.log"));
    mkdirSync(w.job.agents, { recursive: true }); launchctl("bootout", `${domain}/${w.job.label}`);
    writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n<key>Label</key><string>${w.job.label}</string>\n<key>ProgramArguments</key><array>${[w.job.node, "--no-warnings", join(w.job.dir, "signed-list/owner.mts"), "renew"].map((s) => `<string>${x(s)}</string>`).join("")}</array>\n<key>RunAtLoad</key><true/>\n<key>StartCalendarInterval</key><dict><key>Hour</key><integer>13</integer><key>Minute</key><integer>23</integer></dict>\n<key>ProcessType</key><string>Background</string>\n<key>StandardOutPath</key><string>${log}</string>\n<key>StandardErrorPath</key><string>${log}</string>\n</dict></plist>\n`, { mode: 0o644 });
    const from = Date.now(); let taken = false; for (let i = 0; i < 5 && !taken; i++) { taken = launchctl("bootstrap", domain, plist); if (!taken) await new Promise((d) => setTimeout(d, 1_000)); }
    if (!taken) throw new Error("launchd does not take the job");
    // launchd starts it at once. Only its own report shows that it reaches the key, the router and gad without this window.
    for (; Date.now() - from < w.job.waitMs; await new Promise((d) => setTimeout(d, 500))) try {
      const s = JSON.parse(readFileSync(state, "utf8")) as { at?: string; faults?: string[] }; if (!s.at || Date.parse(s.at) < from) continue;
      if (s.faults?.length) throw new Error(`the job reports: ${s.faults.join(" / ")}`); return;
    } catch (e) { if (/^the job/.test(words(e))) throw e; }
    throw new Error("the job has not reported");
  };
  /** What stands there; after a power cut in the middle of a change, what stood there before it. */
  const facts = (l: RouterLook): ReturnType<typeof readList> => { try { return readList(l.list, l.spki); } catch (e) { if (!l.kept) throw e; return readList(l.kept.list, l.kept.spki); } };
  const same = (f: ReturnType<typeof readList>): boolean => sameNames(f.names, machines.peers);

  if (command === "renew") return renew();
  /** Once a day by launchd. Every router for itself: one that does not answer does not keep the others from their list. */
  async function renew(): Promise<number> {
    const kept = (existsSync(state) ? JSON.parse(readFileSync(state, "utf8")) : {}) as { ends?: Record<string, number>; warned?: string }, ends = kept.ends ?? {};
    const faults: string[] = [], refused: string[] = []; let signer: Signer | null = null; try { signer = storedSigner(run); } catch (e) { faults.push(words(e)); }
    for (const r of w.routers) try {
      let l = await look(r); if (!works(l)) refused.push(r.name); let f = readList(l.list, l.spki); ends[r.name] = f.endSec; if (!same(f)) throw new Error("the names differ"); if (!signer) continue;
      if (signer.spki !== l.spki) throw new Error("the router knows another key");
      if (isDue(f.endSec, now())) {
        await on(r, "renew", { text: signedList(machines, nextVersion(f.version, now()), signer, now()), spki: signer.spki });
        l = await look(r); f = readList(l.list, l.spki); ends[r.name] = f.endSec; const at = refused.indexOf(r.name); if (works(l) && at >= 0) refused.splice(at, 1); else if (!works(l) && at < 0) refused.push(r.name);
      }
    } catch (e) { faults.push(`${r.name}: ${words(e)}`); if (/NOT-BACK|^unknown:/.test(words(e)) && !refused.includes(r.name)) refused.push(r.name); }
    const known = w.routers.map((r) => ends[r.name]).filter((e): e is number => e !== undefined), end = known.length ? Math.min(...known) : null;
    if (end !== null) try { await note(end); } catch (e) { faults.push(`gad: ${words(e)}`); }
    const left = end === null ? null : daysLeft(end, now()), today = new Date(now()).toISOString().slice(0, 10), days = Math.max(0, Math.floor(left ?? 0));
    // "Nobody knows the end" is as good a reason to warn as "it is near". Refused machines are told at once, whatever the date says.
    const why = refused.length ? "refused" : left === null || left < WARN_DAYS ? "end" : null; let warned = kept.warned;
    if (why && warned !== `${today} ${why}`) {
      const what = why === "refused" ? `ルーターが、一覧にある機械を断っているようです（${refused.join("、")}）。モデルが止まっているかもしれません。` : `ルーターが使ってよい機械の一覧の期限が${end === null ? "分かりません" : left! < 0 ? `切れました: ${day(end)}` : `近づいています: ${day(end)}（あと ${days} 日）`}。期限が過ぎると、ルーターはすべての機械を断ります。`;
      const text = `${what}${faults.length ? `\n\n自動の作り直しができていない理由: ${faults.join(" / ")}` : ""}\n\nすること: この Mac で次の行を実行して、理由を見る。何も変わりません。\n\n\`node "${join(w.job.dir, "signed-list/owner.mts").replace(homedir(), "$HOME")}" look\``;
      const subject = why === "refused" ? `The router seems to refuse its machines (${w.warn.issue})` : `The signed list of the router ends ${end === null ? "at an unknown time" : `in ${days} days`} (${w.warn.issue})`;
      // launchd has no sender of its own, and Orca asks for one: the mail comes from the box it goes to.
      // A chat ends and a comment on a closed issue is not seen: so the mail goes to the bot, and the issue is opened again.
      const told = [["linear", "comment", "add", w.warn.issue, "--body", text], ["orchestration", "send", "--from", w.warn.mailTo, "--to", w.warn.mailTo, "--type", "handoff", "--subject", subject, "--body", text]]
        .map((a) => { try { execFileSync(w.warn.orca, a, { stdio: "ignore", timeout: 60_000 }); return true; } catch { return false; } });
      try { execFileSync(w.warn.orca, ["linear", "save-issue", w.warn.issue, "--state", "Todo", "--priority", "urgent"], { stdio: "ignore", timeout: 60_000 }); } catch { faults.push("the issue was not opened again"); }
      // Tried again tomorrow in any case, and at the next start when nobody was reached today.
      if (told.some(Boolean)) warned = `${today} ${why}`; if (!told[0]) faults.push("the comment was not written"); if (!told[1]) faults.push("the mail was not sent");
    }
    const at = new Date().toISOString();
    mkdirSync(w.job.dir, { recursive: true }); writeFileSync(`${state}.new`, `${JSON.stringify({ at, ends, warned, faults })}\n`); renameSync(`${state}.new`, state);
    say(JSON.stringify({ at, daysLeft: left === null ? "unknown" : Math.floor(left), refused, faults })); return faults.length || refused.length ? 1 : 0;
  }

  let stopped = false, stays = false, last = command === "back"; const changed: Router[] = [];
  const stop = (): void => { if (last) say("ここからは止められません。終わるまでお待ちください。"); else if (!stopped) say("止めます。いまの段階が終わるまでお待ちください。"); stopped = true; }, go = (): void => { if (stopped) throw new Error("stopped"); };
  for (const s of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(s, stop);
  process.stdout.on("error", () => { /* the window is closed; the undoing goes on */ });
  /** The old list is only put back while it still admits the machines. */
  const putBack = async (r: Router): Promise<boolean> => { const { kept, spki } = await look(r); if (!kept || kept.spki === spki) return false; if (daysLeft(readList(kept.list, kept.spki).endSec, now()) < 1 / 24) throw new Error("the old list has ended"); await on(r, "back"); return true; };
  try {
    if (command === "back") {
      say("古い一覧に戻しています。だれも使っていない時を待つので、数分かかることがあります…");
      let any = false; for (const r of w.routers) any = await putBack(r) || any;
      stopJob(); if (!any) { say("\nルーターには古い一覧が入っています。戻すものはありませんでした。\n毎週の作り直しは止まっています。"); return 0; }
      const l = await look(w.routers[0]!), f = facts(l); try { await note(f.endSec); } catch { /* the next look writes it */ }
      say(`\n戻しました。\n古い一覧の期限は ${day(f.endSec)} です。それまでに、もう一度新しい一覧にする必要があります。\n毎週の作り直しは止めました。${keyExists(run) ? "鍵はこの Mac の保管場所に残してあります。" : ""}`); return 0;
    }
    say("準備を確かめています…");
    const looks: RouterLook[] = [], have = keyExists(run); for (const r of w.routers) looks.push(await look(r));
    const trial = throwawaySigner(), trialList = { text: signedList(machines, 1, trial, now()), spki: trial.spki };
    for (const r of w.routers) await on(r, "trial", trialList);
    const dead = looks.some((l) => !works(l)); let before: string[] = [];
    go(); if (dead) say("ルーターは今、一覧の機械を断っています。新しい一覧で直します。"); else before = await askAll();
    if (command === "look") {
      for (const [i, r] of w.routers.entries()) { const f = facts(looks[i]!); say(`\nルーター ${r.name}\n  機械: ${f.names.length} 台が一覧にあります（${looks[i]!.ready.length} 台が使えます）\n  一覧の期限: ${day(f.endSec)}（あと ${Math.floor(daysLeft(f.endSec, now()))} 日）\n${same(f) ? "" : `  変わる機械: 加わる ${machines.peers.filter((n) => !f.names.includes(n)).join("、") || "なし"} / 外れる ${f.names.filter((n) => !machines.peers.includes(n)).join("、") || "なし"}\n`}  新しい形の一覧: 試しに読ませて、読めました${works(looks[i]!) ? "" : "\n  今は、一覧の機械を断っています"}`); }
      say(`\n試した質問\n  ${before.join("\n  ") || "聞いていません（ルーターが止まっているため）"}\n\nこの Mac の鍵: ${have ? "あります" : "まだありません"}\n毎週の作り直し: ${jobRuns() ? "登録されています" : "まだありません"}\n\n何も変えていません。`); return 0;
    }
    let merged = ""; try { for (const m of w.merged) merged = execFileSync(m[0]!, m.slice(1), { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 60_000 }); } catch { throw new Error("the merged names cannot be read"); }
    if (merged !== readFileSync(join(here, "machines.json"), "utf8")) throw new Error("the names are not merged");
    go(); say("1/4 この Mac の保管場所に鍵を作っています…"); const { signer, made } = makeKey(run); if (!made) say("    鍵はもうありました。それを使います。");
    say("2/4 新しい一覧をルーターに渡しています。だれも使っていない時を待つので、数分かかることがあります…"); let ends = Infinity;
    for (const [i, r] of w.routers.entries()) {
      go(); const old = facts(looks[i]!), ours = looks[i]!.spki === signer.spki, runs = works(looks[i]!);
      // The first list from the new key names the same machines. A machine comes or goes afterwards, by machines.json and this line.
      if (!ours && !same(old)) throw new Error("the names differ"); if (ours && runs && same(old) && !isDue(old.endSec, now())) { ends = Math.min(ends, old.endSec); continue; }
      const list = { text: signedList(machines, nextVersion(old.version, now()), signer, now()), spki: signer.spki };
      if (ours && runs) await on(r, "renew", list); else await on(r, "change", list);
      // A list that had ended is not worth going back to, and one of our own is replaced by the next one of our own.
      if (runs && !ours) changed.push(r); else stays = true;
      const l = await look(r), f = facts(l); if (l.spki !== signer.spki || !works(l)) throw new Error("not confirmed: the router does not show the new list"); ends = Math.min(ends, f.endSec); say(`    ${r.name} は動いています（${l.ready.length} 台が使えます）。`);
    }
    go(); say("3/4 3 つの道からモデルに聞いています…"); const after = await askAll();
    go(); last = true; changed.length = 0; say("4/4 毎週の作り直しを始めて、1 回目が動くのを待っています…"); let trouble = ""; try { await startJob(); } catch (e) { trouble = words(e); }
    try { await note(ends); } catch { /* the job writes it when it runs */ }
    say(`\n${trouble ? "一覧は新しくなりました。ただし、毎週の作り直しがまだ動いていません。" : "できました。"}\n機械の一覧は ${day(ends)} まで使えます。\n${trouble ? `その日までに直す必要があります。このまま担当に渡してください。\n（${trouble}）` : "これからは、この Mac が毎週自動で作り直します。1 回目が動いたことを確かめました。Mac を 2 週間閉じていても止まりません。"}\n\n試した質問\n  ${after.join("\n  ")}\n\n元に戻す時は、同じ行の最後に back を付けてください。`); return trouble ? 1 : 0;
  } catch (e) {
    last = true; const m = words(e), bad: string[] = /NOT-BACK|^unknown:/.test(m) ? ["ルーター"] : [];
    if (changed.length) { say("うまくいかなかったので、元に戻しています…"); for (const r of changed) try { await putBack(r); } catch { bad.push(r.name); } if (!bad.length) stopJob(); }
    say(bad.length ? `\nできませんでした。元に戻しきれなかった所があります（${bad.join("、")}）。このまま下の行を担当に渡してください。` : command === "look" ? "\n確かめきれませんでした。何も変えていません。" : stays && !changed.length ? "\nルーターには新しい一覧が入りましたが、最後まで確かめられませんでした。このまま下の行を担当に渡してください。" : "\nできませんでした。ルーターは前と同じ状態です。");
    say(m === "stopped" ? "理由: 途中で止められました。" : `理由: ${REASONS.find(([p]) => p.test(m))?.[1] ?? "下の行のとおりです。"}`); if (m !== "stopped") say(`（${m}）`);
    return bad.length ? 2 : 1;
  } finally { for (const s of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.off(s, stop); }
}
// An older node does not know import.meta.main; without the second look it would end without a word.
if (import.meta.main ?? (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))) {
  const [command = "make"] = process.argv.slice(2); if (!["make", "back", "look", "renew"].includes(command)) { say("look か back を付けるか、何も付けずに実行してください。"); process.exit(2); }
  process.exit(await main(command, REAL));
}
