import {
  type InterfaceType,
  type ObjectType,
  OntologyEntityTypeEnum,
  defineCreateObjectAction,
  defineLink,
  defineObject,
  importOntologyEntity,
  importSharedPropertyType,
} from "@osdk/maker";

const str = () => ({ type: "string" as const });
const int = () => ({ type: "integer" as const });
const dbl = () => ({ type: "double" as const });
const bool = () => ({ type: "boolean" as const });
const ts = () => ({ type: "timestamp" as const });

const oneOf = (values: readonly string[]) => ({
  type: "oneOf" as const,
  oneOf: values.map((value) => ({
    label: value,
    value: { type: "string" as const, string: value },
  })),
});

const reqStr = () => ({ customParameterType: "string" as const, required: true });
const reqInt = () => ({ customParameterType: "integer" as const, required: true });
const reqDbl = () => ({ customParameterType: "double" as const, required: true });
const reqBool = () => ({ customParameterType: "boolean" as const, required: true });
const reqTs = () => ({ customParameterType: "timestamp" as const, required: true });
const reqChoice = (values: readonly string[]) => ({
  customParameterType: "string" as const,
  required: true,
  allowedValues: oneOf(values),
});

// Canonical SharedPropertyTypes imported from com-junkawasaki/west-manifest governance-core (zero local duplication)
export const sptValidationDigest = importSharedPropertyType({
  apiName: "validationDigest",
  packageName: "gov",
  typeHint: "string",
});
export const sptExecutionMode = importSharedPropertyType({
  apiName: "executionMode",
  packageName: "gov",
  typeHint: "string",
});
export const sptEgressPermitted = importSharedPropertyType({
  apiName: "egressPermitted",
  packageName: "gov",
  typeHint: "boolean",
});
export const sptGovernanceStatus = importSharedPropertyType({
  apiName: "governanceStatus",
  packageName: "gov",
  typeHint: "string",
});

// Canonical InterfaceType imported from west-manifest.governance-core
export const extDomainGovernedArtifact = {
  __type: OntologyEntityTypeEnum.INTERFACE_TYPE,
  apiName: "gov.DomainGovernedArtifact",
  displayMetadata: {
    displayName: "DomainGovernedArtifact",
    description: "Canonical governed artifact interface imported from west-manifest governance-core.",
  },
  status: { type: "active" as const },
  extendsInterfaces: [],
  links: [],
  propertiesV2: {
    "gov.validationDigest": { required: true, sharedPropertyType: sptValidationDigest },
    "gov.executionMode": { required: true, sharedPropertyType: sptExecutionMode },
    "gov.egressPermitted": { required: true, sharedPropertyType: sptEgressPermitted },
    "gov.governanceStatus": { required: true, sharedPropertyType: sptGovernanceStatus },
  },
  propertiesV3: {
    "gov.validationDigest": { required: true, sharedPropertyType: sptValidationDigest },
    "gov.executionMode": { required: true, sharedPropertyType: sptExecutionMode },
    "gov.egressPermitted": { required: true, sharedPropertyType: sptEgressPermitted },
    "gov.governanceStatus": { required: true, sharedPropertyType: sptGovernanceStatus },
  },
} as const;
importOntologyEntity(extDomainGovernedArtifact as unknown as Parameters<typeof importOntologyEntity>[0]);

// Canonical parent ObjectTypes imported for cross-ontology defineLink
export const extRepositoryAnchor = {
  __type: OntologyEntityTypeEnum.OBJECT_TYPE,
  apiName: "gov.RepositoryAnchor",
  displayName: "Repository Anchor",
  pluralDisplayName: "Repository Anchors",
  primaryKeyPropertyApiName: "repoId",
  titlePropertyApiName: "repoId",
  properties: [
    { apiName: "repoId", type: "string", displayName: "Repository ID" },
    { apiName: "org", type: "string", displayName: "Owned Organization" },
    { apiName: "verificationState", type: "string", displayName: "Verification State" },
  ],
} as const;
importOntologyEntity(extRepositoryAnchor as unknown as Parameters<typeof importOntologyEntity>[0]);

