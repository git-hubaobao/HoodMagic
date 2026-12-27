import type { VideoToolApi } from '../../../../shared/video'
import type { LibraryListQuery, LibraryPage, LibraryScope } from '../../../../shared/workbench/libraryContracts'

export type LibrarySelectionItem = LibraryPage['items'][number]
export type LibrarySelectionCatalog = Readonly<{
  items: readonly LibrarySelectionItem[]
  unavailableScopes: readonly (LibraryScope | 'connections')[]
}>

export function librarySelectionCatalogWarning(catalog: LibrarySelectionCatalog, language: 'zh' | 'en'): string | undefined {
  if (!catalog.unavailableScopes.length) return undefined
  const local = catalog.unavailableScopes.some(scope => scope !== 'connections' && scope.kind === 'local')
  const cloud = catalog.unavailableScopes.some(scope => scope === 'connections' || scope.kind === 'cloud')
  const scopes = [local ? (language === 'zh' ? '本地' : 'local') : '', cloud ? (language === 'zh' ? '云端' : 'cloud') : ''].filter(Boolean).join(language === 'zh' ? '、' : ' and ')
  return language === 'zh' ? `${scopes}素材目录未完整加载，可继续选择已加载素材，请刷新重试。` : `The ${scopes} asset catalog is incomplete. Loaded assets remain available; refresh to retry.`
}

/** Only registered local/cloud placements are listed; this never browses a remote bucket. */
export async function loadLibrarySelectionCatalog(
  api: Pick<VideoToolApi, 'getWorkbenchLibraryStatus' | 'listWorkbenchLibrary'>,
  query: Pick<LibraryListQuery, 'search' | 'category' | 'collection'> = {},
): Promise<LibrarySelectionCatalog> {
  const unavailableScopes: (LibraryScope | 'connections')[] = []
  const scopes: LibraryScope[] = [{ kind: 'local' }]
  if (query.collection !== 'portrait') {
    const status = await api.getWorkbenchLibraryStatus().catch(() => { unavailableScopes.push('connections'); return { connections: [] } })
    for (const connectionId of new Set(status.connections.map(connection => connection.id))) scopes.push({ kind: 'cloud', connectionId })
  }
  const pages = await Promise.all(scopes.map(async scope => {
    const items: LibrarySelectionItem[] = [], seen = new Set<string>()
    let cursor: string | undefined
    try {
      do {
        const page = await api.listWorkbenchLibrary({ scope, ...query, recursive: true, limit: 100, ...(cursor ? { cursor } : {}) })
        items.push(...page.items.filter(item => !item.placement.deletedAt))
        cursor = page.nextCursor
        if (cursor && seen.has(cursor)) throw Error('Library returned a repeated selection cursor.')
        if (cursor) seen.add(cursor)
      } while (cursor)
    } catch { unavailableScopes.push(scope) }
    return items
  }))
  return { items: [...new Map(pages.flat().map(item => [item.placement.id, item])).values()], unavailableScopes }
}
