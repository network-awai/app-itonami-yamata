/**
 * SSH routes from this Mac to the dan-lan router host.
 *
 * The direct route works only on the Lab LAN. When the Mac is on another network
 * the router stayed unreachable for as long as the Mac was away (AWAI-4687), so a
 * second route goes through a jump host that is on the Lab LAN. `-J` keeps the ssh
 * session end to end: the jump host sees neither the origin token nor the prompts.
 * The account is named here, so that the route does not depend on the ssh settings of this machine.
 */
export const DEFAULT_SSH_JUMP = "gad@gad";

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
 * Picks the route for the next ssh with sticky hysteresis.
 * A route that never became ready advances to the next candidate; when a ready
 * tunnel drops (e.g. overseas transient network blip on the `jump` route), stay
 * on the last working route instead of blindly resetting to `direct` (which is
 * unreachable outside the Lab LAN). If that sticky route fails to reconnect on
 * the next attempt (`wasReady === false`), it naturally fails over to the next route.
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
    if (!wasReady) {
      this.#index = (this.#index + 1) % this.routes.length;
    }
    return this.current;
  }
}
