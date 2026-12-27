import { createHash } from 'node:crypto'
import type { GenerationRun } from '@hoodmagic/generation-core'
import {
  type CanvasCatalogModelCapability,
  findStoryboardInputEdge,
  parseVideoOperationParameters,
  resolveStoryboardContextPrompt,
  type GenerationInputSnapshot,
  sanitizeGenerationInputSnapshot,
  sanitizeWorkflowNodeValue,
  validateWorkflowConnection,
  type WorkflowDocument,
  type WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'
import { storyboardMentionBindingId } from '../../../../shared/workbench/storyboardMentions'
import { storyboardIdentity } from '../../../../shared/workbench/storyboardValidation'
import { canonicalWorkbenchJson } from '../../../workbench/SqliteWorkbenchRecords'
import type { StoryboardRuntime } from '../../../workbench/storyboard/StoryboardRuntime'
import type { StoryboardCompiledShot } from '../../../workbench/storyboard/StoryboardShotCompiler'
import type { StoryboardNodeOverrides } from '../../../workbench/storyboard/StoryboardShotCompiler'
import type { StoryboardShotSnapshotRecord } from '../../../workbench/storyboard/StoryboardStoreContracts'
import type { WorkbenchStorePort } from '../../../workbench/WorkbenchStoreContracts'
import { createMainAuthoredVideoGenerationCommand } from '../video/VideoGenerationInputCompiler'
import type { ResolveStoryboardAdditionalReferences, StoryboardAdditionalReferences } from './CanvasStoryboardAdditionalReferences'
import type { FrozenCanvasStoryboardReference } from '../../../workbench/storyboard/StoryboardCanvasReferenceOriginals'

export type CanvasStoryboardWorkspace = Readonly<{ workspaceItemId: string; workflowId: string; workflowOwnerId: string }>
export type CanvasStoryboardDependencies = Readonly<{
  /** Initialized before host recovery; reused by later IPC registration. */
  inputService?: CanvasStoryboardInputService
  runtime: StoryboardRuntime
  store: WorkbenchStorePort
  resolveCanvasWorkspace(workspaceItemId: string): Promise<CanvasStoryboardWorkspace>
}>
export type CanvasStoryboardPreparation = Readonly<{
  node: WorkflowVideoGenerationNode
  capability: CanvasCatalogModelCapability
  snapshot: GenerationInputSnapshot
  preview: StoryboardCompiledShot['preview']
  accept(): Promise<void>
}>
const failure = (code: string, message: string): never => {
  throw Object.assign(new Error(message), { code })
}
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
type StoredShot = {
  foreignHistory?: boolean
  canvasOwner: { workflowId: string; nodeId: string; modelConfigId: string }
  compiled: StoryboardCompiledShot
  graph: GenerationInputSnapshot
  canvasReferences?: readonly FrozenCanvasStoryboardReference[]
}

/** Resolves the existing graph's shot edge directly. No hidden workflow or fake asset identities. */
export class CanvasStoryboardInputService {
  private additionalReferences?: ResolveStoryboardAdditionalReferences
  registerAdditionalReferences(resolve: ResolveStoryboardAdditionalReferences): void { this.additionalReferences = resolve }
  constructor(
    readonly d: CanvasStoryboardDependencies,
    private readonly capabilityFor: (
      node: WorkflowVideoGenerationNode,
    ) => Promise<CanvasCatalogModelCapability | undefined>,
  ) {}
  /** One resolver feeds both the read-only preview and the accepted submission. */
  async compileLive(node: WorkflowVideoGenerationNode, bookId: string, rowId: string, validation: StoryboardAdditionalReferences['validation'] = [], prompts: NonNullable<StoryboardAdditionalReferences['prompts']> = []): Promise<StoryboardCompiledShot> {
    const existing = node.data.storyboardInput?.overrides ?? {}
    const configuration = { ...existing.configuration, modelConfigId: node.data.modelConfigId || null, mode: 'reference' }
    const contextPrompt = prompts.map(prompt => prompt.text.trim()).filter(Boolean).join('\n\n')
    const effectiveContext = resolveStoryboardContextPrompt(existing.prompt, contextPrompt)
    const prompt = contextPrompt ? { mode: existing.prompt?.mode ?? 'append', text: [existing.prompt?.text, effectiveContext].filter(Boolean).join('\n\n') } as const : existing.prompt
    const overrides: StoryboardNodeOverrides = { ...existing, configuration,
      ...(prompt ? { prompt } : {}),
      ...(existing.disabledParameters ? { disabledParameters: existing.disabledParameters.filter(key => key !== 'mode' && key !== 'modelConfigId') } : {}) }
    const document = await this.d.runtime.documents.get(bookId)
    const defaults = document.book.defaults.configuration
    const compiled = await this.d.runtime.compiler.compileStoryboardCanvasInput(document, rowId, overrides, {
      aspectRatio: defaults.aspectRatio ?? '16:9', resolution: defaults.resolution ?? '720p',
      durationSeconds: defaults.durationSeconds ?? 5, generateAudio: defaults.generateAudio ?? false,
    }, validation)
    return contextPrompt ? { ...compiled, preview: { ...compiled.preview, contextPrompt } } : compiled
  }
  async compileWorkflowShot(workflow: WorkflowDocument,node: WorkflowVideoGenerationNode,bookId: string,rowId: string) {
    const hasAdditional = workflow.edges.some(edge=>edge.targetNodeId===node.id && edge.targetHandle!=='shotInput') || Boolean(node.data.operationReferenceAssets?.length)
    let additional: StoryboardAdditionalReferences = { references: [], validation: [] }
    if (hasAdditional) {
      if (!this.additionalReferences) failure('storyboard_input_conflict','Ordinary Canvas reference resolution is unavailable.')
      const capability = await this.capabilityFor(node)
      additional = await this.additionalReferences!(workflow,node,capability)
    }
    return { compiled: await this.compileLive(node,bookId,rowId,additional.validation,additional.prompts), additional }
  }
  async verifySnapshotOriginals(snapshotId: string): Promise<boolean> {
    const record = await this.d.store.workbench({ type: 'getStoryboardShotSnapshot', input: { snapshotId } })
    const stored = record?.snapshot as StoredShot | undefined
    if (!record || !stored?.compiled || !stored.graph) return false
    try {
      const originals = [...stored.compiled.references,...stored.canvasReferences ?? []]
      for (const reference of originals) {
        const original = reference.original,
          current = await this.d.runtime.media.original(original.contentId)
        if (
          !current ||
          !record.contentIds.includes(original.contentId) ||
          current.contentId !== original.contentId ||
          current.sha256 !== original.sha256 ||
          current.mediaKind !== original.mediaKind ||
          current.sizeBytes !== original.sizeBytes ||
          current.mimeType !== original.mimeType
        )
          return false
      }
      return stored.graph.references.filter(ref=>ref.source.kind==='workbench_content').every(
        (ref) =>
          ref.source.kind === 'workbench_content' &&
          originals.some(
            (reference) =>
              reference.original.contentId === (ref.source as { contentId: string }).contentId &&
              reference.original.sha256 === ref.contentHash,
          ),
      )
    } catch {
      return false
    }
  }
  async prepare(
    workflow: WorkflowDocument,
    node: WorkflowVideoGenerationNode,
  ): Promise<CanvasStoryboardPreparation | undefined> {
    // Only repository-observed persisted graphs rebuild dependencies; this method
    // also prepares hypothetical retained recipes and must not rewrite that index.
    const projectionEpoch = this.d.runtime.dependencies?.capture(workflow.id, node.id)
    const edge = findStoryboardInputEdge(workflow, node.id)
    if (!edge && !node.data.storyboardInput?.retainedSnapshotId) {
      if (node.data.storyboardInput)
        failure(
          'storyboard_source_missing',
          'Restore the storyboard connection or explicitly restore the local draft before generating.',
        )
      return undefined
    }
    if (node.data.storyboardInput?.retainedSnapshotId) {
      if (edge || workflow.edges.some((item) => item.targetNodeId === node.id))
        failure('storyboard_input_conflict', 'The retained shot recipe cannot be mixed with live inputs.')
      const record = await this.d.store.workbench({
        type: 'getStoryboardShotSnapshot',
        input: { snapshotId: node.data.storyboardInput.retainedSnapshotId },
      })
      const stored = record?.snapshot as StoredShot | undefined
      if (!record || !stored || stored.canvasOwner.workflowId !== workflow.id || stored.canvasOwner.nodeId !== node.id)
        failure('snapshot_mismatch', 'The retained storyboard recipe belongs to another Canvas node.')
      if (stored!.foreignHistory) {
        const overrides = node.data.storyboardInput?.overrides
        const modelConfigId = overrides?.configuration?.modelConfigId
        if (typeof modelConfigId !== 'string' || !modelConfigId.trim())
          failure('imported_model_rebind_required', 'Select a current local model explicitly to revalidate this imported frozen recipe.')
        if (overrides?.prompt || overrides?.disabledParameters?.length ||
            Object.keys(overrides?.configuration ?? {}).some(key => key !== 'modelConfigId'))
          failure('snapshot_mismatch', 'Only the local model may change while rebinding an imported frozen recipe.')
        if (!await this.verifySnapshotOriginals(record!.snapshotId))
          failure('storyboard_original_unavailable', 'An original required by the imported recipe is unavailable or changed.')
        const extra = stored!.canvasReferences ?? []
        const compiled = await this.d.runtime.compiler.rebindFrozen(stored!.compiled, modelConfigId as string, extra)
        if (compiled.preview.bookId !== record!.bookId || compiled.preview.rowId !== record!.rowId ||
            canonicalWorkbenchJson(compiled.acceptedRevisions) !== canonicalWorkbenchJson(record!.acceptedRevisions) ||
            compiled.references.some(ref => !record!.contentIds.includes(ref.original.contentId)))
          failure('snapshot_mismatch', 'The imported recipe does not match its retained source record.')
        return this.freeze(workflow, node, compiled, storyboardIdentity(stored!.graph.prompt.sourceNodeId),
          record!.bookId, record!.rowId, record!.snapshotId, extra)
      }
      const snapshot = sanitizeGenerationInputSnapshot({ ...stored!.graph, workflowRevision: workflow.revision })
      if (!snapshot) failure('snapshot_mismatch', 'The retained storyboard recipe is invalid.')
      const effective = this.effectiveNode(node, stored!.compiled)
      const capability = await this.capabilityFor(effective)
      if (
        !capability ||
        capability.outputMediaKind !== 'video' ||
        capability.modelConfigId !== stored!.canvasOwner.modelConfigId ||
        capability.providerId !== snapshot!.model.providerId ||
        capability.modelId !== snapshot!.model.modelId
      )
        failure('model_unconfigured', 'The retained storyboard model is unavailable or changed.')
      const normalized = createMainAuthoredVideoGenerationCommand(
        {
          commandId: 'retained-preflight',
          workflowId: workflow.id,
          nodeId: node.id,
          expectedNodeRevision: workflow.revision,
        },
        snapshot!,
        capability!,
      )
      if (
        !normalized ||
        canonicalWorkbenchJson(sanitizeGenerationInputSnapshot(normalized.snapshot)) !==
          canonicalWorkbenchJson(snapshot)
      )
        failure(
          'snapshot_mismatch',
          'The model capability changed. The retained immutable recipe cannot be silently rewritten.',
        )
      return {
        node: effective,
        capability: capability!,
        snapshot: snapshot!,
        preview: stored!.compiled.preview,
        accept: async () => {},
      }
    }
    if (!edge || edge.binding?.mode !== 'storyboard_row' || !validateWorkflowConnection(workflow, edge).ok)
      failure('storyboard_input_conflict', 'The storyboard connection conflicts with the target inputs.')
    const binding = edge!.binding as Extract<
      NonNullable<import('@hoodmagic/video-core').WorkflowEdge['binding']>,
      { mode: 'storyboard_row' }
    >
    const {compiled,additional} = await this.compileWorkflowShot(workflow,node,binding.bookId,binding.rowId)
    this.d.runtime.dependencies?.project(workflow.id, node.id, projectionEpoch, compiled.preview)
    if (additional.references.length && !additional.freeze) failure('storyboard_original_unavailable','Canvas original freezing is unavailable.')
    const extras = additional.freeze ? await additional.freeze() : []
    const verifiedCompiled = extras.length ? await this.compileLive(node,binding.bookId,binding.rowId,extras,additional.prompts) : compiled
    return this.freeze(workflow, node, verifiedCompiled, edge!.sourceNodeId, binding.bookId, binding.rowId, undefined, extras)
  }
  private async freeze(
    workflow: WorkflowDocument,
    node: WorkflowVideoGenerationNode,
    compiled: StoryboardCompiledShot,
    sourceNodeId: string,
    bookId: string,
    rowId: string,
    sourceSnapshotId?: string,
    additionalReferences: readonly FrozenCanvasStoryboardReference[] = [],
  ): Promise<CanvasStoryboardPreparation> {
    if (compiled.preview.state !== 'ready')
      failure(
        compiled.preview.diagnostics.find((item) => item.severity === 'error')?.code ?? 'invalid_graph',
        compiled.preview.diagnostics.filter((item) => item.severity === 'error').map(item => item.message).join('\n') ||
          'The storyboard row is not ready.',
      )
    const effective = this.effectiveNode(node, compiled)
    const capability = await this.capabilityFor(effective)
    if (
      !capability ||
      capability.outputMediaKind !== 'video' ||
      !capability.modelConfigId ||
      capability.modelConfigId !== effective.data.modelConfigId
    )
      failure('model_unconfigured', 'The storyboard video model is unavailable.')
    const snapshotId =
      'shot-' +
      digest({
        workflowId: workflow.id,
        nodeId: node.id,
        graphRevision: workflow.revision,
        contextToken: compiled.preview.contextToken,
        ...(additionalReferences.length ? { additionalReferences } : {}),
        ...(sourceSnapshotId ? { sourceSnapshotId } : {}),
      })
    const sourceRefs = compiled.references.map((ref, order) => ({
      sourceNodeId,
      ...(compiled.mentions?.length ? { bindingId: storyboardMentionBindingId(ref.slotId), bindingMode: 'direct' as const } : {}),
      sourcePortId: ref.original.mediaKind,
      targetPortId: ({ image: 'referenceImages', video: 'referenceVideos', audio: 'referenceAudios' } as const)[
        ref.original.mediaKind
      ],
      source: {
        kind: 'workbench_content' as const,
        contentId: ref.original.contentId,
        snapshotId,
        bookId,
        rowId,
        ownerNodeId: node.id,
      },
      origin: 'storyboard' as const,
      mediaKind: ref.original.mediaKind,
      contentIdentity: 'sha256:' + ref.original.sha256,
      contentHash: ref.original.sha256,
      role: ['subject', 'scene', 'style'].includes(ref.role) ? 'reference_image' : ref.role,
      order,
    }))
    const refs = [...sourceRefs,...additionalReferences.map((ref,index)=>({sourceNodeId:node.id,sourcePortId:ref.original.mediaKind,targetPortId:({image:'referenceImages',video:'referenceVideos',audio:'referenceAudios'} as const)[ref.original.mediaKind],source:{kind:'workbench_content' as const,contentId:ref.original.contentId,snapshotId,bookId,rowId,ownerNodeId:node.id},origin:'storyboard' as const,mediaKind:ref.original.mediaKind,contentIdentity:'sha256:'+ref.original.sha256,contentHash:ref.original.sha256,role:ref.role,order:sourceRefs.length+index}))]
    const graph: GenerationInputSnapshot = {
      workflowId: workflow.id,
      workflowRevision: workflow.revision,
      targetNodeId: node.id,
      outputMediaKind: 'video',
      storyboard: { snapshotId, bookId, rowId, semanticHash: compiled.preview.semanticHash },
      model: {
        providerId: capability!.providerId,
        modelId: capability!.modelId,
        ...(capability!.modelConfigId ? { modelConfigId: capability!.modelConfigId } : {}),
      },
      prompt: {
        sourceNodeId,
        contentIdentity: 'storyboard:' + compiled.preview.semanticHash,
        text: compiled.preview.prompt,
        ...(compiled.mentions?.length ? { mentions: compiled.mentions.map(mention => ({ ...mention, sourceNodeId })), dialect: compiled.mentionDialect! } : {}),
      },
      references: refs,
      invocationInputs: [],
      configuration: {
        ...parseVideoOperationParameters(effective.data as unknown as Record<string, unknown>),
        resolution: effective.data.resolution,
        ratio: effective.data.ratio,
        duration: effective.data.duration,
        generateAudio: effective.data.generateAudio,
        enableWebSearch: effective.data.enableWebSearch,
        watermark: effective.data.watermark,
        returnLastFrame: effective.data.returnLastFrame,
        generationMode: effective.data.generationMode,
        ...(effective.data.seed !== undefined ? { seed: effective.data.seed } : {}),
      },
    }
    const normalized = createMainAuthoredVideoGenerationCommand(
      {
        commandId: 'storyboard-preflight',
        workflowId: workflow.id,
        nodeId: node.id,
        expectedNodeRevision: workflow.revision,
      },
      graph,
      capability!,
    )
    const snapshot = normalized && sanitizeGenerationInputSnapshot(normalized.snapshot)
    if (!snapshot) failure('snapshot_mismatch', 'The storyboard input does not match the video capability contract.')
    const record: StoryboardShotSnapshotRecord = {
      snapshotId,
      bookId,
      rowId,
      acceptedRevisions: compiled.acceptedRevisions,
      compilerVersion: compiled.compilerVersion,
      semanticHash: compiled.preview.semanticHash,
      contentIds: [...new Set(refs.map((ref) => ref.source.contentId))],
      snapshot: {
        ...(sourceSnapshotId ? { historySource: { snapshotId: sourceSnapshotId } } : {}),
        canvasOwner: { workflowId: workflow.id, nodeId: node.id, modelConfigId: capability!.modelConfigId },
        compiled,
        ...(additionalReferences.length ? { canvasReferences: additionalReferences } : {}),
        graph: snapshot,
      },
    }
    return {
      node: effective,
      capability: capability!,
      snapshot: snapshot!,
      preview: compiled.preview,
      accept: async () => {
        if (sourceSnapshotId && !await this.verifySnapshotOriginals(sourceSnapshotId))
          failure('storyboard_original_unavailable', 'An original changed before accepting the rebound frozen recipe.')
        await this.d.store.workbench({ type: 'putStoryboardShotSnapshot', input: { ...record, ...(sourceSnapshotId ? { sourceSnapshotId } : {}) } })
      },
    }
  }
  private effectiveNode(
    node: WorkflowVideoGenerationNode,
    compiled: StoryboardCompiledShot,
  ): WorkflowVideoGenerationNode {
    const c = compiled.preview.configuration
    const { seed: _localSeed, ...targetDraft } = node.data
    if (c.mode === 'edit' || c.mode === 'extend')
      failure(
        'storyboard_mode_unsupported',
        'Storyboard shot inputs support ordinary video generation, not video edit or extend. Choose another effective mode.',
      )
    const effective = {
      ...node,
      data: {
        ...targetDraft,
        label: node.data.label,
        ...(node.data.labelMode ? { labelMode: node.data.labelMode } : {}),
        prompt: compiled.preview.prompt,
        modelConfigId: c.modelConfigId,
        generationMode: c.mode ?? 'reference',
        resolution: c.resolution,
        ratio: c.aspectRatio,
        duration: c.durationSeconds,
        generateAudio: c.generateAudio ?? false,
        enableWebSearch: node.data.enableWebSearch,
        watermark: node.data.watermark,
        returnLastFrame: node.data.returnLastFrame,
        ...(c.seed !== undefined && c.seed !== null ? { seed: c.seed } : {}),
      },
    }
    const parsed = sanitizeWorkflowNodeValue(effective)
    if (!('node' in parsed) || parsed.node.type !== 'video_generation')
      return failure(
        'invalid_graph',
        'The shot requires valid explicit model, ratio, resolution and duration settings.',
      )
    return parsed.node
  }
  readonly validateRun = async (run: GenerationRun, snapshot: GenerationInputSnapshot): Promise<boolean> => {
    if (!snapshot.storyboard || run.mediaKind !== 'video' || run.owner?.kind !== 'canvas') return false
    const record = await this.d.store.workbench({
      type: 'getStoryboardShotSnapshot',
      input: { snapshotId: snapshot.storyboard.snapshotId },
    })
    const stored = record?.snapshot as StoredShot | undefined
    if (
      !record ||
      !stored?.graph ||
      stored.canvasOwner.workflowId !== run.workflowId ||
      stored.canvasOwner.nodeId !== run.nodeId ||
      stored.canvasOwner.modelConfigId !== snapshot.model.modelConfigId ||
      record.bookId !== snapshot.storyboard.bookId ||
      record.rowId !== snapshot.storyboard.rowId ||
      record.semanticHash !== snapshot.storyboard.semanticHash
    )
      return false
    const { workflowRevision: _old, ...frozen } = stored.graph,
      { workflowRevision: _new, ...accepted } = snapshot
    return (
      // SQLite canonicalizes object keys; identity validation must compare values,
      // while retaining array order, every field and the explicit owner checks above.
      canonicalWorkbenchJson(frozen) === canonicalWorkbenchJson(accepted) &&
      snapshot.references.every(
        (ref) =>
          ref.source.kind === 'workbench_content' &&
          ref.source.snapshotId === record.snapshotId &&
          ref.source.ownerNodeId === run.nodeId &&
          record.contentIds.includes(ref.source.contentId) &&
          [...stored.compiled.references,...stored.canvasReferences ?? []].some(
            (original) =>
              original.original.contentId === (ref.source as { contentId: string }).contentId &&
              original.original.sha256 === ref.contentHash,
          ),
      )
    )
  }
}
