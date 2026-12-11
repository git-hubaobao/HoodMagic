import { projectAudioAssociatedVideos } from './AudioAssociatedVideoProjection'
import { musicDescriptionIsDormant } from '../../../../shared/musicCreationFields'
import type { GenerationArtifact, GenerationRun, GenerationSelection } from '@hoodmagic/generation-core'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { CanvasGenerationPreflight } from '../canvas/CanvasGenerationPreflightService'

import type { AudioGenerationAvailabilityDto } from '../../../../shared/ipc/audioGeneration'
import type { GenerationRuntimeHost } from '../GenerationRuntimeHost'
import { type AudioRuntimeModelIdentity, audioCapabilityFingerprint } from './AudioGenerationInvocation'
import { freezeAudioCreation } from './AudioCreationContent'
import { type AudioParameterState, createAudioParameterSchemaRegistry } from './AudioParameterSchema'
import type { AudioAdapterModelConfig } from './AudioProviderAdapter'
import { rejectRetiredAudioSnapshot } from './legacy/retired/retiredAudioSnapshot'

export type ResolvedAudioGenerationModel = AudioAdapterModelConfig

export type StartAudioGenerationInput = Readonly<{
  commandId: string
  workflowId: string
  nodeId: string
  expectedNodeRevision: number
  text: string
  modelConfigId: string
}>

export type AudioGenerationNodeView = Readonly<{
  runtimeV2Enabled: boolean
  runs: readonly GenerationRun[]
  artifacts: readonly GenerationArtifact[]
  selection?: GenerationSelection
  activeArtifact?: GenerationArtifact
}>

export type AudioGenerationRuntimeOptions = Readonly<{
  host: GenerationRuntimeHost
  getWorkflow(workflowId: string, targetNodeId?: string): Promise<WorkflowDocument>
  resolveText?(workflow: WorkflowDocument, nodeId: string): Promise<string> | string
  resolveModel(modelConfigId: string): Promise<ResolvedAudioGenerationModel>
  hasAvailableConfiguration?(): Promise<boolean>
  runtimeV2Enabled?: boolean
}>

const record = (value: unknown): Readonly<Record<string, unknown>> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Readonly<Record<string, unknown>>) : undefined

const requiredIdentifier = (value: unknown, label: string): string => {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/u.test(value)) {
    throw new Error(`${label} is invalid.`)
  }
  return value
}

const cloneParameterState = (state: AudioParameterState): AudioParameterState =>
  Object.freeze({
    schemaId: state.schemaId,
    values: Object.freeze({ ...state.values }),
  })

const snapshotIdentity = (model: AudioAdapterModelConfig): AudioRuntimeModelIdentity =>
  Object.freeze({
    modelConfigId: model.id,
    providerConnectionId: model.providerConnectionId,
    adapterId: model.adapterId,
    contractVersion: model.contractVersion,
    upstreamModel: model.upstreamModel,
  })

export class AudioGenerationRuntime {
  private coverPreflight?: (request: { workflowId: string; nodeId: string; expectedWorkflowRevision: number }, purpose?: 'minimax_cover_preprocess') => Promise<CanvasGenerationPreflight>
  registerCoverPreflight(preflight: NonNullable<AudioGenerationRuntime['coverPreflight']>): void {
    this.coverPreflight = preflight
  }
  preflightCover(request: { workflowId: string; nodeId: string; expectedWorkflowRevision: number }, purpose?: 'minimax_cover_preprocess'): Promise<CanvasGenerationPreflight> {
    if (!this.coverPreflight) throw new Error('Canvas cover preflight is not registered.')
    return this.coverPreflight(request, purpose)
  }
  private readonly runtimeV2Enabled: boolean
  private canvasStart:
    | ((
        identity: Readonly<{ commandId: string; workflowId: string; nodeId: string; expectedWorkflowRevision: number }>,
      ) => Promise<GenerationRun>)
    | undefined

  registerCanvasStart(start: NonNullable<AudioGenerationRuntime['canvasStart']>): void {
    this.canvasStart = start
  }

  constructor(private readonly options: AudioGenerationRuntimeOptions) {
    this.runtimeV2Enabled = options.runtimeV2Enabled ?? true
  }

  async getAvailability(): Promise<AudioGenerationAvailabilityDto> {
    if (!this.runtimeV2Enabled) {
      return Object.freeze({ available: false, runtimeV2Enabled: false, reason: 'feature_disabled' })
    }
    const available = (await this.options.hasAvailableConfiguration?.()) ?? true
    return Object.freeze({
      available,
      runtimeV2Enabled: true,
      reason: available ? 'available' : 'configuration_required',
    })
  }

