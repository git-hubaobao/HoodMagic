import { publishTextStageTiming } from './TextRequestContractEvidence'
import { basename } from 'node:path'
import { isTerminalGenerationRun } from '@hoodmagic/generation-core'
import type {
  GenerationArtifact,
  GenerationRun,
  GenerationSelection,
  GenerationTextAdoptionOutcome,
  JsonObject,
  RetryGenerationCommand,
} from '@hoodmagic/generation-core'

import {
  resolveTextExecutionParameters,
  createDocumentTextSnapshotIdentity,
  type GenerationInputReferenceSnapshot,
  type GenerationInputSnapshot,
  textGenerationInputLimits,
  type WorkflowDocument,
  type WorkflowTextGenerationAttachment,
} from '@hoodmagic/video-core'
import type { ImportTextGenerationInputRequest } from '../../../../shared/ipc/textGeneration'
import type { TextInputPolicyPublicDto } from '../../../../shared/textInputPolicy'
import type { GenerationRuntimeHost } from '../GenerationRuntimeHost'
import type { ManagedImageInputStore } from '../image/ManagedImageInputStore'
import type { ManagedMarkdownInputStore } from './ManagedMarkdownInputStore'
import type { ManagedTextDocumentInputStore } from './ManagedTextDocumentInputStore'
import type { TextContentStore } from './TextMaterializer'
import type { TextRuntimeBindingSnapshot } from './TextRequestMapper'
import type { CommitGeneratedTextDocumentRequest } from '../../../workflows/workflowTextDocumentPersistence'
import type { TextDocumentGuardSnapshot } from '../../../workflows/workflowTextDocumentGuard'
export type { CommitGeneratedTextDocumentRequest } from '../../../workflows/workflowTextDocumentPersistence'

const hasAsciiControlCharacter = (value: string): boolean =>
  [...value].some((character) => (character.codePointAt(0) ?? Number.POSITIVE_INFINITY) <= 0x1f)

const displayInputName = (value: string): string => {
  const name = basename(value.trim())
  if (!name || name.length > 500 || hasAsciiControlCharacter(name)) {
    throw new Error('Text generation input is invalid.')
  }
  return name
}

export type StartTextGenerationInput = Readonly<{
  commandId: string
  workflowId: string
  nodeId: string
  expectedNodeRevision: number
  /** Main-authored only. Renderer IPC accepts identity fields, never this snapshot. */
  compiledSnapshot?: GenerationInputSnapshot
}>

type DocumentTextCommitSnapshot = TextDocumentGuardSnapshot

const documentTextCommitSnapshot = (snapshot: JsonObject): DocumentTextCommitSnapshot | undefined => {
  const candidate = snapshot.documentTextCommit
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return undefined
  const record = candidate as Record<string, unknown>
  const expectedWorkflowRevision = record.expectedWorkflowRevision
  const expectedDocumentTextIdentity = record.expectedDocumentTextIdentity
  if (
    typeof expectedWorkflowRevision !== 'number' ||
    !Number.isSafeInteger(expectedWorkflowRevision) ||
    expectedWorkflowRevision < 0 ||
    typeof expectedDocumentTextIdentity !== 'string' ||
    !expectedDocumentTextIdentity.trim()
  ) {
    return undefined
  }
  const expectedInstanceId = record.expectedInstanceId
  const expectedBodyRevision = record.expectedBodyRevision
  if ((expectedInstanceId === undefined) !== (expectedBodyRevision === undefined) ||
      expectedInstanceId !== undefined && (typeof expectedInstanceId !== 'string' || !expectedInstanceId ||
      !Number.isSafeInteger(expectedBodyRevision) || (expectedBodyRevision as number) < 0)) return undefined
  return Object.freeze({ expectedWorkflowRevision, expectedDocumentTextIdentity,
    ...(typeof expectedInstanceId === 'string' ? { expectedInstanceId, expectedBodyRevision: expectedBodyRevision as number } : {}),
  })
}

export type TextGenerationNodeView = Readonly<{
  runtimeV2Enabled: boolean
  runs: readonly GenerationRun[]
  artifacts: readonly GenerationArtifact[]
  selection?: GenerationSelection
  activeText?: string
  partialOutputs?: readonly Readonly<{ runId: string; text: string }>[]
  legacyProjection?: true
}>

export type TextGenerationRuntimeOptions = Readonly<{
  host: GenerationRuntimeHost
  contentStore?: Pick<TextContentStore, 'getText'>
  imageInputStore?: Pick<ManagedImageInputStore, 'put' | 'read'>
  markdownInputStore?: Pick<ManagedMarkdownInputStore, 'put' | 'read'>
  documentInputStore?: Pick<ManagedTextDocumentInputStore, 'put' | 'read' | 'verify'>
  mediaInputStore?: Readonly<{
    put(
      kind: 'video' | 'audio',
      bytes: Uint8Array,
      name: string,
      mimeType?: string,
    ): Promise<WorkflowTextGenerationAttachment>
    read(attachment: Extract<WorkflowTextGenerationAttachment, { kind: 'video' | 'audio' }>): Promise<Uint8Array>
  }>
  resolveGraphReference?: (
    workflowId: string,
    reference: GenerationInputReferenceSnapshot,
  ) => Promise<WorkflowTextGenerationAttachment>
  resolveModelCapabilities?: (
    providerId: string,
    model: string,
  ) => Promise<Readonly<{ supportsImageInput: boolean }> | undefined>
  resolveRuntimeBinding?: (providerId: string, model: string) => Promise<TextRuntimeBindingSnapshot>
  /**
   * Main-owned V5 identity resolver for all new nodes. Legacy field resolvers
   * remain read compatibility only and are never selected when an ID exists.
   */
  resolveModelConfig?: (modelConfigId: string) => Promise<
    Readonly<{
      runtimeBinding: TextRuntimeBindingSnapshot
      supportsImageInput: boolean
      textInputPolicy?: TextInputPolicyPublicDto
    }>
  >
  getWorkflow: (workflowId: string, targetNodeId?: string) => Promise<WorkflowDocument>
  commitGeneratedDocumentText?: (request: CommitGeneratedTextDocumentRequest) => Promise<unknown>
  onDocumentTextCommitError?: (error: unknown, runId: string) => void
  runtimeV2Enabled?: boolean
}>

