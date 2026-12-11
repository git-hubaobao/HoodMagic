import { sourceJsonValueEqual } from '@hoodmagic/video-core/src/workflowGraph'
import { join } from 'node:path'
import { createPrimaryWorkflow, sanitizeEditSequence, validateWorkflowConnection, type EditSequence, type EditSequenceSource, type WorkflowDocument, type WorkflowNode } from '@hoodmagic/video-core'
import type { VideoToolData } from '@hoodmagic/storage'
import { libraryIdentity, libraryRecord, WorkbenchInputError } from '../../shared/workbench/libraryValidation'
import { isSequenceTemplateSlot, type CanvasSequenceSlotBinding, type CanvasTemplateSaveRequest, type TemplateRequiredSlot } from '../../shared/workbench/templates'
import type { PortableProjectBundle, PortableProjectMaterial } from '../../shared/workbench/portableProject'
import { resolveNativeSequenceMediaSource } from '../videos/NativeSequenceVideoProbe'
import type { ManagedContentStore } from '../workbench/library/ManagedContentStore'
import type { PortableProjectOriginal } from '../workbench/projects/PortableProjectAssembly'
import { allocateProjectIdentities, portableAssetUrl, remapPortableProject } from '../workbench/projects/PortableProjectIdentityMap'
import { avTemplatePreview, captureAvTemplate, checkAvSlot, freezeAvTemplateOriginal, validateAvTemplate } from './SequenceAvTemplate'
import { resolveTemplateOriginals } from '../workbench/templates/TemplateSnapshotAssembly'
import { readStoredWorkflow } from './workflowRepositorySupport'

type SequenceNode = Extract<WorkflowNode, { type: 'edit_sequence' }>
type RecipeNode = Extract<WorkflowNode, { type: 'local_media_recipe' }>
const isRenderRecipe = (node: WorkflowNode): node is RecipeNode => node.type === 'local_media_recipe' && node.data.recipe.kind === 'render_sequence'
type MediaNode = Extract<WorkflowNode, { type: 'video_asset' | 'image_asset' | 'audio_asset' }>
type MediaKind = 'video' | 'image' | 'audio'
const mediaKindOf = (node: WorkflowNode | undefined): MediaKind | undefined => {
  switch (node?.type) { case 'video_asset': return 'video'; case 'image_asset': return 'image'; case 'audio_asset': return 'audio' }
}
const isMediaNode = (node: WorkflowNode | undefined): node is MediaNode => mediaKindOf(node) !== undefined
const fitsTrack = (kind: MediaKind, track: EditSequence['tracks'][number]['kind']) =>
  track === 'video' ? kind !== 'audio' : track === 'audio' && kind !== 'image'
type Selection = NonNullable<CanvasTemplateSaveRequest['sequenceSelection']>
type Dependencies = { dataDirectory: string; managed: ManagedContentStore; readData(): Promise<VideoToolData>; verifyOutput?: Parameters<typeof captureAvTemplate>[0]['verifyOutput']; snapshotEditProjects?: ((workflow: WorkflowDocument, onlyNodeId: string) => Promise<WorkflowDocument>) | undefined }

const MAX_SLOTS = 999
const UNBOUND_HASH = '0'.repeat(64)
const clips = (sequence: EditSequence) => sequence.tracks.flatMap(track => track.clips)
const invalidRecipe = () => new WorkbenchInputError('sequence_recipe_invalid', 'The recipe must contain one timeline with compatible connected local media inputs.')
const incompleteBindings = () => new WorkbenchInputError('sequence_recipe_bindings_required', 'Bind every recipe slot to a saved local original of its media type.')

export function parseSequenceSelection(value: unknown): Selection {
  if (!libraryRecord(value) || Object.keys(value).length !== 2 || !Array.isArray(value.nodeIds) || value.nodeIds.length > MAX_SLOTS + 2)
    throw invalidRecipe()
  const outputNodeId = libraryIdentity(value.outputNodeId)
  const nodeIds = [...value.nodeIds].map(libraryIdentity).sort()
  if (!nodeIds.includes(outputNodeId) || new Set(nodeIds).size !== nodeIds.length) throw invalidRecipe()
  return { outputNodeId, nodeIds }
}

