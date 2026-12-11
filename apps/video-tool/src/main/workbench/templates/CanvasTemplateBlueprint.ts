import { randomUUID } from 'node:crypto'
import { workflowEdgeHasFixedOwner, visitWorkflowNodeReferences, parseWorkflowPromptMentions, parseWorkflowMaterialMentions, type WorkflowImportedResultRef, type WorkflowNode } from '@hoodmagic/video-core'
import { PORTABLE_CANVAS_SCHEMA, PORTABLE_PROJECT_DOCUMENTS, PORTABLE_PROJECT_FORMAT, PORTABLE_PROJECT_VERSION, type PortableProjectBundle } from '../../../shared/workbench/portableProject'
import type { TemplateRequiredSlot } from '../../../shared/workbench/templates'
import { libraryName, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { validatePortableReferenceClosure } from '../projects/PortableProjectIdentityMap'
import { assemblePortableProject, type AssembledPortableProject, type PortableProjectOriginal } from '../projects/PortableProjectAssembly'

const refKey = (reference: WorkflowImportedResultRef) => JSON.stringify([reference.snapshotId, reference.outputId])
/** Template history is copied by content identity, not by retaining a live source Canvas. */
export function createCanvasTemplateBlueprint(source: PortableProjectBundle, originals: readonly PortableProjectOriginal[], options: { title: string; includeExamples: boolean; now?: string }): { assembled: AssembledPortableProject; requiredSlots: readonly TemplateRequiredSlot[] } {
  const title = libraryName(options.title), bundle = structuredClone(source)
  const requiredResults = new Set<string>(), requiredMaterials = new Set<string>()
  const followed = new Set(bundle.canvas.edges.filter((edge) => {
    const target = bundle.canvas.nodes.find(node => node.id === edge.targetNodeId)
    // Frame candidates are not implicit inputs: explicit slots own their exact version.
    return edge.targetHandle === 'prompt' || target?.type !== 'video_generation' || !['first_frame', 'first_last_frame'].includes(target.data.generationMode ?? '')
  }).map((edge) => edge.sourceNodeId))
  const addResult = (reference: WorkflowImportedResultRef) => requiredResults.add(refKey(reference))
  const promptReferences = (text: string) => {
    for (const mention of parseWorkflowPromptMentions(text)) if (mention.type !== 'text') requiredMaterials.add(mention.assetId)
    for (const mention of parseWorkflowMaterialMentions(text)) if (mention.type !== 'text') {
      for (const node of bundle.canvas.nodes) if (mention.bindingId === `direct:${node.id}` || mention.bindingId.startsWith(`direct:${node.id}:asset:`)) followed.add(node.id)
    }
  }
  const videoReferences = (data: Extract<WorkflowNode, { type: 'video_generation' }>['data'], depth = 0) => {
    if (depth > 1) throw new WorkbenchInputError('template_draft_depth', 'Nested video mode drafts exceed the supported template depth.')
    if (data.sourceAsset) requiredMaterials.add(data.sourceAsset.assetId)
    if (data.primarySource?.kind === 'asset') requiredMaterials.add(data.primarySource.assetId)
    for (const asset of data.operationReferenceAssets ?? []) requiredMaterials.add(asset.assetId)
    for (const input of data.transferRecipe?.inputs ?? []) if (input.assetId) requiredMaterials.add(input.assetId)
    if (data.prompt) promptReferences(data.prompt)
    for (const draft of Object.values(data.videoOperationDrafts ?? {})) videoReferences(draft, depth + 1)
  }
  for (const node of bundle.canvas.nodes) {
    if (node.type === 'image_asset' || node.type === 'video_asset' || node.type === 'audio_asset') requiredMaterials.add(node.data.assetId)
    if ('sourceAsset' in node.data && node.data.sourceAsset) requiredMaterials.add(node.data.sourceAsset.assetId)
    if (node.type === 'imported_result') addResult(node.data.reference)
    if (node.type === 'image_generation') {
      for (const input of node.data.invocationInputs ?? []) if (input.kind === 'asset') requiredMaterials.add(input.assetId)
      for (const asset of node.data.imageReferenceAssets ?? []) requiredMaterials.add(asset.assetId)
      if (node.data.imageEditorSource?.assetId) requiredMaterials.add(node.data.imageEditorSource.assetId)
    }
    if (node.type === 'audio_generation') for (const asset of node.data.audioReferenceAssets ?? []) requiredMaterials.add(asset.assetId)
    if ('transferRecipe' in node.data) for (const input of node.data.transferRecipe?.inputs ?? []) if (input.assetId) requiredMaterials.add(input.assetId)
    if (node.type === 'video_generation') videoReferences(node.data)
    if (node.type === 'prompt') promptReferences(node.data.text)
    else if ('prompt' in node.data && typeof node.data.prompt === 'string') promptReferences(node.data.prompt)
    if (node.type === 'audio_generation') for (const value of Object.values(node.data.audioContent?.modePrompts ?? {})) promptReferences(value)
    if (node.type === 'text_generation' && node.data.generationPrompt) promptReferences(node.data.generationPrompt)
  }
  // The same typed traversal used for identity remapping covers hidden origins and inactive drafts.
  // Optional current previews are handled below; fixed inputs remain roots regardless of examples.
  for (const node of bundle.canvas.nodes) visitWorkflowNodeReferences(node, (reference) => {
    if (reference.path.includes('.identityMap.')) return
    if (reference.kind === 'snapshot' && reference.path.includes('.archive.attachments.')) for (const snapshot of bundle.results) if (snapshot.id === reference.id) for (const output of snapshot.outputs) addResult({ snapshotId: snapshot.id, outputId: output.id })
    if (reference.path === 'node.importedSelection.snapshotId' || reference.path === 'node.importedSelection.outputId') return
    if (reference.kind === 'asset') requiredMaterials.add(reference.id)
    if (reference.kind === 'output') {
      for (const snapshot of bundle.results) if (snapshot.outputs.some(output => output.id === reference.id)) addResult({ snapshotId: snapshot.id, outputId: reference.id })
    }
  })
  for (const edge of [...bundle.canvas.edges, ...(bundle.canvas.archivedEdges ?? [])]) if (edge.binding?.mode === 'imported') addResult(edge.binding)
  for (const input of bundle.inputs) {
    if (typeof input.descriptor.sourceAssetId === 'string') requiredMaterials.add(input.descriptor.sourceAssetId)
    if (input.content.kind === 'managed' && input.content.assetId) requiredMaterials.add(input.content.assetId)
  }
  for (const node of bundle.canvas.nodes) if ('importedSelection' in node && node.importedSelection && (options.includeExamples || followed.has(node.id))) addResult(node.importedSelection)
  if (options.includeExamples) {
    for (const snapshot of bundle.results) for (const output of snapshot.outputs) addResult({ snapshotId: snapshot.id, outputId: output.id })
    for (const material of bundle.materials) requiredMaterials.add(material.id)
  }
  // A selected historical result may own a generated material. A material used by
  // an editor may in turn point to an older result that is not the source's current selection.
  for (;;) {
    const before = requiredResults.size + requiredMaterials.size
    for (const material of bundle.materials) if (requiredMaterials.has(material.id) && material.fromResult) addResult(material.fromResult)
    for (const snapshot of bundle.results) for (const output of snapshot.outputs) if (requiredResults.has(refKey({ snapshotId: snapshot.id, outputId: output.id })) && output.content.kind === 'managed' && output.content.assetId) requiredMaterials.add(output.content.assetId)
    if (requiredResults.size + requiredMaterials.size === before) break
  }
  const nodes = bundle.canvas.nodes.map((node): WorkflowNode => {
    if ('importedSelection' in node && node.importedSelection && !requiredResults.has(refKey(node.importedSelection))) { const { importedSelection: _selection, ...structure } = node; return structure }
    return node
  })
  const results = options.includeExamples ? bundle.results : bundle.results.flatMap((snapshot) => {
    const outputs = snapshot.outputs.filter((output) => requiredResults.has(refKey({ snapshotId: snapshot.id, outputId: output.id })))
    if (!outputs.length) return []
    const selectedOutputId = outputs.some((output) => output.id === snapshot.selectedOutputId) ? snapshot.selectedOutputId : outputs[0]!.id
    return [{ ...snapshot, outputs, ...(selectedOutputId ? { selectedOutputId } : {}) }]
  })
  const materials = bundle.materials.filter((material) => requiredMaterials.has(material.id))
  const sceneSources = new Set([...materials, ...results].flatMap((owner) => owner.directorExportId ? [owner.directorExportId] : []))
  const inputs = options.includeExamples ? bundle.inputs : bundle.inputs.filter((input) => input.kind !== 'scene' || sceneSources.has(input.inputId))
  const contents = [...(bundle.storyboards?.contents ?? []), ...materials.map((material) => material.content), ...results.flatMap((snapshot) => snapshot.outputs.map((output) => output.content)), ...inputs.map((input) => input.content)]
  const archiveFiles = nodes.flatMap(node => node.type === 'compatibility' ? (node.data.archive.files ?? []).filter(file => !file.missing).map(file => file.contentId) : [])
  const contentIds = new Set([...archiveFiles, ...contents.flatMap((content) => content.kind === 'managed' ? [content.contentId] : [])])
  const missingIds = new Set(contents.flatMap((content) => content.kind === 'missing' ? [content.dependencyId] : []))
  const dependencies = bundle.manifest.externalDependencies.filter((dependency) => missingIds.has(dependency.id) || dependency.references.some((reference) => reference.slot !== 'result'))
  const now = options.now ?? new Date().toISOString()
  // A structure-only template retains necessary graph/input results as imported
  // dependencies, not a partial native version history sidecar.
  const { transferredHistories, ...structureBundle } = bundle
  const next: PortableProjectBundle = { ...structureBundle, ...(options.includeExamples && transferredHistories ? { transferredHistories } : {}), canvas: { ...bundle.canvas, name: title, nodes }, results, materials, inputs, manifest: { ...bundle.manifest, packageId: randomUUID(), title, createdAt: now, files: [], externalDependencies: dependencies } }
  validatePortableReferenceClosure(next)
  const retained = originals.filter((original) => contentIds.has(original.content.id))
  if (new Set(retained.map((original) => original.content.id)).size !== contentIds.size) throw new WorkbenchInputError('template_original_missing', 'A required original in the blueprint closure is unavailable.')
  const requiredSlots: TemplateRequiredSlot[] = []
  const addSlot = (slot: Omit<TemplateRequiredSlot, 'id'>) => requiredSlots.push({ ...slot, id: `slot-${requiredSlots.length + 1}` })
  for (const dependency of dependencies) for (const reference of dependency.references) addSlot({ nodeId: reference.nodeId, field: reference.slot, label: dependency.label, required: true, reason: dependency.kind === 'voice_resource' ? 'rebind_voice' : 'missing_original' })
  for (const hint of next.manifest.runtimeBindingHints) {
    addSlot({ nodeId: hint.nodeId, field: 'model', label: hint.modelLabel || `${hint.mediaKind} model`, mediaKind: hint.mediaKind, required: true, reason: 'rebind_model' })
    if (hint.requiresVoiceBinding) addSlot({ nodeId: hint.nodeId, field: 'voice', label: 'Voice resource', mediaKind: 'audio', required: true, reason: 'rebind_voice' })
  }
  if (!options.includeExamples) for (const node of bundle.canvas.nodes) if ('importedSelection' in node && node.importedSelection && !requiredResults.has(refKey(node.importedSelection))) addSlot({ nodeId: node.id, field: 'example_output', label: 'Optional example output', required: false, reason: 'example_not_included' })
  return { assembled: assemblePortableProject(next, retained), requiredSlots }
}

export function createBlankCanvasBlueprint(title: string): AssembledPortableProject {
  const name = libraryName(title), now = new Date().toISOString()
  return assemblePortableProject({
    manifest: { format: PORTABLE_PROJECT_FORMAT, formatVersion: PORTABLE_PROJECT_VERSION, canvasSchema: PORTABLE_CANVAS_SCHEMA, documents: PORTABLE_PROJECT_DOCUMENTS, packageId: randomUUID(), title: name, createdAt: now, producerVersion: 'hoodmagic-desktop/1.0.1', files: [], externalDependencies: [], runtimeBindingHints: [] },
    canvas: { schema: PORTABLE_CANVAS_SCHEMA, name, viewport: { x: 0, y: 0, zoom: 1 }, nodes: [], edges: [], groups: [] }, materials: [], results: [], inputs: [],
  }, [])
}
