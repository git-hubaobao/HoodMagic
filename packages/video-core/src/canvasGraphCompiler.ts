import {
  canvasGenerationConfiguration,
  compileCanvasReferences,
  validateCanvasInvocationInputs,
  validateCanvasRequiredReferences,
} from './canvasGraphCompilerInputs'
import type {
  CanvasGenerationArtifact,
  CanvasGenerationNode,
  CanvasGraphDiagnostic,
  CanvasGraphDiagnosticCode,
  CanvasMediaKind,
  CompileCanvasGraphInput,
  CompileCanvasGraphResult,
  GenerationInputReferenceSnapshot,
  GenerationInputSnapshot,
  GenerationPromptSnapshot,
} from './canvasGraphCompilerTypes'
import { materialMentionModeDiagnostics } from './canvasGraphMaterialMentionDiagnostics'
import { resolveCanvasInputBinding, resolveEditableCanvasPrompt } from './canvasInputBinding'
import { composeTextContextPrompt, createDocumentTextSnapshotIdentity } from './generationPromptTextContext'
import type { WorkflowEdge, WorkflowNode } from './shared/types/workflow'
import { getVideoOperationAvailability } from './videoModelRules'
import { validateWorkflowDocument } from './workflow'
import { workflowExecutionInputEdges } from './workflowFrameInputs'
import { resolveTextExecutionParameters } from './textGenerationParameters'
import {
  compileWorkflowMaterialMentions,
  WORKFLOW_MATERIAL_MENTION_PREFIX,
  WorkflowMaterialMentionError,
  type WorkflowMaterialMentionReference,
} from './workflowMention'
import { resolveWorkflowEdgeBinding } from './workflowSelection'

export type * from './canvasGraphCompilerTypes'
export { createDocumentTextSnapshotIdentity } from './generationPromptTextContext'

const GENERATION_MEDIA_BY_NODE = {
  text_generation: 'text',
  image_generation: 'image',
  audio_generation: 'audio',
  video_generation: 'video',
} as const

const isGenerationNode = (node: WorkflowNode | undefined): node is CanvasGenerationNode =>
  node !== undefined && node.type in GENERATION_MEDIA_BY_NODE

const diagnostic = (
  code: CanvasGraphDiagnosticCode,
  message: string,
  nodeId: string,
  portId: string,
  path: string,
  edgeId?: string,
): CanvasGraphDiagnostic => ({
  code,
  message,
  nodeId,
  portId,
  path,
  ...(edgeId ? { edgeId } : {}),
})

const graphDiagnostics = (
  workflow: CompileCanvasGraphInput['workflow'],
  targetNodeId: string,
): CanvasGraphDiagnostic[] => {
  // Only the requested node and its actual dependency closure affect execution.
  // Unrelated unsupported nodes remain valid archived content.
  const relevant = new Set([targetNodeId])
  for (let changed = true; changed; ) {
    changed = false
    for (const edge of workflow.edges)
      if (relevant.has(edge.targetNodeId) && !relevant.has(edge.sourceNodeId)) {
        relevant.add(edge.sourceNodeId)
        changed = true
      }
  }
  const validation = validateWorkflowDocument({
    ...workflow,
    groups: [],
    nodes: workflow.nodes.filter((node) => relevant.has(node.id)).map(({ groupId: _groupId, ...node }) => node),
    edges: workflow.edges.filter((edge) => relevant.has(edge.targetNodeId)),
  })
  const disconnected = (workflow.archivedEdges ?? [])
    .filter((edge) => relevant.has(edge.targetNodeId))
    .map((edge) =>
      diagnostic(
        'invalid_graph',
        'A retained connection has a missing endpoint. Restore it before generation.',
        edge.targetNodeId,
        edge.targetHandle,
        `archivedEdges.${edge.id}`,
        edge.id,
      ),
    )
  if (validation.ok) return disconnected
  return [
    ...disconnected,
    ...validation.issues.map((issue) => {
      const edge = issue.edgeId ? workflow.edges.find((candidate) => candidate.id === issue.edgeId) : undefined
      const nodeId = issue.nodeId ?? edge?.targetNodeId ?? targetNodeId
      const portId = edge?.targetHandle ?? 'graph'
      const code =
        issue.code === 'cycle'
          ? 'cycle'
          : issue.code === 'incompatible_handles'
            ? 'incompatible_media'
            : 'invalid_graph'
      return diagnostic(
        code,
        issue.message,
        nodeId,
        portId,
        issue.edgeId ? `edges.${issue.edgeId}` : `nodes.${nodeId}`,
        issue.edgeId,
      )
    }),
  ]
}

