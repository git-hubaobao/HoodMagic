import type {
  CanvasCatalogModelCapability,
  CanvasGenerationNode,
  CanvasGraphDiagnostic,
  CanvasGraphDiagnosticCode,
  CanvasMediaKind,
  CompileCanvasGraphInput,
  GenerationInputReferenceSnapshot,
} from './canvasGraphCompilerTypes'
import { ROLE_BY_MEDIA, TARGET_HANDLE_BY_MEDIA } from './canvasGraphReferenceConstants'
import type { WorkflowEdge, WorkflowNode } from './shared/types/workflow'
import { isWorkflowFrameMode, workflowExecutionInputEdges } from './workflowFrameInputs'

export { validateCanvasRequiredReferences } from './canvasGraphRequiredReferences'

const contentHashFor = (contentIdentity: string | undefined): string | undefined => {
  if (!contentIdentity?.startsWith('sha256:')) return undefined
  const contentHash = contentIdentity.slice('sha256:'.length)
  return /^[a-f0-9]{64}$/u.test(contentHash) ? contentHash : undefined
}

const materialIdentityDiagnostic = (
  contentIdentity: string | undefined,
  nodeId: string,
  portId: string,
  path: string,
  edgeId?: string,
): CanvasGraphDiagnostic =>
  diagnostic(
    contentIdentity?.trim() ? 'material_identity_invalid' : 'material_hash_missing',
    contentIdentity?.trim()
      ? 'The material content identity must be a canonical SHA-256 identity.'
      : 'The material content hash is unavailable.',
    nodeId,
    portId,
    path,
    edgeId,
  )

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

export type CanvasArtifactResolution =
  | Readonly<{ artifact: import('./canvasGraphCompilerTypes').CanvasGenerationArtifact }>
  | Readonly<{ error: CanvasGraphDiagnostic }>

type ResolveArtifact = (edge: WorkflowEdge, expectedMedia: CanvasMediaKind) => CanvasArtifactResolution

const staticAssetReference = (
  input: CompileCanvasGraphInput,
  source: WorkflowNode,
  edge: WorkflowEdge,
): GenerationInputReferenceSnapshot | CanvasGraphDiagnostic | undefined => {
  const retainedLegacy = (source.type === 'image_result' || source.type === 'video_result') && edge.binding?.mode === 'asset'
  if (source.type !== 'image_asset' && source.type !== 'video_asset' && source.type !== 'audio_asset' && !retainedLegacy) return undefined
  if (edge.binding?.mode === 'pinned' || edge.binding?.mode === 'imported') return undefined
  const assetId = edge.binding?.mode === 'asset' ? edge.binding.assetId : 'assetId' in source.data ? source.data.assetId : ''
  const mediaKind = source.type.split('_')[0] as Exclude<CanvasMediaKind, 'text'>
  // Display locators may be managed local previews. They neither authorize the
  // asset nor determine its supplier transport; Main verifies its content below.
  if (!retainedLegacy && ('placeholder' in source.data && source.data.placeholder || !('status' in source.data) || source.data.status !== 'Active' || !('assetId' in source.data) || !source.data.assetId.trim())) {
    return diagnostic(
      'missing_artifact',
      'The referenced asset is inactive or unavailable.',
      edge.targetNodeId,
      edge.targetHandle,
      `nodes.${source.id}.data.assetId`,
      edge.id,
    )
  }
  // The persisted workflow only carries a renderer-visible locator. Main must
  // supply the verified SHA-256 identity rather than treating that locator as
  // an identity claim.
  const contentIdentity = input.staticAssetContentIdentities?.[assetId]
  const contentHash = contentHashFor(contentIdentity)
  if (!contentHash)
    return materialIdentityDiagnostic(
      contentIdentity,
      edge.targetNodeId,
      edge.targetHandle,
      `nodes.${source.id}.data.assetId`,
      edge.id,
    )
  return {
    sourceNodeId: source.id,
    sourcePortId: mediaKind,
    targetPortId: edge.targetHandle,
    source: { kind: 'asset', assetId },
    origin: 'legacy_static_asset',
    mediaKind,
    contentIdentity: `sha256:${contentHash}`,
    contentHash,
    role: ROLE_BY_MEDIA[mediaKind],
    order: edge.order,
    edgeId: edge.id,
    assetId,
  }
}