export class TextGenerationRuntime {
  private readonly host: GenerationRuntimeHost
  private readonly runtimeV2Enabled: boolean
  private readonly contentStore: Pick<TextContentStore, 'getText'> | undefined
  private readonly imageInputStore: Pick<ManagedImageInputStore, 'put' | 'read'> | undefined
  private readonly markdownInputStore: Pick<ManagedMarkdownInputStore, 'put' | 'read'> | undefined
  private readonly documentInputStore: Pick<ManagedTextDocumentInputStore, 'put' | 'read' | 'verify'> | undefined
  private readonly mediaInputStore: TextGenerationRuntimeOptions['mediaInputStore']
  private readonly resolveGraphReference: TextGenerationRuntimeOptions['resolveGraphReference']
  private readonly resolveModelCapabilities: TextGenerationRuntimeOptions['resolveModelCapabilities']
  private readonly resolveRuntimeBinding: TextGenerationRuntimeOptions['resolveRuntimeBinding']
  private readonly resolveModelConfig: TextGenerationRuntimeOptions['resolveModelConfig']
  private readonly getWorkflow: TextGenerationRuntimeOptions['getWorkflow']
  private readonly commitGeneratedDocumentText: TextGenerationRuntimeOptions['commitGeneratedDocumentText']
  private readonly onDocumentTextCommitError: (error: unknown, runId: string) => void
  private readonly documentTextCommitments = new Map<string, Promise<void>>()
  private readonly documentTextCommitAttempts = new Set<string>()
  private canvasStart: ((input: StartTextGenerationInput) => Promise<GenerationRun>) | undefined

  constructor(options: TextGenerationRuntimeOptions) {
    this.host = options.host
    this.runtimeV2Enabled = options.runtimeV2Enabled ?? true
    this.contentStore = options.contentStore
    this.imageInputStore = options.imageInputStore
    this.markdownInputStore = options.markdownInputStore
    this.documentInputStore = options.documentInputStore
    this.mediaInputStore = options.mediaInputStore
    this.resolveGraphReference = options.resolveGraphReference
    this.resolveModelCapabilities = options.resolveModelCapabilities
    this.resolveRuntimeBinding = options.resolveRuntimeBinding
    this.resolveModelConfig = options.resolveModelConfig
    this.getWorkflow = options.getWorkflow
    this.commitGeneratedDocumentText = options.commitGeneratedDocumentText
    this.onDocumentTextCommitError =
      options.onDocumentTextCommitError ??
      ((_, runId) => console.error(`[text generation] automatic document commit failed: ${runId}`))
    this.host.registerRunUpdatedListener(run => {
      if (run.mediaKind === 'text' && run.status === 'succeeded') this.scheduleGeneratedDocumentTextCommit(run)
    })
    if (this.commitGeneratedDocumentText) {
      this.host.registerPreRecoveryHook(() => this.recoverPendingDocumentTextCommits())
    }
  }

