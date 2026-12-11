import type {
  GenerationArtifact,
  GenerationRun,
  GenerationSelection,
  JsonObject,
  RetryGenerationCommand,
} from '@hoodmagic/generation-core'
import {
  decodeImageGenerationCapabilities,
  type ImageGenerationCapabilities,
  type ImageGenerationMode,
  isImageTaskRuntimeAdapterId,
} from '@hoodmagic/image-core'
import type { WorkflowDocument } from '@hoodmagic/video-core'

import type { GenerationRuntimeHost } from '../GenerationRuntimeHost'
import type { ResolvedImageRuntimeBinding, ResolveImageRuntimeBinding } from './ImageGenerationExecutionContracts'
import type { CompiledImageGenerationInput } from './ImageGenerationInputCompiler'
import type {
  DurableImageArtifactBinding,
  DurableManagedImageInputBinding,
} from './ImageGenerationRequestPreparerSnapshot'

export type { ResolvedImageRuntimeBinding, ResolveImageRuntimeBinding } from './ImageGenerationExecutionContracts'

export type StartImageGenerationInput = Readonly<{
  commandId: string
  workflowId: string
  nodeId: string
  expectedNodeRevision: number
  prompt: string
  mode: ImageGenerationMode<DurableImageArtifactBinding>
  providerProfileId: string
  modelConfigId: string
  size: string
  quality: 'auto' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  outputFormat: 'png' | 'jpeg' | 'webp'
  count: number
  editSizeOverride?: string
}>

export type ImageGenerationNodeView = Readonly<{
  runtimeV2Enabled: boolean
  runs: readonly GenerationRun[]
  artifacts: readonly GenerationArtifact[]
  selection?: GenerationSelection
  activeArtifact?: GenerationArtifact
}>

export type ImageGenerationRuntimeOptions = Readonly<{
  host: GenerationRuntimeHost
  getWorkflow(workflowId: string, targetNodeId?: string): Promise<WorkflowDocument>
  /**
   * Main-owned V5 binding resolution. The result is frozen into new runs and
   * re-resolved by direct retry / execution before provider submission.
   */
  resolveRuntimeBinding?: ResolveImageRuntimeBinding
  compileInput?(workflow: WorkflowDocument, nodeId: string, promptPolicy?: 'required' | 'optional' | 'none'): Promise<CompiledImageGenerationInput>
  persistInput?(
    input:
      | Readonly<{
          kind: 'bytes'
          bytes: Uint8Array
          expectedMimeType: 'image/png' | 'image/jpeg' | 'image/webp'
        }>
      | Readonly<{ kind: 'asset'; assetId: string }>,
  ): Promise<DurableManagedImageInputBinding>
  runtimeV2Enabled?: boolean
}>

export class ImageGenerationRuntime {
  private readonly runtimeV2Enabled: boolean

  constructor(private readonly options: ImageGenerationRuntimeOptions) {
    this.runtimeV2Enabled = options.runtimeV2Enabled ?? true
  }

  async start(input: StartImageGenerationInput): Promise<GenerationRun> {
    this.assertEnabled()
    if (input.mode.type === 'variation') {
      throw new Error('Image variation is unavailable because no provider variation contract is configured.')
    }
    const workflow = await this.options.getWorkflow(input.workflowId, input.nodeId)
    const node = workflow.nodes.find((candidate) => candidate.id === input.nodeId)
    if (
      workflow.revision !== input.expectedNodeRevision ||
      node?.type !== 'image_generation' ||
      node.data.providerProfileId !== input.providerProfileId ||
      node.data.modelConfigId !== input.modelConfigId ||
      node.data.size !== input.size ||
      node.data.quality !== input.quality ||
      node.data.outputFormat !== input.outputFormat ||
      (input.mode.type !== 'edit' && node.data.count !== input.count) ||
      (input.mode.type === 'edit' && node.data.functionMode !== 'image_editor')
    ) {
      throw new Error('Image generation node configuration changed before submission.')
    }
    const binding = await this.resolveRuntimeBinding(input)
    const promptPolicy = binding.adapterId === 'kling.subject-completion' && binding.upstreamModel === 'subject-completion'
      ? 'none' : (binding.adapterId === 'kling.image-expand' && binding.upstreamModel === 'image-expand') ||
        (binding.adapterId === 'volcengine.ark-images' && ['doubao-seedream-5-0-pro-260628', 'doubao-seedream-5-0-flash-260915'].includes(binding.upstreamModel ?? '') && node.data.advancedOptions?.layerDecomposition === true)
        ? 'optional' : 'required'
    const compiledInput =
      this.options.compileInput && input.mode.type !== 'edit'
        ? await this.options.compileInput(workflow, input.nodeId, promptPolicy)
        : { prompt: input.prompt, mode: input.mode }
    const capabilities = decodeImageGenerationCapabilities(binding.capabilities)
    return this.options.host.start({
      type: 'start_generation',
      commandId: input.commandId,
      workflowId: input.workflowId,
      nodeId: input.nodeId,
      mediaKind: 'image',
      inputSnapshot: Object.freeze({ prompt: compiledInput.prompt, mode: compiledInput.mode }) as JsonObject,
      configurationSnapshot: { ...this.configurationSnapshot(input, binding, capabilities), ...(node.data.advancedOptions ? { advancedOptions: { ...node.data.advancedOptions } } : {}) } as JsonObject,
      submittedBy: 'user',
      expectedNodeRevision: input.expectedNodeRevision,
    })
  }

