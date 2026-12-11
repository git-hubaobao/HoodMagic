import { libraryIdentity, libraryName, libraryRecord, libraryRevision, WorkbenchInputError } from './libraryValidation'
import { parseTemplateMetadata, templateText } from './templateValidation'

export type PurePromptTemplatePack = Readonly<{
  format: 'hoodmagic-text-templates'; formatVersion: 1; title: string
  folders: readonly { id: string; name: string; parentId: string | null; position: number }[]
  templates: readonly { id: string; title: string; description: string; prompt: string; tags: readonly string[]; favorite: boolean; folderId: string | null }[]
}>
const exactKeys = (value: Record<string, unknown>, names: readonly string[]) => {
  if (Object.keys(value).some((key) => !names.includes(key))) throw new WorkbenchInputError('unsupported_template_pack_fields', 'This text-template pack contains fields that are not part of the pure-text format.')
}
/** No interpolation, model settings, URLs, or executable content are inferred from template text. */
export function parsePurePromptTemplatePack(value: unknown): PurePromptTemplatePack {
  if (!libraryRecord(value) || value.format !== 'hoodmagic-text-templates' || value.formatVersion !== 1) throw new WorkbenchInputError('unsupported_template_pack', 'This template pack version is not supported.')
  exactKeys(value, ['format', 'formatVersion', 'title', 'folders', 'templates'])
  if (!Array.isArray(value.folders) || value.folders.length > 1000 || !Array.isArray(value.templates) || !value.templates.length || value.templates.length > 500) throw new WorkbenchInputError('template_pack_size_limit', 'A text-template pack must contain between 1 and 500 templates and at most 1,000 folders.')
  const folders = value.folders.map((entry) => {
    if (!libraryRecord(entry)) throw new WorkbenchInputError('invalid_template_pack', 'A template folder is invalid.')
    exactKeys(entry, ['id', 'name', 'parentId', 'position'])
    return { id: libraryIdentity(entry.id), name: libraryName(entry.name), parentId: entry.parentId === null ? null : libraryIdentity(entry.parentId), position: libraryRevision(entry.position) }
  })
  const known = new Map(folders.map((folder) => [folder.id, folder]))
  if (known.size !== folders.length) throw new WorkbenchInputError('duplicate_template_pack_identity', 'A template folder identity is duplicated.')
  for (const folder of folders) {
    let current = folder, depth = 0
    const seen = new Set<string>()
    while (current.parentId) {
      if (seen.has(current.id) || ++depth >= 64) throw new WorkbenchInputError('template_pack_folder_cycle', 'The template pack has a cyclic or excessively deep folder tree.')
      seen.add(current.id)
      const parent = known.get(current.parentId)
      if (!parent) throw new WorkbenchInputError('template_pack_parent_missing', 'A required template folder is not included in the pack.')
      current = parent
    }
  }
  const ids = new Set<string>()
  const templates = value.templates.map((entry) => {
    if (!libraryRecord(entry)) throw new WorkbenchInputError('invalid_template_pack', 'A prompt template is invalid.')
    exactKeys(entry, ['id', 'title', 'description', 'prompt', 'tags', 'favorite', 'folderId'])
    const id = libraryIdentity(entry.id), metadata = parseTemplateMetadata(entry)
    if (ids.has(id)) throw new WorkbenchInputError('duplicate_template_pack_identity', 'A prompt template identity is duplicated.')
    ids.add(id)
    if (metadata.folderId && !known.has(metadata.folderId)) throw new WorkbenchInputError('template_pack_parent_missing', 'A prompt template references a folder that is not included.')
    return { id, ...metadata, prompt: templateText(entry.prompt) }
  })
  const result: PurePromptTemplatePack = { format: 'hoodmagic-text-templates', formatVersion: 1, title: libraryName(value.title), folders, templates }
  if (new TextEncoder().encode(JSON.stringify(result)).byteLength > 10 * 1024 * 1024) throw new WorkbenchInputError('template_pack_size_limit', 'The template pack is larger than 10 MiB. Export smaller selections.')
  return result
}