  async start(input: StartTextGenerationInput): Promise<GenerationRun> {
    if (!input.compiledSnapshot && this.canvasStart) return this.canvasStart(input)
    const workflow = await this.getWorkflow(input.workflowId, input.nodeId)
    if (workflow.revision !== input.expectedNodeRevision) {
      throw new Error(
        `Workflow revision is stale: expected ${input.expectedNodeRevision}, current ${workflow.revision}.`,
      )
    }
    const node = workflow.nodes.find((candidate) => candidate.id === input.nodeId)
    if (node?.type !== 'text_generation') throw new Error(`Text generation node not found: ${input.nodeId}`)
    const graph = input.compiledSnapshot
    if (
      graph &&
      (graph.workflowId !== input.workflowId ||
        graph.targetNodeId !== input.nodeId ||
        graph.workflowRevision !== input.expectedNodeRevision ||
        graph.outputMediaKind !== 'text')
    ) {
      throw Object.assign(new Error('Text context snapshot does not match the current command.'), {
        code: 'snapshot_mismatch',
      })
    }
    const prompt = graph?.prompt.text ?? node.data.generationPrompt ?? node.data.prompt
    if (!prompt.trim()) throw new Error('Text generation prompt is required.')
    const documentText =
      node.data.includeDocumentContext === true && node.data.documentText?.trim() ? node.data.documentText : undefined
    const directAttachments = await this.resolveAttachments(node.data.attachments ?? [])
    const graphAttachments: WorkflowTextGenerationAttachment[] = []
    for (const reference of graph?.references ?? []) {
      if (!this.resolveGraphReference) throw new Error('Text graph material resolution is unavailable.')
      const attachment = await this.resolveGraphReference(input.workflowId, reference)
      if (attachment.kind !== reference.mediaKind || attachment.contentHash !== reference.contentHash) {
        throw Object.assign(new Error('Text material no longer matches the accepted original.'), {
          code: 'snapshot_mismatch',
        })
      }
      graphAttachments.push(
        attachment.kind === 'video' && node.data.videoContextProcessing
          ? Object.freeze({ ...attachment, processing: node.data.videoContextProcessing.mode === 'native' ? { ...node.data.videoContextProcessing, startSeconds: 0, endSeconds: attachment.durationSeconds } : node.data.videoContextProcessing })
          : attachment.kind === 'audio' && node.data.audioContextProcessing
            ? Object.freeze({ ...attachment, processing: node.data.audioContextProcessing }) : attachment,
      )
    }
    const attachments = Object.freeze([...directAttachments, ...graphAttachments])
    const modelConfigId = node.data.modelConfigId?.trim()
    const configuredModel = modelConfigId ? await this.resolveModelConfig?.(modelConfigId) : undefined
    const policy = configuredModel?.textInputPolicy
    if (attachments.length > textGenerationInputLimits.maxAttachments)
      throw new Error('Text context supports at most 16 original references.')
    if (
      attachments.some(
        (attachment) =>
          attachment.kind === 'video' && attachment.processing.mode === 'frame-analysis' &&
          (attachment.processing.endSeconds > attachment.durationSeconds ||
            attachment.processing.endSeconds - attachment.processing.startSeconds >
              textGenerationInputLimits.maxVideoSampleSeconds),
      )
    ) {
      throw Object.assign(
        new Error(
          '视频采样区间超出原件时长或处理上限，请调整区间。 / Video sampling exceeds the original duration or processing limit.',
        ),
        {
          code: 'text_context_limit_exceeded',
        },
      )
    }
    if (policy) {
      const images = attachments.filter((attachment) => attachment.kind === 'image')
      const videos = attachments.filter((attachment): attachment is Extract<WorkflowTextGenerationAttachment, { kind: 'video' }> => attachment.kind === 'video' && attachment.processing.mode === 'frame-analysis')
      const nativeInputs = attachments.filter((attachment): attachment is Extract<WorkflowTextGenerationAttachment, { kind: 'video' | 'audio' }> => (attachment.kind === 'video' || attachment.kind === 'audio') && attachment.processing.mode === 'native')
      if (nativeInputs.length > 4 || nativeInputs.reduce((n, a) => n + a.sizeBytes, 0) > 20 * 1024 * 1024 || nativeInputs.some(a => a.kind === 'video' ? !policy.video.nativeSupported || a.processing.startSeconds !== 0 || a.processing.endSeconds !== a.durationSeconds : policy.audio.mode !== 'native'))
        throw new Error('The selected model does not admit these complete native media originals.')
      if (
        images.some((attachment) => attachment.sizeBytes > policy.image.maxBytes) ||
        videos.length > policy.video.maxReferences ||
        videos.some(
          (attachment) =>
            attachment.sizeBytes > policy.video.maxBytes ||
            attachment.processing.maxFrames > policy.video.maxSampledFrames ||
            attachment.processing.endSeconds - attachment.processing.startSeconds >
              policy.video.maxSampledDurationSeconds ||
            attachment.processing.endSeconds > attachment.durationSeconds,
        )
      ) {
        throw Object.assign(
          new Error(
            '文本素材超出当前模型的大小、数量或视频采样范围限制。请调整素材或采样区间。 / Text materials exceed the selected model input limits.',
          ),
          {
            code: 'text_context_limit_exceeded',
          },
        )
      }
      const visualInputs = images.length + videos.reduce((count, video) => count + video.processing.maxFrames, 0) + attachments.reduce((count, attachment) => count + (attachment.kind === 'document' ? attachment.pageCount ?? 0 : 0), 0)
      if (visualInputs > policy.image.maxReferences) {
        throw Object.assign(
          new Error(
            '图片与视频抽帧合计超出当前模型的图片输入上限，请减少素材或帧数。 / Images and video frames exceed the selected model input limit.',
          ),
          {
            code: 'text_context_limit_exceeded',
          },
        )
      }
    }
    if (attachments.some((attachment) => attachment.kind === 'audio' && (attachment.processing.mode === 'native' ? policy?.audio.mode !== 'native' : !attachment.processing.transcriptionModelConfigId))) {
      throw Object.assign(
        new Error(
          '请选择支持当前原件的音频理解模型，或明确配置转写模型；素材已保留。转写只处理讲话内容，不能代替音乐、音色或环境声分析。 / Select a model supporting this audio original, or configure an explicit transcription model. The material is retained. Speech transcription cannot replace music, timbre or environmental sound analysis.',
        ),
        {
          code: 'text_audio_transcription_required',
        },
      )
    }
    if (attachments.some((attachment) => attachment.kind === 'image' || attachment.kind === 'document' && attachment.processing === 'pdf-pages' || attachment.kind === 'video' && attachment.processing.mode === 'frame-analysis')) {
      const capabilities = configuredModel
        ? { supportsImageInput: configuredModel.supportsImageInput }
        : await this.resolveModelCapabilities?.(node.data.providerId, node.data.model)
      if (capabilities?.supportsImageInput !== true) {
        throw new Error(
          '当前文本模型尚未配置图片理解能力，不能分析图片或视频抽帧。 / The selected text model does not support image input.',
        )
      }
    }
    const submittedDocumentText = node.data.documentText ?? ''
    const runtimeBinding =
      configuredModel?.runtimeBinding ??
      (this.resolveRuntimeBinding ? await this.resolveRuntimeBinding(node.data.providerId, node.data.model) : undefined)
    const providerId = runtimeBinding?.providerProfileId ?? node.data.providerId
    const model = runtimeBinding?.upstreamModel ?? node.data.model
    const parameters = resolveTextExecutionParameters(node.data, policy?.parameters)
    const transcriptionDependencies = await this.prepareTranscriptionDependencies(attachments, prompt)
    const command = {
      type: 'start_generation',
      commandId: input.commandId,
      workflowId: input.workflowId,
      nodeId: input.nodeId,
      mediaKind: 'text',
      inputSnapshot: Object.freeze({
        prompt,
        ...(transcriptionDependencies.length ? { transcriptionDependencies } : {}),
        ...(node.data.remoteConversationReceipt ? { remoteConversationReceipt:node.data.remoteConversationReceipt } : {}),
        ...(documentText === undefined ? {} : { documentText }),
        ...(attachments.length === 0 ? {} : { attachments }),
        ...(graph ? { references: graph.references } : {}),
        ...(this.commitGeneratedDocumentText
          ? {
              documentTextCommit: Object.freeze({
                expectedWorkflowRevision: input.expectedNodeRevision,
                expectedDocumentTextIdentity: createDocumentTextSnapshotIdentity(submittedDocumentText),
                ...(node.data.documentGuard ? { expectedInstanceId: node.data.documentGuard.instanceId, expectedBodyRevision: node.data.documentGuard.bodyRevision } : {}),
              }),
            }
          : {}),
      }),
      configurationSnapshot: Object.freeze({
        providerId,
        model,
        ...(runtimeBinding === undefined
          ? {}
          : {
              modelConfigId: runtimeBinding.modelConfigId,
              providerProfileId: runtimeBinding.providerProfileId,
              providerConnectionId: runtimeBinding.providerConnectionId,
              adapterId: runtimeBinding.adapterId,
              contractVersion: runtimeBinding.contractVersion,
              upstreamModel: runtimeBinding.upstreamModel,
              ...(runtimeBinding.executionScope ? { executionScope: runtimeBinding.executionScope } : {}),
            }),
        ...parameters,
      }),
      submittedBy: 'user',
      expectedNodeRevision: input.expectedNodeRevision,
      ...(graph
        ? {
            graphSnapshot: Object.freeze({
              ...graph,
              model: {
                providerId,
                modelId: model,
                ...(runtimeBinding ? { modelConfigId: runtimeBinding.modelConfigId } : {}),
              },
              // Freeze the effective execution contract, while leaving the
              // saved draft (including historical sampling choices) intact.
              configuration: (() => {
                const { temperature: _temperature, maxTokens: _maxTokens, ...configuration } = graph.configuration
                return { ...configuration, providerId, model, ...parameters }
              })(),
            }) as unknown as JsonObject,
          }
        : {}),
    } as const
    const run = graph ? await this.host.startCanvas(command) : await this.host.start(command)
    this.scheduleGeneratedDocumentTextCommit(run)
    return run
  }

