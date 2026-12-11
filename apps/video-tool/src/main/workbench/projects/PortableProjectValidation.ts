import { validatePortableSequenceOriginals } from './PortableSequenceOriginals'
import { parsePortableStoryboard } from '../storyboard/StoryboardPortable'
import { PORTABLE_STORYBOARD_PROJECT_VERSION, PORTABLE_STORYBOARD_CANVAS_SCHEMA, PORTABLE_STORYBOARD_DOCUMENT } from '../../../shared/workbench/portableProject'
import { parseSequenceAvTemplate } from '../../workflows/SequenceAvTemplate'
import { withPortableArchiveDiagnostics } from './PortableArchiveDiagnostics'
import { validateWorkflowArchiveDocument, sanitizeWorkflowArchiveDocument, sanitizeTextAttachments, type WorkflowDocument } from '@hoodmagic/video-core'
import { parseImportedResultContent, parseImportedResultSnapshot } from '../../../shared/workbench/importedResults'
import { PORTABLE_CANVAS_SCHEMA, PORTABLE_PROJECT_DOCUMENTS, PORTABLE_PROJECT_FORMAT, PORTABLE_PROJECT_VERSION, type PortableCanvasIntent, type PortableExternalDependency, type PortableProjectBundle, type PortableProjectInput, type PortableProjectManifest, type PortableProjectMaterial, type PortableRuntimeBindingHint } from '../../../shared/workbench/portableProject'
import { libraryIdentity, libraryName, libraryRecord, libraryRevision, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { canonicalWorkbenchJson } from '../SqliteWorkbenchRecords'
import { parseTemplateSlots, templateTags, templateText } from '../../../shared/workbench/templateValidation'
import { ProjectContainerPathIndex, projectContainerPath, PROJECT_CONTAINER_LIMITS } from './ProjectContainerPaths'
import { readStagedProjectJson, type StagedProjectContainer } from './ProjectContainerReader'
import { validatePortableReferenceClosure } from './PortableProjectIdentityMap'
import { MAX_DIRECTOR_SOURCE_BYTES, validatePortableDirectorSources } from '../director/DirectorPortableSourceValidation'
import { parsePortableTransferredHistories, validatePortableTransferredHistories } from './PortableTransferredHistory'

const fail = (code: string, message: string): never => { throw new WorkbenchInputError(code, message) }
const record = (value: unknown): Record<string, unknown> => libraryRecord(value) ? value : fail('invalid_project_document', 'A project document must be a structured object.')
const exact = (input: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []): void => {
  if (!required.every((key) => Object.hasOwn(input, key)) || Object.keys(input).some((key) => !required.includes(key) && !optional.includes(key))) fail('unsupported_project_fields', 'The project contains unknown or missing schema fields. No fields were silently discarded.')
}
const list = (value: unknown, maximum = 10_000): unknown[] => Array.isArray(value) && value.length <= maximum ? value : fail('project_collection_limit', 'A project collection is invalid or exceeds its size limit.')
const timestamp = (value: unknown): string => typeof value === 'string' && value.length < 50 && Number.isFinite(Date.parse(value)) ? value : fail('invalid_project_timestamp', 'The project timestamp is invalid.')
const mediaKind = (value: unknown): 'text' | 'image' | 'video' | 'audio' => ['text', 'image', 'video', 'audio'].includes(String(value)) ? value as 'text' | 'image' | 'video' | 'audio' : fail('invalid_project_media', 'A project media kind is unsupported.')
const mime = (value: unknown): string => typeof value === 'string' && /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/iu.test(value) ? value : fail('invalid_project_mime', 'The project MIME type is invalid.')
const unique = (values: readonly { id: string }[], label: string): void => { if (new Set(values.map((value) => value.id)).size !== values.length) fail('duplicate_project_identity', `The project contains duplicate ${label} identities.`) }

export function parsePortableProjectManifest(value: unknown): PortableProjectManifest {
  const input = record(value)
  exact(input, ['format', 'formatVersion', 'packageId', 'title', 'createdAt', 'producerVersion', 'canvasSchema', 'documents', 'files', 'externalDependencies', 'runtimeBindingHints'], ['blueprint', 'sequenceAv'])
  const modern = input.formatVersion === PORTABLE_STORYBOARD_PROJECT_VERSION
  const schema = modern ? PORTABLE_STORYBOARD_CANVAS_SCHEMA : PORTABLE_CANVAS_SCHEMA
  const documents = modern ? { ...PORTABLE_PROJECT_DOCUMENTS, storyboards: PORTABLE_STORYBOARD_DOCUMENT } : PORTABLE_PROJECT_DOCUMENTS
  if (input.format !== PORTABLE_PROJECT_FORMAT || (!modern && input.formatVersion !== PORTABLE_PROJECT_VERSION) || input.canvasSchema !== schema) return fail('unsupported_project_version', 'This project uses an unsupported format or canvas schema version.')
  if (canonicalWorkbenchJson(input.documents) !== canonicalWorkbenchJson(documents)) return fail('unsupported_project_documents', 'The project document layout is unsupported.')
  const index = new ProjectContainerPathIndex(), declared = new Set<string>()
  let total = 0
  const files = list(input.files, PROJECT_CONTAINER_LIMITS.entries - 1).map((value) => {
    const file = record(value); exact(file, ['path', 'role', 'mimeType', 'sha256', 'sizeBytes'])
    const path = index.add(file.path, false)
    if (path === 'manifest.json' || declared.has(path) || !['original', 'text', 'scene', 'preview', 'metadata'].includes(String(file.role)) || typeof file.sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(file.sha256)) return fail('invalid_project_file', 'The project file index contains an invalid path, role or checksum.')
    const sizeBytes = libraryRevision(file.sizeBytes); total += sizeBytes
    if (sizeBytes > PROJECT_CONTAINER_LIMITS.fileBytes || total > PROJECT_CONTAINER_LIMITS.totalBytes || (path.endsWith('.json') && sizeBytes > PROJECT_CONTAINER_LIMITS.jsonBytes)) return fail('project_size_limit', 'The project file index exceeds supported byte limits.')
    declared.add(path)
    return { path, role: file.role as PortableProjectManifest['files'][number]['role'], mimeType: mime(file.mimeType), sha256: file.sha256, sizeBytes }
  })
  for (const path of Object.values(documents)) if (!declared.has(path)) return fail('project_document_missing', 'A required project document was not declared in the manifest.')
  const externalDependencies = list(input.externalDependencies).map((value): PortableExternalDependency => {
    const dependency = record(value); exact(dependency, ['id', 'kind', 'label', 'reason', 'references'])
    if (!['missing_original', 'remote_asset', 'provider_asset', 'private_link', 'voice_resource'].includes(String(dependency.kind))) return fail('invalid_external_dependency', 'An external project dependency is unsupported.')
    return { id: libraryIdentity(dependency.id), kind: dependency.kind as PortableExternalDependency['kind'], label: libraryName(dependency.label), reason: libraryName(dependency.reason), references: list(dependency.references, 1000).map((value) => { const reference = record(value); exact(reference, ['nodeId', 'slot']); return { nodeId: libraryIdentity(reference.nodeId), slot: libraryIdentity(reference.slot) } }) }
  })
  unique(externalDependencies, 'external dependency')
  const runtimeBindingHints = list(input.runtimeBindingHints, 1000).map((value): PortableRuntimeBindingHint => {
    const hint = record(value); exact(hint, ['nodeId', 'mediaKind', 'requiredCapabilities'], ['providerLabel', 'modelLabel', 'requiresVoiceBinding'])
    if (hint.requiresVoiceBinding !== undefined && typeof hint.requiresVoiceBinding !== 'boolean') return fail('invalid_binding_hint', 'A runtime binding hint has an invalid voice-binding flag.')
    return { nodeId: libraryIdentity(hint.nodeId), mediaKind: mediaKind(hint.mediaKind), requiredCapabilities: list(hint.requiredCapabilities, 32).map((capability) => libraryName(capability)),
      ...(hint.providerLabel === undefined ? {} : { providerLabel: libraryName(hint.providerLabel) }), ...(hint.modelLabel === undefined ? {} : { modelLabel: libraryName(hint.modelLabel) }), ...(hint.requiresVoiceBinding === undefined ? {} : { requiresVoiceBinding: hint.requiresVoiceBinding }),
    }
  })
  if (new Set(runtimeBindingHints.map((hint) => hint.nodeId)).size !== runtimeBindingHints.length) return fail('duplicate_binding_hint', 'A generation node has duplicate runtime binding hints.')
  let blueprint: PortableProjectManifest['blueprint']
  if (input.blueprint !== undefined) {
    const info = record(input.blueprint)
    exact(info, ['format', 'version', 'description', 'tags', 'favorite', 'includesExamples', 'requiredSlots'])
    if (info.format !== 'hoodmagic-canvas-template/1' || typeof info.favorite !== 'boolean' || typeof info.includesExamples !== 'boolean' || libraryRevision(info.version) < 1) return fail('invalid_template_metadata', 'The exported Canvas template metadata is invalid.')
    blueprint = { format: 'hoodmagic-canvas-template/1', version: Number(info.version), description: templateText(info.description, 8192), tags: templateTags(info.tags), favorite: info.favorite, includesExamples: info.includesExamples, requiredSlots: parseTemplateSlots(info.requiredSlots) }
  }
  return { format: PORTABLE_PROJECT_FORMAT, formatVersion: modern ? PORTABLE_STORYBOARD_PROJECT_VERSION : PORTABLE_PROJECT_VERSION, packageId: libraryIdentity(input.packageId), title: libraryName(input.title), createdAt: timestamp(input.createdAt), producerVersion: libraryIdentity(input.producerVersion), canvasSchema: schema, documents, files, externalDependencies, runtimeBindingHints, ...(blueprint ? { blueprint } : {}), ...(input.sequenceAv === undefined ? {} : { sequenceAv: parseSequenceAvTemplate(input.sequenceAv) }) }
}

export function portableCanvasAsWorkflow(canvas: PortableCanvasIntent, ids: { workspaceItemId: string; workflowId: string }, createdAt: string): WorkflowDocument {
  return { id: ids.workflowId, projectId: ids.workspaceItemId, name: canvas.name, version: 1, revision: 0, viewport: { ...canvas.viewport }, nodes: structuredClone([...canvas.nodes]), edges: structuredClone([...canvas.edges]), ...(canvas.archivedEdges ? { archivedEdges: structuredClone([...canvas.archivedEdges]) } : {}), groups: structuredClone([...canvas.groups]), createdAt, updatedAt: createdAt }
}
export function parsePortableCanvas(value: unknown): PortableCanvasIntent {
  const input = record(value); exact(input, ['schema', 'name', 'viewport', 'nodes', 'edges', 'groups'], ['archivedEdges'])
  if (input.schema !== PORTABLE_CANVAS_SCHEMA && input.schema !== PORTABLE_STORYBOARD_CANVAS_SCHEMA) return fail('unsupported_canvas_schema', 'This portable Canvas schema is unsupported.')
  list(input.nodes, 1000); list(input.edges, 10_000); list(input.groups, 1000)
  if (input.schema === PORTABLE_CANVAS_SCHEMA && (input.nodes as unknown[]).some(node => libraryRecord(node) && (node.type === 'storyboard_source' || libraryRecord(node.data) && node.data.storyboardInput !== undefined))) return fail('unsupported_canvas_schema', 'Storyboard semantics require canvas-intent/2.')
  const raw = input as unknown as PortableCanvasIntent
  const archived = sanitizeWorkflowArchiveDocument(portableCanvasAsWorkflow(raw, { workflowId: 'portable-canvas', workspaceItemId: 'portable-canvas' }, '2020-01-01T00:00:00.000Z'))
  if (!archived) return fail('invalid_portable_canvas', 'The project document cannot be safely represented as a Canvas archive.')
  const canvas: PortableCanvasIntent = { ...raw, nodes: archived.nodes, edges: archived.edges, ...(archived.archivedEdges ? { archivedEdges: archived.archivedEdges } : {}), groups: archived.groups ?? [] }
  const validation = validateWorkflowArchiveDocument(archived)
  if (!validation.ok) return fail('invalid_portable_canvas', `The project graph is invalid: ${validation.issues.slice(0, 3).map((issue) => issue.code).join(', ')}.`)
  for (const archivedNode of canvas.nodes) {
    const node = archivedNode.type === 'compatibility' && libraryRecord(archivedNode.data.archive.payload.data)
      ? { type: archivedNode.data.archive.originalType, data: archivedNode.data.archive.payload.data } : archivedNode
    if (['image_result', 'video_result', 'audio_result'].includes(node.type)) return fail('nonportable_result_node', 'Historical output nodes must use imported content snapshots, not local generation-run identities.')
    if (node.type === 'text_generation' && (node.data.model !== '' || node.data.providerId !== '' || node.data.output !== undefined)) return fail('nonportable_text_execution', 'A portable text node must keep editable text but not live model or generation selection identities.')
    if (['text_generation', 'image_generation', 'video_generation', 'audio_generation'].includes(node.type)) {
      const data = node.data as Record<string, unknown>
      for (const key of ['modelConfigId', 'providerProfileId', 'providerId', 'provider', 'model', 'selectedRunId', 'selectedOutputId', 'selection', 'outputAssetId', 'outputUrl', 'requiredCapability']) if (Object.hasOwn(data, key) && data[key] !== '') return fail('nonportable_runtime_binding', 'The project graph contains a live model, transport or execution identity instead of a rebind hint.')
    }
  }
  if ([...canvas.edges, ...(canvas.archivedEdges ?? [])].some((edge) => edge.binding?.mode === 'pinned')) return fail('nonportable_execution_binding', 'Portable pinned edges must reference imported snapshots, never local generation runs.')
  return structuredClone(canvas)
}

export function parsePortableMaterials(value: unknown): PortableProjectMaterial[] {
  const input = record(value); exact(input, ['version', 'materials']); if (input.version !== 1) return fail('unsupported_material_schema', 'This project material schema is unsupported.')
  const materials = list(input.materials).map((value): PortableProjectMaterial => {
    const item = record(value); exact(item, ['id', 'name', 'mediaKind', 'content'], ['fromResult', 'directorExportId', 'libraryOrigin'])
    if (item.libraryOrigin !== undefined && item.libraryOrigin !== 'local' && item.libraryOrigin !== 'cloud') return fail('invalid_library_origin', 'The recorded library origin is invalid.')
    let fromResult: PortableProjectMaterial['fromResult']
    if (item.fromResult !== undefined) { const ref = record(item.fromResult); exact(ref, ['snapshotId', 'outputId']); fromResult = { snapshotId: libraryIdentity(ref.snapshotId), outputId: libraryIdentity(ref.outputId) } }
    return { id: libraryIdentity(item.id), name: libraryName(item.name), mediaKind: mediaKind(item.mediaKind), content: parseImportedResultContent(item.content), ...(fromResult ? { fromResult } : {}), ...(item.directorExportId === undefined ? {} : { directorExportId: libraryIdentity(item.directorExportId) }), ...(item.libraryOrigin ? { libraryOrigin: item.libraryOrigin } : {}) }
  })
  unique(materials, 'material'); return materials
}
const inputDescriptorKeys = new Set(['inputId', 'contentHash', 'contentIdentity', 'mimeType', 'width', 'height', 'sizeBytes', 'characterCount', 'kind', 'name', 'extension', 'schemaVersion', 'sourceAssetId', 'sourceKind', 'documentRevision', 'documentId', 'sourceIdentity', 'durationSeconds', 'processing', 'format', 'pageCount'])
export function parsePortableInputs(value: unknown): PortableProjectInput[] {
  const input = record(value); exact(input, ['version', 'inputs']); if (input.version !== 1) return fail('unsupported_input_schema', 'This project input schema is unsupported.')
  const inputs = list(input.inputs).map((value): PortableProjectInput => {
    const item = record(value); exact(item, ['inputId', 'kind', 'name', 'content', 'descriptor'])
    if (!['image', 'markdown', 'document', 'video', 'audio', 'video_document', 'video_annotation', 'scene', 'transfer_original'].includes(String(item.kind))) return fail('unsupported_project_input', 'The project contains an unsupported attachment kind.')
    const descriptor = record(item.descriptor)
    const media = item.kind === 'video' || item.kind === 'audio'
    if (Object.keys(descriptor).length > 24 || Object.entries(descriptor).some(([key, value]) => !inputDescriptorKeys.has(key) || (key === 'processing' && media ? false : !['string', 'number', 'boolean'].includes(typeof value)) || (typeof value === 'number' && !Number.isFinite(value)) || (typeof value === 'string' && value.length > 1000))) return fail('invalid_project_input_descriptor', 'The project attachment descriptor contains private or unsupported data.')
    if (media || item.kind === 'document') {
      const attachment = sanitizeTextAttachments([descriptor])?.[0]
      if (!attachment || attachment.kind !== item.kind || attachment.inputId !== item.inputId)
        return fail('invalid_project_input_descriptor', 'The media input identity or processing instruction is invalid.')
    }
    return { inputId: libraryIdentity(item.inputId), kind: item.kind as PortableProjectInput['kind'], name: libraryName(item.name), content: parseImportedResultContent(item.content), descriptor: descriptor as PortableProjectInput['descriptor'] }
  })
  if (new Set(inputs.map((input) => `${input.kind}:${input.inputId}`)).size !== inputs.length) return fail('duplicate_project_input', 'The project contains duplicate attachment identities.')
  return inputs
}

export async function validateStagedPortableProject(staged: StagedProjectContainer): Promise<PortableProjectBundle> {
  const manifest = parsePortableProjectManifest(await readStagedProjectJson(staged, 'manifest.json'))
  const declared = new Set(manifest.files.map((file) => file.path))
  for (const file of manifest.files) {
    const actual = staged.files.get(file.path)
    if (!actual) return fail('project_file_integrity_failed', `Missing project object ${file.path}.`)
    if (actual.sizeBytes !== file.sizeBytes || actual.sha256 !== file.sha256)
      return fail('project_file_integrity_failed', `SHA-256 or size mismatch for project object ${file.path}.`)
  }
  for (const path of staged.files.keys()) {
    projectContainerPath(path)
    if (path !== 'manifest.json' && !declared.has(path) && !/(?:^|\/)(?:\.DS_Store|Thumbs\.db)$/u.test(path)) return fail('undeclared_project_file', 'The project includes files that are not declared in its manifest.')
  }
  const [canvas, resultsValue, materials, inputs] = await Promise.all([
    readStagedProjectJson(staged, manifest.documents.canvas).then(parsePortableCanvas), readStagedProjectJson(staged, manifest.documents.results),
    readStagedProjectJson(staged, manifest.documents.materials).then(parsePortableMaterials), readStagedProjectJson(staged, manifest.documents.inputs).then(parsePortableInputs),
  ])
  const resultDocument = record(resultsValue); exact(resultDocument, ['version', 'snapshots'], ['transferredHistories']); if (resultDocument.version !== 1 && resultDocument.version !== 2 && resultDocument.version !== 3) return fail('unsupported_result_schema', 'This imported result schema is unsupported.')
  const results = list(resultDocument.snapshots).map(parseImportedResultSnapshot)
  if (canvas.schema !== manifest.canvasSchema) return fail('unsupported_canvas_schema', 'Canvas and manifest schemas disagree.')
  const storyboards = manifest.documents.storyboards ? parsePortableStoryboard(await readStagedProjectJson(staged, manifest.documents.storyboards)) : undefined
  const bundle = { manifest, canvas, results, materials, inputs, ...(storyboards ? { storyboards } : {}), ...(resultDocument.transferredHistories === undefined ? {} : { transferredHistories: parsePortableTransferredHistories(resultDocument.transferredHistories) }) }
  validatePortableBundleRelationships(bundle)
  await validatePortableDirectorSources(bundle, (input) => {
    if (input.content.kind !== 'managed' || input.content.sizeBytes > MAX_DIRECTOR_SOURCE_BYTES) return fail('project_scene_source_missing', 'The scene source is missing or exceeds the portable limit.')
    return readStagedProjectJson(staged, `blobs/${input.content.contentId}`)
  })
  return withPortableArchiveDiagnostics(bundle)
}

/** Shared by inspected containers and immutable templates; no filesystem or remote side effects. */
export function validatePortableBundleRelationships(bundle: PortableProjectBundle): void {
  const { manifest, canvas, results, materials, inputs } = bundle
  if ((manifest.formatVersion === 2) !== Boolean(bundle.storyboards)) return fail('project_storyboard_missing', 'Storyboard document layout does not match the manifest version.')
  if (bundle.storyboards) parsePortableStoryboard(bundle.storyboards)
  const books = new Map((bundle.storyboards?.books ?? []).map(item => [item.document.book.bookId, item]))
  for (const node of canvas.nodes) {
    if (node.type === 'storyboard_source') {
      const book = books.get(node.data.bookId)
      if (!book || node.data.rowScope.kind === 'selected' && node.data.rowScope.rowIds.some(id => !book.document.rows.some(row => row.rowId === id))) fail('project_storyboard_reference_missing', 'A storyboard node refers to an undeclared book or row.')
    }
    if (node.type === 'video_generation' && node.data.storyboardInput) {
      if (node.data.storyboardInput.overrides.configuration?.modelConfigId) fail('nonportable_runtime_binding', 'A storyboard override must be rebound locally.')
      // Navigation hints retain document closure, never create edges or execution authority.
      const hint = node.data.storyboardInput.source
      if (hint) {
        const book = books.get(hint.bookId)
        if (!book || !book.document.rows.some(row => row.rowId === hint.rowId)) fail('project_storyboard_reference_missing', 'A storyboard recovery hint refers to an undeclared book or row.')
      }
      const snapshotId = node.data.storyboardInput.retainedSnapshotId
      if (snapshotId) {
        const snapshot = [...books.values()].flatMap(b => b.snapshots).find(s => s.snapshotId === snapshotId)
        const owner = snapshot?.snapshot.canvasOwner
        if (!snapshot || !libraryRecord(owner) || owner.nodeId !== node.id) fail('project_storyboard_reference_missing', 'A retained snapshot does not belong to this Canvas node.')
      }
      const local = node.data.storyboardInput.localDraft
      if (local) for (const key of ['modelConfigId','provider','model','selectedRunId','selection']) if (key in local && (local as Record<string,unknown>)[key]) fail('nonportable_runtime_binding', 'A storyboard local draft contains a live model or run identity.')
    }
  }
  for (const edge of [...canvas.edges, ...(canvas.archivedEdges ?? [])]) if (edge.binding?.mode === 'storyboard_row') {
    const binding=edge.binding, book=books.get(binding.bookId), source=canvas.nodes.find(node=>node.id===edge.sourceNodeId)
    if(!book || !book.document.rows.some(row=>row.rowId===binding.rowId) || source?.type!=='storyboard_source' || source.data.bookId!==edge.binding.bookId || edge.sourceHandle!=='shot:'+edge.binding.rowId) fail('project_storyboard_reference_missing','A shot binding does not close over its source document.')
  }
  unique(results, 'snapshot')
  const outputIds = new Set<string>(), nodes = new Set(canvas.nodes.map((node) => node.id)), dependencies = new Set(manifest.externalDependencies.map((item) => item.id))
  const validateContent = (content: PortableProjectMaterial['content']): void => {
    if (content.kind === 'missing') { if (!dependencies.has(content.dependencyId)) fail('undeclared_external_dependency', 'A missing original was not declared as an external dependency.'); return }
    const path = `blobs/${content.contentId}`, file = manifest.files.find((file) => file.path === path)
    if (!file || file.sha256 !== content.sha256 || file.mimeType !== content.mimeType || file.sizeBytes !== content.sizeBytes || !['original', 'text', 'scene'].includes(file.role)) fail('project_original_missing', `A required original has no matching file ${path}.`)
  }
  for (const content of bundle.storyboards?.contents ?? []) validateContent(content)
  for (const snapshot of results) {
    if (snapshot.workflowId !== 'portable-canvas' || snapshot.workspaceItemId !== 'portable-canvas') return fail('invalid_portable_owner', 'Historical snapshots must use the portable Canvas owner, not a local workspace identity.')
    for (const output of snapshot.outputs) { if (outputIds.has(output.id)) return fail('duplicate_project_output', 'Two imported snapshots share a mutable output identity.'); outputIds.add(output.id); validateContent(output.content) }
  }
  validatePortableSequenceOriginals(bundle)
  for (const material of materials) validateContent(material.content)
  for (const input of inputs) validateContent(input.content)
  for (const node of canvas.nodes) if (node.type === 'compatibility') for (const file of node.data.archive.files ?? [])
    if (file.missing) {
      const record = inputs.find(input => input.kind === 'transfer_original' && input.inputId === file.contentId)
      if (!record || record.content.kind !== 'missing') fail('undeclared_external_dependency', 'A missing archived original must have an explicit missing-input record.')
    } else validateContent({ kind: 'managed', ...file })
  const sceneIds = new Set(inputs.filter((input) => input.kind === 'scene').map((input) => input.inputId))
  for (const result of results) if (result.directorExportId && (!sceneIds.has(result.directorExportId) || !['image', 'video'].includes(result.mediaKind) || result.outputs.some((output) => output.content.kind !== 'managed'))) return fail('project_scene_dependency_missing', 'A director result must include its scene and verified original, not a remote or missing placeholder.')
  for (const material of materials) {
    if (material.directorExportId && (!sceneIds.has(material.directorExportId) || !['image', 'video'].includes(material.mediaKind) || material.content.kind !== 'managed')) return fail('project_scene_dependency_missing', 'A director material must include its scene and verified original.')
    if (material.fromResult) {
      const result = results.find((result) => result.id === material.fromResult!.snapshotId)
      if (result?.directorExportId !== material.directorExportId) return fail('project_scene_source_mismatch', 'A result material must preserve the same frozen director source as its originating result.')
    }
  }
  const storyboardSources=bundle.storyboards?.books.flatMap(book=>book.versions.flatMap(version=>version.mediaSource?.director?[version.mediaSource.director.exportId]:[]))??[]
  for(const exportId of storyboardSources)if(!sceneIds.has(exportId))fail('project_scene_dependency_missing','A storyboard Director source is not declared.')
  for (const sceneId of sceneIds) if (!results.some((result) => result.directorExportId === sceneId) && !materials.some((material) => material.directorExportId === sceneId) && !storyboardSources.includes(sceneId)) return fail('project_scene_owner_missing', 'A scene source has no typed owner in this project.')
  if (manifest.blueprint?.requiredSlots.some((slot) => !nodes.has(slot.nodeId))) return fail('template_slot_owner_missing', 'An exported template input slot points to a missing node.')
  // Missing/obsolete hint owners are retained archival intent, not a package integrity error.
  for (const node of canvas.nodes) {
    const textNode = 'materialOrigin' in node && node.materialOrigin ? node.materialOrigin.node : node
    if (textNode.type === 'text_generation') {
      for (const attachment of textNode.data.attachments ?? []) {
        if (attachment.kind !== 'video' && attachment.kind !== 'audio' && attachment.kind !== 'document') continue
        const input = inputs.find((input) => input.kind === attachment.kind && input.inputId === attachment.inputId)
        if (!input || input.descriptor.contentHash !== attachment.contentHash ||
          input.descriptor.sizeBytes !== attachment.sizeBytes ||
          (input.content.kind === 'managed' && (input.content.sha256 !== attachment.contentHash || input.content.sizeBytes !== attachment.sizeBytes)))
          return fail('project_input_descriptor_mismatch', 'A text media attachment has no matching portable original or declared missing dependency.')
      }
    }
    if (node.type === 'video_generation') for (const data of [node.data, ...Object.values(node.data.videoOperationDrafts ?? {})])
      for (const slot of data.frameInputs?.slots ?? []) {
        if (slot.source.kind === 'generation_artifact') return fail('nonportable_frame_source', 'A frame selection contains a live local run identity.')
      }
  }
  validatePortableReferenceClosure(bundle)
  validatePortableTransferredHistories(bundle)
}