export const extCanonicalParent = {
  __type: OntologyEntityTypeEnum.OBJECT_TYPE,
  apiName: "oac.SekaiShushuDomain",
  displayName: "Sekai Shushu Domain",
  pluralDisplayName: "Sekai Shushu Domains",
  primaryKeyPropertyApiName: "domainId",
  titlePropertyApiName: "domainId",
  properties: [
    { apiName: "domainId", type: "string", displayName: "Canonical Parent ID" },
    { apiName: "canonicalCode", type: "string", displayName: "Canonical Code" },
  ],
} as const;
importOntologyEntity(extCanonicalParent as unknown as Parameters<typeof importOntologyEntity>[0]);

const interfaceMapping = [
  {
    implements: extDomainGovernedArtifact as unknown as InterfaceType,
    propertyMapping: [
      { interfaceProperty: "gov.validationDigest", mapsTo: "validationDigest" },
      { interfaceProperty: "gov.executionMode", mapsTo: "executionMode" },
      { interfaceProperty: "gov.egressPermitted", mapsTo: "egressPermitted" },
      { interfaceProperty: "gov.governanceStatus", mapsTo: "governanceStatus" },
    ],
  },
];

export const objFleetNode = defineObject({
  apiName: "FleetNode",
  displayName: "Fleet Node",
  pluralDisplayName: "Fleet Nodes",
  description: "A physical or virtual machine in the Awai inference fleet that hosts at least one inference lane.",
  primaryKeyPropertyApiName: "nodeId",
  titlePropertyApiName: "nodeId",
  implementsInterfaces: interfaceMapping,
  properties: {
    nodeId: str(),
    hardwareClass: str(),
    tier: str(),
    isOnline: bool(),
    lastHeartbeat: ts(),
    reportId: str(),
    repositoryAnchorId: str(),
    canonicalTargetId: str(),
    ontologyVerificationState: str(),
    validationDigest: { type: "string" as const, sharedPropertyType: sptValidationDigest },
    executionMode: { type: "string" as const, sharedPropertyType: sptExecutionMode },
    egressPermitted: { type: "boolean" as const, sharedPropertyType: sptEgressPermitted },
    governanceStatus: { type: "string" as const, sharedPropertyType: sptGovernanceStatus },
    createdAt: ts(),
    updatedAt: ts(),
  },
});

export const objInferenceLane = defineObject({
  apiName: "InferenceLane",
  displayName: "Inference Lane",
  pluralDisplayName: "Inference Lanes",
  description: "A single OpenAI-compatible inference endpoint on a fleet node, identified by role rather than engine repository.",
  primaryKeyPropertyApiName: "laneId",
  titlePropertyApiName: "laneId",
  implementsInterfaces: interfaceMapping,
  properties: {
    laneId: str(),
    modelName: str(),
    endpointUrl: str(),
    isReady: bool(),
    concurrencyLimit: int(),
    nodeId: str(),
    routeId: str(),
    repositoryAnchorId: str(),
    canonicalTargetId: str(),
    ontologyVerificationState: str(),
    validationDigest: { type: "string" as const, sharedPropertyType: sptValidationDigest },
    executionMode: { type: "string" as const, sharedPropertyType: sptExecutionMode },
    egressPermitted: { type: "boolean" as const, sharedPropertyType: sptEgressPermitted },
    governanceStatus: { type: "string" as const, sharedPropertyType: sptGovernanceStatus },
    createdAt: ts(),
    updatedAt: ts(),
  },
});

export const objRouterRequest = defineObject({
  apiName: "RouterRequest",
  displayName: "Router Request",
  pluralDisplayName: "Router Requests",
  description: "An incoming OpenAI-compatible request received by the yamata front-door router on dan-lan.",
  primaryKeyPropertyApiName: "requestId",
  titlePropertyApiName: "requestId",
  implementsInterfaces: interfaceMapping,
  properties: {
    requestId: str(),
    sourceIp: str(),
    payloadSizeBytes: int(),
    admittedByKekkai: bool(),
    receivedAt: ts(),
    repositoryAnchorId: str(),
    canonicalTargetId: str(),
    ontologyVerificationState: str(),
    validationDigest: { type: "string" as const, sharedPropertyType: sptValidationDigest },
    executionMode: { type: "string" as const, sharedPropertyType: sptExecutionMode },
    egressPermitted: { type: "boolean" as const, sharedPropertyType: sptEgressPermitted },
    governanceStatus: { type: "string" as const, sharedPropertyType: sptGovernanceStatus },
    createdAt: ts(),
    updatedAt: ts(),
  },
});

