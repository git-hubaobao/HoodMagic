import type { GenerationRun } from '@hoodmagic/generation-core'
import { CanvasGenerationCommandFactory } from './CanvasGenerationCommandFactory'
import { type CanvasGenerationPreflightResult, diagnosticFromError } from './CanvasGenerationDiagnostics'
import type { CanvasGenerationPreflight, CanvasGenerationPreflightService } from './CanvasGenerationPreflightService'
import {
  type CanvasGenerationIdentity,
  decodeCanvasGenerationIdentity,
  decodeCanvasGenerationStartIdentity,
} from './CanvasGenerationSnapshotValidation'

export {
  type CanvasAssetAdoptionPort,
  CanvasAssetAdoptionService,
  createMainCanvasAssetAdoptionPort,
  createMainCanvasAssetAdoptionService,
} from './CanvasAssetAdoptionService'

type GenerationHost = Readonly<{
  startCanvas(
    command: Parameters<import('../GenerationRuntimeHost').GenerationRuntimeHost['startCanvas']>[0],
  ): Promise<GenerationRun>
}>

type TextRuntime = Pick<import('../text/TextGenerationRuntime').TextGenerationRuntime, 'start'>

export type CanvasGenerationTransferRequirements = Readonly<{
  kind: 'text' | 'image' | 'video' | 'audio'
  modelConfigId: string | undefined
  hasReferences: boolean
  hasVideoReferences: boolean
}>

export type CanvasGenerationApplicationServiceDependencies = Readonly<{
  preflight: CanvasGenerationPreflightService
  commandFactory?: CanvasGenerationCommandFactory
  generationHost: GenerationHost
  textRuntime?: TextRuntime
  hasUnsavedAnnotations?(workflowId: string, nodeId: string): boolean
}>

const publicResult = (result: CanvasGenerationPreflight): CanvasGenerationPreflightResult =>
  Object.freeze({
    ok: result.ok,
    workflowId: result.workflowId,
    nodeId: result.nodeId,
    workflowRevision: result.workflowRevision,
    ...(result.mediaKind ? { mediaKind: result.mediaKind } : {}),
    ...(result.fingerprint ? { fingerprint: result.fingerprint } : {}),
    ...(result.ok && result.mediaKind === 'image' && typeof result.snapshot?.configuration.size === 'string'
      ? { imageSize: result.snapshot.configuration.size } : {}),
    diagnostics: result.diagnostics,
  })

/** Main-only Canvas preflight and start application boundary. */
export class CanvasGenerationApplicationService {
  private readonly commandFactory: CanvasGenerationCommandFactory
  private readonly commandClaims = new Map<string, string>()
  private readonly inFlight = new Map<string, Promise<GenerationRun>>()

  constructor(private readonly dependencies: CanvasGenerationApplicationServiceDependencies) {
    this.commandFactory = dependencies.commandFactory ?? new CanvasGenerationCommandFactory()
  }

  async preflight(rawIdentity: unknown): Promise<CanvasGenerationPreflightResult> {
    const identity = decodeCanvasGenerationIdentity(rawIdentity)
    if (this.dependencies.hasUnsavedAnnotations?.(identity.workflowId, identity.nodeId))
      return {
        ok: false,
        workflowId: identity.workflowId,
        nodeId: identity.nodeId,
        workflowRevision: identity.expectedWorkflowRevision,
        diagnostics: [
          {
            code: 'video_annotation_unsaved',
            nodeId: identity.nodeId,
            portId: 'annotations',
            message: '请先保存高级编辑中的修改 / Save advanced edits before generating.',
            retryable: false,
          },
        ],
      }
    return publicResult(await this.dependencies.preflight.preflight(rawIdentity))
  }

  async start(rawIdentity: unknown, authorizeTransfer?: (input: CanvasGenerationTransferRequirements) => Promise<void>): Promise<GenerationRun> {
    const identity = decodeCanvasGenerationStartIdentity(rawIdentity)
    const existingClaim = this.commandClaims.get(identity.commandId)
    const requestFingerprint = `${identity.workflowId}\u0000${identity.nodeId}\u0000${identity.expectedWorkflowRevision}`
    if (existingClaim && existingClaim !== requestFingerprint) {
      throw Object.assign(new Error('Canvas commandId was already used for another request.'), {
        code: 'command_conflict',
      })
    }
    const existing = this.inFlight.get(identity.commandId)
    if (existing) return existing
    this.commandClaims.set(identity.commandId, requestFingerprint)
    const operation = this.startInternal(identity, authorizeTransfer).catch((error: unknown) => {
      this.inFlight.delete(identity.commandId)
      throw error
    })
    this.inFlight.set(identity.commandId, operation)
    return operation
  }

  private async startInternal(
    identity: ReturnType<typeof decodeCanvasGenerationStartIdentity>,
    authorizeTransfer?: (input: CanvasGenerationTransferRequirements) => Promise<void>,
  ): Promise<GenerationRun> {
    if (this.dependencies.hasUnsavedAnnotations?.(identity.workflowId, identity.nodeId))
      throw Object.assign(new Error('Save advanced edits before generating.'), { code: 'video_annotation_unsaved' })
    const compiled = await this.dependencies.preflight.preflight({
      workflowId: identity.workflowId,
      nodeId: identity.nodeId,
      expectedWorkflowRevision: identity.expectedWorkflowRevision,
    })
    if (!compiled.ok || !compiled.workflow || !compiled.snapshot || !compiled.node || !compiled.capability) {
      const diagnostic = compiled.diagnostics[0]
      throw Object.assign(new Error(diagnostic?.message ?? 'Canvas generation preflight failed.'), {
        code: diagnostic?.code ?? 'invalid_graph',
        diagnostics: compiled.diagnostics,
      })
    }
    // Revalidate Main authority against this exact effective snapshot. A live
    // Storyboard may change without advancing the Canvas graph revision.
    await authorizeTransfer?.(Object.freeze({
      kind: compiled.snapshot.outputMediaKind,
      modelConfigId: compiled.snapshot.model.modelConfigId ?? compiled.node.data.modelConfigId,
      hasReferences: compiled.snapshot.references.length > 0 || compiled.snapshot.invocationInputs.length > 0,
      hasVideoReferences: compiled.snapshot.references.some(reference => reference.mediaKind === 'video'),
    }))
    if (compiled.node.type === 'text_generation' && this.dependencies.textRuntime) {
      return this.dependencies.textRuntime.start({
        commandId: identity.commandId,
        workflowId: identity.workflowId,
        nodeId: identity.nodeId,
        expectedNodeRevision: identity.expectedWorkflowRevision,
        compiledSnapshot: compiled.snapshot,
      })
    }
    if (this.dependencies.hasUnsavedAnnotations?.(identity.workflowId, identity.nodeId))
      throw Object.assign(new Error('Save advanced edits before generating.'), { code: 'video_annotation_unsaved' })
    const command = this.commandFactory.create({
      identity,
      workflow: compiled.workflow,
      node: compiled.node,
      snapshot: compiled.snapshot,
      capability: compiled.capability,
    })
    await compiled.acceptStoryboardSnapshot?.()
    return this.dependencies.generationHost.startCanvas(command)
  }
}

export const canvasGenerationIdentity = (raw: unknown): CanvasGenerationIdentity => decodeCanvasGenerationIdentity(raw)

export const canvasGenerationErrorDiagnostic = (
  error: unknown,
  identity: Readonly<{ workflowId: string; nodeId: string }>,
) => diagnosticFromError(error, identity)
