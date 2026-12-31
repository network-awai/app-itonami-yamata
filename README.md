# yamata (八岐)

The fleet front-door router for the Awai inference fleet, as an Itonami app.
One door fans out to eight nodes: yamata takes OpenAI-compatible requests on
`127.0.0.1:18230` on dan-lan and routes each one to a ready backend lane, behind
the Cloudflare tunnel and the Orca gateway.

yamata is engine-neutral. It knows backends by role (an OpenAI-compatible
inference server on a node, with a hardware class, a tier and a model), never by
the repository that builds them. Whatever engine a node runs, the router only
sees its lane.

## Contents

| Path | Role |
| --- | --- |
| `router.mts`, `router-service.mts` | Router and its HTTP service |
| `kekkai-gate.mts` | Kekkai admission gate (ADR 0054 Phase A) |
| `node-7735hs.mts` | AMD Ryzen 7 7735HS node profile and preflight |
| `telemetry-sync.mts` | Signed node usage reports -> fleet-node telemetry OSDK action (ADR 0054 C2) |
| `dan-fleet-supervisor.mts` | launchd entry point on dan-lan: SSH forwards to the peers, then the router |
| `deployed.mts` | Deploy with rollback, repo path -> host path map, sha256 check, dead-file record |
| `deploy/dan-lan/`, `deploy/levi-lan/` | Router config and LaunchAgent as deployed, plus the tunnel table's shape |
| `deploy/fleet-mixed-example.json`, `deploy/profiles/7735hs-node-profile.json` | Mixed-fleet example and 7735HS profile (test fixtures) |
| `orca-gateway/` | Orca loopback gateway on 21mbp (`127.0.0.1:18236`), the router's client adapter |

## History

