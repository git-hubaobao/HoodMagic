import { libraryName, parseLibraryListQuery, parseLibraryMutation } from '../../../shared/workbench/libraryValidation'
import { parseTemplateMetadata, parseTemplateQuery, templateText } from '../../../shared/workbench/templateValidation'
import { CreativeDomainInputError, validateNativeDomainSchema, type NativeDomainJsonSchema as Schema } from './CreativeDomainToolContract'

const str = (maximum: number, minimum = 0): Schema => ({ type: 'string', minLength: minimum, maxLength: maximum })
const id: Schema = { ...str(240, 1), pattern: '^[^\\u0000-\\u001f\\u007f]+$' }
const name: Schema = { ...str(240, 1), pattern: '^[^\\u0000-\\u001f\\u007f]+$' }
const revision: Schema = { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER }, bool: Schema = { type: 'boolean' }
const obj = (properties: Record<string, Schema>, required: readonly string[] = Object.keys(properties)): Schema => ({ type: 'object', properties, required, additionalProperties: false })
const arr = (items: Schema, maxItems: number, minItems = 0): Schema => ({ type: 'array', items, minItems, maxItems })
const e = (values: readonly string[]): Schema => ({ type: 'string', enum: values })
const nullableId: Schema = { type: ['string', 'null'], minLength: 1, maxLength: 240, pattern: '^[^\\u0000-\\u001f\\u007f]+$' }
const scope: Schema = { oneOf: [obj({ kind: { const: 'local' } }), obj({ kind: { const: 'cloud' }, connectionId: id })] }
const metadata: Schema = obj({ title: name, description: str(8192), tags: arr(str(120, 1), 50), favorite: bool, folderId: nullableId })
const destination: Schema = { oneOf: [obj({ kind: { const: 'new_canvas' } }), obj({ kind: { const: 'current_canvas' }, workspaceItemId: id, workflowId: id, expectedRevision: revision })] }
const selection = { placementIds: arr(id, 500, 1), expectedRevisions: arr(revision, 500, 1) }
const variant = (type: string, fields: Record<string, Schema>): Schema => obj({ type: { const: type }, ...fields })
const mutations = [
  variant('set_entry_category', { entryId: id, expectedRevision: revision, category: { const: 'portrait' }, included: bool }),
  variant('rename_entry', { entryId: id, expectedRevision: revision, title: name }),
  variant('create_folder', { scope, parentId: nullableId, name }),
  variant('rename_folder', { folderId: id, expectedRevision: revision, name }),
  variant('move_folder', { folderId: id, expectedRevision: revision, parentId: nullableId, position: revision }),
  variant('delete_folder', { folderId: id, expectedRevision: revision, mode: e(['empty_only', 'move_to_root', 'trash_contents']), confirmedPlacementCount: revision, expectedImpactFingerprint: { type: 'string', pattern: '^[a-f0-9]{64}$' } }),
  variant('move_placements', { ...selection, folderId: nullableId }), variant('trash_placements', selection), variant('restore_placements', selection),
]
const mutationFields: Record<string, Schema> = { ...Object.assign({}, ...mutations.map(item => item.properties)), type: e(mutations.map(item => ((item.properties as Record<string, Schema>).type!.const as string))) }

/** Advertised roots and pre-effect validation use the same closed structures.
 * Main adds operation identity and authority only after this pure boundary. */