const cloneJsonObject = (value: Record<string, unknown>): Record<string, unknown> => {
  const clone = (current: unknown): unknown => {
    if (current === null || typeof current === 'string' || typeof current === 'boolean') return current
    if (typeof current === 'number') return Number.isFinite(current) ? current : null
    if (Array.isArray(current)) return current.map(clone)
    if (typeof current !== 'object') return undefined
    return Object.fromEntries(
      Object.entries(current as Record<string, unknown>)
        .filter(([, entry]) => entry !== undefined)
        .map(([key, entry]) => [key, clone(entry)]),
    )
  }
  return clone(value) as Record<string, unknown>
}

const deepFreeze = <T>(value: T): T => {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value
  for (const entry of Object.values(value)) deepFreeze(entry)
  return Object.freeze(value)
}

const inlinePrompt = (node: CanvasGenerationNode): string =>
  (node.type === 'text_generation' ? (node.data.generationPrompt ?? node.data.prompt) : node.data.prompt)?.trim() ?? ''

const withTextGenerationInstructions = (
  node: CanvasGenerationNode,
  upstream: GenerationPromptSnapshot,
): GenerationPromptSnapshot => {
  const instructions = node.type === 'text_generation' ? inlinePrompt(node) : ''
  if (!instructions) return upstream
  return composeTextContextPrompt(upstream, instructions)
}

const artifactPath = (edge: WorkflowEdge): string =>
  edge.binding?.mode === 'pinned' ? `edges.${edge.id}.binding.artifactId` : `edges.${edge.id}.binding`

type ArtifactResolution = Readonly<{ artifact: CanvasGenerationArtifact }> | Readonly<{ error: CanvasGraphDiagnostic }>

const resolveArtifact = (
  input: CompileCanvasGraphInput,
  edge: WorkflowEdge,
  expectedMedia: CanvasMediaKind,
): ArtifactResolution => {
  const inputBinding = resolveCanvasInputBinding(input.workflow, edge)
  if (!inputBinding.ok)
    return {
      error: diagnostic(
        'missing_artifact',
        inputBinding.message,
        edge.targetNodeId,
        edge.targetHandle,
        artifactPath(edge),
        edge.id,
      ),
    }
  const { binding, sourceNodeId } = inputBinding
  const activeSelection = input.selections[sourceNodeId]
  if (
    binding.mode === 'follow_active' &&
    (!activeSelection ||
      activeSelection.availability !== 'available' ||
      !activeSelection.runId ||
      !activeSelection.artifactId)
  ) {
    return {
      error: diagnostic(
        'upstream_selection_missing',
        'The upstream node has no available selected output.',
        edge.targetNodeId,
        edge.targetHandle,
        artifactPath(edge),
        edge.id,
      ),
    }
  }
  const candidate = resolveWorkflowEdgeBinding(binding, activeSelection, input.candidates[edge.sourceNodeId] ?? [])
  if (!candidate) {
    return {
      error: diagnostic(
        'stale_artifact',
        'The bound upstream output is stale or no longer selectable.',
        edge.targetNodeId,
        edge.targetHandle,
        artifactPath(edge),
        edge.id,
      ),
    }
  }
  const artifact = input.artifacts[candidate.artifactId]
  if (
    !artifact ||
    artifact.artifactId !== candidate.artifactId ||
    artifact.runId !== candidate.runId ||
    artifact.sourceNodeId !== sourceNodeId ||
    artifact.availability !== 'available' ||
    !artifact.contentIdentity.trim()
  ) {
    return {
      error: diagnostic(
        'missing_artifact',
        'The bound artifact is missing or no longer resolvable.',
        edge.targetNodeId,
        edge.targetHandle,
        artifactPath(edge),
        edge.id,
      ),
    }
  }
  const expectedContentIdentity = binding.mode === 'pinned' ? binding.contentIdentity : activeSelection?.contentIdentity
  if (expectedContentIdentity && artifact.contentIdentity !== expectedContentIdentity) {
    return {
      error: diagnostic(
        'stale_artifact',
        'The selected artifact content identity does not match the requested identity.',
        edge.targetNodeId,
        edge.targetHandle,
        binding.mode === 'pinned'
          ? `edges.${edge.id}.binding.contentIdentity`
          : `selections.${edge.sourceNodeId}.contentIdentity`,
        edge.id,
      ),
    }
  }
  if (artifact.mediaKind !== expectedMedia) {
    return {
      error: diagnostic(
        'incompatible_media',
        `Expected ${expectedMedia} input but the artifact is ${artifact.mediaKind}.`,
        edge.targetNodeId,
        edge.targetHandle,
        `artifacts.${artifact.artifactId}.mediaKind`,
        edge.id,
      ),
    }
  }
  return { artifact }
}

