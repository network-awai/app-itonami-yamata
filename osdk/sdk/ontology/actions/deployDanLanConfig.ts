import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';

export namespace deployDanLanConfig {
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
    hostId: {
      displayName: 'HostId';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    laneId: {
      displayName: 'LaneId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    lastDeployedAt: {
      displayName: 'LastDeployedAt';
      multiplicity: false;
      nullable: true;
      type: 'timestamp';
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
    requestId: {
      displayName: 'RequestId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    routerPort: {
      displayName: 'RouterPort';
      multiplicity: false;
      nullable: false;
      type: 'integer';
    };
    supervisorPid: {
      displayName: 'SupervisorPid';
      multiplicity: false;
      nullable: false;
      type: 'integer';
    };
    tunnelEnabled: {
      displayName: 'TunnelEnabled';
      multiplicity: false;
      nullable: false;
      type: 'boolean';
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
   * Applies a verified deployment manifest to the dan-lan host, updating tunnel and supervisor state.
   */
  export interface Params {
    readonly canonicalTargetId?: ActionParam.PrimitiveType<'string'> | null;

    readonly createdAt: ActionParam.PrimitiveType<'timestamp'>;

    readonly egressPermitted: ActionParam.PrimitiveType<'boolean'>;

    readonly executionMode: ActionParam.PrimitiveType<'string'>;

    readonly governanceStatus: ActionParam.PrimitiveType<'string'>;

    readonly hostId: ActionParam.PrimitiveType<'string'>;

    readonly laneId?: ActionParam.PrimitiveType<'string'> | null;

    readonly lastDeployedAt?: ActionParam.PrimitiveType<'timestamp'> | null;

    readonly ontologyVerificationState?: ActionParam.PrimitiveType<'string'> | null;

    readonly repositoryAnchorId?: ActionParam.PrimitiveType<'string'> | null;

    readonly requestId?: ActionParam.PrimitiveType<'string'> | null;

    readonly routerPort: ActionParam.PrimitiveType<'integer'>;

    readonly supervisorPid: ActionParam.PrimitiveType<'integer'>;

    readonly tunnelEnabled: ActionParam.PrimitiveType<'boolean'>;

    readonly updatedAt?: ActionParam.PrimitiveType<'timestamp'> | null;

    readonly validationDigest: ActionParam.PrimitiveType<'string'>;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * Applies a verified deployment manifest to the dan-lan host, updating tunnel and supervisor state.
     */
    applyAction<OP extends ApplyActionOptions>(
      args: deployDanLanConfig.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<deployDanLanConfig.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * Applies a verified deployment manifest to the dan-lan host, updating tunnel and supervisor state.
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
 * @param {ActionParam.PrimitiveType<"string">} hostId
 * @param {ActionParam.PrimitiveType<"string">} [laneId]
 * @param {ActionParam.PrimitiveType<"timestamp">} [lastDeployedAt]
 * @param {ActionParam.PrimitiveType<"string">} [ontologyVerificationState]
 * @param {ActionParam.PrimitiveType<"string">} [repositoryAnchorId]
 * @param {ActionParam.PrimitiveType<"string">} [requestId]
 * @param {ActionParam.PrimitiveType<"integer">} routerPort
 * @param {ActionParam.PrimitiveType<"integer">} supervisorPid
 * @param {ActionParam.PrimitiveType<"boolean">} tunnelEnabled
 * @param {ActionParam.PrimitiveType<"timestamp">} [updatedAt]
 * @param {ActionParam.PrimitiveType<"string">} validationDigest
 */
export interface deployDanLanConfig extends ActionDefinition<deployDanLanConfig.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'deployDanLanConfig';
    description: 'Applies a verified deployment manifest to the dan-lan host, updating tunnel and supervisor state.';
    displayName: 'Deploy Dan-Lan Config';
    modifiedEntities: {
      DanLanHost: {
        created: true;
        modified: false;
      };
    };
    parameters: deployDanLanConfig.ParamsDefinition;
    rid: 'ri.action.deploy-dan-lan-config';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'deploy-dan-lan-config';

    signatures: deployDanLanConfig.Signatures;
  };
  apiName: 'deployDanLanConfig';
  type: 'action';
  unsanitizedApiName: 'deploy-dan-lan-config';
  osdkMetadata: typeof $osdkMetadata;
}

export const deployDanLanConfig: deployDanLanConfig = {
  apiName: 'deployDanLanConfig',
  type: 'action',
  unsanitizedApiName: 'deploy-dan-lan-config',
  osdkMetadata: $osdkMetadata,
};