const directSourceAssetReference = (
  input: CompileCanvasGraphInput,
  node: Extract<CanvasGenerationNode, { type: 'image_generation' | 'audio_generation' | 'video_generation' }>,
  expectedMedia?: Exclude<CanvasMediaKind, 'text'>,
): GenerationInputReferenceSnapshot | CanvasGraphDiagnostic | undefined => {
  const sourceAsset = node.data.sourceAsset
  if (!sourceAsset) return undefined
  if (!sourceAsset.assetId.trim() || sourceAsset.status !== 'Active') {
    return diagnostic(
      'material_origin_unsupported',
      'The source asset is inactive or unavailable.',
      node.id,
      'referenceImages',
      `nodes.${node.id}.data.sourceAsset`,
    )
  }
  const contentIdentity = input.staticAssetContentIdentities?.[sourceAsset.assetId]
  const contentHash = contentHashFor(contentIdentity)
  if (!contentHash) {
    return materialIdentityDiagnostic(
      contentIdentity,
      node.id,
      'referenceImages',
      `nodes.${node.id}.data.sourceAsset.assetId`,
    )
  }
  const mediaKind = expectedMedia
    ? input.assetMediaKinds?.[sourceAsset.assetId]
    : node.type === 'image_generation'
      ? 'image'
      : node.type === 'audio_generation'
        ? 'audio'
        : input.assetMediaKinds?.[sourceAsset.assetId]
  if ((mediaKind !== 'image' && mediaKind !== 'video' && mediaKind !== 'audio') || (expectedMedia && mediaKind !== expectedMedia)) {
    return diagnostic(
      'material_media_incompatible',
      'The source asset media kind could not be verified by Main.',
      node.id,
      'inputs',
      `nodes.${node.id}.data.sourceAsset.assetId`,
    )
  }
  return {
    sourceNodeId: node.id,
    sourcePortId: mediaKind,
    targetPortId: TARGET_HANDLE_BY_MEDIA[mediaKind],
    source: { kind: 'asset', assetId: sourceAsset.assetId },
    origin: 'uploaded_asset',
    mediaKind,
    contentIdentity: `sha256:${contentHash}`,
    contentHash,
    role: 'source_asset',
    order: 0,
    assetId: sourceAsset.assetId,
  }
}

/** V1 result nodes retain a SHA-256-bound image snapshot but no V2 run ID. */
const legacyImageResultReference = (
  source: WorkflowNode,
  edge: WorkflowEdge,
): GenerationInputReferenceSnapshot | CanvasGraphDiagnostic | undefined => {
  if (source.type !== 'image_result' || !('snapshot' in source.data)) return undefined
  const snapshot = source.data.snapshot
  if (typeof snapshot.contentIdentity !== 'string') {
    return materialIdentityDiagnostic(
      undefined,
      edge.targetNodeId,
      edge.targetHandle,
      `nodes.${source.id}.data.snapshot.contentIdentity`,
      edge.id,
    )
  }
  const contentHash = contentHashFor(snapshot.contentIdentity)
  if (!contentHash || snapshot.contentHash !== contentHash) {
    return materialIdentityDiagnostic(
      snapshot.contentIdentity,
      edge.targetNodeId,
      edge.targetHandle,
      `nodes.${source.id}.data.snapshot.contentHash`,
      edge.id,
    )
  }
  return {
    sourceNodeId: source.id,
    sourcePortId: 'image',
    targetPortId: edge.targetHandle,
    source: { kind: 'asset', assetId: snapshot.id },
    origin: 'legacy_static_asset',
    mediaKind: 'image',
    contentIdentity: snapshot.contentIdentity,
    contentHash,
    role: 'legacy_result',
    order: edge.order,
    edgeId: edge.id,
    assetId: snapshot.id,
  }
}

