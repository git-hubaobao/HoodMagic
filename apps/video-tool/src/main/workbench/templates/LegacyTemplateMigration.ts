import { createHash } from 'node:crypto'
import { withContentPublication } from '../../persistence/ContentPublicationGate'
import type { VideoToolDataStore } from '../../videoToolDataStore'
import type { WorkbenchLibraryService } from '../library/WorkbenchLibraryService'
import type { WorkbenchStorePort } from '../WorkbenchStoreContracts'
import type { LegacyTemplateMigration as MigrationInput } from './TemplateStoreContracts'
import { libraryIdentity, libraryName, libraryRecord, libraryRevision, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { templateTags, templateText } from '../../../shared/workbench/templateValidation'

type LegacySource = Awaited<ReturnType<VideoToolDataStore['readPromptTemplateMigrationSnapshot']>>
const migrationOwner = (id: string) => `template-migration:${createHash('sha256').update(id).digest('hex')}`

export class LegacyTemplateMigration {
  constructor(private readonly d: {
    dataDirectory: string; store: WorkbenchStorePort; library: WorkbenchLibraryService
    readSource(): Promise<LegacySource>; reportFailure?(code: string): void
  }) {}
  async run(): Promise<{ migratedTemplates: number; migratedFolders: number }> {
    await this.d.library.initialize()
    await this.d.library.sources.sync(true)
    return withContentPublication(this.d.dataDirectory, async () => {
      const source = await this.d.readSource()
      if (source.categories.length > 10000 || source.templates.length > 100000) throw new WorkbenchInputError('template_migration_size_limit', 'The original template collection exceeds the supported migration size. It has not been changed.')
      const folders = source.categories.map((value): MigrationInput['folders'][number] => {
        if (!libraryRecord(value)) throw new WorkbenchInputError('legacy_template_invalid', 'A legacy category is invalid. The original collection was preserved.')
        return { legacyId: libraryIdentity(value.id), parentLegacyId: value.parentId === null || value.parentId === undefined ? null : libraryIdentity(value.parentId), name: libraryName(value.name), position: value.sortOrder === undefined ? 0 : libraryRevision(value.sortOrder), compatibility: structuredClone(value) }
      })
      const ids = source.templates.map((value) => {
        if (!libraryRecord(value)) throw new WorkbenchInputError('legacy_template_invalid', 'A legacy template is invalid. The original collection was preserved.')
        return libraryIdentity(value.id)
      })
      if (new Set(ids).size !== ids.length || new Set(folders.map((folder) => folder.legacyId)).size !== folders.length) throw new WorkbenchInputError('duplicate_legacy_template', 'The original library contains duplicate template or category identities.')
      let migratedFolders = 0, migratedTemplates = 0
      // Topological order is required across bounded worker transactions as well.
      const byId = new Map(folders.map((folder) => [folder.legacyId, folder]))
      const ordered: typeof folders = [], visited = new Set<string>(), visiting = new Set<string>()
      const visit = (id: string, depth: number) => {
        if (visited.has(id)) return
        if (visiting.has(id) || depth >= 64) throw new WorkbenchInputError('legacy_template_folder_cycle', 'The original category tree is cyclic or too deep. It has not been changed.')
        const folder = byId.get(id)
        if (!folder) throw new WorkbenchInputError('legacy_template_parent_missing', 'A referenced legacy category is missing. It has not been removed from the source.')
        visiting.add(id)
        if (folder.parentLegacyId) visit(folder.parentLegacyId, depth + 1)
        visiting.delete(id); visited.add(id); ordered.push(folder)
      }
      for (const id of byId.keys()) visit(id, 0)
      for (let offset = 0; offset < ordered.length; offset += 500) {
        const result = await this.d.store.workbench({ type: 'templateMigrateLegacy', input: { folders: ordered.slice(offset, offset + 500), templates: [] } })
        migratedFolders += result.migratedFolders
      }
      for (let offset = 0; offset < source.templates.length; offset += 100) {
        const batchIds = ids.slice(offset, offset + 100)
        const known = new Set(await this.d.store.workbench({ type: 'templateLegacyIds', input: { kind: 'prompt', ids: batchIds } }))
        const batch: MigrationInput['templates'][number][] = []
        const owners: string[] = []
        for (let index = offset; index < Math.min(offset + 100, source.templates.length); index++) {
          const id = ids[index]!, ownerId = migrationOwner(id)
          if (known.has(id)) {
            // This also releases a stale migration pin if the SQL commit succeeded
            // immediately before the previous process lost its acknowledgement.
            await this.release(ownerId)
            continue
          }
          const raw = source.templates[index] as Record<string, unknown>
          if (typeof raw.isFavorite !== 'boolean' || typeof raw.createdAt !== 'string' || !Number.isFinite(Date.parse(raw.createdAt))) throw new WorkbenchInputError('legacy_template_invalid', 'The original template metadata is invalid and has been preserved.')
          const title = libraryName(raw.title), prompt = templateText(raw.prompt)
          const preservedOriginals: { assetId: string; contentId?: string; availability: 'available' | 'missing' }[] = []
          for (const key of ['previewImageAssetId', 'videoCoverImageAssetId']) {
            const value = raw[key]
            if (value === undefined || value === null || value === '') continue
            const assetId = libraryIdentity(value)
            const record = await this.d.store.workbench({ type: 'findSource', input: { source: { kind: 'legacy_asset', assetId } } })
            if (!record) { preservedOriginals.push({ assetId, availability: 'missing' }); continue }
            try {
              const original = await this.d.library.sources.resolveLocal(record.entry)
              const content = 'text' in original
                ? await this.d.library.managed.importText(record.entry.title, original.text, original.mimeType === 'text/markdown' ? 'markdown' : 'plain', ownerId)
                : (await this.d.library.managed.importFile(original.filePath, { originalName: original.originalName, ownerOperationId: ownerId })).content
              preservedOriginals.push({ assetId, contentId: content.id, availability: 'available' })
            } catch (error) {
              // Missing remote/removed previews remain explicit compatibility gaps.
              // Other failures (storage, integrity, permission) must not silently lose originals.
              const code = error instanceof WorkbenchInputError ? error.code : (error as NodeJS.ErrnoException)?.code
              if (!['ENOENT', 'content_missing', 'local_content_missing', 'local_original_unavailable'].includes(code ?? '')) throw error
              preservedOriginals.push({ assetId, availability: 'missing' })
            }
          }
          batch.push({ legacyId: id, title, prompt, tags: templateTags(raw.tags), favorite: raw.isFavorite, createdAt: raw.createdAt,
            ...(raw.categoryId === undefined ? {} : { categoryLegacyId: libraryIdentity(raw.categoryId) }),
            compatibility: { version: 1, original: structuredClone(raw), preservedOriginals }, retainedContentIds: preservedOriginals.flatMap((item) => item.contentId ? [item.contentId] : []),
          })
          owners.push(ownerId)
          if (preservedOriginals.some((item) => item.availability === 'missing')) this.d.reportFailure?.('legacy_template_preview_unavailable')
        }
        if (batch.length) {
          const result = await this.d.store.workbench({ type: 'templateMigrateLegacy', input: { folders: [], templates: batch } })
          migratedTemplates += result.migratedTemplates
          for (const owner of owners) await this.release(owner)
        }
      }
      return { migratedTemplates, migratedFolders }
    })
  }
  private release(ownerId: string): Promise<void> { return this.d.store.workbench({ type: 'replaceRoots', input: { ownerKind: 'operation', ownerId, roots: [] } }) }
}