const resolvePrompt = (
  input: CompileCanvasGraphInput,
  node: CanvasGenerationNode,
  imagePromptOptional = false,
): GenerationPromptSnapshot | CanvasGraphDiagnostic => {
  const annotatedEdit =
    node.type === 'video_generation' &&
    node.data.generationMode === 'edit' &&
    Boolean(node.data.annotationDocument && node.data.primarySource)
  const lyricsOnly =
    node.type === 'audio_generation' &&
    node.data.audioIntent === 'music' &&
    node.data.audioContent?.musicInputMode === 'lyrics' &&
    node.data.audioContent.instrumental === false &&
    Boolean(node.data.audioContent.lyrics.trim())
  const edge = input.workflow.edges
    .filter((candidate) => candidate.targetNodeId === node.id && candidate.targetHandle === 'prompt')
    .sort((left, right) => left.order - right.order || left.id.localeCompare(right.id))[0]
  if (!edge) {
    const text = inlinePrompt(node)
    return text ||
      imagePromptOptional ||
      lyricsOnly ||
      (node.type === 'video_generation' &&
        node.data.generationMode !== undefined &&
        node.data.generationMode !== 'text_only')
      ? { sourceNodeId: node.id, contentIdentity: `inline:${input.workflow.revision}:${node.id}`, text }
      : diagnostic(
          'missing_input',
          'A non-empty prompt is required.',
          node.id,
          'prompt',
          `nodes.${node.id}.inputs.prompt`,
        )
  }
  const source = input.workflow.nodes.find((candidate) => candidate.id === edge.sourceNodeId)
  if (source?.type === 'prompt') {
    const text = source.data.text.trim()
    return text || imagePromptOptional || lyricsOnly || annotatedEdit
      ? withTextGenerationInstructions(node, {
          sourceNodeId: source.id,
          contentIdentity: `prompt:${input.workflow.revision}:${source.id}`,
          text,
        })
      : diagnostic(
          'missing_input',
          'The connected prompt is empty.',
          node.id,
          'prompt',
          `nodes.${source.id}.data.text`,
          edge.id,
        )
  }
  if (source?.type === 'text_generation') {
    const text = resolveEditableCanvasPrompt(edge, source, resolveCanvasInputBinding(input.workflow, edge), input.selections?.[source.id])
    if (text) return withTextGenerationInstructions(node, {
      sourceNodeId: source.id,
      contentIdentity: `document:${input.workflow.revision}:${source.id}`,
      text,
    })
    const resolved = resolveArtifact(input, edge, 'text')
    if ('error' in resolved) return resolved.error
    const artifact = resolved.artifact
    return artifact.text?.trim()
      ? withTextGenerationInstructions(node, {
          sourceNodeId: source.id,
          contentIdentity: artifact.contentIdentity,
          text: artifact.text,
          artifactId: artifact.artifactId,
          runId: artifact.runId,
        })
      : diagnostic(
          'missing_input',
          'The selected text artifact is empty.',
          node.id,
          'prompt',
          `artifacts.${artifact.artifactId}.text`,
          edge.id,
        )
  }
  return diagnostic(
    'incompatible_media',
    'The prompt port accepts prompt or generated text nodes.',
    node.id,
    'prompt',
    `edges.${edge.id}.source`,
    edge.id,
  )
}