export function parseSequenceSlotBindings(value: unknown): readonly CanvasSequenceSlotBinding[] {
  if (!Array.isArray(value) || !value.length || value.length > MAX_SLOTS) throw incompleteBindings()
  const bindings = [...value].map(item => {
    if (!libraryRecord(item) || Object.keys(item).length !== 2) throw incompleteBindings()
    return { slotId: libraryIdentity(item.slotId), assetId: libraryIdentity(item.assetId) }
  }).sort((a, b) => a.slotId < b.slotId ? -1 : a.slotId > b.slotId ? 1 : 0)
  if (new Set(bindings.map(item => item.slotId)).size !== bindings.length) throw incompleteBindings()
  return bindings
}

const recipeMedia = (node: MediaNode, nodeId: string, assetId: string, name: string, status: 'Active' | 'Unknown'): MediaNode => ({
  id: nodeId, type: node.type, position: node.position,
  data: { assetId, assetUrl: portableAssetUrl(assetId), name, namespace: 'public', status },
})

const remapSources = (sequence: EditSequence, resolve: (source: EditSequenceSource) => EditSequenceSource): EditSequence => ({
  ...sequence, tracks: sequence.tracks.map(track => ({
    ...track, clips: track.clips.map(clip => ({ ...clip, source: resolve(clip.source) })),
  })),
})

