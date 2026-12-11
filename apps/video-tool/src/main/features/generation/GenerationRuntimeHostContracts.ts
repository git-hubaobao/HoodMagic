import type { GenerationOwner, GenerationRun } from '@hoodmagic/generation-core'
import type { WorkflowDocument } from '@hoodmagic/video-core'

import type { ProviderConfigurationV5RuntimeCatalogPublicDto } from '../../media/mediaConfigurationV5Service'
import type { GenerationExecutionStartedEvent } from './GenerationExecutionScheduler'
import type { GenerationStore } from './GenerationStore'
import type { VideoStaticAssetContentIdentityResolver } from './video/VideoStaticAssetIdentityGuard'
import type { MediaProviderAdmission } from '../../media/mediaProviderAdmission'
import type { RemovedProviderModelBinding } from '../../media/ProviderModelRemoval'

export type GenerationIdScope = 'artifact' | 'event' | 'run' | 'selection'

export type GenerationRuntimeHostOptions = Readonly<{
  dataDirectory: string
  providerAdmission?: MediaProviderAdmission
  getWorkflow: (workflowId: string, targetNodeId?: string) => Promise<WorkflowDocument>
  withWorkflowLock?: <T>(workflowId: string, operation: (workflow: WorkflowDocument) => Promise<T>) => Promise<T>
  /** Production composition resolves the unique persisted workspace item, never a Renderer owner. */
  resolveCanvasOwner?: (workflow: WorkflowDocument, nodeId: string) => Promise<Extract<GenerationOwner, { kind: 'canvas' }>>
  resolveCanvasWorkspaceItemId?: (workflowOwnerId: string) => Promise<string | undefined>
  getRuntimeCatalog?: () => Promise<ProviderConfigurationV5RuntimeCatalogPublicDto>
  getRemovedModelBindings?: () => Promise<readonly RemovedProviderModelBinding[]>
  resolveVideoStaticAssetContentIdentity?: VideoStaticAssetContentIdentityResolver
  now?: () => string
  createId?: (scope: GenerationIdScope) => string
  reconcileDelayMs?: number
  executionLeaseOwnerId?: string
  executionLeaseDurationMs?: number
  executionLeaseRenewIntervalMs?: number
  shutdownDrainMs?: number
  delay?: (milliseconds: number) => Promise<void>
  onRunUpdated?: (run: GenerationRun) => void
  onExecutionStarted?: (event: GenerationExecutionStartedEvent) => void
  onExecutionError?: (error: unknown, runId: string) => void
  store?: GenerationStore
}>

export type GenerationPreRecoveryHook = () => Promise<void>
export type GenerationRunUpdatedListener = (run: GenerationRun) => void
export type GenerationRuntimeStartupRecoveryOptions = Readonly<{
  strict?: boolean
}>
export type GenerationRuntimeShutdownResult = Readonly<{
  drained: boolean
}>
