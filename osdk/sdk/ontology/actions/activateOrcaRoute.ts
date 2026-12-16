import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';

export namespace activateOrcaRoute {
  // Represents the definition of the parameters for the action
  export type ParamsDefinition = {
    canonicalTargetId: {
      displayName: 'CanonicalTargetId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    createdAt: {
      displayName: 'CreatedAt';
      multiplicity: false;
      nullable: false;
      type: 'timestamp';
    };
    egressPermitted: {
      displayName: 'EgressPermitted';
      multiplicity: false;
      nullable: false;
      type: 'boolean';
    };
    executionMode: {
      displayName: 'ExecutionMode';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    governanceStatus: {
      displayName: 'GovernanceStatus';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    isActive: {
      displayName: 'IsActive';
      multiplicity: false;
      nullable: false;
      type: 'boolean';
    };
    mcpToolName: {
      displayName: 'McpToolName';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    ontologyVerificationState: {
      displayName: 'OntologyVerificationState';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    repositoryAnchorId: {
      displayName: 'RepositoryAnchorId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    routeId: {
      displayName: 'RouteId';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    stabilityScore: {
      displayName: 'StabilityScore';
      multiplicity: false;
      nullable: true;
      type: 'double';
    };
    targetLaneId: {
      displayName: 'TargetLaneId';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    updatedAt: {
      displayName: 'UpdatedAt';
      multiplicity: false;
      nullable: true;
      type: 'timestamp';
    };
    validationDigest: {
      displayName: 'ValidationDigest';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
  };

  /**
   * Enables or disables an Orca gateway route and re-runs stability verification.
   */
  export interface Params {
    readonly canonicalTargetId?: ActionParam.PrimitiveType<'string'> | null;

    readonly createdAt: ActionParam.PrimitiveType<'timestamp'>;

    readonly egressPermitted: ActionParam.PrimitiveType<'boolean'>;

    readonly executionMode: ActionParam.PrimitiveType<'string'>;

    readonly governanceStatus: ActionParam.PrimitiveType<'string'>;

    readonly isActive: ActionParam.PrimitiveType<'boolean'>;

    readonly mcpToolName: ActionParam.PrimitiveType<'string'>;

    readonly ontologyVerificationState?: ActionParam.PrimitiveType<'string'> | null;

    readonly repositoryAnchorId?: ActionParam.PrimitiveType<'string'> | null;

    readonly routeId: ActionParam.PrimitiveType<'string'>;

    readonly stabilityScore?: ActionParam.PrimitiveType<'double'> | null;

    readonly targetLaneId: ActionParam.PrimitiveType<'string'>;

    readonly updatedAt?: ActionParam.PrimitiveType<'timestamp'> | null;

    readonly validationDigest: ActionParam.PrimitiveType<'string'>;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * Enables or disables an Orca gateway route and re-runs stability verification.
     */
    applyAction<OP extends ApplyActionOptions>(
      args: activateOrcaRoute.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<activateOrcaRoute.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * Enables or disables an Orca gateway route and re-runs stability verification.
 *
 * **Note on null values:** _For optional parameters, explicitly providing a null value instead of undefined
 * can change the behavior of the applied action. If prefills are configured, null prevents them
 * from being applied. If a parameter modifies an object's property, null will clear the data from
 * the object, whereas undefined would not modify that property._
 * @param {ActionParam.PrimitiveType<"string">} [canonicalTargetId]
 * @param {ActionParam.PrimitiveType<"timestamp">} createdAt
 * @param {ActionParam.PrimitiveType<"boolean">} egressPermitted
 * @param {ActionParam.PrimitiveType<"string">} executionMode
 * @param {ActionParam.PrimitiveType<"string">} governanceStatus
 * @param {ActionParam.PrimitiveType<"boolean">} isActive
 * @param {ActionParam.PrimitiveType<"string">} mcpToolName
 * @param {ActionParam.PrimitiveType<"string">} [ontologyVerificationState]
 * @param {ActionParam.PrimitiveType<"string">} [repositoryAnchorId]
 * @param {ActionParam.PrimitiveType<"string">} routeId
 * @param {ActionParam.PrimitiveType<"double">} [stabilityScore]
 * @param {ActionParam.PrimitiveType<"string">} targetLaneId
 * @param {ActionParam.PrimitiveType<"timestamp">} [updatedAt]
 * @param {ActionParam.PrimitiveType<"string">} validationDigest
 */
export interface activateOrcaRoute extends ActionDefinition<activateOrcaRoute.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'activateOrcaRoute';
    description: 'Enables or disables an Orca gateway route and re-runs stability verification.';
    displayName: 'Activate Orca Route';
    modifiedEntities: {
      OrcaGatewayRoute: {
        created: true;
        modified: false;
      };
    };
    parameters: activateOrcaRoute.ParamsDefinition;
    rid: 'ri.action.activate-orca-route';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'activate-orca-route';

    signatures: activateOrcaRoute.Signatures;
  };
  apiName: 'activateOrcaRoute';
  type: 'action';
  unsanitizedApiName: 'activate-orca-route';
  osdkMetadata: typeof $osdkMetadata;
}

export const activateOrcaRoute: activateOrcaRoute = {
  apiName: 'activateOrcaRoute',
  type: 'action',
  unsanitizedApiName: 'activate-orca-route',
  osdkMetadata: $osdkMetadata,
};
