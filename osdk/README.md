<!-- Auto-generated from osdk/ontology.mts + osdk/ontology.oac.kotoba. Do not hand-edit. -->
# network-awai/app-itonami-yamata — Palantir OSDK & Kotoba OaC

- **Ontology RID**: `ri.ontology.main.ontology.network-awai-app-itonami-yamata-v1`
- **Display Name**: Yamata Fleet Router Ontology
- **Verification State**: `hypothesis`
- **Canonical Interface**: `gov.DomainGovernedArtifact` (zero local interface duplication)
- **Canonical Parent Target**: `oac.SekaiShushuDomain`
- **Cross-Ontology Links (2)**: `yamataFleetRouterToRepositoryAnchor` -> `gov.RepositoryAnchor`, `yamataFleetRouterToCanonicalParent` -> `oac.SekaiShushuDomain`
- **Indexed Markdown Artifacts**: 3 (`osdk/docs-manifest.oac.kotoba`)

## Local ObjectTypes (6)
- `FleetNode` (PK: `nodeId`) — A physical or virtual machine in the Awai inference fleet that hosts at least one inference lane.
- `InferenceLane` (PK: `laneId`) — A single OpenAI-compatible inference endpoint on a fleet node, identified by role rather than engine repository.
- `RouterRequest` (PK: `requestId`) — An incoming OpenAI-compatible request received by the yamata front-door router on dan-lan.
- `DanLanHost` (PK: `hostId`) — The dan-lan machine that runs the yamata router, the Orca gateway, and the fleet supervisor under launchd.
- `TelemetryReport` (PK: `reportId`) — A signed usage report from a fleet node, synced to the fleet-node telemetry OSDK action.
- `OrcaGatewayRoute` (PK: `routeId`) — A route entry in the Orca gateway that maps MCP calls to fleet inference lanes.
