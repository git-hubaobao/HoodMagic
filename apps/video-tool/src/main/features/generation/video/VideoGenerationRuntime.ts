import type {
  GenerationArtifact,
  GenerationRun,
  GenerationSelection,
  RetryGenerationCommand,
  ReconcileGenerationResultCommand,
} from '@hoodmagic/generation-core'
import type { CanvasVideoInputMediaFact, DetectVideoFacesRequest, VideoFaceDetectionDto } from '../../../../shared/ipc/videoGeneration'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import { parseManagedContentLocator } from '../../../../shared/workbench/managedContentLocator'

import type { GenerationRuntimeHost } from '../GenerationRuntimeHost'

/** The only renderer-supplied values accepted for a V2 video start. */
export type StartVideoGenerationInput = Readonly<{
  commandId: string
  workflowId: string
  nodeId: string
  expectedNodeRevision: number
}>

export type VideoGenerationNodeView = Readonly<{
  runtimeV2Enabled: boolean
  inputMediaFacts?: Readonly<Record<string, CanvasVideoInputMediaFact>>
  runs: readonly GenerationRun[]
  artifacts: readonly GenerationArtifact[]
  selection?: GenerationSelection
  activeArtifact?: GenerationArtifact
}>

export type VideoGenerationRuntimeOptions = Readonly<{
  detectFaces?(request: DetectVideoFacesRequest): Promise<VideoFaceDetectionDto>
  invalidateFaces?(draftId: string): void
  host: GenerationRuntimeHost
  getWorkflow(workflowId: string): Promise<WorkflowDocument>
  runtimeV2Enabled?: boolean
  resolveAssetMediaFacts?(
    assetId: string,
  ): Promise<import('../../../assets/VideoInputMediaFacts').VideoInputMediaFacts | undefined>
  resolveManagedMediaFacts?(
    artifact: GenerationArtifact,
  ): Promise<import('../../../assets/VideoInputMediaFacts').VideoInputMediaFacts | undefined>
  projectDisplayFacts?(artifact: GenerationArtifact): Promise<GenerationArtifact>
}>

/**
 * V2 video run facade. It deliberately has no input, model, credential, URL,
 * or content-identity parameters: `GenerationRuntimeHost` derives all of
 * those from the persisted workflow in the Main process.
 */
export class VideoGenerationRuntime {
  private readonly runtimeV2Enabled: boolean

  constructor(private readonly options: VideoGenerationRuntimeOptions) {
    this.runtimeV2Enabled = options.runtimeV2Enabled ?? true
  }

  async detectFaces(input: DetectVideoFacesRequest): Promise<VideoFaceDetectionDto> {
    this.assertEnabled()
    if (!this.options.detectFaces) throw new Error('video_face_detection_unavailable')
    return this.options.detectFaces(input)
  }
  async invalidateFaces(draftId: string): Promise<void> { this.options.invalidateFaces?.(draftId) }

  async start(input: StartVideoGenerationInput): Promise<GenerationRun> {
    this.assertEnabled()
    return this.options.host.startMainAuthoredVideo(input)
  }

  async retrySameSnapshot(sourceRunId: string, commandId: string): Promise<GenerationRun> {
    this.assertEnabled()
    const command: RetryGenerationCommand = {
      type: 'retry_generation',
      commandId,
      sourceRunId,
      mode: 'same_snapshot',
    }
    return this.requireVideoRun(sourceRunId).then(() => this.options.host.retry(command))
  }

  async reconcileProviderResult(sourceRunId: string, commandId: string): Promise<GenerationRun> {
    this.assertEnabled()
    const command: ReconcileGenerationResultCommand = {
      type: 'reconcile_generation_result',
      commandId,
      sourceRunId,
    }
    return this.options.host.reconcileProviderResult(command)
  }

  cancel(runId: string, commandId: string): Promise<GenerationRun> {
    const command = { type: 'cancel_generation' as const, commandId, runId, reason: 'user' as const }
    return this.requireVideoRun(runId)
      .then(() => this.options.host.cancel(command))
      .catch(async (error: unknown) => {
        if ((error as { code?: unknown }).code !== 'revision_conflict') throw error
        await this.options.host.waitForIdle()
        return this.options.host.cancel(command)
      })
  }

  async getNodeView(workflowId: string, nodeId: string): Promise<VideoGenerationNodeView> {
    return this.projectNodeView(workflowId, nodeId, () => this.options.getWorkflow(workflowId))
  }

  // The workflow can contain hundreds of nodes and local asset references.
  // Share one lazy, trusted snapshot only within this board projection.
  createNodeViewReader(workflowId: string) {
    let snapshot: Promise<WorkflowDocument> | undefined
    const load = () => snapshot ??= this.options.getWorkflow(workflowId)
    return (nodeId: string) => this.projectNodeView(workflowId, nodeId, load)
  }

