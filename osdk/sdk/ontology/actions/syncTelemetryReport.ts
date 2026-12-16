import type {
  ActionDefinition,
  ActionMetadata,
  ActionParam,
  ActionReturnTypeForOptions,
  ApplyActionOptions,
  ApplyBatchActionOptions,
} from '@osdk/client';
import { $osdkMetadata } from '../../OntologyMetadata.js';

export namespace syncTelemetryReport {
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
    ontologyVerificationState: {
      displayName: 'OntologyVerificationState';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    reportId: {
      displayName: 'ReportId';
      multiplicity: false;
      nullable: false;
      type: 'string';
    };
    reportPeriodEnd: {
      displayName: 'ReportPeriodEnd';
      multiplicity: false;
      nullable: true;
      type: 'timestamp';
    };
    reportPeriodStart: {
      displayName: 'ReportPeriodStart';
      multiplicity: false;
      nullable: false;
      type: 'timestamp';
    };
    repositoryAnchorId: {
      displayName: 'RepositoryAnchorId';
      multiplicity: false;
      nullable: true;
      type: 'string';
    };
    signatureValid: {
      displayName: 'SignatureValid';
      multiplicity: false;
      nullable: false;
      type: 'boolean';
    };
    tokensUsed: {
      displayName: 'TokensUsed';
      multiplicity: false;
      nullable: false;
      type: 'integer';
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
   * Ingests a signed node usage report and validates its signature before recording.
   */
  export interface Params {
    readonly canonicalTargetId?: ActionParam.PrimitiveType<'string'> | null;

    readonly createdAt: ActionParam.PrimitiveType<'timestamp'>;

    readonly egressPermitted: ActionParam.PrimitiveType<'boolean'>;

    readonly executionMode: ActionParam.PrimitiveType<'string'>;

    readonly governanceStatus: ActionParam.PrimitiveType<'string'>;

    readonly ontologyVerificationState?: ActionParam.PrimitiveType<'string'> | null;

    readonly reportId: ActionParam.PrimitiveType<'string'>;

    readonly reportPeriodEnd?: ActionParam.PrimitiveType<'timestamp'> | null;

    readonly reportPeriodStart: ActionParam.PrimitiveType<'timestamp'>;

    readonly repositoryAnchorId?: ActionParam.PrimitiveType<'string'> | null;

    readonly signatureValid: ActionParam.PrimitiveType<'boolean'>;

    readonly tokensUsed: ActionParam.PrimitiveType<'integer'>;

    readonly updatedAt?: ActionParam.PrimitiveType<'timestamp'> | null;

    readonly validationDigest: ActionParam.PrimitiveType<'string'>;
  }

  // Represents a fqn of the action
  export interface Signatures {
    /**
     * Ingests a signed node usage report and validates its signature before recording.
     */
    applyAction<OP extends ApplyActionOptions>(
      args: syncTelemetryReport.Params,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;

    batchApplyAction<OP extends ApplyBatchActionOptions>(
      args: ReadonlyArray<syncTelemetryReport.Params>,
      options?: OP,
    ): Promise<ActionReturnTypeForOptions<OP>>;
  }
}

/**
 * Ingests a signed node usage report and validates its signature before recording.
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
 * @param {ActionParam.PrimitiveType<"string">} [ontologyVerificationState]
 * @param {ActionParam.PrimitiveType<"string">} reportId
 * @param {ActionParam.PrimitiveType<"timestamp">} [reportPeriodEnd]
 * @param {ActionParam.PrimitiveType<"timestamp">} reportPeriodStart
 * @param {ActionParam.PrimitiveType<"string">} [repositoryAnchorId]
 * @param {ActionParam.PrimitiveType<"boolean">} signatureValid
 * @param {ActionParam.PrimitiveType<"integer">} tokensUsed
 * @param {ActionParam.PrimitiveType<"timestamp">} [updatedAt]
 * @param {ActionParam.PrimitiveType<"string">} validationDigest
 */
export interface syncTelemetryReport extends ActionDefinition<syncTelemetryReport.Signatures> {
  __DefinitionMetadata?: {
    apiName: 'syncTelemetryReport';
    description: 'Ingests a signed node usage report and validates its signature before recording.';
    displayName: 'Sync Telemetry Report';
    modifiedEntities: {
      TelemetryReport: {
        created: true;
        modified: false;
      };
    };
    parameters: syncTelemetryReport.ParamsDefinition;
    rid: 'ri.action.sync-telemetry-report';
    status: 'ACTIVE';
    type: 'action';
    unsanitizedApiName: 'sync-telemetry-report';

    signatures: syncTelemetryReport.Signatures;
  };
  apiName: 'syncTelemetryReport';
  type: 'action';
  unsanitizedApiName: 'sync-telemetry-report';
  osdkMetadata: typeof $osdkMetadata;
}

export const syncTelemetryReport: syncTelemetryReport = {
  apiName: 'syncTelemetryReport',
  type: 'action',
  unsanitizedApiName: 'sync-telemetry-report',
  osdkMetadata: $osdkMetadata,
};