  async retrySameSnapshot(sourceRunId: string, commandId: string): Promise<GenerationRun> {
    this.assertEnabled()
    const sourceRun = await this.requireImageRun(sourceRunId)
    await this.resolveSnapshotBinding(sourceRun)
    const command: RetryGenerationCommand = {
      type: 'retry_generation',
      commandId,
      sourceRunId,
      mode: 'same_snapshot',
    }
    return this.options.host.retry(command)
  }

  persistInput(
    input:
      | Readonly<{
          kind: 'bytes'
          bytes: Uint8Array
          expectedMimeType: 'image/png' | 'image/jpeg' | 'image/webp'
        }>
      | Readonly<{ kind: 'asset'; assetId: string }>,
  ): Promise<DurableManagedImageInputBinding> {
    this.assertEnabled()
    if (!this.options.persistInput) throw new Error('Managed image input storage is unavailable.')
    return this.options.persistInput(input)
  }

  cancel(runId: string, commandId: string): Promise<GenerationRun> {
    const command = { type: 'cancel_generation' as const, commandId, runId, reason: 'user' as const }
    return this.requireImageRun(runId)
      .then(() => this.options.host.cancel(command))
      .catch(async (error: unknown) => {
        if ((error as { code?: unknown }).code !== 'revision_conflict') throw error
        await this.options.host.waitForIdle()
        return this.options.host.cancel(command)
      })
  }

  async getNodeView(workflowId: string, nodeId: string): Promise<ImageGenerationNodeView> {
    const runs: GenerationRun[] = []
    let cursor: Readonly<{ submissionSequence: number; runId: string }> | undefined
    do {
      const page = await this.options.host.queries.listNodeRuns(workflowId, nodeId, cursor)
      runs.push(...page.items.filter((run) => run.mediaKind === 'image'))
      cursor = page.nextCursor
    } while (cursor)
    const selection = await this.options.host.queries.getSelection(workflowId, nodeId)
    const artifacts = (await Promise.all(runs.map((run) => this.options.host.queries.getArtifacts(run.id)))).flat()
    const activeArtifact = selection?.artifactId
      ? artifacts.find((artifact) => artifact.id === selection.artifactId)
      : undefined
    return Object.freeze({
      runtimeV2Enabled: this.runtimeV2Enabled,
      runs: Object.freeze([...runs].sort((left, right) => right.submissionSequence - left.submissionSequence)),
      artifacts: Object.freeze(artifacts),
      ...(selection ? { selection } : {}),
      ...(activeArtifact ? { activeArtifact } : {}),
    })
  }

  pinArtifact(
    input: Readonly<{
      commandId: string
      workflowId: string
      nodeId: string
      runId: string
      artifactId: string
      expectedSelectionRevision: number
    }>,
  ): Promise<GenerationSelection> {
    this.assertEnabled()
    return this.requireImageRun(input.runId).then(() =>
      this.options.host.pinArtifact({
        type: 'pin_generation_artifact',
        ...input,
      }),
    )
  }

  resumeAutoSelection(
    input: Readonly<{
      commandId: string
      workflowId: string
      nodeId: string
      expectedSelectionRevision: number
    }>,
  ): Promise<GenerationSelection> {
    this.assertEnabled()
    return this.options.host.resumeAutoSelection({
      type: 'resume_auto_generation_selection',
      ...input,
    })
  }