export const objDanLanHost = defineObject({
  apiName: "DanLanHost",
  displayName: "Dan-Lan Host",
  pluralDisplayName: "Dan-Lan Hosts",
  description: "The dan-lan machine that runs the yamata router, the Orca gateway, and the fleet supervisor under launchd.",
  primaryKeyPropertyApiName: "hostId",
  titlePropertyApiName: "hostId",
  implementsInterfaces: interfaceMapping,
  properties: {
    hostId: str(),
    routerPort: int(),
    tunnelEnabled: bool(),
    supervisorPid: int(),
    lastDeployedAt: ts(),
    laneId: str(),
    requestId: str(),
    repositoryAnchorId: str(),
    canonicalTargetId: str(),
    ontologyVerificationState: str(),
    validationDigest: { type: "string" as const, sharedPropertyType: sptValidationDigest },
    executionMode: { type: "string" as const, sharedPropertyType: sptExecutionMode },
    egressPermitted: { type: "boolean" as const, sharedPropertyType: sptEgressPermitted },
    governanceStatus: { type: "string" as const, sharedPropertyType: sptGovernanceStatus },
    createdAt: ts(),
    updatedAt: ts(),
  },
});

export const objTelemetryReport = defineObject({
  apiName: "TelemetryReport",
  displayName: "Telemetry Report",
  pluralDisplayName: "Telemetry Reports",
  description: "A signed usage report from a fleet node, synced to the fleet-node telemetry OSDK action.",
  primaryKeyPropertyApiName: "reportId",
  titlePropertyApiName: "reportId",
  implementsInterfaces: interfaceMapping,
  properties: {
    reportId: str(),
    signatureValid: bool(),
    tokensUsed: int(),
    reportPeriodStart: ts(),
    reportPeriodEnd: ts(),
    repositoryAnchorId: str(),
    canonicalTargetId: str(),
    ontologyVerificationState: str(),
    validationDigest: { type: "string" as const, sharedPropertyType: sptValidationDigest },
    executionMode: { type: "string" as const, sharedPropertyType: sptExecutionMode },
    egressPermitted: { type: "boolean" as const, sharedPropertyType: sptEgressPermitted },
    governanceStatus: { type: "string" as const, sharedPropertyType: sptGovernanceStatus },
    createdAt: ts(),
    updatedAt: ts(),
  },
});

export const objOrcaGatewayRoute = defineObject({
  apiName: "OrcaGatewayRoute",
  displayName: "Orca Gateway Route",
  pluralDisplayName: "Orca Gateway Routes",
  description: "A route entry in the Orca gateway that maps MCP calls to fleet inference lanes.",
  primaryKeyPropertyApiName: "routeId",
  titlePropertyApiName: "routeId",
  implementsInterfaces: interfaceMapping,
  properties: {
    routeId: str(),
    mcpToolName: str(),
    targetLaneId: str(),
    isActive: bool(),
    stabilityScore: dbl(),
    repositoryAnchorId: str(),
    canonicalTargetId: str(),
    ontologyVerificationState: str(),
    validationDigest: { type: "string" as const, sharedPropertyType: sptValidationDigest },
    executionMode: { type: "string" as const, sharedPropertyType: sptExecutionMode },
    egressPermitted: { type: "boolean" as const, sharedPropertyType: sptEgressPermitted },
    governanceStatus: { type: "string" as const, sharedPropertyType: sptGovernanceStatus },
    createdAt: ts(),
    updatedAt: ts(),
  },
});