/** Use the native sequence shape in the catalog; zero hashes mark unbound inputs, never executable originals. */
export async function captureSequenceWorkflowInstanceRecipe(d: Dependencies, request: CanvasTemplateSaveRequest & { sequenceSelection: Selection }, empty: PortableProjectBundle, signal: AbortSignal) {
  const data = await d.readData()
  const owner = data.workspaceItems.find(item => item.kind === 'canvas' && item.id === request.workspaceItemId)
  if (owner?.kind !== 'canvas') throw new WorkbenchInputError('project_owner_missing', 'The Canvas no longer exists.')
  const workflowId = createPrimaryWorkflow(owner.workflowOwnerId).id
  const readWorkflow = async () => {
    const graph = await readStoredWorkflow({ workflowId, workflowsDirectory: join(d.dataDirectory, 'workflows') })
    return d.snapshotEditProjects ? d.snapshotEditProjects(graph, request.sequenceSelection.outputNodeId) : graph
  }
  const workflow = await readWorkflow()
  const assertRevision = (saved: WorkflowDocument) => {
    if (saved.id !== workflowId || saved.projectId !== owner.workflowOwnerId || saved.revision !== request.expectedGraphRevision)
      throw new WorkbenchInputError('project_snapshot_changed', 'The Canvas changed. Save it before capturing the recipe.')
  }
  assertRevision(workflow)
  const nodes = new Map(workflow.nodes.map(node => [node.id, node]))
  const { outputNodeId, nodeIds } = request.sequenceSelection
  const output = nodes.get(outputNodeId)
  if (output?.type !== 'edit_sequence' || nodeIds.some(id => !nodes.has(id))) throw invalidRecipe()
  const sequence = sanitizeEditSequence(output.data.sequence)
  if (!hasPictureRecipe(sequence)) throw invalidRecipe()
  const assertUnchanged = async () => {
    const latest = await readWorkflow()
    assertRevision(latest)
    const node = latest.nodes.find(item => item.id === outputNodeId)
    if (node?.type !== 'edit_sequence' || !sourceJsonValueEqual(node.data.sequence, sequence))
      throw new WorkbenchInputError('project_snapshot_changed', 'The edit project changed while capturing the recipe.')
  }

  const selectedRecipes = workflow.nodes.filter(node => nodeIds.includes(node.id) && node.type === 'local_media_recipe')
  if (clips(sequence).some(clip => clip.source.output)) {
    const renderers = selectedRecipes.filter(isRenderRecipe)
    if (renderers.length > 1) throw invalidRecipe()
    const recipe = await captureAvTemplate({ workflow, timeline: output, empty, title: request.metadata.title, managed: d.managed,
      ...(renderers[0] ? { renderNodeId: renderers[0].id } : {}), signal, ownerOperationId: request.operationId,
      resolveMedia: nodeId => resolveLocalMedia(workflow, nodeId, d, data), ...(d.verifyOutput ? { verifyOutput: d.verifyOutput } : {}) })
    await assertUnchanged()
    return recipe
  }
  if (selectedRecipes.length > 1 || selectedRecipes.some(node => !isRenderRecipe(node))) throw invalidRecipe()
  const renderer = selectedRecipes.find(isRenderRecipe)
  if (renderer) {
    const edge = workflow.edges.find(edge => edge.sourceNodeId === output.id && edge.targetNodeId === renderer.id && edge.targetHandle === 'localMedia')
    if (!edge || !validateWorkflowConnection(workflow, edge).ok) throw invalidRecipe()
  }
  const inputs = new Map<string, { first: EditSequenceSource; outMs: number }>()
  for (const track of sequence.tracks) for (const clip of track.clips) {
    const kind = mediaKindOf(nodes.get(clip.source.nodeId))
    if (!kind || !fitsTrack(kind, track.kind)) throw invalidRecipe()
    inputs.set(clip.source.nodeId, { first: clip.source, outMs: Math.max(clip.outMs, inputs.get(clip.source.nodeId)?.outMs ?? 0) })
  }
  if (inputs.size > MAX_SLOTS) throw invalidRecipe()
  const recipeNodes: MediaNode[] = [], materials: PortableProjectMaterial[] = [], requiredSlots: TemplateRequiredSlot[] = []
  const dependencies: PortableProjectBundle['manifest']['externalDependencies'][number][] = []
  const sourceMap = new Map<string, EditSequenceSource>()
  const incoming = new Map<string, typeof workflow.edges>()
  for (const edge of workflow.edges) if (edge.targetNodeId === output.id && edge.targetHandle === 'sequenceMedia') {
    const previous = incoming.get(edge.sourceNodeId) ?? []
    previous.push(edge); incoming.set(edge.sourceNodeId, previous)
  }
  for (const [sourceId, { first, outMs }] of inputs) {
    signal.throwIfAborted()
    const node = nodes.get(sourceId), edges = incoming.get(sourceId)
    if (!isMediaNode(node) || edges?.length !== 1 || !validateWorkflowConnection(workflow, edges[0]!).ok) throw invalidRecipe()
    const kind = mediaKindOf(node)!
    const facts = await resolveLocalMedia(workflow, node.id, d, data)
    if (facts.assetId !== first.assetId || facts.contentHash !== first.contentHash || facts.durationMs !== first.durationMs)
      throw new WorkbenchInputError('sequence_recipe_original_changed', 'A sequence source differs from its saved original identity.')
    const ordinal = requiredSlots.filter(slot => slot.mediaKind === kind).length + 1
    const slot = `${kind}-${ordinal}`, label = `${kind === 'image' ? 'Image' : kind === 'audio' ? 'Audio' : 'Video'} ${ordinal}`
    requiredSlots.push({ id: slot, nodeId: slot, field: 'sequenceMedia', label, mediaKind: kind, required: true,
      reason: kind === 'video' ? 'bind_sequence_video' : 'bind_sequence_media' })
    recipeNodes.push(recipeMedia(node, slot, slot, label, 'Unknown'))
    materials.push({ id: slot, name: label, mediaKind: kind, content: { kind: 'missing', dependencyId: slot, label } })
    dependencies.push({ id: slot, kind: 'missing_original', label, reason: `Bind a local ${kind} to run this recipe.`, references: [{ nodeId: slot, slot: 'sequenceMedia' }] })
    sourceMap.set(sourceId, { nodeId: slot, assetId: slot, contentHash: UNBOUND_HASH, durationMs: outMs })
  }
  const latest = await d.readData()
  if (!latest.workspaceItems.some(item => item.kind === 'canvas' && item.id === owner.id && item.workflowOwnerId === owner.workflowOwnerId))
    throw new WorkbenchInputError('project_owner_missing', 'The Canvas no longer exists.')
  await assertUnchanged()
  signal.throwIfAborted()
  const frozen = remapSources({ id: 'sequence', revision: 0, tracks: sequence.tracks }, source => sourceMap.get(source.nodeId)!)
  const recipeOutput: SequenceNode = { id: 'sequence-output', type: 'edit_sequence', position: output.position, data: { name: output.data.name, sequence: frozen } }
  const recipeEdges: WorkflowDocument['edges'] = recipeNodes.map((node, order) => ({
    id: 'input-' + node.id, sourceNodeId: node.id, sourceHandle: mediaKindOf(node)!, targetNodeId: recipeOutput.id, targetHandle: 'sequenceMedia', order,
  }))
  const renderOutput: RecipeNode | undefined = renderer ? { id: 'render-output', type: 'local_media_recipe', position: renderer.position, data: renderer.data } : undefined
  if (renderOutput) recipeEdges.push({ id: 'render-input', sourceNodeId: recipeOutput.id, sourceHandle: 'sequence',
    targetNodeId: renderOutput.id, targetHandle: 'localMedia', order: 0 })
  const bundle: PortableProjectBundle = {
    ...empty, materials,
    manifest: { ...empty.manifest, externalDependencies: dependencies },
    canvas: { ...empty.canvas, nodes: [...recipeNodes, recipeOutput, ...(renderOutput ? [renderOutput] : [])], edges: recipeEdges },
  }
  return { bundle, requiredSlots, originals: [] as PortableProjectOriginal[] }
}