  registerCanvasStart(start: (input: StartTextGenerationInput) => Promise<GenerationRun>): void {
    if (this.canvasStart) throw new Error('Text Canvas admission is already registered.')
    this.canvasStart = start
  }

  async retrySameSnapshot(sourceRunId: string, commandId: string): Promise<GenerationRun> {
    const command: RetryGenerationCommand = {
      type: 'retry_generation',
      commandId,
      sourceRunId,
      mode: 'same_snapshot',
    }
    const source = await this.requireTextRun(sourceRunId)
    if (source.error?.recoveryAvailable) throw new Error('This completed text attempt requires local output recovery. Use a new generation command only to request new model output.')
    const run = await this.host.retry(command)
    this.scheduleGeneratedDocumentTextCommit(run)
    return run
  }

  cancel(runId: string, commandId: string): Promise<GenerationRun> {
    const command = { type: 'cancel_generation' as const, commandId, runId, reason: 'user' as const }
    return this.requireTextRun(runId)
      .then(() => this.host.cancel(command))
      .catch(async (error: unknown) => {
        const candidate = error as { code?: unknown }
        if (candidate.code !== 'revision_conflict') throw error
        await this.waitForIdle()
        return this.host.cancel(command)
      })
  }

  async recoverLocalOutput(runId: string, commandId: string): Promise<GenerationRun> {
    const source = await this.requireTextRun(runId)
    if (!(await this.host.executionActionsFor(source)).canRecoverLocal) throw new Error('No complete local text output is available to recover.')
    if (source.status === 'succeeded') {
      this.documentTextCommitAttempts.delete(source.id)
      this.scheduleGeneratedDocumentTextCommit(source)
      await this.documentTextCommitments.get(source.id)
      const textAdoption = await this.host.textDocumentCommitJournal.readOutcome(source)
      return Object.freeze({ ...source, ...(textAdoption ? { textAdoption } : {}), execution: await this.host.executionActionsFor(source) })
    }
    const run = source.status === 'failed'
      ? await this.host.reconcileProviderResult({ type: 'reconcile_generation_result', sourceRunId: source.id, commandId })
      : await this.host.reconcileAcceptedRun(source.id)
    this.scheduleGeneratedDocumentTextCommit(run)
    return Object.freeze({ ...run, execution: await this.host.executionActionsFor(run) })
  }

  recoverOnStartup(): ReturnType<GenerationRuntimeHost['recoverOnStartup']> {
    return this.host.recoverOnStartup()
  }

  async getNodeView(workflowId: string, nodeId: string): Promise<TextGenerationNodeView> {
    return this.projectNodeView(workflowId, nodeId, () => this.getWorkflow(workflowId))
  }

  // The workflow can contain hundreds of nodes and local asset references.
  // Share one lazy, trusted snapshot only within this board projection.
  createNodeViewReader(workflowId: string) {
    let snapshot: Promise<WorkflowDocument> | undefined
    const load = () => snapshot ??= this.getWorkflow(workflowId)
    return (nodeId: string) => this.projectNodeView(workflowId, nodeId, load)
  }

