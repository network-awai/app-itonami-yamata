/**
 * The signed list of the machines the router may use (AWAI-5084): what stands in it, how long it is good, and the key
 * that signs it. Who is on it comes from machines.json in this repository, never from a machine that uses the list.
 *
 * The key lies in the key store of the Mac that signs. It is made in memory and handed to `security` over stdin; it is
 * in no file, no argument, no log and on no other machine. Only its public half is ever given out.
 */
import { spawnSync } from "node:child_process";
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { evaluateKekkaiGate, SIGNED_NETMAP_V2_SCHEMA, verifySignedNetmapV2Envelope } from "../kekkai-gate.mts";

const DAY = 86_400;
/**
 * A list is good for 90 days and a new one is signed every 7. This Mac may be closed for two weeks: in the worst case the
 * last list is 7 days old when it closes, so 69 days are left when it opens again. Every program that signs or warns can
 * then stand still for two months before a machine is refused. A longer time would only let a machine that was taken off
 * the list go on for longer with an old copy. The warning comes when fewer than 10 days are left.
 */
export const GOOD_DAYS = 90, RENEW_DAYS = 7, WARN_DAYS = 10;

export interface Machines { readonly selfId: string; readonly peers: readonly string[]; readonly aclRules: readonly unknown[] }

export function payloadOf(m: Machines, version: number, nowMs: number): string {
  if (!m.peers.length || new Set(m.peers).size !== m.peers.length || !m.peers.every((n) => /^[a-z0-9-]+$/.test(n))) throw new Error("the names of the machines are not usable");
  const keyExpiry = Math.floor(nowMs / 1000) + GOOD_DAYS * DAY;
  return JSON.stringify({ selfId: m.selfId, version, peers: Object.fromEntries(m.peers.map((n) => [n, { status: "authorized", keyExpiry }])), aclRules: m.aclRules });
}

export interface ListFacts { readonly version: number; readonly names: readonly string[]; readonly endSec: number }
/** Reads a list the way the router does. Throws when the signature is not from `spki` or a machine has no end date. */
export function readList(raw: string, spki: string): ListFacts {
  const s = verifySignedNetmapV2Envelope(raw, spki), ends = [...s.nodes.values()].map((n) => n.keyExpirySec);
  if (!ends.length || ends.some((e) => e === undefined)) throw new Error("the list has no end date");
  return { version: s.version ?? 0, names: [...s.nodes.keys()].sort(), endSec: Math.min(...ends as number[]) };
}
export const daysLeft = (endSec: number, nowMs: number): number => (endSec - nowMs / 1000) / DAY;
export const isDue = (endSec: number, nowMs: number): boolean => daysLeft(endSec, nowMs) <= GOOD_DAYS - RENEW_DAYS;
export const sameNames = (a: readonly string[], b: readonly string[]): boolean => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

export interface Signer { readonly spki: string; sign(payload: string): string }
const signerOf = (key: KeyObject): Signer => ({
  spki: createPublicKey(key).export({ type: "spki", format: "der" }).toString("base64"),
  sign: (payload) => sign(null, Buffer.from(payload, "utf8"), key).toString("base64"),
});
/** For a dry run: a key that lives as long as this process. No router has its public half. */
export const throwawaySigner = (): Signer => signerOf(generateKeyPairSync("ed25519").privateKey);

/** Always more than the last one. The time in seconds, so that it is also more than a list this program has not seen (a router may keep the newest). */
export const nextVersion = (last: number, nowMs: number): number => Math.max(last + 1, Math.floor(nowMs / 1000));
/** A finished list, read back with the code of the router before anybody gets it. */
export function signedList(m: Machines, version: number, signer: Signer, nowMs: number): string {
  const payload = payloadOf(m, version, nowMs);
  const raw = `${JSON.stringify({ schema: SIGNED_NETMAP_V2_SCHEMA, signedBy: signer.spki, payload, signature: signer.sign(payload) }, null, 2)}\n`;
  const snapshot = verifySignedNetmapV2Envelope(raw, signer.spki), loaded = { valid: true, snapshot, error: null, loadedAtMs: nowMs };
  for (const n of m.peers) if (!evaluateKekkaiGate(n, loaded, { enabled: true }, nowMs).allowed) throw new Error(`the new list refuses ${n}`);
  return raw;
}

export type Run = (args: readonly string[], input?: string) => { readonly status: number | null; readonly stdout: string };
const security: Run = (args, input = "") => { const r = spawnSync("/usr/bin/security", [...args], { input, encoding: "utf8", timeout: 60_000, stdio: ["pipe", "pipe", "pipe"] }); return { status: r.status, stdout: r.stdout ?? "" }; };
export const KEY_SERVICE = "network.awai.yamata.signed-list", KEY_ACCOUNT = "ed25519-pkcs8";
const ITEM = ["-s", KEY_SERVICE, "-a", KEY_ACCOUNT] as const, NOT_FOUND = 44;

/** Looks at the name only, never at the key. */
export function keyExists(run: Run = security): boolean {
  const { status } = run(["find-generic-password", ...ITEM]);
  if (status === 0) return true; if (status === NOT_FOUND) return false;
  throw new Error("the key store gives no answer");
}
export function storedSigner(run: Run = security): Signer {
  const r = run(["find-generic-password", ...ITEM, "-w"]);
  if (r.status !== 0 || !r.stdout.trim()) throw new Error("the key store does not give the key");
  let key: KeyObject; try { key = createPrivateKey({ key: Buffer.from(r.stdout.trim(), "base64"), format: "der", type: "pkcs8" }); } catch { throw new Error("the key in the key store is not usable"); }
  if (key.asymmetricKeyType !== "ed25519") throw new Error("the key in the key store is not usable");
  return signerOf(key);
}
/** Makes the key once. A key that is there is used, never replaced. */
export function makeKey(run: Run = security): { readonly signer: Signer; readonly made: boolean } {
  if (keyExists(run)) return { signer: storedSigner(run), made: false };
  const { privateKey } = generateKeyPairSync("ed25519"), want = signerOf(privateKey).spki;
  // `-i` hides the exit code of its command, so the key is read back.
  run(["-i"], `add-generic-password ${ITEM.join(" ")} -l "Signs the list of the machines of the router" -w ${privateKey.export({ type: "pkcs8", format: "der" }).toString("base64")}\n`);
  const signer = storedSigner(run); if (signer.spki !== want) throw new Error("the key store gives another key back");
  return { signer, made: true };
}
