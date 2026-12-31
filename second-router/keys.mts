/**
 * The keys of the second router, on levi (AWAI-5082). The owner runs this once in Terminal on this Mac.
 *
 *   node second-router/keys.mts look    # changes nothing: shows what is there
 *   node second-router/keys.mts         # makes the keys and tries them; nothing starts to run
 *   node second-router/keys.mts back    # takes all of them back
 *
 * What it makes:
 *   - on levi: a key of its own for the other seven Macs and gad, and a password for its router
 *   - on those eight machines: one line that lets levi's key reach the model's port, or open one port on gad; no other port,
 *     no shell, and only from levi's address
 *   - at Cloudflare: a tunnel for levi, a private connection to its router, and the same password as a secret of the API
 *
 * permitopen in such a line also keeps the key from every socket file that is there (OpenSSH, channel_connect_to_path; tried on
 * 1 January 2027 in a container). This program tries that on gad with the new key and takes everything back when it is let in.
 *
 * The key is made on levi and stays there. The two passwords pass through this program's memory and go on over stdin or
 * HTTPS. Neither they nor an address is printed. Without a new version of the API nobody asks the second router.
 */
import { execFile, execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { filesOf, parseTunnels } from "../dan-fleet-supervisor.mts";
import { parseDoor } from "../door.mts";
import { LAUNCH_AGENT_LABEL } from "../names.mts";
import { GAD, NODE22, send, SSH } from "../signed-list/owner.mts";
import type { Ask, Facts, Place, Target } from "./on-machine.mts";

type Way = readonly string[];
export interface World {
  readonly first: string; readonly second: string; readonly others: readonly string[];
  readonly ways: (machine: string) => readonly Way[];
  readonly node: (machine: string) => string;
  /** The address of a machine in its own network, from the ssh settings of this Mac. It is not in this repository, which is public. */
  readonly address: (machine: string) => string;
  readonly place: (machine: string) => Place;
  readonly dir: string; readonly mark: string; readonly gadPort: number;
  readonly cloudflare: { readonly api: string; readonly account: string; readonly token: () => string; readonly name: string; readonly worker: string; readonly secret: string };
}
const MAC = "/opt/homebrew/bin/node";
/** wrangler writes what it prints into a file of its own, also the token, unless it is told not to. */
export const WRANGLER_ENV = { ...process.env, WRANGLER_WRITE_LOGS: "false" };
export const tokenIn = (json: string): string => { const { token } = JSON.parse(json) as { token?: unknown }; if (typeof token !== "string" || !token) throw new Error("no token"); return token; };
/** Must stay closed on gad. The second one is always there and open to every user, so a refusal is not only a missing file. */
export const CLOSED_ON_GAD = ["/run/docker.sock", "/run/dbus/system_bus_socket"];
export const REAL: World = {
  first: "dan", second: "levi", others: ["dan", "joseph", "benjamin", "issachar", "zebulun", "judah", "jacob"],
  ways: (m) => (m === "gad" ? [GAD] : [[...SSH, `${m}-lan`], [...SSH.map((o) => (o === "ConnectTimeout=8" ? "ConnectTimeout=20" : o)), "-J", "gad@gad", `${m}-lan`]]),
  node: (m) => (m === "gad" ? NODE22 : MAC),
  address: (m) => /^hostname (\S+)$/m.exec(execFileSync("/usr/bin/ssh", ["-G", `${m}-lan`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }))![1]!,
  place: () => ({}),
  dir: "~/Library/Application Support/MurakumoInference/router", mark: "murakumo-fleet-831-levi", gadPort: 18332,
  cloudflare: {
    api: "https://api.cloudflare.com/client/v4", account: "cloud-kotoba", name: "murakumo-mini-fleet-831-levi", worker: "local-murakumo", secret: "MURAKUMO_MINI_FLEET_2_ORIGIN_TOKEN",
    token: () => tokenIn(execFileSync("/opt/homebrew/bin/wrangler", ["auth", "token", "--json"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 60_000, env: WRANGLER_ENV })),
  },
};
/** Neither may run while the keys are made or taken back: cloudflared would go on without its token, and Cloudflare keeps a tunnel that is connected. */
export const TUNNEL_LABEL = "network.awai.yamata.tunnel", LABELS = [LAUNCH_AGENT_LABEL, TUNNEL_LABEL];
/** Only what this program puts there. The router's own files are the business of deployed.mts. */
export const NAMES = ["ssh-key", "ssh-key.pub", "origin-token", "known_hosts", filesOf("levi-lan").tunnels, "door.json", "kekkai-netmap.signed.v2.json", "cloudflare-tunnel-token"];
const here = dirname(fileURLToPath(import.meta.url)), say = (s: string): void => { console.log(s); }, words = (e: unknown): string => (e instanceof Error ? e.message.split("\n")[0]! : "failed");
const REASONS: readonly [RegExp, string][] = [
  [/^half there/, "前に途中で止まったものが残っています。同じ行の最後に back を付けて片付けてから、もう一度実行してください。"], [/^in use/, "2 つ目のルーターがもう使われています。先に担当が止める必要があります。"], [/tunnel (still )?runs there/, "levi でルーターかトンネルが動いています。先に担当が止める必要があります。"],
  [/^socket files: /, "levi の鍵が、gad で許していないところ（ソケットファイル）にも届きました。担当が gad の設定を直す必要があります。"],
  [/^refused: /, "levi の新しい鍵で入れない機械がありました。"], [/^cloudflare sign-in/, "この Mac の Cloudflare のログインが切れています。wrangler login を実行してから、もう一度お試しください。"], [/^cloudflare/, "Cloudflare が受け付けませんでした。"], [/no way to|no answer/, "相手の機械につながりませんでした。"],
];

/** The first way that works. All machines are tried at the same time; one after the other took minutes away from home. */
export async function wayTo(ways: readonly Way[]): Promise<Way> {
  for (const way of ways) if (await new Promise<boolean>((done) => { execFile(way[0]!, [...way.slice(1), "true"], { timeout: 40_000 }, (e) => done(!e)).stdin?.end(); })) return way;
  throw new Error("no way to the machine");
}

export async function main(command: string, w: World): Promise<number> {
  const program = readFileSync(join(here, "on-machine.mts"), "utf8"), all = [...w.others, "gad"], ways = new Map<string, Promise<Way>>(), { cloudflare: cf } = w;
  const on = async (m: string, ask: Ask): Promise<any> => {
    try { let way = ways.get(m); if (!way) { ways.set(m, way = wayTo(w.ways(m))); way.catch(() => ways.delete(m)); } return await send(await way, w.node(m), program, `onMachine(${JSON.stringify(ask)}, ${JSON.stringify(w.place(m))})`, 90_000); }
    catch (e) { throw new Error(`${words(e)} (${m})`); }
  };
  let token = "", account = "";
  const api = async (method: string, path: string, body?: unknown): Promise<any> => {
    let r: Response; try { r = await fetch(`${cf.api}${path}`, { method, headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(30_000) }); } catch { throw new Error("cloudflare: no answer"); }
    const j = await r.json().catch(() => null) as { success?: boolean; result?: unknown; errors?: { code?: number }[] } | null;
    if (method === "DELETE" && r.status === 404) return null;
    if (!r.ok || j?.success !== true) throw new Error(`${[401, 403].includes(r.status) ? "cloudflare sign-in" : "cloudflare"}: ${method} ${path.split("/")[3]?.split("?")[0] ?? path.split("?")[0]} ${r.status} ${j?.errors?.[0]?.code ?? ""}`.trim());
    return j.result;
  };
  const signIn = async (): Promise<void> => {
    if (account) return; try { token = cf.token(); } catch { throw new Error("cloudflare sign-in: no token"); }
    account = (await api("GET", "/accounts?per_page=50") as { id: string; name: string }[]).find((a) => a.name === cf.account)?.id ?? ""; if (!account) throw new Error("cloudflare: the account is not there");
  };
  const A = (): string => `/accounts/${account}`, script = (): string => `${A()}/workers/scripts/${cf.worker}`, directory = (): string => `${A()}/connectivity/directory/services`;
  const online = async (): Promise<{ tunnel: string | null; service: string | null; secret: boolean; bound: boolean }> => {
    await signIn();
    const [tunnels, services, secrets, settings] = await Promise.all([api("GET", `${A()}/cfd_tunnel?is_deleted=false&name=${cf.name}`), api("GET", `${directory()}?per_page=100`), api("GET", `${script()}/secrets`), api("GET", `${script()}/settings`)]) as [{ id: string; name: string }[], { service_id: string; name: string }[], { name: string }[], { bindings: { type: string; service_id?: string }[] }];
    const service = services.find((s) => s.name === cf.name)?.service_id ?? null;
    return { tunnel: tunnels.find((t) => t.name === cf.name)?.id ?? null, service, secret: secrets.some((s) => s.name === cf.secret), bound: service !== null && settings.bindings.some((b) => b.service_id === service) };
  };
  const factsOf = (m: string): Promise<Facts> => on(m, { step: "facts", mark: w.mark, ...(m === w.second ? { dir: w.dir, labels: LABELS } : {}) });

  /** Every part by itself and in any state: what is not there is fine. The ways in from outside go first. */
  const takeBack = async (): Promise<string[]> => {
    const bad: string[] = [], part = async (name: string, f: () => Promise<unknown>): Promise<void> => { try { await f(); } catch (e) { bad.push(`${name}: ${words(e)}`); } };
    await part("Cloudflare", async () => {
      const c = await online(); if (c.bound) throw new Error("in use: the API is bound to it");
      if (c.secret) await api("DELETE", `${script()}/secrets/${cf.secret}`); if (c.service) await api("DELETE", `${directory()}/${c.service}`); if (c.tunnel) await api("DELETE", `${A()}/cfd_tunnel/${c.tunnel}`);
    });
    // Read once more: a step whose answer was lost may have been late.
    await Promise.all(all.map((m) => part(m, async () => { await on(m, { step: "forget", mark: w.mark }); if ((await factsOf(m)).admitted) throw new Error("the line is still there"); })));
    await part(w.second, () => on(w.second, { step: "remove", dir: w.dir, labels: LABELS, names: NAMES }));
    return bad;
  };

  let stopped = false, last = command === "back", began = false;
  const stop = (): void => { if (last) say("ここからは止められません。終わるまでお待ちください。"); else if (!stopped) say("止めます。いまの段階が終わるまでお待ちください。"); stopped = true; }, go = (): void => { if (stopped) throw new Error("stopped"); };
  for (const s of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(s, stop);
  try {
    say("準備を確かめています。1 分ほどかかります…");
    if (command === "back") {
      // A levi that is lost, or a sign-in that has ended, does not keep the key alive elsewhere: the rest goes, and what is open is named.
      const [levi, c] = await Promise.allSettled([factsOf(w.second), online()]); if (levi.status === "fulfilled" && levi.value.loaded.length) throw new Error("the router or its tunnel still runs there"); if (c.status === "fulfilled" && c.value.bound) throw new Error("in use: the API is bound to it");
      const bad = await takeBack(); if (bad.length) { say(`\n取り消しきれなかった所があります。ほかは取り消しました。もう一度、同じ行を実行してください。\n（${bad.join(" / ")}）`); for (const why of new Set(bad.map((b) => REASONS.find(([p]) => p.test(b.slice(b.indexOf(": ") + 2)))?.[1]))) if (why) say(`理由: ${why}`); return 2; }
      say("\n取り消しました。levi の鍵はもう使えません。\n今のルーター（dan）はそのままです。"); return 0;
    }
    const [levi, c, share, ...others] = await Promise.all([factsOf(w.second), online(), on(w.first, { step: "share", dir: w.dir }) as Promise<{ door: unknown; list: string }>, ...all.map(factsOf)]);
    const mine = levi.names.filter((n) => NAMES.includes(n)), parts = [mine.length === NAMES.length, others.every((o) => o.admitted), c.tunnel !== null, c.service !== null, c.secret], none = mine.length === 0 && !others.some((o) => o.admitted) && !c.tunnel && !c.service && !c.secret;
    if (command === "look") {
      say(`\nlevi の鍵とファイル: ${mine.length} / ${NAMES.length}\nlevi の鍵を受け入れる機械: ${others.filter((o) => o.admitted).length} / ${all.length}（${all.length} 台とも、つながります）\nCloudflare のトンネル: ${c.tunnel ? "あります" : "まだありません"}\nCloudflare の接続: ${c.service ? "あります" : "まだありません"}\nAPI の合言葉: ${c.secret ? "あります" : "まだありません"}\nlevi のルーター: ${levi.loaded.includes(LAUNCH_AGENT_LABEL) ? "動いています" : "動いていません"}\nlevi のトンネル: ${levi.loaded.includes(TUNNEL_LABEL) ? "動いています" : "動いていません"}\n\n何も変えていません。`); return 0;
    }
    if (parts.every(Boolean)) { say(`\nもう済んでいます。何も変えていません。\n担当に渡す番号: ${c.service}`); return 0; }
    if (levi.loaded.length) throw new Error("the router or its tunnel runs there already"); if (!none) throw new Error("half there");
    const door = parseDoor(JSON.stringify(share.door)); if (!door.offer) throw new Error("the first router offers no door to gad");
    const address = Object.fromEntries([...w.others, w.second].map((m) => [m, w.address(m)])), gadAt = door.offer.host, password = randomBytes(32).toString("hex");
    const table = parseTunnels(readFileSync(join(here, "../deploy/levi-lan/tunnels-levi-lan.example.json"), "utf8")).map((t) => ({ ...t, host: address[t.node]! })); if (table.some((t) => !t.host) || table.length !== w.others.length) throw new Error("the machines differ from the tunnel table");
    const known = [...w.others.map((m, i) => `${address[m]} ${others[i]!.hostKey}`), `${gadAt} ${others.at(-1)!.hostKey}`].join("\n");
    go(); began = true; say("1/4 levi に鍵を作っています…");
    const { publicKey } = await on(w.second, { step: "prepare", dir: w.dir, labels: LABELS, mark: w.mark, files: { "origin-token": password, known_hosts: `${known}\n`, [filesOf("levi-lan").tunnels]: `${JSON.stringify(table, null, 2)}\n`, "door.json": `${JSON.stringify({ ...door, offer: { ...door.offer, port: w.gadPort } }, null, 2)}\n`, "kekkai-netmap.signed.v2.json": share.list } }) as { publicKey: string };
    if (!/^ssh-ed25519 [A-Za-z0-9+/=]+ [a-z0-9-]+$/.test(publicKey) || !publicKey.endsWith(` ${w.mark}`)) throw new Error("levi gave no key");
    go(); say("2/4 ほかの 7 台と gad に、この鍵を登録しています…");
    const line = (open: number, listen: number): string => `from="${address[w.second]}",restrict,port-forwarding,permitopen="127.0.0.1:${open}",permitlisten="127.0.0.1:${listen}",command="/usr/bin/false" ${publicKey}`;
    const added = await Promise.allSettled(all.map((m) => on(m, { step: "admit", mark: w.mark, line: m === "gad" ? line(1, w.gadPort) : line(table.find((t) => t.node === m)!.remotePort, 1) }))), not = added.find((a) => a.status === "rejected"); if (not) throw not.reason;
    const targets: Target[] = [...table.map((t) => ({ node: t.node, user: t.user, host: t.host, open: t.remotePort })), { node: "gad", user: door.offer.user, host: gadAt, offer: w.gadPort, closed: CLOSED_ON_GAD }];
    const { refused, wide } = await on(w.second, { step: "try", dir: w.dir, targets }) as { refused: string[]; wide: string[] }; if (refused.length) throw new Error(`refused: ${refused.join(", ")}`); if (wide.length) throw new Error(`socket files: ${wide.join(", ")}`);
    go(); say("3/4 Cloudflare にトンネルと接続を作っています…");
    const tunnel = await api("POST", `${A()}/cfd_tunnel`, { name: cf.name, config_src: "cloudflare" }) as { id: string }, tunnelToken = await api("GET", `${A()}/cfd_tunnel/${tunnel.id}/token`) as string;
    await on(w.second, { step: "put", dir: w.dir, name: "cloudflare-tunnel-token", text: tunnelToken });
    const service = await api("POST", directory(), { type: "http", name: cf.name, http_port: 18230, host: { ipv4: "127.0.0.1", network: { tunnel_id: tunnel.id } } }) as { service_id: string };
    go(); last = true; say("4/4 API に合言葉を渡しています…"); await api("PUT", `${script()}/secrets`, { name: cf.secret, text: password, type: "secret_text" });
    say(`\nできました。\nlevi の鍵は、7 台の Mac のモデルと gad に届くことを確かめました。\nまだ何も動き始めていません。ここから先は担当が進めます。\n\n担当に渡す番号: ${service.service_id}\n\n元に戻す時は、同じ行の最後に back を付けてください。`); return 0;
  } catch (e) {
    last = true; const m = words(e); let bad: string[] = [];
    if (began) { say("うまくいかなかったので、元に戻しています…"); bad = await takeBack(); }
    say(bad.length ? `\nできませんでした。元に戻しきれなかった所があります。同じ行の最後に back を付けて、もう一度実行してください。\n（${bad.join(" / ")}）` : command === "look" ? "\n確かめきれませんでした。何も変えていません。" : command === "back" ? "\n取り消していません。すべて前のままです。" : "\nできませんでした。すべて前のままです。");
    say(m === "stopped" ? "理由: 途中で止められました。" : `理由: ${REASONS.find(([p]) => p.test(m))?.[1] ?? "下の行のとおりです。"}`); if (m !== "stopped") say(`（${m}）`);
    return bad.length ? 2 : 1;
  } finally { for (const s of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.off(s, stop); }
}
if (import.meta.main ?? (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))) {
  const [command = "make"] = process.argv.slice(2); if (!["make", "back", "look"].includes(command)) { say("look か back を付けるか、何も付けずに実行してください。"); process.exit(2); }
  process.exit(await main(command, REAL));
}