export const nativeAssetToolInputSchemas: Readonly<Record<string, Schema>> = {
  project_create_task: obj({ kind: e(['chat', 'canvas']), title: name }), project_list_tasks: obj({}),
  library_search: obj({ scope, category: e(['all', 'text', 'image', 'video', 'audio', 'other']), folderId: nullableId, search: str(500), cursor: str(2048, 1), limit: { type: 'integer', minimum: 1, maximum: 100 }, recursive: bool, trash: bool }, ['scope']),
  library_folder_impact: obj({ folderId: id }),
  library_import: obj({ grantId: id, relativePaths: arr(str(2048, 1), 500, 1) }),
  library_text: obj({ title: name, content: str(1_000_000), format: e(['plain', 'markdown']), folderId: nullableId }),
  library_preview: obj({ entryId: id, placementId: id }), library_export: obj({ entryId: id, placementId: id }),
  library_prepare_asset: obj({ entryId: id, placementId: id, expectedEntryRevision: revision, expectedPlacementRevision: revision }),
  library_mutate: { ...obj(mutationFields, ['type']), oneOf: mutations }, library_upload: obj({ entryIds: arr(id, 500, 1), connectionId: id, folderId: nullableId }),
  library_imports: obj({}), library_import_cancel: obj({ batchId: id }),
  template_search: obj({ kind: e(['prompt', 'canvas']), search: str(2048), cursor: str(2048, 1), limit: { type: 'integer', minimum: 1, maximum: 100 }, folderId: nullableId }, []),
  template_read: obj({ templateId: id, version: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER } }, ['templateId']),
  template_apply: obj({ templateId: id, version: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER }, title: name, destination, slotBindings: { type: 'array', minItems: 1, maxItems: 999, items: obj({ slotId: id, assetId: id }, ['slotId', 'assetId']) } }, ['templateId', 'version', 'title']),
  template_save_prepare: obj({ workspaceItemId: id, expectedGraphRevision: revision, metadata, includeExamples: bool, templateId: id, expectedTemplateRevision: revision }, ['workspaceItemId', 'expectedGraphRevision', 'metadata']),
  template_save_commit: obj({ preparedOperationId: id }),
  project_publish_canvas: obj({ preparedOperationId: id, title: name, confirmedExternalDependencyIds: arr(id, 10000) }, ['preparedOperationId']),
  project_canvas_export_prepare: obj({ workspaceItemId: id, expectedRevision: revision, format: e(['folder', 'zip']) }),
  project_canvas_export: obj({ workspaceItemId: id, expectedRevision: revision, format: e(['folder', 'zip']), allowExternalDependencies: bool }, ['workspaceItemId', 'expectedRevision', 'format']),
  project_canvas_import_inspect: obj({ format: e(['folder', 'zip']), destination }, ['format']),
  project_canvas_import_read: obj({ preparedOperationId: id }), models_available: obj({}),
}

/** Flat field merge keeps the existing registry's early unknown-field check.
 * Catalogs must use the complete root above for conditional required fields. */
export const nativeAssetToolFields: Readonly<Record<string, Readonly<Record<string, Schema>>>> = Object.fromEntries(Object.entries(nativeAssetToolInputSchemas).map(([tool, schema]) => [tool, schema.properties ?? { ...Object.assign({}, ...mutations.map(item => item.properties)), type: e(mutations.map(item => ((item.properties as Record<string, Schema>).type!.const as string))) }]))

const at = (path: string, action: () => unknown): void => {
  try { action() } catch (error) { if (error instanceof CreativeDomainInputError) throw error; throw new CreativeDomainInputError(path, error instanceof Error ? error.message : 'Invalid native asset input.') }
}
export function validateNativeAssetToolInput(tool: string, input: Readonly<Record<string, unknown>>): void {
  const schema = nativeAssetToolInputSchemas[tool]
  if (!schema) return
  validateNativeDomainSchema(schema, input)
  for (const field of ['title', 'name']) if (input[field] !== undefined) at(`$.${field}`, () => libraryName(input[field]))
  if (tool === 'library_search') at('$.scope', () => parseLibraryListQuery(input))
  if (tool === 'template_search') at('$.search', () => parseTemplateQuery(input))
  if (tool === 'template_save_prepare') {
    const value = input.metadata as Record<string, unknown>
    at('$.metadata.title', () => libraryName(value.title)); at('$.metadata.description', () => templateText(value.description, 8192))
    at('$.metadata', () => parseTemplateMetadata(value))
    if ((input.templateId === undefined) !== (input.expectedTemplateRevision === undefined)) throw new CreativeDomainInputError(input.templateId === undefined ? '$.templateId' : '$.expectedTemplateRevision', 'Updating a template requires its exact identity and current revision together.')
  }
  if (tool === 'library_mutate') {
    if (Array.isArray(input.placementIds)) {
      if (new Set(input.placementIds).size !== input.placementIds.length) throw new CreativeDomainInputError('$.placementIds', 'Select each native placement once.')
      if (input.placementIds.length !== (input.expectedRevisions as unknown[]).length) throw new CreativeDomainInputError('$.expectedRevisions', 'Each selected placement requires its exact revision.')
    }
    at('$', () => parseLibraryMutation({ ...input, operationId: 'schema-validation' }))
  }
  if (tool === 'library_import') (input.relativePaths as string[]).forEach((path, index) => {
    if (/^(?:[A-Za-z]:|[\\/])|(?:^|[\\/])\.\.(?:[\\/]|$)|\u0000/u.test(path)) throw new CreativeDomainInputError(`$.relativePaths[${index}]`, 'Use a relative path inside the existing directory grant.')
  })
  if (tool === 'library_text' && (input.content as string).includes('\u0000')) throw new CreativeDomainInputError('$.content', 'Managed text cannot contain null characters.')
  if (tool === 'library_upload' && new Set(input.entryIds as string[]).size !== (input.entryIds as string[]).length) throw new CreativeDomainInputError('$.entryIds', 'Select each native entry once.')
}