export const linkHostsInferenceLane = defineLink({
  apiName: "hostsInferenceLane",
  one: {
    object: objFleetNode,
    metadata: {
      apiName: "inferenceLanes",
      displayName: "inferenceLanes",
      pluralDisplayName: "inferenceLanes",
      visibility: "NORMAL",
    },
  },
  toMany: {
    object: objInferenceLane,
    metadata: {
      apiName: "hostingNode",
      displayName: "hostingNode",
      pluralDisplayName: "hostingNode",
      visibility: "NORMAL",
    },
  },
  manyForeignKeyProperty: "nodeId",
});

export const linkRoutesToInferenceLane = defineLink({
  apiName: "routesToInferenceLane",
  one: {
    object: objOrcaGatewayRoute,
    metadata: {
      apiName: "targetLanes",
      displayName: "targetLanes",
      pluralDisplayName: "targetLanes",
      visibility: "NORMAL",
    },
  },
  toMany: {
    object: objInferenceLane,
    metadata: {
      apiName: "routingRoutes",
      displayName: "routingRoutes",
      pluralDisplayName: "routingRoutes",
      visibility: "NORMAL",
    },
  },
  manyForeignKeyProperty: "routeId",
});

export const linkReportsFromNode = defineLink({
  apiName: "reportsFromNode",
  one: {
    object: objTelemetryReport,
    metadata: {
      apiName: "telemetryReports",
      displayName: "telemetryReports",
      pluralDisplayName: "telemetryReports",
      visibility: "NORMAL",
    },
  },
  toMany: {
    object: objFleetNode,
    metadata: {
      apiName: "reportingNode",
      displayName: "reportingNode",
      pluralDisplayName: "reportingNode",
      visibility: "NORMAL",
    },
  },
  manyForeignKeyProperty: "reportId",
});

export const linkServesOnHost = defineLink({
  apiName: "servesOnHost",
  one: {
    object: objInferenceLane,
    metadata: {
      apiName: "hostedLanes",
      displayName: "hostedLanes",
      pluralDisplayName: "hostedLanes",
      visibility: "NORMAL",
    },
  },
  toMany: {
    object: objDanLanHost,
    metadata: {
      apiName: "servingHost",
      displayName: "servingHost",
      pluralDisplayName: "servingHost",
      visibility: "NORMAL",
    },
  },
  manyForeignKeyProperty: "laneId",
});

export const linkAdmittedByKekkai = defineLink({
  apiName: "admittedByKekkai",
  one: {
    object: objRouterRequest,
    metadata: {
      apiName: "admittedRequests",
      displayName: "admittedRequests",
      pluralDisplayName: "admittedRequests",
      visibility: "NORMAL",
    },
  },
  toMany: {
    object: objDanLanHost,
    metadata: {
      apiName: "admittingHost",
      displayName: "admittingHost",
      pluralDisplayName: "admittingHost",
      visibility: "NORMAL",
    },
  },
  manyForeignKeyProperty: "requestId",
});

export const linkToRepositoryAnchor = defineLink({
  apiName: "yamataFleetRouterToRepositoryAnchor",
  one: {
    object: extRepositoryAnchor as unknown as ObjectType,
    metadata: {
      apiName: "yamataFleetRouterGovernedRecords",
      displayName: "yamataFleetRouterGovernedRecords",
      pluralDisplayName: "yamataFleetRouterGovernedRecords",
      visibility: "NORMAL",
    },
  },
  toMany: {
    object: objFleetNode,
    metadata: {
      apiName: "repositoryAnchor",
      displayName: "repositoryAnchor",
      pluralDisplayName: "repositoryAnchor",
      visibility: "NORMAL",
    },
  },
  manyForeignKeyProperty: "repositoryAnchorId",
});

export const linkToCanonicalParent = defineLink({
  apiName: "yamataFleetRouterToCanonicalParent",
  one: {
    object: extCanonicalParent as unknown as ObjectType,
    metadata: {
      apiName: "yamataFleetRouterDomainItems",
      displayName: "yamataFleetRouterDomainItems",
      pluralDisplayName: "yamataFleetRouterDomainItems",
      visibility: "NORMAL",
    },
  },
  toMany: {
    object: objFleetNode,
    metadata: {
      apiName: "canonicalDomain",
      displayName: "canonicalDomain",
      pluralDisplayName: "canonicalDomain",
      visibility: "NORMAL",
    },
  },
  manyForeignKeyProperty: "canonicalTargetId",
});