function hasPictureRecipe(sequence: EditSequence | undefined): sequence is EditSequence {
  return !!sequence && sequence.tracks.some(track => track.kind === 'video' && track.clips.length > 0)
}

async function resolveLocalMedia(workflow: WorkflowDocument, nodeId: string, d: Dependencies, data: VideoToolData) {
  try {
    return await resolveNativeSequenceMediaSource(workflow, { workflowId: workflow.id, nodeId }, {
      managed: d.managed, findAsset: async id => data.assetCache.items.find(asset => asset.id === id),
    })
  } catch {
    const isVideo = workflow.nodes.some(node => node.id === nodeId && node.type === 'video_asset')
    throw new WorkbenchInputError(isVideo ? 'sequence_recipe_local_video_required' : 'sequence_recipe_local_media_required',
      'The recipe requires an available local original of the expected media type with verifiable timing.')
  }
}

export const isSequenceWorkflowInstanceRecipe = (slots: readonly TemplateRequiredSlot[]) => slots.some(isSequenceTemplateSlot)

export function validateSequenceWorkflowInstanceRecipe(bundle: PortableProjectBundle, slots: readonly TemplateRequiredSlot[]): SequenceNode {
  if (bundle.manifest.sequenceAv) return validateAvTemplate(bundle, slots)
  const output = bundle.canvas.nodes.find((node): node is SequenceNode => node.type === 'edit_sequence')
  const bySlot = new Map(slots.map(slot => [slot.id, slot]))
  const sources = new Map(bundle.canvas.nodes.map(node => [node.id, node]))
  const media = new Map(bundle.materials.map(material => [material.id, material]))
  const dependency = new Map(bundle.manifest.externalDependencies.map(item => [item.id, item]))
  const renderers = bundle.canvas.nodes.filter(isRenderRecipe)
  const renderCount = renderers.length
  if (!output || !slots.length || slots.length > MAX_SLOTS || renderCount > 1 || bundle.canvas.nodes.length !== slots.length + 1 + renderCount ||
      bundle.materials.length !== slots.length || bundle.canvas.edges.length !== slots.length + renderCount || bundle.manifest.externalDependencies.length !== slots.length ||
      bundle.results.length || bundle.inputs.length || bundle.canvas.groups.length || bundle.canvas.archivedEdges?.length || bundle.storyboards || bundle.transferredHistories ||
      bundle.manifest.runtimeBindingHints.length || bundle.manifest.files.some(file => file.path.startsWith('blobs/'))) throw invalidRecipe()
  const renderer = renderers[0]
  if (renderer) {
    const [link, ...extra] = bundle.canvas.edges.filter(edge => edge.targetNodeId === renderer.id)
    if (!link || extra.length || link.sourceNodeId !== output.id || link.sourceHandle !== 'sequence' || link.targetHandle !== 'localMedia' ||
        link.binding || link.order !== 0 || link.inputRole) throw invalidRecipe()
  }
  const sequence = sanitizeEditSequence(output.data.sequence)
  if (!hasPictureRecipe(sequence)) throw invalidRecipe()
  const endBySlot = new Map<string, number>()
  for (const track of sequence.tracks) for (const clip of track.clips) {
    const source = clip.source
    const kind = mediaKindOf(sources.get(source.nodeId))
    if (!kind || !fitsTrack(kind, track.kind) || !bySlot.has(source.nodeId) || source.assetId !== source.nodeId || source.contentHash !== UNBOUND_HASH) throw invalidRecipe()
    endBySlot.set(source.nodeId, Math.max(clip.outMs, endBySlot.get(source.nodeId) ?? 0))
  }
  const edges = new Map(bundle.canvas.edges.map(edge => [edge.sourceNodeId, edge]))
  for (const slot of slots) {
    const node = sources.get(slot.nodeId), material = media.get(slot.id), edge = edges.get(slot.nodeId), missing = dependency.get(slot.id)
    const kind = mediaKindOf(node)
    if (!kind || slot.reason !== (kind === 'video' ? 'bind_sequence_video' : 'bind_sequence_media') || slot.id !== slot.nodeId ||
        slot.field !== 'sequenceMedia' || slot.mediaKind !== kind || !slot.required || !isMediaNode(node) ||
        node.materialOrigin || node.data.assetId !== slot.id || node.data.status !== 'Unknown' ||
        material?.mediaKind !== kind || material.content.kind !== 'missing' || material.content.dependencyId !== slot.id ||
        missing?.kind !== 'missing_original' || missing.references.length !== 1 || missing.references[0]?.nodeId !== slot.nodeId || missing.references[0].slot !== 'sequenceMedia' ||
        !edge || edge.targetNodeId !== output.id || edge.targetHandle !== 'sequenceMedia' || edge.sourceHandle !== kind || edge.binding || !endBySlot.has(slot.id)) throw invalidRecipe()
  }
  if (clips(sequence).some(clip => clip.source.durationMs !== endBySlot.get(clip.source.nodeId))) throw invalidRecipe()
  return output
}

