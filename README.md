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
| `deployed.mts` | Repo path -> host path map, sha256 check, dead-file record |
| `deploy/dan-lan/` | Router config and LaunchAgent as deployed, plus the tunnel table's shape |
| `deploy/fleet-mixed-example.json`, `deploy/profiles/7735hs-node-profile.json` | Mixed-fleet example and 7735HS profile (test fixtures) |
| `orca-gateway/` | Orca loopback gateway on 21mbp (`127.0.0.1:18236`), the router's client adapter |

## History

The router, gate, node profile, supervisor and telemetry bridge came from
`kotoba-lang/murakumo:tools/fleet-router/` with their git history (commits name
`kotoba-lang/murakumo#N` for the original PRs). The Orca gateway came from
`network-awai/cloud-murakumo:packages/api/tools/orca-local-gateway/` (cloud-murakumo#375).

## Deploy and check (dan-lan)

Everything under `deployedFiles` in `deployed.mts` is copied byte-for-byte from
`main` to `dan-lan:~/Library/Application Support/MurakumoInference/router/`.
Keep the previous files in `backups-pre-*/` on the host before you copy, restart
with `launchctl kickstart -k gui/<uid>/cloud.murakumo.inference.router`, then:

```
node deployed.mts verify   # read-only sha256 comparison over ssh
```

Then probe: port 18230 listening, `/ready` reports the 8 qwen4 lanes ready, and
one request through the Orca gateway (`127.0.0.1:18236`) is served. To roll back,
copy the `backups-pre-*/` files back and kickstart again.

Not in git, by design: `tunnels-dan-lan.json` (LAN addresses; shape in
`deploy/dan-lan/tunnels-dan-lan.example.json`), the signed Kekkai netmap, and the
secret files (`origin-token`, `cloudflare-tunnel-token`, `ssh-key`, `known_hosts`),
which the supervisor reads by path only (ADR-0093).

The old `.mjs` routers and their seven `.bak` copies are still on the host and run
by no process. They are listed with sha256 in `deadFiles`. They are not in git:
they are `.mjs` (zero .sh/.mjs), and `router-service.mjs*` hardcode LAN addresses
kept out of git; scrubbing them would change the pinned bytes. So they stay on
the host.

## Wire names

The header names (`x-murakumo-*`), environment variables (`MURAKUMO_*`), the
LaunchAgent labels and the host directory keep their current names: the Orca
gateway, the public API and dan-lan depend on them. Renaming them to yamata needs
a window in which both names are accepted; it is not part of the move.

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
