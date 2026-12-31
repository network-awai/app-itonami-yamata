# Orca local gateway (`murakumo-qwen4-mcp`)

The loopback gateway on 21mbp that Orca bots call: `http://127.0.0.1:18236`
(`/mcp`, `/v1/models`, `/v1/chat/completions`, `/v1/responses`, `/health`, `/ready`).
It sends requests to the dan-lan fleet router through an ssh forward
(`127.0.0.1:18237 -> dan-lan:18230`) and falls back to `https://api.murakumo.cloud/v1`.

The forward has two ssh routes (`ssh-route.mts`): direct on the Lab LAN, and through
the jump host `gad` (`ssh -J gad@gad`) when the direct route does not connect, for example
while the Mac is on another network. A route that worked is tried again first when its tunnel drops; the other one
comes when it does not connect any more. So the Mac can stay on the jump host for a while after it is back on the
Lab LAN. `YAMATA_DAN_SSH_JUMP` names another jump host,
`none` turns the second route off. `/health` shows the route as `tunnel.ssh_route`.

On a machine to which the router's host offers its door (`door.mts` in the top directory), the gateway runs without
ssh: `YAMATA_ROUTER_KEY_FILE` names the file with the key of that machine and `YAMATA_DAN_TUNNEL_PORT` the offered
port. It then asks only the router, never murakumo.cloud, and answers 502 at once when the line is down, so that whoever
asks can go another way. Its `/health` therefore names `closed` in `route_prefer`. A line that hangs is given up after two looks without an answer (20 to 30 seconds).

A request can say where it may go, in the header `x-yamata-route-prefer` (or the old name `x-murakumo-route-prefer`):

- `public`: the public address first.
- `closed`: only the pool. When the pool fails, the caller gets its error, and nothing goes to the public address. This
  also holds for `/mcp`, and `closed` wins when the two names contradict each other. A program that needs it looks for
  the word in `route_prefer` of `/health` first, because an older gateway does not know it. It holds for this HTTP
  gateway only: `server.mts` (MCP over stdin) gets no headers and asks the public address first.
- without the header: the pool first, and the public address when the pool fails.

Each request that leaves for the public address writes one line to the log (`public_request`: time, path and reason,
never its content), and `/health` counts them as `metrics.public_requests`.

This directory is the source of truth. The deployed copy in
`~/.orca/tools/murakumo-qwen4-mcp/` and the LaunchAgent
`~/Library/LaunchAgents/network.awai.yamata.orca-gateway.plist` must equal it by sha256.

| File | Role |
| --- | --- |
| `http-mcp.mts` | The gateway launchd runs (v2.1.0) |
| `names.mts` | Gateway wire names, old/new, for the dual-name window (see the top README) |
| `ssh-route.mts` | The ssh routes to the router host and the order they are tried in |
| `server.mts` | stdio MCP variant |
| `call.mts` | CLI client |
| `verify-stability.mts` | Live stability check against a running gateway (read-only on the fleet) |
| `fleet-expect.mts` | Which qwen4 nodes verify-stability expects, and the minimum that must be ready |
| `network.awai.yamata.orca-gateway.plist.template` | LaunchAgent; `__HOME__` is filled in on install |
| `install.mts` | `verify` (read-only sha256), `install [--restart]` with a rollback copy, `switch-label`, `legacy` |
| `gateway.test.mts` | Secret/port checks and a process test against a stub upstream (no egress) |
| `ssh-route.test.mts` | Route order, option-injection refusal, restart label |
| `fleet-expect.test.mts` | Readiness rule on 3- and 8-node fleets |

```
node orca-gateway/install.mts verify
node orca-gateway/install.mts install --restart   # after a merge to main
pnpm run test:orca-gateway
```

`install` saves each replaced file to `rollback/<name>.<sha8>` first. To roll
back, copy that file back and run `launchctl kickstart -k gui/$(id -u)/network.awai.yamata.orca-gateway`.

### verify-stability: expected nodes

`verify-stability.mts` does not hard-code the fleet. It expects every node the
router is configured with that serves `qwen4-35b-a3b`: from the router fleet
config named by `YAMATA_VERIFY_FLEET_CONFIG` (a host-local file, same schema as
`deploy/dan-lan/fleet-dan-lan.json`), otherwise from the router's own `/health`,
which lists every configured peer, ready or not. Up to 2 expected nodes may be
deliberately idle (headroom), so by default it needs `expected - 2` ready (at
least 1). `YAMATA_VERIFY_MIN_READY` sets the minimum (set it to the node count to
require every node), `YAMATA_VERIFY_IDLE_ALLOWANCE` changes the headroom.

```
node orca-gateway/verify-stability.mts
YAMATA_VERIFY_MIN_READY=8 node orca-gateway/verify-stability.mts
```

No secrets are in these files (ADR-0093). The router token is read over ssh into
process RAM at runtime. `MURAKUMO_API_KEY`, if set, comes from the environment.

The dated `http-mcp.mts.bak-*` files in the deploy dir are older edits made
outside git. They are not used, and they are not copied here.

The test runs locally (`pnpm run test:orca-gateway`) and on the Awai VM CI plane
(job `yamata` in `.awai/ci.json`, status `awai-vm/yamata` on each PR head).

Canonical owner: yamata. This gateway is the router's loopback client adapter
for Orca: its primary path is the router's private origin contract (ssh forward
to `:18230`, the origin token read by path, `/health` and `/ready`), so it changes
when the router does. The public front door (`api.murakumo.cloud`, cloud-murakumo
`packages/api`) is only its failover URL. Moved from
network-awai/cloud-murakumo `packages/api/tools/orca-local-gateway/` (cloud-murakumo#375);
the deployed files kept their bytes, so the live gateway was not restarted.