  private async projectNodeView(
    workflowId: string,
    nodeId: string,
    loadWorkflow: () => Promise<WorkflowDocument>,
  ): Promise<VideoGenerationNodeView> {
    const runs: GenerationRun[] = []
    let cursor: Readonly<{ submissionSequence: number; runId: string }> | undefined
    do {
      const page = await this.options.host.queries.listNodeRuns(workflowId, nodeId, cursor)
      runs.push(...page.items.filter((run) => run.mediaKind === 'video'))
      cursor = page.nextCursor
    } while (cursor)
    const selection = await this.options.host.queries.getSelection(workflowId, nodeId)
    const artifacts = (await Promise.all(runs.map((run) => this.options.host.queries.getArtifacts(run.id)))).flat()
    // Project every retained version: a downstream edge may pin an older output.
    await Promise.all(
      artifacts.map(async (artifact, index) => {
        const managed = artifact.locator.kind === 'controlled_local' && parseManagedContentLocator(artifact.locator.url)
        let timer: ReturnType<typeof setTimeout> | undefined
        try {
          const read =
            managed && this.options.resolveManagedMediaFacts
              ? this.options
                  .resolveManagedMediaFacts(artifact)
                  .then((facts) => ({
                    ...artifact,
                    metadata: {
                      ...artifact.metadata,
                      ...(facts ?? {}),
                      mediaFactsState: facts?.durationSeconds ? 'ready' : 'missing',
                    },
                  }))
              : !managed && this.options.projectDisplayFacts
                ? this.options.projectDisplayFacts(artifact)
                : Promise.resolve(artifact)
          artifacts[index] = await Promise.race([
            read,
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => reject(new Error('Media facts timed out')), 10000)
            }),
          ])
        } catch {
          artifacts[index] = {
            ...artifact,
            metadata: {
              ...artifact.metadata,
              mediaFactsState: 'failed',
              mediaFactsReason: 'Unable to read source duration',
            },
          }
        } finally {
          if (timer) clearTimeout(timer)
        }
      }),
    )
    const activeArtifact = selection?.artifactId
      ? artifacts.find((artifact) => artifact.id === selection.artifactId)
      : undefined
    const inputMediaFacts: Record<string, CanvasVideoInputMediaFact> = {}
    if (this.options.resolveAssetMediaFacts) {
      const workflow = await loadWorkflow()
      if (workflow.id !== workflowId) throw new Error('Invalid workflow ownership')
      const target = workflow.nodes.find((node) => node.id === nodeId)
      const ids = new Set<string>()
      if (target && 'assetId' in target.data && typeof target.data.assetId === 'string') ids.add(target.data.assetId)
      if (target?.type === 'video_generation') {
        if (target.data.primarySource?.kind === 'asset') ids.add(target.data.primarySource.assetId)
        if (target.data.sourceAsset) ids.add(target.data.sourceAsset.assetId)
        for (const asset of target.data.operationReferenceAssets ?? [])
          if (asset.mediaType === 'Video') ids.add(asset.assetId)
      }
      for (const edge of workflow.edges.filter((edge) => edge.targetNodeId === nodeId)) {
        if (edge.binding?.mode === 'asset') ids.add(edge.binding.assetId)
        else {
          const source = workflow.nodes.find((node) => node.id === edge.sourceNodeId)
          if (source?.type === 'video_asset') ids.add(source.data.assetId)
        }
      }
      await Promise.all(
        [...ids].map(async (assetId) => {
          let timer: ReturnType<typeof setTimeout> | undefined
          try {
            const facts = await Promise.race([
              this.options.resolveAssetMediaFacts!(assetId),
              new Promise<never>((_, reject) => {
                timer = setTimeout(() => reject(new Error('timeout')), 9000)
              }),
            ])
            const seconds = facts?.durationSeconds
            inputMediaFacts[`asset:${assetId}`] =
              typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0
                ? { state: 'ready', durationSeconds: seconds }
                : { state: 'missing' }
          } catch {
            inputMediaFacts[`asset:${assetId}`] = { state: 'failed' }
          } finally {
            if (timer) clearTimeout(timer)
          }
        }),
      )
    }

    return Object.freeze({
      runtimeV2Enabled: this.runtimeV2Enabled,
      runs: Object.freeze([...runs].sort((left, right) => right.submissionSequence - left.submissionSequence)),
      artifacts: Object.freeze(artifacts),
      ...(Object.keys(inputMediaFacts).length ? { inputMediaFacts } : {}),
      ...(selection ? { selection } : {}),
      ...(activeArtifact ? { activeArtifact } : {}),
    })
  }

  readEvents(workflowId: string, afterSequence: number, limit = 100) {
    return this.options.host.queries.readEvents(workflowId, afterSequence, limit)
  }

  async pinArtifact(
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
    return this.requireVideoRun(input.runId).then(() =>
      this.options.host.pinArtifact({ type: 'pin_generation_artifact', ...input }),
    )
  }

  async resumeAutoSelection(
    input: Readonly<{
      commandId: string
      workflowId: string
      nodeId: string
      expectedSelectionRevision: number
    }>,
  ): Promise<GenerationSelection> {
    this.assertEnabled()
    return this.requireVideoNode(input.workflowId, input.nodeId).then(() =>
      this.options.host.resumeAutoSelection({ type: 'resume_auto_generation_selection', ...input }),
    )
  }

  private async requireVideoRun(runId: string): Promise<GenerationRun> {
    const run = await this.options.host.queries.requireRun(runId)
    if (run.mediaKind !== 'video') throw new Error(`Generation run ${runId} is not owned by the video runtime.`)
    return run
  }

  private async requireVideoNode(workflowId: string, nodeId: string): Promise<void> {
    const workflow = await this.options.getWorkflow(workflowId)
    const node = workflow.nodes.find((candidate) => candidate.id === nodeId)
    if (node?.type !== 'video_generation') throw new Error(`Video generation node not found: ${nodeId}`)
  }

  private assertEnabled(): void {
    if (!this.runtimeV2Enabled) throw new Error('Video generation V2 is disabled.')
  }
}