  private async projectNodeView(
    workflowId: string,
    nodeId: string,
    loadWorkflow: () => Promise<WorkflowDocument>,
  ): Promise<TextGenerationNodeView> {
    const runs: GenerationRun[] = []
    let cursor: Readonly<{ submissionSequence: number; runId: string }> | undefined
    do {
      const page = await this.host.queries.listNodeRuns(workflowId, nodeId, cursor)
      runs.push(...page.items.filter((run) => run.mediaKind === 'text'))
      cursor = page.nextCursor
    } while (cursor)
    const selection = await this.host.queries.getSelection(workflowId, nodeId)
    const artifacts = (await Promise.all(runs.map((run) => this.host.queries.getArtifacts(run.id)))).flat()
    const selectedArtifact = selection?.artifactId
      ? artifacts.find((artifact) => artifact.id === selection.artifactId)
      : undefined
    const artifactText = selectedArtifact ? await this.readTextArtifact(selectedArtifact) : undefined
    const workflow =
      artifactText === undefined && !selection?.artifactId ? await loadWorkflow() : undefined
    if (workflow && workflow.id !== workflowId) throw new Error('Invalid workflow ownership')
    const legacyNode = workflow?.nodes.find((node) => node.id === nodeId)
    const documentText = legacyNode?.type === 'text_generation' ? legacyNode.data.documentText : undefined
    const legacyText =
      !selection &&
      legacyNode?.type === 'text_generation' &&
      typeof legacyNode.data.output === 'string' &&
      legacyNode.data.output
        ? legacyNode.data.output
        : undefined
    const activeText = artifactText ?? documentText ?? legacyText
    const partialOutputs = (await Promise.all(runs.map(async run => ({ runId: run.id, text: await this.host.readPartialTextOutput(run).catch(() => undefined) })))).flatMap(item => item.text ? [{ runId: item.runId, text: item.text }] : [])
    return Object.freeze({
      ...(partialOutputs.length ? { partialOutputs } : {}),
      runtimeV2Enabled: this.runtimeV2Enabled,
      runs: Object.freeze(await Promise.all([...runs].sort((left, right) => right.submissionSequence - left.submissionSequence)
        .map(async run => {
          const textAdoption = await this.readTextAdoptionForView(run)
          return Object.freeze({ ...run, ...(textAdoption ? { textAdoption } : {}), execution: await this.host.executionActionsFor(run) })
        }))),
      artifacts: Object.freeze(artifacts),
      ...(selection ? { selection } : {}),
      ...(activeText === undefined ? {} : { activeText }),
      ...(artifactText === undefined && documentText === undefined && legacyText !== undefined
        ? { legacyProjection: true as const }
        : {}),
    })
  }

  readEvents(workflowId: string, afterSequence: number, limit = 100) {
    return this.host.queries.readEvents(workflowId, afterSequence, limit)
  }

  private async readTextAdoptionForView(run: GenerationRun): Promise<GenerationTextAdoptionOutcome | undefined> {
    try { return await this.host.textDocumentCommitJournal.readOutcome(run) }
    catch {
      this.onDocumentTextCommitError(new Error('A local text adoption receipt could not be read.'), run.id)
      return await this.host.textDocumentCommitJournal.hasPending(run).catch(() => false) ? 'storage_pending' : undefined
    }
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
    const run = await this.requireTextRun(input.runId)
    // Validate/read the chosen artifact before taking the short selection lock.
    if (this.commitGeneratedDocumentText) {
      const artifact = (await this.host.queries.getArtifacts(run.id)).find(candidate => candidate.id === input.artifactId && candidate.workflowId === input.workflowId && candidate.nodeId === input.nodeId && candidate.mediaKind === 'text' && candidate.availability === 'available')
      if (!artifact || await this.readTextArtifact(artifact) === undefined) throw new Error('The chosen text history artifact is unavailable.')
    }
    const selection = await this.host.pinArtifact({
        type: 'pin_generation_artifact',
        commandId: input.commandId,
        workflowId: input.workflowId,
        nodeId: input.nodeId,
        runId: input.runId,
        artifactId: input.artifactId,
        expectedSelectionRevision: input.expectedSelectionRevision,
      }, this.commitGeneratedDocumentText ? async selected => {
        const workflow = await this.getWorkflow(input.workflowId, input.nodeId)
        const node = workflow.nodes.find(candidate => candidate.id === input.nodeId)
        if (node?.type !== 'text_generation') throw new Error('The text history target is unavailable.')
        await this.host.textDocumentCommitJournal.prepareExplicitSelection(run, selected, {
          expectedWorkflowRevision: workflow.revision, expectedDocumentTextIdentity: createDocumentTextSnapshotIdentity(node.data.documentText ?? ''),
          ...(node.data.documentGuard ? { expectedInstanceId: node.data.documentGuard.instanceId, expectedBodyRevision: node.data.documentGuard.bodyRevision } : {}),
        })
      } : undefined)
    if (this.commitGeneratedDocumentText) {
      const alreadyCommitting = this.documentTextCommitments.has(run.id)
      this.scheduleGeneratedDocumentTextCommit(run, true)
      if (!alreadyCommitting) await this.documentTextCommitments.get(run.id)
    }
    return selection
  }

  async resumeAutoSelection(
    input: Readonly<{
      commandId: string
      workflowId: string
      nodeId: string
      expectedSelectionRevision: number
    }>,
  ): Promise<GenerationSelection> {
    return this.requireTextNode(input.workflowId, input.nodeId).then(() =>
      this.host.resumeAutoSelection({
        type: 'resume_auto_generation_selection',
        commandId: input.commandId,
        workflowId: input.workflowId,
        nodeId: input.nodeId,
        expectedSelectionRevision: input.expectedSelectionRevision,
      }),
    )
  }

