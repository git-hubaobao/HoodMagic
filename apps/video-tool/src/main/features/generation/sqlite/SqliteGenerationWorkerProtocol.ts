import type { MessagePort } from 'node:worker_threads'
import { WorkbenchInputError } from '../../../../shared/workbench/libraryValidation'
import { authoritativeCasProof, restoreAuthoritativeCasProof, type AuthoritativeCasProof } from '../../../persistence/AuthoritativeCasRefusal'
import { authoritativePreflightProof, restoreAuthoritativePreflightProof, type AuthoritativePreflightProof } from '../../../persistence/AuthoritativePreflightRefusal'

import {
  GenerationDomainError,
  type GenerationDomainErrorCode,
  type GenerationUnitOfWork,
  type PersistedGenerationRunEvent,
} from '@hoodmagic/generation-core'

import {
  SqliteGenerationBusyError,
  SqliteGenerationQueueFullError,
  SqliteGenerationRepositoryClosedError,
  type SqliteGenerationRepositoryOptions,
} from './SqliteGenerationRepository'

export type SqliteGenerationWorkerOptions = Omit<SqliteGenerationRepositoryOptions, 'now'> &
  Readonly<{
    transactionTimeoutMs?: number
  }>

export type SqliteGenerationWorkerData = Readonly<{
  databasePath: string
  options?: SqliteGenerationWorkerOptions
}>

export type GenerationUnitOfWorkMethod = keyof GenerationUnitOfWork

export type SerializedGenerationStorageError = Readonly<{
  kind?: 'workbench_input'
  localCasRefusal?: AuthoritativeCasProof
  localPreflightRefusal?: AuthoritativePreflightProof
  name: string
  message: string
  stack?: string
  code?: string
  details?: Readonly<Record<string, string | number | boolean>>
  diagnostics?: Readonly<Record<string, string | number | boolean>>
}>

export type GenerationTransactionPortRequest =
  | Readonly<{
      kind: 'operation'
      requestId: number
      method: GenerationUnitOfWorkMethod
      args: readonly unknown[]
    }>
  | Readonly<{ kind: 'finish'; outcome: 'commit' | 'rollback' }>

export type GenerationTransactionPortResponse =
  | Readonly<{ kind: 'ready' }>
  | Readonly<{ kind: 'operation_result'; requestId: number; value: unknown }>
  | Readonly<{ kind: 'operation_error'; requestId: number; error: SerializedGenerationStorageError }>
  | Readonly<{
      kind: 'done'
      outcome: 'committed' | 'rolled_back'
      events?: readonly PersistedGenerationRunEvent[]
    }>
  | Readonly<{ kind: 'transaction_error'; error: SerializedGenerationStorageError }>

export type GenerationWorkerDirectMethod =
  | 'canonicalUsage'
  | 'workbench'
  | 'assertIntegrity'
  | 'checkpoint'
  | 'close'
  | 'createBackup'
  | 'executeEventCompaction'
  | 'findRemoteAssetLink'
  | 'importBackup'
  | 'markArtifactOrphans'
  | 'findWorkflowId'
  | 'listActiveRunReferences'
  | 'listProviderConfigurationTaskReferences'
  | 'listControlledArtifacts'
  | 'listIncompleteMaterializations'
  | 'listRecoverableRemoteAssetLinks'
  | 'readAtomicEventSlice'
  | 'readAtomicProjection'
  | 'readMaintenanceSnapshot'
  | 'purgeCompletedMaterializations'
  | 'planEventCompaction'
  | 'planRunRetention'
  | 'readRetentionPolicy'
  | 'recordMaterializationStart'
  | 'sweepArtifactOrphans'
  | 'transitionMaterialization'
  | 'updateRetentionPolicy'
  | 'verifyDatabaseFile'

export type GenerationWorkerRequest =
  | Readonly<{
      kind: 'transaction'
      workflowId: string
      port: MessagePort
    }>
  | Readonly<{
      kind: 'call'
      requestId: number
      method: GenerationWorkerDirectMethod
      args: readonly unknown[]
    }>

export type GenerationWorkerResponse =
  | Readonly<{ kind: 'ready' }>
  | Readonly<{ kind: 'call_result'; requestId: number; value: unknown }>
  | Readonly<{ kind: 'call_error'; requestId: number; error: SerializedGenerationStorageError }>

export const serializeGenerationStorageError = (error: unknown): SerializedGenerationStorageError => {
  if (!(error instanceof Error)) return { name: 'Error', message: String(error) }
  const storageError = error as Error & {
    code?: string
    details?: Readonly<Record<string, string | number | boolean>>
    attempts?: number
    databasePath?: string
    maxQueueDepth?: number
  }
  const diagnostics = {
    ...(storageError.attempts !== undefined ? { attempts: storageError.attempts } : {}),
    ...(storageError.databasePath !== undefined ? { databasePath: storageError.databasePath } : {}),
    ...(storageError.maxQueueDepth !== undefined ? { maxQueueDepth: storageError.maxQueueDepth } : {}),
  }
  const localCasRefusal = authoritativeCasProof(error)
  const localPreflightRefusal = authoritativePreflightProof(error)
  return {
    ...(error instanceof WorkbenchInputError ? { kind: 'workbench_input' as const } : {}),
    ...(localCasRefusal ? { localCasRefusal } : {}),
    ...(localPreflightRefusal ? { localPreflightRefusal } : {}),
    name: storageError.name,
    message: storageError.message,
    ...(storageError.stack ? { stack: storageError.stack } : {}),
    ...(storageError.code ? { code: storageError.code } : {}),
    ...(storageError.details ? { details: storageError.details } : {}),
    ...(Object.keys(diagnostics).length > 0 ? { diagnostics } : {}),
  }
}

export const deserializeGenerationStorageError = (serialized: SerializedGenerationStorageError): Error => {
  // Only the trusted worker's explicit typed marker restores business identity.
  // A generic Error carrying an arbitrary name/code/message remains generic.
  if (serialized.kind === 'workbench_input' && serialized.name === 'WorkbenchInputError' &&
      typeof serialized.code === 'string' && /^[a-z_]{1,80}$/u.test(serialized.code)) {
    return restoreAuthoritativePreflightProof(restoreAuthoritativeCasProof(new WorkbenchInputError(serialized.code, serialized.message), serialized.localCasRefusal), serialized.localPreflightRefusal)
  }
  if (serialized.name === 'GenerationDomainError' && serialized.code) {
    return new GenerationDomainError(
      serialized.code as GenerationDomainErrorCode,
      serialized.message,
      serialized.details,
    )
  }
  if (serialized.code === 'generation_database_busy') {
    return new SqliteGenerationBusyError(
      String(serialized.diagnostics?.databasePath ?? '[generation database worker]'),
      Number(serialized.diagnostics?.attempts ?? 0),
      serialized.message,
    )
  }
  if (serialized.code === 'generation_database_queue_full') {
    return new SqliteGenerationQueueFullError(Number(serialized.diagnostics?.maxQueueDepth ?? 0))
  }
  if (serialized.code === 'generation_database_closed') return new SqliteGenerationRepositoryClosedError()
  const error = new Error(serialized.message) as Error & {
    code?: string
    details?: Readonly<Record<string, string | number | boolean>>
  }
  error.name = serialized.name
  if (serialized.stack) error.stack = serialized.stack
  if (serialized.code) error.code = serialized.code
  if (serialized.details) error.details = serialized.details
  return restoreAuthoritativePreflightProof(restoreAuthoritativeCasProof(error, serialized.localCasRefusal), serialized.localPreflightRefusal)
}