/** Bind before the existing transfer is admitted. No provider, network or replanning is involved. */
export async function bindSequenceWorkflowInstance(d: Dependencies, bundle: PortableProjectBundle, slots: readonly TemplateRequiredSlot[], bindings: readonly CanvasSequenceSlotBinding[] | undefined, signal: AbortSignal) {
  const output = validateSequenceWorkflowInstanceRecipe(bundle, slots)
  const requested = new Map(bindings?.map(binding => [binding.slotId, binding.assetId]))
  if (requested.size !== slots.length || slots.some(slot => !requested.has(slot.id))) throw incompleteBindings()
  const data = await d.readData()
  const synthetic = createPrimaryWorkflow('sequence-recipe-bindings')
  if (bundle.manifest.sequenceAv) {
    const plan = bundle.manifest.sequenceAv
    const slot = slots[0]!
    const input = bundle.canvas.nodes.find(node => node.id === slot.nodeId)
    if (input?.type !== 'video_asset') throw invalidRecipe()
    synthetic.nodes = [recipeMedia(input, slot.nodeId, requested.get(slot.id)!, slot.label, 'Active')]
    const originals = await resolveTemplateOriginals(bundle, d.managed, signal)
    const facts = await resolveLocalMedia(synthetic, input.id, d, data).catch(() => {
      throw new WorkbenchInputError('sequence_recipe_local_video_required', `${slot.label} requires a readable local video.`)
    })
    await checkAvSlot(facts, plan, avTemplatePreview(bundle, slots)!.input.audioTrack - 1, slot.label)
    const bound = await freezeAvTemplateOriginal(d.managed, facts, slot.label, signal)
    const { blueprint: _blueprint, sequenceAv: _plan, ...manifest } = bundle.manifest
    return { plan, originals: [...originals, bound.original], bundle: {
      ...bundle, manifest: { ...manifest, externalDependencies: [], files: [] },
      materials: bundle.materials.map(material => material.id === slot.id ? { ...material, content: bound.materialContent } : material),
      canvas: { ...bundle.canvas, nodes: bundle.canvas.nodes.map(node => node.id === input.id
        ? recipeMedia(input, input.id, input.data.assetId, slot.label, 'Active') : node) },
    } }
  }
  synthetic.nodes = bundle.canvas.nodes.flatMap(node => isMediaNode(node)
    ? [recipeMedia(node, node.id, requested.get(node.id)!, node.data.name, 'Active')]
    : [])
  const verified = new Map<string, Awaited<ReturnType<typeof resolveLocalMedia>>>()
  const sources = new Map<string, EditSequenceSource>()
  for (const slot of slots) {
    signal.throwIfAborted()
    const assetId = requested.get(slot.id)!
    const key = JSON.stringify([slot.mediaKind, assetId])
    const facts = verified.get(key) ?? await resolveLocalMedia(synthetic, slot.nodeId, d, data)
    verified.set(key, facts)
    sources.set(slot.nodeId, { nodeId: slot.nodeId, assetId: slot.id, contentHash: facts.contentHash, durationMs: facts.durationMs })
  }
  const sequence = remapSources(output.data.sequence, source => sources.get(source.nodeId)!)
  if (!sanitizeEditSequence(sequence)) throw new WorkbenchInputError('sequence_recipe_trim_out_of_range', 'A replacement original is too short for the frozen sequence trims.')
  const originals = new Map<string, PortableProjectOriginal>()
  const materials: PortableProjectMaterial[] = []
  for (const slot of slots) {
    signal.throwIfAborted()
    const facts = verified.get(JSON.stringify([slot.mediaKind, requested.get(slot.id)!]))!
    const key = JSON.stringify([slot.mediaKind, facts.contentHash])
    let original = originals.get(key)
    if (!original) {
      const { content } = await d.managed.importFile(facts.filePath, { signal })
      if (content.contentKind !== slot.mediaKind || content.sha256 !== facts.contentHash)
        throw new WorkbenchInputError('sequence_recipe_original_changed', 'A replacement original changed while the instance was prepared.')
      original = await d.managed.resolve(content.id)
      originals.set(key, original)
    }
    const { content } = original
    materials.push({ id: slot.id, name: slot.label, mediaKind: content.contentKind as MediaKind, libraryOrigin: 'local', content: {
      kind: 'managed', contentId: content.id, sha256: content.sha256, sizeBytes: content.sizeBytes, mimeType: content.mimeType,
    } })
  }
  const { blueprint: _blueprint, ...manifest } = bundle.manifest
  const bound: PortableProjectBundle = {
    ...bundle, materials, manifest: { ...manifest, externalDependencies: [], files: [] },
    canvas: { ...bundle.canvas, nodes: bundle.canvas.nodes.map(node => isMediaNode(node)
      ? recipeMedia(node, node.id, node.data.assetId, node.data.name, 'Active')
      : node.type === 'edit_sequence' ? { ...output, data: { ...output.data, sequence } } : node) },
  }
  return { bundle: bound, originals: [...originals.values()] }
}

/** Fail before accepting a transfer if any portable timeline reference would point back at the recipe. */
export function assertSequenceWorkflowInstanceRemaps(bundle: PortableProjectBundle): void {
  const ids = allocateProjectIdentities(bundle)
  const mapped = remapPortableProject(bundle, ids)
  const original = bundle.canvas.nodes.find((node): node is SequenceNode => node.type === 'edit_sequence')
  const output = mapped.canvas.nodes.find((node): node is SequenceNode => node.type === 'edit_sequence')
  const nodes = new Map(mapped.canvas.nodes.map(node => [node.id, node]))
  const edges = new Set(mapped.canvas.edges.filter(edge => edge.targetNodeId === output?.id && edge.targetHandle === 'sequenceMedia').map(edge => edge.sourceNodeId))
  if (!original || !output || output.data.sequence.id === original.data.sequence.id || clips(output.data.sequence).some(clip => {
    const source = nodes.get(clip.source.nodeId)
    return !isMediaNode(source) || source.data.assetId !== clip.source.assetId || !edges.has(source.id)
  })) throw new WorkbenchInputError('sequence_recipe_publication_unavailable', 'Portable publication cannot remap all native sequence identities. No Canvas was created.')
}