  async waitForIdle(): Promise<void> {
    await this.host.waitForIdle()
    while (this.documentTextCommitments.size > 0) await Promise.all([...this.documentTextCommitments.values()])
  }

  async waitForRun(runId: string): Promise<void> {
    await this.requireTextRun(runId)
    await this.host.waitForRun(runId)
    await this.documentTextCommitments.get(runId)
  }

  effectiveConfiguration(run: GenerationRun): JsonObject {
    return run.configurationSnapshot
  }

  /** Main-only bounded compiler for owners without a Canvas document. Never submits. */
  async prepareStandalone(input: Readonly<{ modelConfigId: string; prompt: string; documentText?: string; attachments?: readonly WorkflowTextGenerationAttachment[]; maxTokens?: number; temperature?: number }>): Promise<Readonly<{ inputSnapshot: JsonObject; configurationSnapshot: JsonObject }>> {
    if (!this.runtimeV2Enabled || !this.resolveModelConfig) throw new Error('Text runtime binding is unavailable.')
    if (!input.prompt.trim() || input.prompt.length > 100_000 || (input.documentText?.length ?? 0) > 1_000_000) throw new Error('Text generation input exceeds its bounds.')
    const configuredModel = await this.resolveModelConfig(input.modelConfigId)
    const policy = configuredModel.textInputPolicy
    const attachments = await this.resolveAttachments(input.attachments ?? [])
    if (attachments.length > textGenerationInputLimits.maxAttachments)
      throw new Error('Text context supports at most 16 original references.')
    if (
      attachments.some(
        (attachment) =>
          attachment.kind === 'video' && attachment.processing.mode === 'frame-analysis' &&
          (attachment.processing.endSeconds > attachment.durationSeconds ||
            attachment.processing.endSeconds - attachment.processing.startSeconds >
              textGenerationInputLimits.maxVideoSampleSeconds),
      )
    ) {
      throw Object.assign(
        new Error(
          '视频采样区间超出原件时长或处理上限，请调整区间。 / Video sampling exceeds the original duration or processing limit.',
        ),
        {
          code: 'text_context_limit_exceeded',
        },
      )
    }
    if (policy) {
      const images = attachments.filter((attachment) => attachment.kind === 'image')
      const videos = attachments.filter((attachment): attachment is Extract<WorkflowTextGenerationAttachment, { kind: 'video' }> => attachment.kind === 'video' && attachment.processing.mode === 'frame-analysis')
      const nativeInputs = attachments.filter((attachment): attachment is Extract<WorkflowTextGenerationAttachment, { kind: 'video' | 'audio' }> => (attachment.kind === 'video' || attachment.kind === 'audio') && attachment.processing.mode === 'native')
      if (nativeInputs.length > 4 || nativeInputs.reduce((n, a) => n + a.sizeBytes, 0) > 20 * 1024 * 1024 || nativeInputs.some(a => a.kind === 'video' ? !policy.video.nativeSupported || a.processing.startSeconds !== 0 || a.processing.endSeconds !== a.durationSeconds : policy.audio.mode !== 'native'))
        throw new Error('The selected model does not admit these complete native media originals.')
      if (
        images.some((attachment) => attachment.sizeBytes > policy.image.maxBytes) ||
        videos.length > policy.video.maxReferences ||
        videos.some(
          (attachment) =>
            attachment.sizeBytes > policy.video.maxBytes ||
            attachment.processing.maxFrames > policy.video.maxSampledFrames ||
            attachment.processing.endSeconds - attachment.processing.startSeconds >
              policy.video.maxSampledDurationSeconds ||
            attachment.processing.endSeconds > attachment.durationSeconds,
        )
      ) {
        throw Object.assign(
          new Error(
            '文本素材超出当前模型的大小、数量或视频采样范围限制。请调整素材或采样区间。 / Text materials exceed the selected model input limits.',
          ),
          {
            code: 'text_context_limit_exceeded',
          },
        )
      }
      const visualInputs = images.length + videos.reduce((count, video) => count + video.processing.maxFrames, 0) + attachments.reduce((count, attachment) => count + (attachment.kind === 'document' ? attachment.pageCount ?? 0 : 0), 0)
      if (visualInputs > policy.image.maxReferences) {
        throw Object.assign(
          new Error(
            '图片与视频抽帧合计超出当前模型的图片输入上限，请减少素材或帧数。 / Images and video frames exceed the selected model input limit.',
          ),
          {
            code: 'text_context_limit_exceeded',
          },
        )
      }
    }
    if (attachments.some((attachment) => attachment.kind === 'audio' && (attachment.processing.mode === 'native' ? policy?.audio.mode !== 'native' : !attachment.processing.transcriptionModelConfigId))) {
      throw Object.assign(
        new Error(
          '请选择支持当前原件的音频理解模型，或明确配置转写模型；素材已保留。转写只处理讲话内容，不能代替音乐、音色或环境声分析。 / Select a model supporting this audio original, or configure an explicit transcription model. The material is retained. Speech transcription cannot replace music, timbre or environmental sound analysis.',
        ),
        {
          code: 'text_audio_transcription_required',
        },
      )
    }
    if (attachments.some((attachment) => attachment.kind === 'image' || attachment.kind === 'document' && attachment.processing === 'pdf-pages' || attachment.kind === 'video' && attachment.processing.mode === 'frame-analysis')) {
      const capabilities = { supportsImageInput: configuredModel.supportsImageInput }
      if (capabilities?.supportsImageInput !== true) {
        throw new Error(
          '当前文本模型尚未配置图片理解能力，不能分析图片或视频抽帧。 / The selected text model does not support image input.',
        )
      }
    }
    const binding = configuredModel.runtimeBinding
    if (binding.modelConfigId !== input.modelConfigId) throw new Error('Text runtime binding changed.')
    const parameters = resolveTextExecutionParameters(input, policy?.parameters)
    const transcriptionDependencies = await this.prepareTranscriptionDependencies(attachments, input.prompt)
    return {
      inputSnapshot: { prompt: input.prompt, ...(input.documentText ? { documentText: input.documentText } : {}), ...(attachments.length ? { attachments } : {}), ...(transcriptionDependencies.length ? { transcriptionDependencies } : {}) } as unknown as JsonObject,
      configurationSnapshot: { providerId: binding.providerProfileId, model: binding.upstreamModel, modelConfigId: binding.modelConfigId, providerProfileId: binding.providerProfileId, providerConnectionId: binding.providerConnectionId, adapterId: binding.adapterId, contractVersion: binding.contractVersion, upstreamModel: binding.upstreamModel, ...(binding.executionScope ? { executionScope: binding.executionScope } : {}), ...parameters },
    }
  }

