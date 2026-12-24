/**
 * SSH routes from this Mac to the dan-lan router host.
 *
 * The direct route works only on the Lab LAN. When the Mac is on another network
 * the router stayed unreachable for as long as the Mac was away (AWAI-4687), so a
 * second route goes through a jump host that is on the Lab LAN. `-J` keeps the ssh
 * session end to end: the jump host sees neither the origin token nor the prompts.
 */
export const DEFAULT_SSH_JUMP = "gad";

export interface SshRoute {
  readonly name: "direct" | "jump";
  /** ssh arguments that select the route, ending with the destination host. */
  readonly args: readonly string[];
}

/** `jump` is an ssh host alias; "none" keeps the direct route only. */
export function sshRoutes(host: string, jump: string = DEFAULT_SSH_JUMP): readonly SshRoute[] {
  for (const alias of [host, jump]) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._@-]*$/.test(alias)) throw new Error(`unsafe ssh host: ${alias}`);
  }
  const direct: SshRoute = { name: "direct", args: [host] };
  return jump === "none" ? [direct] : [direct, { name: "jump", args: ["-J", jump, host] }];
}

/**
 * Picks the route for the next ssh. A route that never became ready is skipped to
 * the next one; when a ready tunnel drops, the search starts again at the direct route.
 */
export class SshRouteSelector {
  readonly routes: readonly SshRoute[];
  #index = 0;

  constructor(routes: readonly SshRoute[]) {
    if (routes.length === 0) throw new Error("no ssh route");
    this.routes = routes;
  }

  get current(): SshRoute {
    return this.routes[this.#index];
  }

  /** The current route first, then the others, for a one-shot command. */
  get inOrder(): readonly SshRoute[] {
    return [...this.routes.slice(this.#index), ...this.routes.slice(0, this.#index)];
  }

  tunnelStopped(wasReady: boolean): SshRoute {
    this.#index = wasReady ? 0 : (this.#index + 1) % this.routes.length;
    return this.current;
  }
}