const materialMentionReferences = (
  input: CompileCanvasGraphInput,
  node: Extract<CanvasGenerationNode, { type: 'audio_generation' | 'video_generation' }>,
  references: readonly GenerationInputReferenceSnapshot[],
): GenerationInputReferenceSnapshot[] =>
  references.map((reference) => {
    if (!reference.edgeId) {
      return {
        ...reference,
        bindingId:
          reference.role === 'source_asset'
            ? node.type === 'audio_generation'
              ? `direct:${node.id}:asset:${reference.assetId}`
              : `direct:${node.id}`
            : `direct:${node.id}:reference:${reference.assetId}`,
        bindingMode: 'direct' as const,
      }
    }
    const edge = workflowExecutionInputEdges(input.workflow, node.id).find(
      (candidate) => candidate.id === reference.edgeId,
    )
    const resolved = edge ? resolveCanvasInputBinding(input.workflow, edge) : undefined
    return {
      ...reference,
      bindingId: `edge:${reference.edgeId}`,
      bindingMode:
        resolved?.ok && (resolved.binding.mode === 'pinned' || resolved.binding.mode === 'asset')
          ? ('pinned' as const)
          : ('follow_active' as const),
    }
  })

const knownMaterialBindingIds = (input: CompileCanvasGraphInput): string[] => [
  ...input.workflow.edges.filter((edge) => edge.targetHandle !== 'prompt').map((edge) => `edge:${edge.id}`),
  ...input.workflow.nodes
    .filter(
      (candidate): candidate is Extract<WorkflowNode, { type: 'video_generation' | 'audio_generation' }> =>
        (candidate.type === 'video_generation' || candidate.type === 'audio_generation') &&
        candidate.data.sourceAsset !== undefined,
    )
    .map((candidate) =>
      candidate.type === 'audio_generation'
        ? `direct:${candidate.id}:asset:${candidate.data.sourceAsset?.assetId}`
        : `direct:${candidate.id}`,
    ),
]

const materialMentionDiagnostic = (
  error: WorkflowMaterialMentionError,
  node: CanvasGenerationNode,
): CanvasGraphDiagnostic => {
  const edgeId = error.bindingId?.startsWith('edge:') ? error.bindingId.slice('edge:'.length) : undefined
  return diagnostic(
    error.code,
    `The serialized material mention is invalid for this generation: ${error.code}.`,
    node.id,
    'prompt',
    `nodes.${node.id}.data.prompt`,
    edgeId,
  )
}

export const compileCanvasGraphGenerationInput = (input: CompileCanvasGraphInput): CompileCanvasGraphResult =>
  compileCanvasGraphInput(input, false)

/** Main may combine ordinary material bindings with a separately compiled storyboard shot. */
export function compileCanvasGraphContextPrompts(input: CompileCanvasGraphInput) {
  const node = input.workflow.nodes.find(candidate => candidate.id === input.targetNodeId)
  const prompts: GenerationPromptSnapshot[] = [], diagnostics: CanvasGraphDiagnostic[] = []
  if (!isGenerationNode(node)) return { prompts, diagnostics: [diagnostic('invalid_graph', 'Generation target unavailable.', input.targetNodeId, 'graph', 'nodes')] }
  const edges = input.workflow.edges.filter(edge => edge.targetNodeId === node.id && edge.targetHandle === 'prompt')
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
  for (const edge of edges) {
    const resolved = resolvePrompt({ ...input, workflow: { ...input.workflow,
      edges: input.workflow.edges.filter(item => item.targetNodeId !== node.id || item.targetHandle !== 'prompt' || item.id === edge.id),
    } }, node)
    if ('code' in resolved) diagnostics.push(resolved)
    else prompts.push(resolved)
  }
  return { prompts, diagnostics }
}