const artifactReference = (
  artifact: import('./canvasGraphCompilerTypes').CanvasGenerationArtifact,
  sourceNodeId: string,
  sourcePortId: Exclude<CanvasMediaKind, 'text'>,
  targetPortId: WorkflowEdge['targetHandle'],
  order: number,
  edgeId: string,
): GenerationInputReferenceSnapshot | CanvasGraphDiagnostic => {
  const contentHash = contentHashFor(artifact.contentIdentity)
  if (!contentHash || artifact.contentHash !== contentHash) {
    return materialIdentityDiagnostic(
      artifact.contentIdentity,
      sourceNodeId,
      targetPortId,
      `artifacts.${artifact.artifactId}.contentHash`,
      edgeId,
    )
  }
  if (artifact.origin === 'uploaded_asset') {
    if (!artifact.assetId?.trim()) {
      return diagnostic(
        'material_origin_unsupported',
        'An uploaded material must retain its Main-owned asset identity.',
        sourceNodeId,
        targetPortId,
        `artifacts.${artifact.artifactId}.metadata.assetId`,
        edgeId,
      )
    }
    return {
      sourceNodeId,
      sourcePortId,
      targetPortId,
      source: { kind: 'asset', assetId: artifact.assetId },
      origin: artifact.origin,
      mediaKind: sourcePortId,
      contentIdentity: artifact.contentIdentity,
      contentHash,
      role: artifact.role || ROLE_BY_MEDIA[sourcePortId],
      order,
      edgeId,
      assetId: artifact.assetId,
    }
  }
  if (artifact.origin !== 'provider_generation' && artifact.origin !== 'transferred_generation') {
    return diagnostic(
      'material_origin_unsupported',
      'Only generated or transferred results can use the generation artifact resolver.',
      sourceNodeId,
      targetPortId,
      `artifacts.${artifact.artifactId}.origin`,
      edgeId,
    )
  }
  return {
    sourceNodeId,
    sourcePortId,
    targetPortId,
    source: { kind: 'generation_artifact', runId: artifact.runId, artifactId: artifact.artifactId },
    origin: artifact.origin,
    mediaKind: sourcePortId,
    contentIdentity: artifact.contentIdentity,
    contentHash,
    role: artifact.role || ROLE_BY_MEDIA[sourcePortId],
    order,
    edgeId,
    artifactId: artifact.artifactId,
    runId: artifact.runId,
  }
}