  private configurationSnapshot(
    input: StartImageGenerationInput,
    binding: ResolvedImageRuntimeBinding,
    capabilities: ImageGenerationCapabilities,
  ): JsonObject {
    return Object.freeze({
      providerProfileId: binding.providerProfileId,
      modelConfigId: binding.modelConfigId,
      providerConnectionId: binding.providerConnectionId,
      adapterId: binding.adapterId,
      contractVersion: binding.contractVersion,
      upstreamModel: binding.upstreamModel,
      capabilityFingerprint: binding.capabilityFingerprint,
      size: input.size,
      quality: input.quality,
      outputFormat: input.outputFormat,
      count: input.count,
      capabilities,
      ...(input.editSizeOverride === undefined ? {} : { editSizeOverride: input.editSizeOverride }),
    })
  }

  private async resolveRuntimeBinding(
    input: Readonly<{ providerProfileId: string; modelConfigId: string }>,
  ): Promise<ResolvedImageRuntimeBinding> {
    if (!this.options.resolveRuntimeBinding) {
      throw Object.assign(new Error('Image runtime binding resolver is unavailable.'), {
        code: 'model_protocol_retired',
      })
    }
    const binding = await this.options.resolveRuntimeBinding(input.modelConfigId)
    if (
      binding.modelConfigId !== input.modelConfigId ||
      binding.providerProfileId !== input.providerProfileId ||
      !isImageTaskRuntimeAdapterId(binding.adapterId) ||
      binding.contractVersion !== 1
    ) {
      throw Object.assign(new Error('Resolved image runtime binding does not match the requested model.'), {
        code: 'model_runtime_binding_changed',
      })
    }
    return Object.freeze({ ...binding, capabilities: decodeImageGenerationCapabilities(binding.capabilities) })
  }

  private async resolveSnapshotBinding(run: GenerationRun): Promise<ResolvedImageRuntimeBinding> {
    if (run.mediaKind !== 'image') throw new Error(`Generation run ${run.id} is not owned by the image runtime.`)
    const configuration = run.configurationSnapshot as Record<string, unknown>
    const runtimeBindingKeys = [
      'providerProfileId',
      'modelConfigId',
      'providerConnectionId',
      'adapterId',
      'contractVersion',
      'upstreamModel',
      'capabilityFingerprint',
    ] as const
    if (
      !configuration ||
      typeof configuration !== 'object' ||
      runtimeBindingKeys.some((key) => !Object.hasOwn(configuration, key)) ||
      typeof configuration.modelConfigId !== 'string' ||
      typeof configuration.providerProfileId !== 'string' ||
      typeof configuration.providerConnectionId !== 'string' ||
      !isImageTaskRuntimeAdapterId(configuration.adapterId) ||
      configuration.contractVersion !== 1 ||
      typeof configuration.upstreamModel !== 'string' ||
      typeof configuration.capabilityFingerprint !== 'string' ||
      !/^[a-f0-9]{64}$/u.test(configuration.capabilityFingerprint)
    ) {
      throw Object.assign(new Error('Image run uses a legacy provider configuration.'), {
        code: 'model_protocol_retired',
      })
    }
    const binding = await this.resolveRuntimeBinding({
      providerProfileId: configuration.providerProfileId,
      modelConfigId: configuration.modelConfigId,
    })
    if (
      binding.providerConnectionId !== configuration.providerConnectionId ||
      binding.adapterId !== configuration.adapterId ||
      binding.contractVersion !== configuration.contractVersion ||
      binding.upstreamModel !== configuration.upstreamModel ||
      binding.capabilityFingerprint !== configuration.capabilityFingerprint
    ) {
      throw Object.assign(new Error('Resolved image runtime binding changed after the run was created.'), {
        code: 'model_runtime_binding_changed',
      })
    }
    return binding
  }

  private async requireImageRun(runId: string): Promise<GenerationRun> {
    const run = await this.options.host.queries.requireRun(runId)
    if (run.mediaKind !== 'image') throw new Error(`Generation run ${runId} is not owned by the image runtime.`)
    return run
  }

  private assertEnabled(): void {
    if (!this.runtimeV2Enabled) throw new Error('Image generation V2 is disabled.')
  }
}