  private async prepareTranscriptionDependencies(attachments: readonly WorkflowTextGenerationAttachment[], prompt: string): Promise<readonly JsonObject[]> {
    const dependencies: JsonObject[] = []
    for (const attachment of attachments) {
      if (attachment.kind !== 'audio' || attachment.processing.mode === 'native') continue
      const id = attachment.processing.transcriptionModelConfigId
      if (!id || !this.resolveModelConfig) throw Object.assign(new Error('请选择音频理解或转写模型 / Select an audio understanding or transcription model.'), { code: 'text_audio_transcription_required' })
      if (/音乐|配乐|音色|环境声|声音情绪|\b(?:music|timbre|soundscape|environmental sound|tone of voice)\b/iu.test(prompt)) throw Object.assign(new Error('转写后生成仅处理讲话内容；声音分析请选择原生音频理解 / Transcription handles speech only; select native audio understanding for sound analysis.'), { code: 'text_audio_understanding_required' })
      const service = await this.resolveModelConfig(id)
      if (service.textInputPolicy?.audio.mode !== 'native' || attachment.sizeBytes > (service.textInputPolicy.audio.maxBytes ?? 0)) throw Object.assign(new Error('所选转写模型不支持此音频原件 / The selected transcription model does not admit this original.'), { code: 'text_transcription_model_unavailable' })
      dependencies.push({ inputId: attachment.inputId, runtimeBinding: service.runtimeBinding as unknown as JsonObject, maxTokens: Math.min(4096, service.textInputPolicy.parameters?.maxOutputTokens ?? 4096) })
    }
    return dependencies
  }

  async importInput(input: ImportTextGenerationInputRequest): Promise<WorkflowTextGenerationAttachment> {
    if (!(input.bytes instanceof Uint8Array) || typeof input.name !== 'string') {
      throw new Error('Text generation input is invalid.')
    }
    if (input.kind === 'image') {
      if (!this.imageInputStore) throw new Error('Text image input storage is unavailable.')
      const descriptor = await this.imageInputStore.put(input.bytes, {
        ...(input.mimeType ? { expectedMimeType: input.mimeType } : {}),
      })
      return Object.freeze({ kind: 'image', ...descriptor, name: displayInputName(input.name) })
    }
    if (input.kind === 'markdown') {
      if (!this.markdownInputStore) throw new Error('Text Markdown input storage is unavailable.')
      return this.markdownInputStore.put(input.bytes, input.name)
    }
    if (input.kind === 'document') {
      if (!this.documentInputStore) throw new Error('Text document input storage is unavailable.')
      return this.documentInputStore.put(input.bytes, input.name)
    }
    if (input.kind === 'video' || input.kind === 'audio') {
      if (!this.mediaInputStore) throw new Error('Text media input storage is unavailable.')
      return this.mediaInputStore.put(input.kind, input.bytes, displayInputName(input.name), input.mimeType)
    }
    throw new Error('Text generation input is invalid.')
  }

  private scheduleGeneratedDocumentTextCommit(run: GenerationRun, queueAfterActive = false): void {
    if (!this.commitGeneratedDocumentText || !queueAfterActive && (this.documentTextCommitments.has(run.id) || this.documentTextCommitAttempts.has(run.id))) return
    if (!queueAfterActive && !documentTextCommitSnapshot(run.inputSnapshot)) return
    const previous = this.documentTextCommitments.get(run.id)
    const commit = () => { if (queueAfterActive) this.documentTextCommitAttempts.delete(run.id); return this.persistGeneratedDocumentText(run) }
    const commitment = (previous ? previous.then(commit) : commit()).catch(async (error: unknown) => {
      await this.host.textDocumentCommitJournal.recordOutcome(run, 'storage_pending').catch(() => undefined)
      this.onDocumentTextCommitError(error, run.id)
    })
    this.documentTextCommitments.set(run.id, commitment)
    void commitment.finally(() => {
      if (this.documentTextCommitments.get(run.id) === commitment) {
        this.documentTextCommitments.delete(run.id)
      }
    })
  }

  private async recoverPendingDocumentTextCommits(): Promise<void> {
    const journal = this.host.textDocumentCommitJournal
    const pending = await journal.listPending(error => this.onDocumentTextCommitError(error, 'pending-document-commits'))
      .catch(error => { this.onDocumentTextCommitError(error, 'pending-document-commits'); return [] })
    for (const intent of pending) {
      try {
        const run = await this.host.queries.getRun(intent.runId)
        if (!run || !journal.matchesRun(intent, run) || !intent.explicitSelection && !documentTextCommitSnapshot(run.inputSnapshot) ||
            isTerminalGenerationRun(run) && run.status !== 'succeeded') {
          await journal.complete(intent)
          continue
        }
        if (run.status !== 'succeeded') continue
        this.scheduleGeneratedDocumentTextCommit(run, Boolean(intent.explicitSelection))
        await this.documentTextCommitments.get(run.id)
      } catch (error) { this.onDocumentTextCommitError(error, intent.runId) }
    }
  }