export const compileCanvasReferences = (
  input: CompileCanvasGraphInput,
  node: CanvasGenerationNode,
  capability: CanvasCatalogModelCapability,
  resolveArtifact: ResolveArtifact,
): { references: GenerationInputReferenceSnapshot[]; diagnostics: CanvasGraphDiagnostic[] } => {
  const references: GenerationInputReferenceSnapshot[] = []
  const diagnostics: CanvasGraphDiagnostic[] = []
  // Text-only intent leaves graph media connections intact without consuming them.
  if (node.type === 'video_generation' && node.data.generationMode === 'text_only') return { references, diagnostics }
  const explicitFrames = node.type === 'video_generation' && isWorkflowFrameMode(node.data.generationMode) && node.data.frameInputs !== undefined
  const hasDirectSourceAsset =
    (node.type === 'image_generation' || node.type === 'audio_generation' || node.type === 'video_generation') &&
    node.data.sourceAsset !== undefined && !explicitFrames
  let orderOffset = hasDirectSourceAsset ? 1 : 0
  if (node.type === 'image_generation' || node.type === 'audio_generation' || node.type === 'video_generation') {
    const direct = explicitFrames ? undefined : directSourceAssetReference(input, node)
    if (direct) {
      if ('code' in direct) diagnostics.push(direct)
      else references.push({ ...direct, order: node.type === 'video_generation'
        ? node.data.transferRecipe?.inputs.find(item => item.key === 'video:primary')?.order ?? direct.order
        : direct.order })
    }
  }
  if (node.type === 'video_generation' || node.type === 'audio_generation' || node.type === 'image_generation') {
    const assets = explicitFrames ? [] : node.type === 'video_generation' ? node.data.operationReferenceAssets ?? [] :
      node.type === 'audio_generation' ? node.data.audioReferenceAssets ?? [] : node.data.imageReferenceAssets ?? []
    for (const asset of [...assets].sort((left, right) => (left.order ?? 0) - (right.order ?? 0))) {
      if (node.type === 'video_generation' && node.data.primarySource?.kind === 'asset' && node.data.primarySource.assetId === asset.assetId) continue
      const { mediaType, role, order: _order, ...sourceAsset } = asset
      const expectedMedia = mediaType === 'Image' ? 'image' : mediaType === 'Audio' ? 'audio' : 'video'
      const reference = directSourceAssetReference(input, { ...node, data: { ...node.data, sourceAsset } } as Exclude<CanvasGenerationNode, { type: 'text_generation' }>, expectedMedia)
      if (reference) {
        if ('code' in reference) diagnostics.push(reference)
        else references.push({ ...reference, role: role ?? ROLE_BY_MEDIA[reference.mediaKind], order: asset.order ?? orderOffset++ })
      }
    }
  }
  if (references.length) {
    const ordered = references.sort((left, right) => left.order - right.order).map((reference, order) => ({ ...reference, order }))
    references.splice(0, references.length, ...ordered)
    orderOffset = references.length
  }
  let selectedEdges: WorkflowEdge[]
  try { selectedEdges = workflowExecutionInputEdges(input.workflow, node.id) }
  catch (error) { return { references: [], diagnostics: [diagnostic('missing_input', error instanceof Error ? error.message : 'Invalid frame inputs', node.id, 'referenceImages', `nodes.${node.id}.data.frameInputs`)] } }
  const edges = selectedEdges
    .filter((edge) => edge.targetHandle !== 'prompt' && edge.targetHandle !== 'shotInput')
    .sort((left, right) => left.order - right.order || left.id.localeCompare(right.id))

  for (const [referenceIndex, edge] of edges.entries()) {
    const source = input.workflow.nodes.find((candidate) => candidate.id === edge.sourceNodeId)
    if (!source) continue
    // Video workflow edge order is scoped to each target port, while a V2
    // video snapshot requires one canonical total order across all media.
    // The sorted edge list gives that deterministic order without changing the
    // persisted graph's per-port ordering semantics. Image snapshots retain
    // their historical binding order because they share it with invocation inputs.
    const snapshotOrder =
      node.type === 'video_generation' || node.type === 'audio_generation' || node.type === 'text_generation'
        ? referenceIndex + orderOffset
        : edge.order + orderOffset
    const legacyResult = legacyImageResultReference(source, edge)
    if (legacyResult) {
      if ('code' in legacyResult) diagnostics.push(legacyResult)
      else
        references.push({ ...legacyResult, order: snapshotOrder, ...(edge.inputRole ? { role: edge.inputRole } : {}) })
      continue
    }
    const staticReference = staticAssetReference(input, source, edge)
    if (staticReference) {
      if ('code' in staticReference) diagnostics.push(staticReference)
      else if (explicitFrames && node.data.frameInputs?.slots.find(slot => slot.edgeId === edge.id)?.contentIdentity &&
        node.data.frameInputs.slots.find(slot => slot.edgeId === edge.id)!.contentIdentity !== staticReference.contentIdentity)
        diagnostics.push(diagnostic('stale_artifact', 'The selected frame content changed. Select it again.', node.id, 'referenceImages', `nodes.${node.id}.data.frameInputs`, edge.id))
      else
        references.push({
          ...staticReference,
          order: snapshotOrder,
          ...(edge.inputRole ? { role: edge.inputRole } : {}),
        })
      continue
    }
    const expectedMedia = edge.sourceHandle
    if (expectedMedia === 'text') continue
    if (expectedMedia !== 'image' && expectedMedia !== 'video' && expectedMedia !== 'audio') {
      diagnostics.push(diagnostic('invalid_graph', 'Storyboard rows require the Main Canvas shot compiler.', node.id, 'shotInput', `edges.${edge.id}`, edge.id))
      continue
    }
    const resolved = resolveArtifact(edge, expectedMedia)
    if ('error' in resolved) {
      diagnostics.push(resolved.error)
      continue
    }
    const material = artifactReference(
      resolved.artifact,
      resolved.artifact.sourceNodeId,
      expectedMedia,
      edge.targetHandle,
      snapshotOrder,
      edge.id,
    )
    if ('code' in material) diagnostics.push(material)
    else references.push({ ...material, ...(edge.inputRole ? { role: edge.inputRole } : {}) })
  }

  // A compatibility field can mirror an explicit edge. Keep the edge binding
  // (and mention identity) once, without collapsing distinct role-bearing edges.
  const identity = (reference: GenerationInputReferenceSnapshot) =>
    reference.source.kind === 'workbench_content'
      ? `workbench:${reference.source.snapshotId}:${reference.source.contentId}`
      : reference.source.kind === 'asset'
      ? `asset:${reference.source.assetId}`
      : `artifact:${reference.source.runId}:${reference.source.artifactId}`
  const retained = references.filter(
    (reference) =>
      reference.edgeId ||
      !references.some(
        (other) =>
          other.edgeId &&
          identity(other) === identity(reference) &&
          (other.role === reference.role || (reference.role === 'source_asset' && other.role !== 'last_frame')),
      ),
  )
  if (retained.length !== references.length) {
    references.splice(0, references.length, ...retained.map((reference, order) => ({ ...reference, order })))
  }
  for (const reference of references) {
    const expectedHandle = TARGET_HANDLE_BY_MEDIA[reference.mediaKind]
    if (
      reference.targetPortId !== expectedHandle ||
      !capability.acceptedInputMediaKinds.includes(reference.mediaKind)
    ) {
      diagnostics.push(
        diagnostic(
          'incompatible_media',
          `The configured model does not accept ${reference.mediaKind} on ${reference.targetPortId}.`,
          node.id,
          reference.targetPortId,
          reference.edgeId ? `edges.${reference.edgeId}.targetHandle` : `nodes.${node.id}.inputs`,
          reference.edgeId,
        ),
      )
    }
  }
  return { references, diagnostics }
}

