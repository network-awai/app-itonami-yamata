import type { PropertyDef as $PropertyDef } from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';
import type { $ExpectedClientVersion } from '../../OntologyMetadata.js';
import type { FleetNode } from './FleetNode.js';
import type { OrcaGatewayRoute } from './OrcaGatewayRoute.js';
import type { DanLanHost } from './DanLanHost.js';
import type {
  PropertyKeys as $PropertyKeys,
  ObjectTypeDefinition as $ObjectTypeDefinition,
  ObjectMetadata as $ObjectMetadata,
} from '@osdk/client';
import type {
  ObjectSet as $ObjectSet,
  Osdk as $Osdk,
  OsdkObject as $OsdkObject,
  PropertyValueWireToClient as $PropType,
  SingleLinkAccessor as $SingleLinkAccessor,
} from '@osdk/client';

export namespace InferenceLane {
  export type PropertyKeys =
    | 'canonicalTargetId'
    | 'concurrencyLimit'
    | 'createdAt'
    | 'egressPermitted'
    | 'endpointUrl'
    | 'executionMode'
    | 'governanceStatus'
    | 'isReady'
    | 'laneId'
    | 'modelName'
    | 'nodeId'
    | 'ontologyVerificationState'
    | 'repositoryAnchorId'
    | 'routeId'
    | 'updatedAt'
    | 'validationDigest';

  export interface Links {
    readonly hostedLanes: DanLanHost.ObjectSet;
    readonly hostingNode: $SingleLinkAccessor<FleetNode>;
    readonly routingRoutes: $SingleLinkAccessor<OrcaGatewayRoute>;
  }

  export interface Props {
    /**
     *   property status: active
     *
     *   display name: 'CanonicalTargetId'
     */
    readonly canonicalTargetId: $PropType['string'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'ConcurrencyLimit'
     */
    readonly concurrencyLimit: $PropType['integer'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'CreatedAt'
     */
    readonly createdAt: $PropType['timestamp'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'EgressPermitted'
     */
    readonly egressPermitted: $PropType['boolean'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'EndpointUrl'
     */
    readonly endpointUrl: $PropType['string'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'ExecutionMode'
     */
    readonly executionMode: $PropType['string'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'GovernanceStatus'
     */
    readonly governanceStatus: $PropType['string'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'IsReady'
     */
    readonly isReady: $PropType['boolean'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'LaneId'
     */
    readonly laneId: $PropType['string'];
    /**
     *   property status: active
     *
     *   display name: 'ModelName'
     */
    readonly modelName: $PropType['string'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'NodeId'
     */
    readonly nodeId: $PropType['string'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'OntologyVerificationState'
     */
    readonly ontologyVerificationState: $PropType['string'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'RepositoryAnchorId'
     */
    readonly repositoryAnchorId: $PropType['string'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'RouteId'
     */
    readonly routeId: $PropType['string'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'UpdatedAt'
     */
    readonly updatedAt: $PropType['timestamp'] | undefined;
    /**
     *   property status: active
     *
     *   display name: 'ValidationDigest'
     */
    readonly validationDigest: $PropType['string'] | undefined;
  }
  export type StrictProps = Props;

  export interface ObjectSet extends $ObjectSet<InferenceLane, InferenceLane.ObjectSet> {}

  export type OsdkInstance<
    OPTIONS extends never | '$rid' = never,
    K extends keyof InferenceLane.Props = keyof InferenceLane.Props,
  > = $Osdk.Instance<InferenceLane, OPTIONS, K>;

  /** @deprecated use OsdkInstance */
  export type OsdkObject<
    OPTIONS extends never | '$rid' = never,
    K extends keyof InferenceLane.Props = keyof InferenceLane.Props,
  > = OsdkInstance<OPTIONS, K>;
}

export interface InferenceLane extends $ObjectTypeDefinition {
  osdkMetadata: typeof $osdkMetadata;
  type: 'object';
  apiName: 'InferenceLane';
  primaryKeyApiName: 'laneId';
  primaryKeyType: 'string';
  __DefinitionMetadata?: {
    objectSet: InferenceLane.ObjectSet;
    props: InferenceLane.Props;
    linksType: InferenceLane.Links;
    strictProps: InferenceLane.StrictProps;
    requiredProps: 'laneId';
    apiName: 'InferenceLane';
    description: 'A single OpenAI-compatible inference endpoint on a fleet node, identified by role rather than engine repository.';
    displayName: 'Inference Lane';
    icon: {
      type: 'blueprint';
      color: '#2D72D2';
      name: 'cube';
    };
    implements: [];
    interfaceMap: {
      'gov.DomainGovernedArtifact': {};
    };
    inverseInterfaceMap: {
      'gov.DomainGovernedArtifact': {};
    };
    links: {
      hostedLanes: $ObjectMetadata.Link<DanLanHost, true>;
      hostingNode: $ObjectMetadata.Link<FleetNode, false>;
      routingRoutes: $ObjectMetadata.Link<OrcaGatewayRoute, false>;
    };
    pluralDisplayName: '';
    primaryKeyApiName: 'laneId';
    primaryKeyType: 'string';
    properties: {
      /**
       *   property status: active
       *
       *   display name: 'CanonicalTargetId'
       */
      canonicalTargetId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'ConcurrencyLimit'
       */
      concurrencyLimit: $PropertyDef<'integer', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'CreatedAt'
       */
      createdAt: $PropertyDef<'timestamp', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'EgressPermitted'
       */
      egressPermitted: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'EndpointUrl'
       */
      endpointUrl: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'ExecutionMode'
       */
      executionMode: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'GovernanceStatus'
       */
      governanceStatus: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'IsReady'
       */
      isReady: $PropertyDef<'boolean', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'LaneId'
       */
      laneId: $PropertyDef<'string', 'non-nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'ModelName'
       */
      modelName: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'NodeId'
       */
      nodeId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'OntologyVerificationState'
       */
      ontologyVerificationState: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'RepositoryAnchorId'
       */
      repositoryAnchorId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'RouteId'
       */
      routeId: $PropertyDef<'string', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'UpdatedAt'
       */
      updatedAt: $PropertyDef<'timestamp', 'nullable', 'single'>;
      /**
       *   property status: active
       *
       *   display name: 'ValidationDigest'
       */
      validationDigest: $PropertyDef<'string', 'nullable', 'single'>;
    };
    rid: 'ri.InferenceLane';
    status: 'ACTIVE';
    titleProperty: 'laneId';
    type: 'object';
    visibility: undefined;
  };
}

export const InferenceLane = {
  type: 'object',
  apiName: 'InferenceLane',
  osdkMetadata: $osdkMetadata,
  primaryKeyApiName: 'laneId',
  primaryKeyType: 'string',
  internalDoNotUseMetadata: {
    rid: 'ri.InferenceLane',
  },
} satisfies InferenceLane & { internalDoNotUseMetadata: { rid: string } } as InferenceLane;