export function compileCanvasGraphMaterialReferences(input: CompileCanvasGraphInput) {
  const node = input.workflow.nodes.find(candidate => candidate.id === input.targetNodeId)
  if (!isGenerationNode(node)) return { references: [], diagnostics: [diagnostic('invalid_graph','Generation target unavailable.',input.targetNodeId,'graph','nodes')] }
  const capability = input.catalog(node)
  if (!capability) return { references: [], diagnostics: [diagnostic('model_unconfigured','Choose a video model.',node.id,'model','model')] }
  const issues = graphDiagnostics(input.workflow,node.id)
  if (issues.length) return {references:[],diagnostics:issues}
  return compileCanvasReferences(input,node,capability,(edge,kind) => resolveArtifact(input,edge,kind))
}

/** Reference preparation is not a generation submission; prompt content is intentionally absent. */
export const compileCanvasGraphReferencePreparation = (input: CompileCanvasGraphInput): CompileCanvasGraphResult =>
  compileCanvasGraphInput(input, true)

const compileCanvasGraphInput = (input: CompileCanvasGraphInput, referencesOnly: boolean): CompileCanvasGraphResult => {
  const node = input.workflow.nodes.find((candidate) => candidate.id === input.targetNodeId)
  if (!isGenerationNode(node)) {
    return {
      ok: false,
      diagnostics: [
        diagnostic(
          'invalid_graph',
          'The compilation target must be a generation node.',
          input.targetNodeId,
          'graph',
          `nodes.${input.targetNodeId}`,
        ),
      ],
    }
  }
  const invalidGraph = graphDiagnostics(input.workflow, node.id)
  if (invalidGraph.length > 0) return { ok: false, diagnostics: deepFreeze(invalidGraph) }
  const transferRecipe = 'transferRecipe' in node.data ? node.data.transferRecipe : undefined
  if (transferRecipe) {
    const unresolved = transferRecipe.inputs.filter((reference) => reference.state !== 'retained')
    const changed = transferRecipe.inputs.filter(
      (reference) =>
        reference.assetId && input.staticAssetContentIdentities?.[reference.assetId] !== reference.contentIdentity,
    )
    const missing = referencesOnly ? [] : transferRecipe.missingFields
    if (unresolved.length || missing.length || changed.length)
      return {
        ok: false,
        diagnostics: deepFreeze([
          ...unresolved.map((reference) =>
            diagnostic(
              'missing_input',
              'A historical input must be restored or explicitly replaced.',
              node.id,
              'inputs',
              `nodes.${node.id}.data.transferRecipe.inputs.${reference.key}`,
            ),
          ),
          ...missing.map((field) =>
            diagnostic(
              'missing_input',
              'This parameter was not recorded. Choose it explicitly before generating.',
              node.id,
              field,
              `nodes.${node.id}.data.${field}`,
            ),
          ),
          ...changed.map((reference) =>
            diagnostic(
              'stale_artifact',
              'The retained input no longer matches its historical content.',
              node.id,
              'inputs',
              `nodes.${node.id}.data.transferRecipe.inputs.${reference.key}`,
            ),
          ),
        ]),
      }
  }

  const capability = input.catalog(node)
  const outputMediaKind = GENERATION_MEDIA_BY_NODE[node.type]
  if (
    !capability ||
    !capability.providerId.trim() ||
    !capability.modelId.trim() ||
    (capability.modelConfigId !== undefined && !capability.modelConfigId.trim()) ||
    capability.outputMediaKind !== outputMediaKind
  ) {
    return {
      ok: false,
      diagnostics: deepFreeze([
        diagnostic(
          'model_unconfigured',
          'The generation node has no compatible configured catalog model.',
          node.id,
          'model',
          `nodes.${node.id}.model`,
        ),
      ]),
    }
  }
  if (
    node.type === 'video_generation' &&
    (node.data.functionMode === 'video_extender' ||
      (node.data.functionMode === 'video_editor' && node.data.generationMode === 'extend')) &&
    (node.data.generationMode !== 'extend' || (capability.videoOperations?.extend ?? getVideoOperationAvailability(capability.modelId, 'extend')) !== 'ready')
  ) {
    return {
      ok: false,
      diagnostics: deepFreeze([
        diagnostic(
          'invalid_graph',
          'A video extension node requires extend mode and an integrated exact model.',
          node.id,
          'model',
          `nodes.${node.id}.model`,
        ),
      ]),
    }
  }
  const imagePromptOptional = node.type === 'image_generation' && (capability.imagePromptRequirement !== undefined || (capability.imageLayerDecomposition === true && node.data.advancedOptions?.layerDecomposition === true))
  const videoContexts = !referencesOnly && node.type === 'video_generation' && input.workflow.edges.filter(edge => edge.targetNodeId === node.id && edge.targetHandle === 'prompt').length > 1
    ? compileCanvasGraphContextPrompts(input) : undefined
  const resolvedPrompt = referencesOnly
    ? { sourceNodeId: node.id, contentIdentity: `references:${input.workflow.revision}:${node.id}`, text: '' }
    : videoContexts
      ? videoContexts.diagnostics[0] ?? { sourceNodeId: node.id,
          contentIdentity: `canvas-context:${createDocumentTextSnapshotIdentity(JSON.stringify(videoContexts.prompts))}`,
          text: videoContexts.prompts.map(prompt => prompt.text.trim()).filter(Boolean).join('\n\n') }
      : resolvePrompt(input, node, imagePromptOptional)
  const promptDiagnostics = 'code' in resolvedPrompt ? [resolvedPrompt] : []
  const compiled = compileCanvasReferences(input, node, capability, (edge, mediaKind) =>
    resolveArtifact(input, edge, mediaKind),
  )
  const supportsMaterialMarkers = node.type === 'video_generation' || node.type === 'audio_generation'
  const serializedMaterialMarker =
    supportsMaterialMarkers && !('code' in resolvedPrompt)
      ? resolvedPrompt.text.includes(WORKFLOW_MATERIAL_MENTION_PREFIX)
      : false
  const compiledDiagnostics =
    supportsMaterialMarkers && serializedMaterialMarker
      ? compiled.diagnostics.map((issue) =>
          issue.code === 'upstream_selection_missing'
            ? diagnostic(
                'material_mention_selection_missing',
                'A material mention source no longer has an available selected output.',
                node.id,
                'prompt',
                `nodes.${node.id}.data.prompt`,
                issue.edgeId,
              )
            : issue,
        )
      : compiled.diagnostics
  const references =
    node.type === 'image_generation' && node.data.functionMode === 'image_editor'
      ? []
      : node.type === 'video_generation' || node.type === 'audio_generation'
        ? materialMentionReferences(input, node, compiled.references)
        : compiled.references
  if (!referencesOnly && imagePromptOptional && (references.length !== 1 || references[0]?.mediaKind !== 'image' || (input.invocationInputs?.length ?? 0) > 0)) {
    promptDiagnostics.push(diagnostic('missing_input', 'This image operation requires exactly one image reference.', node.id, 'referenceImages', `nodes.${node.id}.inputs.referenceImages`))
  }
  if (!referencesOnly && node.type === 'image_generation' && capability.imagePromptRequirement === 'none' && !('code' in resolvedPrompt) && resolvedPrompt.text.trim()) {
    promptDiagnostics.push(diagnostic('invalid_graph', 'This image service does not accept a prompt.', node.id, 'prompt', `nodes.${node.id}.inputs.prompt`))
  }
  let prompt = resolvedPrompt as GenerationPromptSnapshot
  let materialModeDiagnostics: CanvasGraphDiagnostic[] = []
  if (supportsMaterialMarkers && promptDiagnostics.length === 0 && compiledDiagnostics.length === 0) {
    try {
      const dialect =
        node.type === 'audio_generation'
          ? (capability.promptMaterialMentionDialect ?? 'unsupported')
          : (capability.promptMaterialMentionDialect ?? 'generic_reference_label')
      const materialPrompt = compileWorkflowMaterialMentions({
        text: prompt.text,
        dialect,
        references: references.map(
          (reference): WorkflowMaterialMentionReference => ({
            bindingId: reference.bindingId as string,
            mediaKind: reference.mediaKind,
            order: reference.order,
            sourceNodeId: reference.sourceNodeId,
            contentIdentity: reference.contentIdentity,
            contentHash: reference.contentHash,
            bindingMode: reference.bindingMode as WorkflowMaterialMentionReference['bindingMode'],
            ...(reference.edgeId && reference.assetId ? { legacyAssetId: reference.assetId } : {}),
          }),
        ),
        knownBindingIds: knownMaterialBindingIds(input),
        ...(node.type === 'video_generation' && node.data.annotationPrompt
          ? { preservedAnnotationBindingIds: node.data.annotationPrompt.bindings.map((binding) => binding.bindingId) }
          : {}),
        ...(node.type === 'audio_generation' ? { allowLegacyAssetMarkers: false } : {}),
      })
      if (materialPrompt.mentions.length > 0) {
        prompt = {
          ...prompt,
          text: materialPrompt.text,
          mentions: materialPrompt.mentions,
          dialect,
        }
        materialModeDiagnostics =
          node.type === 'video_generation'
            ? materialMentionModeDiagnostics(node, references, materialPrompt.mentions.length)
            : []
      }
    } catch (error) {
      if (error instanceof WorkflowMaterialMentionError) promptDiagnostics.push(materialMentionDiagnostic(error, node))
      else throw error
    }
  }
  const invocationInputs = input.invocationInputs ?? []
  const durableInvocationDiagnostics = validateCanvasInvocationInputs(input, node)
  const invocationDiagnostics =
    invocationInputs.length > 0 &&
    (node.type !== 'image_generation' || !capability.acceptedInputMediaKinds.includes('image'))
      ? [
          diagnostic(
            'incompatible_media',
            'Invocation image inputs are only accepted by a configured image editor model.',
            node.id,
            'referenceImages',
            `nodes.${node.id}.inputs.invocation`,
          ),
        ]
      : []
  const diagnostics = [
    ...promptDiagnostics,
    ...compiledDiagnostics,
    ...materialModeDiagnostics,
    ...durableInvocationDiagnostics,
    ...invocationDiagnostics,
    ...(compiledDiagnostics.length === 0 &&
    durableInvocationDiagnostics.length === 0 &&
    invocationDiagnostics.length === 0
      ? validateCanvasRequiredReferences(node, references, invocationInputs, capability.videoInputRules)
      : []),
  ]
  if (diagnostics.length > 0) return { ok: false, diagnostics: deepFreeze(diagnostics) }

  const snapshot: GenerationInputSnapshot = {
    workflowId: input.workflow.id,
    workflowRevision: input.workflow.revision,
    targetNodeId: node.id,
    outputMediaKind,
    model: {
      providerId: capability.providerId,
      modelId: capability.modelId,
      ...(capability.modelConfigId ? { modelConfigId: capability.modelConfigId } : {}),
    },
    prompt,
    references,
    invocationInputs: invocationInputs.map((invocationInput) => ({ ...invocationInput })),
    configuration: cloneJsonObject((() => {
      const configuration: Record<string, unknown> = {
        ...canvasGenerationConfiguration(node),
        ...capability.executionConfiguration,
        ...(node.type === 'image_generation' && node.data.functionMode === 'image_editor'
          ? input.invocationConfiguration
          : {}),
      }
      if (node.type === 'text_generation' && capability.textInputPolicy?.parameters) {
        delete configuration.temperature
        Object.assign(configuration, resolveTextExecutionParameters(node.data, capability.textInputPolicy.parameters))
      }
      return configuration
    })()),
  }
  return { ok: true, snapshot: deepFreeze(snapshot) }
}