  private async persistGeneratedDocumentText(run: GenerationRun): Promise<void> {
    const pending = await this.host.textDocumentCommitJournal.pendingFor(run)
    const explicit = pending?.explicitSelection
    const snapshot = explicit ?? documentTextCommitSnapshot(run.inputSnapshot)
    if (!snapshot || !this.commitGeneratedDocumentText) return
    await this.host.waitForRun(run.id)
    const completedRun = await this.requireTextRun(run.id)
    if (completedRun.status !== 'succeeded') return
    const selection = await this.host.queries.getSelection(run.workflowId, run.nodeId)
    if (selection?.runId !== run.id || !selection.artifactId || selection.policy !== (explicit ? 'pinned' : 'auto_latest_success') ||
        explicit && (selection.id !== explicit.selectionId || selection.revision !== explicit.selectionRevision || selection.artifactId !== explicit.artifactId)) {
      if (!await this.host.textDocumentCommitJournal.readOutcome(completedRun)) await this.host.textDocumentCommitJournal.recordOutcome(completedRun, 'superseded')
      if (pending) await this.host.textDocumentCommitJournal.complete(pending)
      else await this.host.textDocumentCommitJournal.completeRun(completedRun)
      return
    }
    const artifact = (await this.host.queries.getArtifacts(run.id)).find(candidate =>
      candidate.id === selection.artifactId && candidate.runId === run.id && candidate.workflowId === run.workflowId &&
      candidate.nodeId === run.nodeId && candidate.mediaKind === 'text' && candidate.availability === 'available')
    if (!artifact) throw new Error('The selected completed text artifact is unavailable for document saving.')
    const documentText = await this.readTextArtifact(artifact)
    if (documentText === undefined) throw new Error('The selected completed text content is unavailable for document saving.')
    this.documentTextCommitAttempts.add(run.id)
    if (this.documentTextCommitAttempts.size > 256) this.documentTextCommitAttempts.delete(this.documentTextCommitAttempts.values().next().value!)
    const adoptionStartedAt = Date.now()
    const outcome: GenerationTextAdoptionOutcome = await this.host.commitTextDocumentIfSelectionCurrent(completedRun, selection, () => this.commitGeneratedDocumentText!({
      workflowId: run.workflowId,
      nodeId: run.nodeId,
      expectedWorkflowRevision: snapshot.expectedWorkflowRevision,
      expectedDocumentTextIdentity: snapshot.expectedDocumentTextIdentity,
      ...(snapshot.expectedInstanceId ? { expectedInstanceId: snapshot.expectedInstanceId, expectedBodyRevision: snapshot.expectedBodyRevision, runId: run.id, artifactId: artifact.id } : {}),
      documentText,
    }), Boolean(explicit))
    publishTextStageTiming(run.id,'target_adoption',Math.max(0,Date.now()-adoptionStartedAt))
    await this.host.textDocumentCommitJournal.recordOutcome(completedRun, outcome)
    if (outcome === 'storage_pending') return
    // Only an explicit terminal outcome releases the local obligation.
    if (explicit && pending) await this.host.textDocumentCommitJournal.complete(pending)
    else await this.host.textDocumentCommitJournal.completeRun(completedRun)
  }

  private async readTextArtifact(artifact: GenerationArtifact): Promise<string | undefined> {
    if (artifact.mediaKind !== 'text') return undefined
    if (artifact.locator.kind === 'inline_text') return artifact.locator.text
    const controlled = await this.host.resolveTextArtifact(artifact)
    if (controlled !== undefined) return controlled
    const blobId = artifact.metadata.blobId
    return typeof blobId === 'string' && this.contentStore?.getText ? this.contentStore.getText(blobId) : undefined
  }

  private async requireTextRun(runId: string): Promise<GenerationRun> {
    const run = await this.host.queries.requireRun(runId)
    if (run.mediaKind !== 'text') throw new Error(`Generation run ${runId} is not owned by the text runtime.`)
    return run
  }

  private async resolveAttachments(
    attachments: readonly WorkflowTextGenerationAttachment[],
  ): Promise<readonly WorkflowTextGenerationAttachment[]> {
    const verified: WorkflowTextGenerationAttachment[] = []
    for (const attachment of attachments) {
      if (attachment.kind === 'image') {
        if (!this.imageInputStore) throw new Error('Text image input storage is unavailable.')
        const { kind: _kind, name: _name, ...descriptor } = attachment
        await this.imageInputStore.read(descriptor)
        verified.push(attachment)
        continue
      }
      if (attachment.kind === 'document') {
        if (!this.documentInputStore) throw new Error('Text document input storage is unavailable.')
        await this.documentInputStore.verify(attachment)
      } else if (attachment.kind === 'markdown') {
        if (!this.markdownInputStore) throw new Error('Text Markdown input storage is unavailable.')
        await this.markdownInputStore.read(attachment)
      } else {
        if (!this.mediaInputStore) throw new Error('Text media input storage is unavailable.')
        await this.mediaInputStore.read(attachment)
      }
      verified.push(attachment)
    }
    return Object.freeze(verified)
  }

  private async requireTextNode(workflowId: string, nodeId: string): Promise<void> {
    const workflow = await this.getWorkflow(workflowId)
    const node = workflow.nodes.find((candidate) => candidate.id === nodeId)
    if (node?.type !== 'text_generation') throw new Error(`Text generation node not found: ${nodeId}`)
  }
}