  async start(input: StartAudioGenerationInput): Promise<GenerationRun> {
    this.assertEnabled()
    const workflow = await this.options.getWorkflow(input.workflowId, input.nodeId)
    const node = workflow.nodes.find((candidate) => candidate.id === input.nodeId)
    const nodeData = node?.type === 'audio_generation' ? record(node.data) : undefined
    const authoritativeText =
      node?.type === 'audio_generation'
        ? await (this.options.resolveText?.(workflow, input.nodeId) ?? node.data.prompt)
        : undefined
    if (
      workflow.revision !== input.expectedNodeRevision ||
      node?.type !== 'audio_generation' ||
      authoritativeText !== input.text
    ) {
      throw new Error('Audio generation node configuration changed before submission.')
    }
    const model = await this.options.resolveModel(requiredIdentifier(input.modelConfigId, 'Audio model config id'))
    if (model.id !== input.modelConfigId) {
      throw new Error('Resolved audio model identity does not match the node configuration.')
    }
    if (!musicDescriptionIsDormant(model.capabilities.parameterSchemaId, model.upstreamModel, node.data.audioContent) && authoritativeText.length > model.capabilities.maxInputChars) {
      throw new Error('Audio input exceeds the selected model capability.')
    }
    const creation = freezeAudioCreation(node.data, model.adapterId, authoritativeText, model.upstreamModel)
    const schemaRegistry = createAudioParameterSchemaRegistry()
    const parameterState = schemaRegistry.validateForModel(nodeData?.parameterState, model)
    const identity = snapshotIdentity(model)
    const capabilityFingerprint = audioCapabilityFingerprint(identity, model.capabilities, parameterState.schemaId)
    const safeParameterState = cloneParameterState(parameterState)
    const inputSnapshot = Object.freeze({
      version: 3,
      prompt: input.text,
      creation,
      ...identity,
      capabilityFingerprint,
      parameterState: safeParameterState,
      references: Object.freeze([]),
    })
    const configurationSnapshot = Object.freeze({
      ...identity,
      capabilityFingerprint,
      parameterSchemaId: parameterState.schemaId,
      parameterState: safeParameterState,
      capabilities: Object.freeze({ ...model.capabilities }),
    })
    return this.options.host.start({
      type: 'start_generation',
      commandId: input.commandId,
      workflowId: input.workflowId,
      nodeId: input.nodeId,
      mediaKind: 'audio',
      inputSnapshot,
      configurationSnapshot,
      submittedBy: 'user',
      expectedNodeRevision: input.expectedNodeRevision,
    })
  }

  async retrySameSnapshot(sourceRunId: string, commandId: string): Promise<GenerationRun> {
    this.assertEnabled()
    const source = await this.requireAudioRun(sourceRunId)
    rejectRetiredAudioSnapshot(source.inputSnapshot, source.configurationSnapshot)
    if (!['failed', 'cancelled', 'succeeded', 'abandoned'].includes(source.status)) {
      throw Object.assign(new Error('Audio retry requires a completed attempt with a known outcome.'), {
        code: source.status === 'submission_unknown' ? 'submission_unknown' : 'audio_preparation_failed',
      })
    }
    if (!this.canvasStart)
      throw Object.assign(new Error('Audio Canvas preparation is unavailable.'), { code: 'audio_preparation_failed' })
    const workflow = await this.options.getWorkflow(source.workflowId)
    // Explicit retry is a new Main-authored command. Historical fingerprints and source runs remain untouched.
    return this.canvasStart({
      commandId,
      workflowId: workflow.id,
      nodeId: source.nodeId,
      expectedWorkflowRevision: workflow.revision,
    })
  }

  async recoverResult(sourceRunId: string, commandId: string): Promise<GenerationRun> {
    this.assertEnabled()
    const source = await this.requireAudioRun(sourceRunId)
    await this.requireAudioNode(source.workflowId, source.nodeId)
    return this.options.host.reconcileProviderResult({ type: 'reconcile_generation_result', sourceRunId, commandId })
  }

  cancel(runId: string, commandId: string): Promise<GenerationRun> {
    const command = { type: 'cancel_generation' as const, commandId, runId, reason: 'user' as const }
    return this.requireAudioRun(runId)
      .then(() => this.options.host.cancel(command))
      .catch(async (error: unknown) => {
        if ((error as { code?: unknown }).code !== 'revision_conflict') throw error
        await this.options.host.waitForIdle()
        return this.options.host.cancel(command)
      })
  }

  async getNodeView(workflowId: string, nodeId: string): Promise<AudioGenerationNodeView> {
    const runs: GenerationRun[] = []
    let cursor: Readonly<{ submissionSequence: number; runId: string }> | undefined
    do {
      const page = await this.options.host.queries.listNodeRuns(workflowId, nodeId, cursor)
      runs.push(...page.items.filter((run) => run.mediaKind === 'audio'))
      cursor = page.nextCursor
    } while (cursor)
    const selection = await this.options.host.queries.getSelection(workflowId, nodeId)
    const artifacts = (await Promise.all(runs.map((run) => this.options.host.queries.getArtifacts(run.id)))).flat().map(projectAudioAssociatedVideos)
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
    return this.requireAudioRun(input.runId).then(() =>
      this.options.host.pinArtifact({ type: 'pin_generation_artifact', ...input }),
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
    return this.requireAudioNode(input.workflowId, input.nodeId).then(() =>
      this.options.host.resumeAutoSelection({ type: 'resume_auto_generation_selection', ...input }),
    )
  }

  readEvents(workflowId: string, afterSequence: number, limit = 100) {
    return this.options.host.queries.readEvents(workflowId, afterSequence, limit)
  }

  waitForIdle(): Promise<void> {
    return this.options.host.waitForIdle()
  }

  async waitForRun(runId: string): Promise<void> {
    await this.requireAudioRun(runId)
    await this.options.host.waitForRun(runId)
  }

  private async requireAudioRun(runId: string): Promise<GenerationRun> {
    const run = await this.options.host.queries.requireRun(runId)
    if (run.mediaKind !== 'audio') throw new Error(`Generation run ${runId} is not owned by the audio runtime.`)
    return run
  }

  private async requireAudioNode(workflowId: string, nodeId: string): Promise<void> {
    const workflow = await this.options.getWorkflow(workflowId)
    const node = workflow.nodes.find((candidate) => candidate.id === nodeId)
    if (node?.type !== 'audio_generation') throw new Error(`Audio generation node not found: ${nodeId}`)
  }

  private assertEnabled(): void {
    if (!this.runtimeV2Enabled) throw new Error('Audio generation V2 is disabled.')
  }
}
