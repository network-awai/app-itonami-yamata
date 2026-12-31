/**
 * A second way into the router for one other machine: its own loopback port and its own key.
 *
 * What the key can do: ask a model, and see which node is ready. It is taken only at this port, never at the router's own
 * one, so it is worth nothing on any other way to the router. The router's own token is not taken here.
 *
 * `door.json` lies beside the router and holds no secret: the SHA-256 of a random 256-bit key, a name for the records, the
 * port, and optionally the machine to which the supervisor offers the port. The digest is read for every question. When
 * the file is removed or cannot be read, the key is refused from that moment on, without a restart.
 */
import { readFileSync } from "node:fs";

export interface Door {
  readonly name: string;
  readonly port: number;
  readonly sha256: string;
  readonly offer?: { readonly user: string; readonly host: string; readonly port: number };
}

const isPort = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 1023 && (v as number) < 65536;

export function parseDoor(text: string): Door {
  const { name, port, sha256, offer, ...rest } = JSON.parse(text) as Record<string, unknown>;
  if (Object.keys(rest).length > 0) throw new Error("door: unknown field");
  if (typeof name !== "string" || !/^[a-z0-9][a-z0-9-]{0,31}$/.test(name)) throw new Error("door: bad name");
  if (!isPort(port)) throw new Error("door: bad port");
  if (typeof sha256 !== "string" || !/^[0-9a-f]{64}$/.test(sha256)) throw new Error("door: bad digest");
  if (offer === undefined) return { name, port, sha256 };
  const o = (offer ?? {}) as Record<string, unknown>;
  if (typeof o.user !== "string" || !/^[a-z_][a-z0-9_-]{0,31}$/.test(o.user)) throw new Error("door: bad user");
  if (typeof o.host !== "string" || !/^[A-Za-z0-9][A-Za-z0-9.:-]{0,252}$/.test(o.host)) throw new Error("door: bad host");
  if (!isPort(o.port)) throw new Error("door: bad offered port");
  return { name, port, sha256, offer: { user: o.user, host: o.host, port: o.port } };
}

export const loadDoor = (file: string): Door => parseDoor(readFileSync(file, "utf8"));

/** The digest that is accepted now, or null when the door is shut. */
export function doorDigest(file: string): Buffer | null {
  try {
    return Buffer.from(loadDoor(file).sha256, "hex");
  } catch {
    return null;
  }
}

/** Which node is ready and which is busy; nothing about the router, its rules or who else asks. */
export function doorHealth(full: {
  readonly peers: Readonly<Record<string, { readonly lanes: Readonly<Record<string, { readonly model: string; readonly ready: boolean; readonly busy: boolean }>> }>>;
}): unknown {
  return {
    peers: Object.fromEntries(
      Object.entries(full.peers).map(([node, p]) => [
        node,
        { lanes: Object.fromEntries(Object.entries(p.lanes).map(([lane, l]) => [lane, { model: l.model, ready: l.ready, busy: l.busy }])) },
      ]),
    ),
  };
}