export const actionRegisterFleetNode = defineCreateObjectAction({
  objectType: objFleetNode,
  apiName: "register-fleet-node",
  displayName: "Register Fleet Node",
  description: "Registers a new fleet node with its hardware class, tier, and initial online status.",
  status: "active",
  parameterConfiguration: {
    nodeId: reqStr(),
    hardwareClass: reqStr(),
    tier: reqStr(),
    isOnline: reqBool(),
    egressPermitted: reqBool(),
    executionMode: reqChoice(["VALIDATE_ONLY", "VALIDATE_AND_EXECUTE"]),
    validationDigest: reqStr(),
    governanceStatus: reqChoice(["admitted", "passed", "recorded", "blocked"]),
    createdAt: reqTs(),
  },
});

export const actionProvisionInferenceLane = defineCreateObjectAction({
  objectType: objInferenceLane,
  apiName: "provision-inference-lane",
  displayName: "Provision Inference Lane",
  description: "Creates a new inference lane on a fleet node with model, endpoint, and concurrency settings.",
  status: "active",
  parameterConfiguration: {
    laneId: reqStr(),
    modelName: reqStr(),
    endpointUrl: reqStr(),
    isReady: reqBool(),
    egressPermitted: reqBool(),
    executionMode: reqChoice(["VALIDATE_ONLY", "VALIDATE_AND_EXECUTE"]),
    validationDigest: reqStr(),
    governanceStatus: reqChoice(["admitted", "passed", "recorded", "blocked"]),
    createdAt: reqTs(),
  },
});

export const actionSyncTelemetryReport = defineCreateObjectAction({
  objectType: objTelemetryReport,
  apiName: "sync-telemetry-report",
  displayName: "Sync Telemetry Report",
  description: "Ingests a signed node usage report and validates its signature before recording.",
  status: "active",
  parameterConfiguration: {
    reportId: reqStr(),
    signatureValid: reqBool(),
    tokensUsed: reqInt(),
    reportPeriodStart: reqTs(),
    egressPermitted: reqBool(),
    executionMode: reqChoice(["VALIDATE_ONLY", "VALIDATE_AND_EXECUTE"]),
    validationDigest: reqStr(),
    governanceStatus: reqChoice(["admitted", "passed", "recorded", "blocked"]),
    createdAt: reqTs(),
  },
});

export const actionActivateOrcaRoute = defineCreateObjectAction({
  objectType: objOrcaGatewayRoute,
  apiName: "activate-orca-route",
  displayName: "Activate Orca Route",
  description: "Enables or disables an Orca gateway route and re-runs stability verification.",
  status: "active",
  parameterConfiguration: {
    routeId: reqStr(),
    mcpToolName: reqStr(),
    targetLaneId: reqStr(),
    isActive: reqBool(),
    egressPermitted: reqBool(),
    executionMode: reqChoice(["VALIDATE_ONLY", "VALIDATE_AND_EXECUTE"]),
    validationDigest: reqStr(),
    governanceStatus: reqChoice(["admitted", "passed", "recorded", "blocked"]),
    createdAt: reqTs(),
  },
});

export const actionDeployDanLanConfig = defineCreateObjectAction({
  objectType: objDanLanHost,
  apiName: "deploy-dan-lan-config",
  displayName: "Deploy Dan-Lan Config",
  description: "Applies a verified deployment manifest to the dan-lan host, updating tunnel and supervisor state.",
  status: "active",
  parameterConfiguration: {
    hostId: reqStr(),
    routerPort: reqInt(),
    tunnelEnabled: reqBool(),
    supervisorPid: reqInt(),
    egressPermitted: reqBool(),
    executionMode: reqChoice(["VALIDATE_ONLY", "VALIDATE_AND_EXECUTE"]),
    validationDigest: reqStr(),
    governanceStatus: reqChoice(["admitted", "passed", "recorded", "blocked"]),
    createdAt: reqTs(),
  },
});
