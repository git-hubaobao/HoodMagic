import { createHash } from 'node:crypto'
import { lstat, readFile, realpath } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { WorkspaceFileRetentionRoot } from './SqliteGenerationMaintenanceContracts'

const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
const within = (root: string, candidate: string): boolean => {
  const child = relative(root, candidate)
  return child === '' || (!isAbsolute(child) && child !== '..' && !child.startsWith(`..${sep}`))
}
const imageExtension: Readonly<Record<string, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
}
const hasTable = (database: DatabaseSync, name: string): boolean =>
  !!database.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name)
const parseSnapshot = (json: string): Record<string, unknown> => {
  const value: unknown = JSON.parse(json)
  if (!object(value)) throw new Error('A transferred input retention snapshot is damaged.')
  return value
}

/**
 * Main/worker-only durable native roots. Undo can remove a node while its V1 and
 * prepared operation still own redo inputs. Neither current graph membership nor
 * the source Chat is a prerequisite. Do not scan resolved source snapshots: only
 * target-owned, prepared identities protect native inputs.
 *
 * Each sweep rereads these records under the repository's exclusive gate. The
 * existing publication gate protects publication vs. mark/sweep in Main.
 */
export async function collectTransferredInputRetentionRoots(
  database: DatabaseSync,
  dataDirectory: string,
  managedRoot: string,
): Promise<readonly WorkspaceFileRetentionRoot[]> {
  const directory = resolve(dataDirectory)
  const inspectedRoot = resolve(managedRoot)
  const imageRoot = join(directory, 'generation-v2', 'image-inputs')
  const assetRoots = [join(directory, 'local-assets', 'chat-result-inputs'), join(directory, 'local-assets', 'project-imports')]
  const images = new Set<string>()
  const assetIds = new Set<string>()
  let visited = 0
  const walk = (value: unknown, depth = 0): void => {
    if (depth > 100 || ++visited > 1_000_000) throw new Error('Transferred input retention exceeded its safety limit.')
    if (Array.isArray(value)) {
      for (const item of value) walk(item, depth + 1)
      return
    }
    if (!object(value)) return
    if (value.kind === 'managed_input' || value.kind === 'image_input') {
      if (
        typeof value.inputId !== 'string' ||
        !/^[a-f0-9]{64}$/u.test(value.inputId) ||
        value.contentHash !== value.inputId ||
        value.contentIdentity !== `sha256:${value.inputId}` ||
        typeof value.mimeType !== 'string' ||
        !imageExtension[value.mimeType]
      ) {
        throw new Error('A transferred native image retention identity is damaged.')
      }
      images.add(`${value.inputId}.${imageExtension[value.mimeType]}`)
    } else if (value.mediaKind === 'image' && object(value.source) && value.source.kind === 'workbench_content') {
      // The frozen image recipe uses the managed original's address; its native
      // ManagedImageInputStore address is the same hash (JPEG is normalized to jpg).
      const id = value.source.contentId
      const match = typeof id === 'string' ? /^([a-f0-9]{64})\.(png|jpe?g|webp)$/u.exec(id) : undefined
      if (!match || (value.contentHash !== undefined && value.contentHash !== match[1])) {
        throw new Error('A transferred image recipe retention identity is damaged.')
      }
      images.add(`${match[1]}.${match[2] === 'jpeg' ? 'jpg' : match[2]}`)
    }
    if (typeof value.assetId === 'string') assetIds.add(value.assetId)
    for (const child of Object.values(value)) if (child !== null && typeof child === 'object') walk(child, depth + 1)
  }
  const maximumRecords = 100_000
  if (hasTable(database, 'generation_runs')) {
    const rows = database
      .prepare(`
      SELECT input_snapshot_json, configuration_snapshot_json FROM generation_runs
      WHERE purpose='result_transfer' ORDER BY id LIMIT ?
    `)
      .all(maximumRecords + 1) as { input_snapshot_json: string; configuration_snapshot_json: string }[]
    if (rows.length > maximumRecords) throw new Error('Transferred run retention exceeded its safety limit.')
    for (const row of rows) {
      walk(parseSnapshot(row.input_snapshot_json))
      walk(parseSnapshot(row.configuration_snapshot_json))
    }
  }
  if (hasTable(database, 'workbench_operations')) {
    const rows = database
      .prepare(`
      SELECT private_json FROM workbench_operations
      WHERE kind='chat_result_canvas_transfer' AND state NOT IN ('purged','target_deleted')
      ORDER BY id LIMIT ?
    `)
      .all(maximumRecords + 1) as { private_json: string }[]
    if (rows.length > maximumRecords) throw new Error('Transferred operation retention exceeded its safety limit.')
    for (const row of rows) {
      const prepared = parseSnapshot(row.private_json).prepared
      if (prepared === undefined) continue
      if (!object(prepared)) throw new Error('A prepared transfer retention snapshot is damaged.')
      walk(prepared.node)
      walk(prepared.inputSnapshot)
      walk(prepared.configurationSnapshot)
    }
  }
  const result = new Map<string, WorkspaceFileRetentionRoot>()
  const add = async (candidate: string, controlledRoot: string): Promise<void> => {
    if (!within(inspectedRoot, candidate)) return
    const rootId = `transfer-input:${createHash('sha256').update(candidate).digest('hex')}`
    let filePath: string | undefined
    try {
      const rootInfo = await lstat(controlledRoot)
      const info = await lstat(candidate)
      const canonicalRoot = await realpath(controlledRoot)
      const canonical = await realpath(candidate)
      // A symlinked native root must not retain an uncontrolled file by identity.
      if (
        rootInfo.isDirectory() &&
        !rootInfo.isSymbolicLink() &&
        info.isFile() &&
        !info.isSymbolicLink() &&
        within(await realpath(directory), canonicalRoot) &&
        within(canonicalRoot, canonical) &&
        within(await realpath(inspectedRoot), canonical)
      )
        filePath = canonical
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    result.set(rootId, { rootId, ...(filePath ? { filePath } : {}) })
  }
  for (const name of images) await add(join(imageRoot, name), imageRoot)
  if (assetIds.size && assetRoots.some(assetRoot => within(inspectedRoot, assetRoot) || within(assetRoot, inspectedRoot))) {
    const indexPath = join(directory, 'data.json')
    let assets: unknown[] = []
    try {
      const info = await lstat(indexPath)
      if (!info.isFile() || info.isSymbolicLink() || info.size > 128 * 1024 ** 2)
        throw new Error('The native input retention index is damaged.')
      const index = parseSnapshot(await readFile(indexPath, 'utf8'))
      if (!object(index.assetCache) || !Array.isArray(index.assetCache.items))
        throw new Error('The native input retention index is damaged.')
      assets = index.assetCache.items
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    for (const assetId of assetIds) {
      const asset = assets.find((value) => object(value) && value.id === assetId)
      const path = object(asset) && typeof asset.localFilePath === 'string' ? asset.localFilePath : undefined
      const assetRoot = path && isAbsolute(path) ? assetRoots.find(root => within(root, resolve(path))) : undefined
      if (path && assetRoot) await add(resolve(path), assetRoot)
      else if (!asset) {
        const rootId = `transfer-input:${createHash('sha256').update(assetId).digest('hex')}`
        result.set(rootId, { rootId })
      }
    }
  }
  return Object.freeze([...result.values()].sort((left, right) => left.rootId.localeCompare(right.rootId)))
}
