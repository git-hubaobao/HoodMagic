import type { CreativeObjectRef } from '../../../shared/creative/tools'
import type { LibraryFolder, LibraryPage, LibraryScope } from '../../../shared/workbench/libraryContracts'
import { libraryIdentity, libraryScopeKey, parseLibraryMutation } from '../../../shared/workbench/libraryValidation'
import type { WorkbenchLibraryService } from '../../workbench/library/WorkbenchLibraryService'
import { KnownToolRejectionError } from '../CreativeToolRejection'

/** Resolve authoritative native folder/placement closure, never model ownership claims. */
export async function resolveCreativeLibraryTargets(library: WorkbenchLibraryService, tool: string, input: Readonly<Record<string, unknown>>, operationId: string): Promise<readonly CreativeObjectRef[]> {
  const mutation = tool === 'library_mutate' ? parseLibraryMutation({ ...input, operationId }) : undefined
  const publication = ['library_text', 'library_upload', 'chat_text_to_library', 'chat_audio_to_library'].includes(tool)
  const readImpact = tool === 'library_folder_impact'
  if (!mutation && !(publication && typeof input.folderId === 'string') && !readImpact) return []
  if (mutation && ['rename_entry', 'set_entry_category'].includes(mutation.type)) return []
  await library.initialize()
  const connections = await library.dependencies.listCloudConnections()
  const scopes = new Map<string, LibraryScope>([['local', { kind: 'local' }]])
  for (const connection of connections) if (connection.connectionId) {
    const scope: LibraryScope = { kind: 'cloud', connectionId: connection.connectionId }; scopes.set(libraryScopeKey(scope), scope)
  }
  if (mutation?.type === 'create_folder') scopes.set(libraryScopeKey(mutation.scope), mutation.scope)
  const folders = new Map<string, LibraryFolder>(), rows = new Map<string, LibraryPage['items'][number]>()
  for (const scope of scopes.values()) for (const trash of [false, true]) {
    let cursor: string | undefined
    do {
      const page = await library.dependencies.store.workbench({ type: 'list', input: { scope, trash, limit: 100, ...(cursor ? { cursor } : {}) } })
      for (const folder of page.folders) folders.set(folder.id, folder)
      for (const row of page.items) rows.set(row.placement.id, row)
      cursor = page.nextCursor
    } while (cursor)
  }
  const refs = new Map<string, CreativeObjectRef>()
  // These exact refusals follow this Main resolver's completed native reads.
  // No port mutation or journal has begun; never convert a caught error/code.
  const unavailableFolder = (id: string, message: string) => new KnownToolRejectionError('creative_library_folder_unavailable', message, 'not_executed', [{
    code: 'creative_library_folder_unavailable', category: 'conflict', effect: 'none', recovery: 'after_reread', operationId,
    ...(input.folderId === id ? { path: '$.folderId' } : input.parentId === id ? { path: '$.parentId' } : {}), targetRef: { kind: 'library_folder', id },
    messageZh: '所选原生素材文件夹已不可用，尚未执行。请重新读取当前目录。', messageEn: message,
  }])
  const addFolder = (id: string) => {
    const visited = new Set<string>(); let next: string | null = libraryIdentity(id)
    while (next !== null) {
      if (visited.has(next)) throw unavailableFolder(next, 'The library folder hierarchy is unavailable.')
      visited.add(next)
      const folder = folders.get(next)
      if (!folder) throw unavailableFolder(next, 'A selected library folder is unavailable. Read the current folder before changing it.')
      refs.set(`library_folder:${folder.id}`, { kind: 'library_folder', id: folder.id, revision: folder.revision })
      next = folder.parentId
    }
  }
  const addEntry = (row: LibraryPage['items'][number]) => refs.set(`library_entry:${row.entry.id}`, { kind: 'library_entry', id: row.entry.id, revision: row.entry.revision })
  const siblings = (scope: LibraryScope, parentId: string | null) => [...folders.values()].filter(folder => libraryScopeKey(folder.scope) === libraryScopeKey(scope) && folder.parentId === parentId)
  const authorizeOrderChanges = (ordered: readonly LibraryFolder[]) => ordered.forEach((folder, index) => { if (folder.position !== index) addFolder(folder.id) })
  if (publication && typeof input.folderId === 'string') addFolder(input.folderId)
  if (readImpact) {
    const folderId = libraryIdentity(input.folderId)
    addFolder(folderId)
    const closure = new Set([folderId])
    let changed = true
    while (changed) {
      changed = false
      for (const folder of folders.values()) if (folder.parentId && closure.has(folder.parentId) && !closure.has(folder.id)) { closure.add(folder.id); changed = true }
    }
    // Counts describe the complete native subtree. Reading the parent alone
    // cannot disclose a separately owned child folder or grant its mutation.
    for (const id of closure) addFolder(id)
    for (const row of rows.values()) if (row.placement.folderId && closure.has(row.placement.folderId)) addEntry(row)
    return [...refs.values()]
  }
  if (!mutation) return [...refs.values()]
  if ('placementIds' in mutation) for (const [index, id] of mutation.placementIds.entries()) {
    const row = rows.get(id)
    if (!row) throw new KnownToolRejectionError('creative_library_placement_unavailable', 'A selected library placement is unavailable. Read the exact current selection before changing it.', 'not_executed', [{ code: 'creative_library_placement_unavailable', category: 'conflict', path: `$.placementIds[${index}]`, effect: 'none', recovery: 'after_reread', operationId, messageZh: '所选原生素材位置已不可用，尚未执行。请重新读取当前选择。', messageEn: 'A selected library placement is unavailable. Read the exact current selection before changing it.' }])
    addEntry(row)
    if (row.placement.folderId) addFolder(row.placement.folderId)
  }
  if ('folderId' in mutation && mutation.folderId !== null) addFolder(mutation.folderId)
  if ('parentId' in mutation && mutation.parentId !== null) addFolder(mutation.parentId)
  if (mutation.type === 'create_folder') authorizeOrderChanges(siblings(mutation.scope, mutation.parentId))
  if (mutation.type === 'move_folder' || mutation.type === 'delete_folder') {
    const source = folders.get(mutation.folderId)!
    const closure = new Set([source.id])
    let changed = true
    while (changed) {
      changed = false
      for (const folder of folders.values()) if (folder.parentId && closure.has(folder.parentId) && !closure.has(folder.id)) { closure.add(folder.id); changed = true }
    }
    for (const id of closure) addFolder(id)
    for (const row of rows.values()) if (row.placement.folderId && closure.has(row.placement.folderId)) addEntry(row)
    if (source.parentId) addFolder(source.parentId)
    if (mutation.type === 'delete_folder') authorizeOrderChanges(siblings(source.scope, source.parentId).filter(folder => !closure.has(folder.id)))
    else {
      if (source.parentId !== mutation.parentId) authorizeOrderChanges(siblings(source.scope, source.parentId).filter(folder => folder.id !== source.id))
      const ordered = siblings(source.scope, mutation.parentId).filter(folder => folder.id !== source.id)
      ordered.splice(Math.min(mutation.position, ordered.length), 0, { ...source, position: -1 })
      authorizeOrderChanges(ordered)
    }
  }
  return [...refs.values()]
}