The router, gate, node profile, supervisor and telemetry bridge came from
`kotoba-lang/murakumo:tools/fleet-router/` with their git history (commits name
`kotoba-lang/murakumo#N` for the original PRs). The Orca gateway came from
`network-awai/cloud-murakumo:packages/api/tools/orca-local-gateway/` (cloud-murakumo#375).

## Deploy and check (dan-lan)

Everything under `deployedFiles` in `deployed.mts` is copied byte-for-byte from
`main` to `dan-lan:~/Library/Application Support/MurakumoInference/router/`:

```
node deployed.mts deploy            # lists what differs and prints the plan digest
node deployed.mts deploy <digest>   # backup, copy, restart, wait for the same number of ready lanes
```

The second form runs only the plan you saw. If a lane does not come back within 30
seconds it restores the backup (`backups-pre-<digest>/`) and restarts. A changed
LaunchAgent is refused; use `switch-label`. Check any time with:

```
node deployed.mts verify   # read-only sha256 comparison over ssh
```

Then probe: port 18230 listening, `/ready` reports the 8 qwen4 lanes ready, and
one request through the Orca gateway (`127.0.0.1:18236`) is served. To roll back,
copy the `backups-pre-*/` files back and kickstart again.

### A second router on another machine

`levi-lan` can run the same router with its own settings (`deploy/levi-lan/`), so that one broken Mac does not stop every
way to the models (AWAI-5082). It serves the same eight Macs under the same names; the 7735HS node stays with dan-lan.

```
node deployed.mts install --machine levi-lan             # shows the plan and what is still missing; changes nothing
node deployed.mts install --machine levi-lan <digest>    # copies, starts, waits until it sees as many Macs as dan-lan does
node deployed.mts uninstall --machine levi-lan <digest>  # stops it and removes what install copied
```

- `install` needs the secrets, the tunnel table and the signed list on the machine first. It looks at their names only.
- It does not begin with less than 1144 MiB of memory to be had, and takes everything away again when a Mac is missing.
- An error that begins with `NOT-BACK`, or Ctrl-C in the middle, may leave files or a running router: `uninstall` repairs both.
- `manifest`, `verify` and `deploy` take `--machine` too. Without it they are about dan-lan, and dan-lan cannot be uninstalled.
- The keys come from one line that the owner runs once on this Mac: `node second-router/keys.mts` (`look` changes nothing,
  `back` takes them back). It makes levi's own key, lets it into the other seven Macs and gad for one port each, and makes
  the tunnel, the private connection and the API's secret at Cloudflare. It starts nothing.
- A line in `authorized_keys` limits ports, not socket files. On gad the key would reach Docker, so sshd on gad has to refuse
  socket files for the routers first (`AllowStreamLocalForwarding no`, needs root). The program tries it and takes everything
  back when the key is let in. On the seven Macs the socket files of the user `node` stay in reach, as for dan's key.
- Nothing outside the machine reaches this router yet: the tunnel, the public API and the two gateways come separately.

### The signed list of the machines

The router only uses a machine that is on a signed list with an end date (`kekkai-netmap.signed.v2.json`). Without a new
list in time it refuses every machine. `signed-list/` makes the list and keeps it fresh (AWAI-5084):

```
node signed-list/owner.mts look   # dry run: what stands there, and a trial list read by the router's own code
node signed-list/owner.mts        # owner, once: a key in the key store of this Mac, a new list, the renewal job
node signed-list/owner.mts back   # the old list and the old public half, as long as the old list is good
```

- A list is good for 90 days. A LaunchAgent of the Mac (`network.awai.yamata.signed-list`) looks every day and signs a new
  one when the list is a week old. So a Mac that stays closed for two weeks leaves 69 days or more.
- A new list from the same key needs no restart. The first list from a new key needs one, because the public half stands in
  `fleet-dan-lan.json`. After that first time, bring `authoritySpki` of the host into git; until then `deployed.mts deploy`
  refuses to copy the settings.
- With fewer than ten days left the job writes on the issue, opens it again and sends a mail to the bot. It also leaves the end date on gad
  (`~/.local/state/awai-signed-list/latest.json`), so that gad can warn while the Mac is closed.
- Refused machines are told at once, whatever the date says.
- The key is an item in the login key store. Like every item that `security` makes, any program of this login can read it
  without a question. That gives little new power: the same login can already change the settings on the router's machine.
- Who is on the list stands in `signed-list/machines.json`. To add or remove a machine, change it, merge, and run the second
  line again. The router does not refuse an older list that somebody puts back by hand before its end.

Not in git, by design: `tunnels-dan-lan.json` (LAN addresses; shape in
`deploy/dan-lan/tunnels-dan-lan.example.json`), the optional `door.json` (a second way in
for one other machine, see `door.mts`), the signed Kekkai netmap, and the
secret files (`origin-token`, `cloudflare-tunnel-token`, `ssh-key`, `known_hosts`),
which the supervisor reads by path only (ADR-0093).

The old `.mjs` routers and their seven `.bak` copies are still on the host and run
by no process. They are listed with sha256 in `deadFiles`. They are not in git:
they are `.mjs` (zero .sh/.mjs), and `router-service.mjs*` hardcode LAN addresses
kept out of git; scrubbing them would change the pinned bytes. So they stay on
the host.

## Wire names

The router and the Orca gateway own these names; they were `x-murakumo-*` /
`MURAKUMO_*` and are now yamata names (rp-router-names, kotoba-lang/kusanagi#4):

| Old | New | Where |
| --- | --- | --- |
| `x-murakumo-prefix-key` (request) | `x-yamata-prefix-key` | router |
| `x-murakumo-prefix-affinity` (response) | `x-yamata-prefix-affinity` | router |
| `x-murakumo-route-prefer` (request) | `x-yamata-route-prefer` | gateway |
| `x-murakumo-route`, `x-murakumo-attempts` (response) | `x-yamata-route`, `x-yamata-attempts` | gateway |
| `MURAKUMO_ROUTER_{HOST,PORT,TOKEN,TOKEN_FILE,TOKEN_SHA256}` | `YAMATA_ROUTER_*` | router-service |
| `MURAKUMO_MCP_{HOST,PORT,HTTP_BASE}`, `MURAKUMO_QWEN4_*`, `MURAKUMO_MAX_{CONCURRENT,QUEUE,LONG}`, `MURAKUMO_{LONG_BODY_BYTES,UPSTREAM_TIMEOUT_MS,ADMISSION_WAIT_MS,DAN_SSH_HOST,DAN_TUNNEL_PORT}` | same suffix under `YAMATA_` | gateway |
| LaunchAgent `cloud.murakumo.inference.router` | `network.awai.yamata.router` | dan-lan |
| LaunchAgent `cloud.murakumo.qwen4-mcp-http` | `network.awai.yamata.orca-gateway` | 21mbp |

The labels follow the owned `network.awai.<app>.<component>` convention
(`network.awai.yataverse.lan-storage`, `network.awai.fleet.diskprobe`,
`network.awai.repo-ci-watch`).

Still murakumo names, because they describe the network, not the router:
`x-murakumo-node`, `-hardware-class`, `-engine`, `-tier`, `-tier-strict`,
`-kekkai-gate`; `MURAKUMO_FLEET_CONFIG`, `MURAKUMO_KEKKAI_*`,
`MURAKUMO_DEFAULT_TIER_POLICY`; `MURAKUMO_API_KEY` (the api.murakumo.cloud key);
the public API's `x-murakumo-route-head`; the MCP tool names
`murakumo_qwen4_chat` / `murakumo_qwen4_health` and the `/health` service id
`murakumo-qwen4-mcp-http`; the other `cloud.murakumo.inference.*` agents on dan-lan
(qwen4, tunnel). The host directories (`MurakumoInference/router`,
`~/.orca/tools/murakumo-qwen4-mcp`) keep their paths.

### Dual-name window

Opened 2026-12-16 (measured from `WINDOW_OPENED`, 2026-12-17T00:00Z). Until it
closes, the router and gateway accept both names (the yamata name wins), send both
response headers, and log each old-name use as a `legacy_name_seen` line with the
name, a count and a time only, at most once per 10 minutes per name (`names.mts`,
`orca-gateway/names.mts`). `/health` shows the counts since start.

```
pnpm run legacy-names   # deployed.mts legacy + install.mts legacy (read-only)
```

The old names are removed when both logs show no `legacy_name_seen` for 14 days
(`quiet: true`), so not before 2026-12-31. The old LaunchAgent plists stay on the
hosts, not loaded, as rollback until then (`verify` checks their sha256).
To switch a host to the yamata label, or roll back:

```
node deployed.mts switch-label            # dan-lan router
node orca-gateway/install.mts switch-label # 21mbp gateway
```

Both unload the old label and load the new one (they share a port, so they
cannot run side by side), wait for the port or `/health`, and load the old label
again on failure.

## The mark of a conversation

Nodes keep what they read, so a question is answered fastest where the conversation
before it was read. A caller can mark its requests with `prompt_cache_key` (or the
header `x-yamata-prefix-key`): one random value per conversation, never a title, a
name or anything about the person. The router only hashes and compares it.

A marked request goes to the first free node of this list: the one that read the
conversation last, one that read the same beginning (system text and tool names),
then one after the other. A node that is busy, silent or was not ready since it read
is passed over, and nothing waits for it. Entries count for ten minutes. Without a
mark the rule is the old one: the last node that read the beginning, else the next in
turn. A mark without system text and tools also follows the old rule, for its own key.

## Tests and CI

```
pnpm test
```

CI runs on the Awai VM CI plane, not GitHub Actions: job `yamata` in
`.awai/ci.json` runs on bare-metal KVM `gad` (`--network none`) through
network-awai/awai-os `awai-repo-ci.mts`. The 21mbp watch agent
(`awai-repo-ci-watch.json`) picks up every PR head, and the result is the
commit status `awai-vm/yamata`.

## License

Apache-2.0, the same as the other public apps in network-awai.