export const validateCanvasInvocationInputs = (
  input: CompileCanvasGraphInput,
  node: CanvasGenerationNode,
): CanvasGraphDiagnostic[] => {
  const invocationInputs = input.invocationInputs ?? []
  if (node.type !== 'image_generation') {
    return invocationInputs.length === 0
      ? []
      : [
          diagnostic(
            'incompatible_media',
            'Invocation image inputs are only accepted by image generation nodes.',
            node.id,
            'referenceImages',
            `nodes.${node.id}.inputs.invocation`,
          ),
        ]
  }
  if (node.data.functionMode === 'image_editor') {
    const [image, mask] = invocationInputs
    return invocationInputs.length === 2 &&
      image?.role === 'image' &&
      image.order === 0 &&
      mask?.role === 'mask' &&
      mask.order === 1
      ? []
      : [
          diagnostic(
            'invalid_graph',
            'Image editor mode requires exactly one image input at order 0 and one mask input at order 1.',
            node.id,
            'referenceImages',
            `nodes.${node.id}.inputs.invocation`,
          ),
        ]
  }
  return invocationInputs.length === 0
    ? []
    : [
        diagnostic(
          'invalid_graph',
          'Only explicit image editor inputs may use the invocation input channel.',
          node.id,
          'referenceImages',
          `nodes.${node.id}.inputs.invocation`,
        ),
      ]
}

export const canvasGenerationConfiguration = (node: CanvasGenerationNode): Readonly<Record<string, unknown>> => {
  if (node.type === 'text_generation') {
    const { attachments: _attachments, documentText: _documentText, output: _output, ...configuration } = node.data
    return configuration
  }
  if (node.type === 'audio_generation') {
    const {
      outputAssetId: _outputAssetId,
      outputUrl: _outputUrl,
      sourceAsset: _sourceAsset,
      audioReferenceAssets: _audioReferenceAssets,
      transferRecipe: _transferRecipe,
      ...configuration
    } = node.data
    return configuration
  }
  if (node.type === 'image_generation') {
    const {
      selectedOutputId: _selectedOutputId,
      selectedRunId: _selectedRunId,
      selection: _selection,
      stale: _stale,
      sourceAsset: _sourceAsset,
      invocationInputs: _invocationInputs,
      imageReferenceAssets: _imageReferenceAssets,
      transferRecipe: _transferRecipe,
      ...configuration
    } = node.data
    return configuration
  }
  const {
    selectedRunId: _selectedRunId,
    selection: _selection,
    stale: _stale,
    sourceAsset: _sourceAsset,
    primarySourceNodeId: _primarySourceNodeId,
    operationReferenceAssets: _operationReferenceAssets,
    videoOperationDrafts: _videoOperationDrafts,
    frameInputs: _frameInputs,
    storyboardInput: _storyboardInput,
    transferRecipe: _transferRecipe,
    ...configuration
  } = node.data
  return configuration
}
