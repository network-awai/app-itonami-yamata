export const REPO_FULL_NAME = "network-awai/app-itonami-yamata" as const;
export const ONTOLOGY_RID = "ri.ontology.main.ontology.network-awai-app-itonami-yamata-v1" as const;
export const ONTOLOGY_NAMESPACE = "network.awai.yamatafleetrouter" as const;
export const ONTOLOGY_API_NAME = "networkAwaiAppItonamiYamata" as const;
export const ONTOLOGY_DISPLAY_NAME = "Yamata Fleet Router Ontology" as const;
export const ONTOLOGY_SUMMARY = "Ontology for the engine-neutral front-door router that fans out OpenAI-compatible inference requests across the Awai fleet nodes behind the Cloudflare tunnel and Orca gateway." as const;
export const INTERFACE_API_NAME = "gov.DomainGovernedArtifact" as const;
export const CROSS_ONTOLOGY_MODE = true as const;
export const ONTOLOGY_VERIFICATION_STATE = "hypothesis" as const;
export const CANONICAL_PARENT_OBJECT = "oac.SekaiShushuDomain" as const;
export const CANONICAL_PARENT_INTERFACE = "gov.DomainGovernedArtifact" as const;
export const IMPORTED_ONTOLOGY_REFS = ["west-manifest.governance-core (gov.DomainGovernedArtifact, gov.RepositoryAnchor)","itonami.oac.keisan.shushu (oac.SekaiShushuDomain)"] as const;
export const CROSS_ONTOLOGY_LINKS = [
  {
    "apiName": "yamataFleetRouterToRepositoryAnchor",
    "fromObject": "FleetNode",
    "targetObject": "gov.RepositoryAnchor",
    "targetOntology": "west-manifest.governance-core",
    "foreignKey": "repositoryAnchorId"
  },
  {
    "apiName": "yamataFleetRouterToCanonicalParent",
    "fromObject": "FleetNode",
    "targetObject": "oac.SekaiShushuDomain",
    "targetOntology": "itonami.oac.keisan.shushu",
    "foreignKey": "canonicalTargetId"
  }
] as const;
export const MD_DOCS_INDEXED = 3 as const;
export const SDK_PACKAGE_NAME = "@itonami/yamata-fleet-router-osdk/1" as const;
export const GREEN_CROSS_ADR = "ADR-2608130100" as const;
export const CREDENTIAL_CARDS_ADR = "ADR-0093" as const;
export const RESERVED_YATAVERSE_PORT = 8788 as const;

export const EXECUTION_MODES = ["VALIDATE_ONLY", "VALIDATE_AND_EXECUTE"] as const;
export type ExecutionMode = (typeof EXECUTION_MODES)[number];

export const GOVERNANCE_STATUSES = ["admitted", "passed", "recorded", "blocked"] as const;
export type GovernanceStatus = (typeof GOVERNANCE_STATUSES)[number];

export const OBJECT_TYPE_PRIMARY_KEYS = {
  "FleetNode": "nodeId",
  "InferenceLane": "laneId",
  "RouterRequest": "requestId",
  "DanLanHost": "hostId",
  "TelemetryReport": "reportId",
  "OrcaGatewayRoute": "routeId"
} as const;
export const ACTION_BINDINGS = {
  "register-fleet-node": {
    "objectType": "FleetNode",
    "primaryKey": "nodeId"
  },
  "provision-inference-lane": {
    "objectType": "InferenceLane",
    "primaryKey": "laneId"
  },
  "sync-telemetry-report": {
    "objectType": "TelemetryReport",
    "primaryKey": "reportId"
  },
  "activate-orca-route": {
    "objectType": "OrcaGatewayRoute",
    "primaryKey": "routeId"
  },
  "deploy-dan-lan-config": {
    "objectType": "DanLanHost",
    "primaryKey": "hostId"
  }
} as const;
export type ActionApiName = keyof typeof ACTION_BINDINGS;
