import type { LibraryFolder, LibraryPage } from '../../../../shared/workbench/libraryContracts'
export type LibraryRow = LibraryPage['items'][number]
export function folderPath(folders: readonly LibraryFolder[], id: string | null | undefined): readonly LibraryFolder[] {
  const byId = new Map(folders.map((folder) => [folder.id, folder]))
  const result: LibraryFolder[] = [], seen = new Set<string>()
  for (let current = id; current && !seen.has(current);) {
    seen.add(current)
    const folder = byId.get(current)
    if (!folder) break
    result.unshift(folder); current = folder.parentId
  }
  return result
}
export function flattenedFolders(folders: readonly LibraryFolder[], expanded?: ReadonlySet<string>): readonly { folder: LibraryFolder; depth: number; hasChildren: boolean }[] {
  const byParent = new Map<string | null, LibraryFolder[]>()
  for (const folder of folders) {
    const siblings = byParent.get(folder.parentId)
    if (siblings) siblings.push(folder); else byParent.set(folder.parentId, [folder])
  }
  for (const siblings of byParent.values()) siblings.sort((a, b) => a.position - b.position || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
  const result: { folder: LibraryFolder; depth: number; hasChildren: boolean }[] = [], seen = new Set<string>()
  const walk = (parent: string | null, depth: number) => {
    if (depth >= 100) return
    for (const folder of byParent.get(parent) ?? []) {
      if (seen.has(folder.id)) continue
      seen.add(folder.id); result.push({ folder, depth, hasChildren: Boolean(byParent.get(folder.id)?.length) })
      if (!expanded || expanded.has(folder.id)) walk(folder.id, depth + 1)
    }
  }
  walk(null, 0); return result
}
export function canMoveFolder(folders: readonly LibraryFolder[], sourceId: string, targetId: string | null): boolean { return !folderPath(folders, targetId).some((folder) => folder.id === sourceId) }
export function selectionMutation(rows: readonly LibraryRow[]): { placementIds: string[]; expectedRevisions: number[] } { return { placementIds: rows.map((row) => row.placement.id), expectedRevisions: rows.map((row) => row.placement.revision) } }
export function formatLibraryBytes(bytes?: number): string {
  if (bytes === undefined) return '—'
  const units = ['B', 'KiB', 'MiB', 'GiB']; let unit = 0, value = bytes
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1 }
  return `${unit === 0 ? value : value.toFixed(value >= 10 ? 1 : 2)} ${units[unit]}`
}
