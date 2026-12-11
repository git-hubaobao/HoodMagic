import { type IpcMainInvokeEvent, ipcMain } from 'electron'
import {
  type CanvasGenerationWireFailure,
  canvasGenerationFailureCode,
} from '../../../../shared/ipc/canvasGenerationFailure'
import { CANVAS_NODE_GENERATION_IPC_CHANNELS } from '../../../../shared/ipc/canvasNodeGeneration'
import { redactSensitiveValue } from '../../../observability/ObservabilityRedaction'
import type { WorkflowRuntimeSenderTrustPolicy } from '../../../workflows/WorkflowRuntimeSenderTrust'
import { type CanvasAssetAdoptionService, CanvasAssetBindingError } from './CanvasAssetAdoptionService'
import type { CanvasGenerationApplicationService } from './CanvasGenerationApplicationService'
import {
  decodeBindAndAdoptCanvasAssetIdentity,
  decodeCanvasGenerationIdentity,
  decodeCanvasGenerationStartIdentity,
  decodeDetachCanvasAssetIdentity,
} from './CanvasGenerationSnapshotValidation'

type IpcRegistrar = Pick<typeof ipcMain, 'handle'>

export type CanvasNodeGenerationIpcDependencies = Readonly<{
  application: CanvasGenerationApplicationService
  assetAdoption: CanvasAssetAdoptionService
  isTrustedRenderer: WorkflowRuntimeSenderTrustPolicy
  registrar?: IpcRegistrar
}>

const assertTrusted = (event: IpcMainInvokeEvent, isTrustedRenderer: WorkflowRuntimeSenderTrustPolicy): void => {
  if (!isTrustedRenderer(event as unknown as Parameters<WorkflowRuntimeSenderTrustPolicy>[0])) {
    throw new Error('Canvas generation IPC sender is not trusted.')
  }
}

const isDetachFailureCode = (
  code: CanvasAssetBindingError['code'],
): code is
  | 'asset_not_bound'
  | 'workflow_revision_conflict'
  | 'selection_revision_conflict'
  | 'node_not_found'
  | 'asset_binding_conflict'
  | 'asset_detach_failed' =>
  code === 'asset_not_bound' ||
  code === 'workflow_revision_conflict' ||
  code === 'selection_revision_conflict' ||
  code === 'node_not_found' ||
  code === 'asset_binding_conflict' ||
  code === 'asset_detach_failed'

/** Registers only identity-shaped Canvas generation requests. */
export const registerCanvasNodeGenerationIpc = (dependencies: CanvasNodeGenerationIpcDependencies): void => {
  const registrar = dependencies.registrar ?? ipcMain
  registrar.handle(CANVAS_NODE_GENERATION_IPC_CHANNELS.preflight, (event, rawRequest: unknown) => {
    assertTrusted(event, dependencies.isTrustedRenderer)
    return dependencies.application.preflight(decodeCanvasGenerationIdentity(rawRequest))
  })
  registrar.handle(CANVAS_NODE_GENERATION_IPC_CHANNELS.start, (event, rawRequest: unknown) => {
    assertTrusted(event, dependencies.isTrustedRenderer)
    const identity = decodeCanvasGenerationStartIdentity(rawRequest)
    return dependencies.application.start(identity).catch(
      (error: unknown): CanvasGenerationWireFailure => ({
        ok: false,
        error: {
          code: canvasGenerationFailureCode((error as { code?: unknown } | null)?.code) ?? 'canvas_generation_failed',
          retryable: false,
        },
      }),
    )
  })
  registrar.handle(CANVAS_NODE_GENERATION_IPC_CHANNELS.bindAndAdoptAsset, async (event, rawRequest: unknown) => {
    assertTrusted(event, dependencies.isTrustedRenderer)
    const command = decodeBindAndAdoptCanvasAssetIdentity(rawRequest)
    try {
      const result = await dependencies.assetAdoption.bindAsset(command)
      return Object.freeze({
        ok: true as const,
        workflowId: result.workflow.id,
        workflowRevision: result.workflow.revision,
        nodeId: command.nodeId,
        assetId: command.assetId,
      })
    } catch (error) {
      if (error instanceof CanvasAssetBindingError) return Object.freeze({ ok: false as const, code: error.code })
      console.error('[canvas asset binding] unexpected bind-and-adopt failure', redactSensitiveValue(error))
      return Object.freeze({ ok: false as const, code: 'asset_identity_invalid' as const })
    }
  })
  registrar.handle(CANVAS_NODE_GENERATION_IPC_CHANNELS.detachAsset, async (event, rawRequest: unknown) => {
    assertTrusted(event, dependencies.isTrustedRenderer)
    const command = decodeDetachCanvasAssetIdentity(rawRequest)
    try {
      const result = await dependencies.assetAdoption.detach(command)
      return Object.freeze({
        ok: true as const,
        workflowId: result.workflow.id,
        workflowRevision: result.workflow.revision,
        nodeId: command.nodeId,
        assetId: command.expectedAssetId,
      })
    } catch (error) {
      if (error instanceof CanvasAssetBindingError && isDetachFailureCode(error.code)) {
        return Object.freeze({ ok: false as const, code: error.code })
      }
      console.error('[canvas asset binding] unexpected detach failure', redactSensitiveValue(error))
      return Object.freeze({ ok: false as const, code: 'asset_detach_failed' as const })
    }
  })
}
