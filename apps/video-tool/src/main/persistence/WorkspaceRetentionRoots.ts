import { createHash } from 'node:crypto'
import { lstat, readFile, readdir, realpath } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { GenerationArtifact } from '@hoodmagic/generation-core'
import { assertCompleteVideoToolDataV4Input } from '@hoodmagic/storage'
import { validateWorkflowArchiveDocument } from '@hoodmagic/video-core'
import type { WorkspaceFileRetentionRoot } from '../features/generation/sqlite/SqliteGenerationMaintenanceContracts'
import { CanvasRecoveryRepository } from '../workflows/CanvasRecoveryRepository'

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const missing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT'
const rootId = (identity: string) => `workspace:${createHash('sha256').update(identity).digest('hex')}`
const within = (root: string, file: string) => { const child = relative(root, file); return child !== '' && child !== '..' && !child.startsWith(`..${sep}`) && !isAbsolute(child) }

/**
 * Indexes, manifests, formal documents and recovery copies are retention roots too.
 * Corruption fails closed. This reader never hydrates credentials or repairs data.
 */
export async function collectWorkspaceRetentionRoots(dataDirectory: string, controlledArtifacts: readonly GenerationArtifact[] = []): Promise<WorkspaceFileRetentionRoot[]> {
  const directory = resolve(dataDirectory)
  const roots = ['generated-results', 'image-artifacts', 'local-assets', 'generation-v2/text-content'].map((part) => resolve(directory, part))
  const result = new Map<string, WorkspaceFileRetentionRoot>()
  const byUrl = new Map<string, string>()
  const byAsset = new Map<string, string>()
  const byArtifact = new Map(controlledArtifacts.map(artifact => [artifact.id, artifact]))
  const unresolvedUrls = new Set<string>()
  const readJson = async (path: string, maximum = 128 * 1024 ** 2): Promise<unknown> => {
    const info = await lstat(path)
    if (!info.isFile() || info.isSymbolicLink() || info.size > maximum) throw new Error('A workspace retention index is not a valid regular file.')
    return JSON.parse(await readFile(path, 'utf8'))
  }
  const add = async (identity: string, path: string) => {
    const id = rootId(identity)
    const absolute = resolve(path)
    if (!isAbsolute(path) || !roots.some((root) => within(root, absolute))) return
    try {
      const info = await lstat(absolute)
      if (!info.isFile() || info.isSymbolicLink()) { result.set(id, { rootId: id }); return }
      const canonical = await realpath(absolute)
      if (!roots.some((root) => within(root, canonical))) { result.set(id, { rootId: id }); return }
      result.set(id, { rootId: id, filePath: canonical })
    } catch (error) { if (!missing(error)) throw error; result.set(id, { rootId: id }) }
  }
  let data: Record<string, unknown> | undefined
  try {
    const value = await readJson(join(directory, 'data.json'))
    assertCompleteVideoToolDataV4Input(value)
    data = value as Record<string, unknown>
  } catch (error) { if (!missing(error)) throw error }
  const indexed: unknown[] = [
    ...(object(data?.assetCache) && Array.isArray(data.assetCache.items) ? data.assetCache.items : []),
    ...(Array.isArray(data?.imageArtifacts) ? data.imageArtifacts : []),
    ...(Array.isArray(data?.tasks) ? data.tasks : []),
  ]
  for (const value of indexed) {
    if (!object(value)) continue
    const file = typeof value.localFilePath === 'string' ? value.localFilePath : typeof value.filePath === 'string' ? value.filePath : undefined
    if (!file) continue
    if (typeof value.id === 'string') byAsset.set(value.id, file)
    for (const key of ['fileUrl', 'localFileUrl', 'assetUrl', 'url']) if (typeof value[key] === 'string') byUrl.set(value[key] as string, file)
  }
  // SQLite references are already protected by the worker; avoid falsely treating
  // their protocol locators as unresolvable external references.
  for (const artifact of controlledArtifacts) if (artifact.locator.kind === 'controlled_local') unresolvedUrls.add(artifact.locator.url)
  let visited = 0
  const walk = async (value: unknown, source: string, depth = 0): Promise<void> => {
    if (depth > 100 || ++visited > 1_000_000) throw new Error('Workspace retention traversal exceeded its safety limit.')
    if (Array.isArray(value)) { for (let i = 0; i < value.length; i += 1) await walk(value[i], `${source}/${i}`, depth + 1); return }
    if (!object(value)) return
    for (const [key, child] of Object.entries(value)) {
      const identity = `${source}/${key}`
      if (typeof child === 'string') {
        if (key === 'filePath' || key === 'localFilePath') await add(identity, child)
        else if (['fileUrl', 'localFileUrl', 'assetUrl', 'url', 'contentUrl'].includes(key)) {
          const text = /^hoodmagic-text:\/\/content\/([a-f0-9]{64})$/u.exec(child)?.[1]
          const indexedPath = byUrl.get(child)
          if (text) await add(identity, join(directory, 'generation-v2', 'text-content', `${text}.txt`))
          else if (indexedPath) await add(identity, indexedPath)
          else if (/^hoodmagic-(image|media|text):/u.test(child) && !unresolvedUrls.has(child)) result.set(rootId(identity), { rootId: rootId(identity) })
        } else if (key === 'assetId' || key === 'artifactId') {
          const path = byAsset.get(child)
          if (path) await add(identity, path)
          else if (key === 'artifactId') {
            const artifact = byArtifact.get(child)
            if (artifact) {
              // Durable SQL keeps succeeded runs/artifacts; protect any indexed
              // controlled original too. A damaged identity fails closed.
              const file = artifact.metadata.localFilePath ?? artifact.metadata.filePath
              if (typeof file === 'string') await add(identity, file)
              else if (artifact.availability !== 'available') result.set(rootId(identity), { rootId: rootId(identity) })
            }
          }
        }
      } else if (typeof child === 'object' && child !== null) await walk(child, identity, depth + 1)
    }
  }
  await walk(indexed, 'legacy-index')
  await walk(data?.textLibraryItems, 'text-library')
  await walk(data?.workspaceItems, 'workspace-items')
  let workflowNames: string[] = []
  try { workflowNames = await readdir(join(directory, 'workflows')) } catch (error) { if (!missing(error)) throw error }
  for (const name of workflowNames) {
    if (!name.endsWith('.json')) continue
    const workflow = await readJson(join(directory, 'workflows', name), 16 * 1024 ** 2)
    if (!validateWorkflowArchiveDocument(workflow).ok) throw new Error('A formal Canvas retention root is damaged.')
    await walk(workflow, `canvas/${name}`)
  }
  const workspaceItems = Array.isArray(data?.workspaceItems) ? data.workspaceItems : undefined
  const recovery = new CanvasRecoveryRepository(directory, async () => { throw new Error('Retention inspection cannot modify a Canvas.') }, undefined,
    workspaceItems ? async ownerId => {
      const matches = workspaceItems.filter(item => object(item) && item.kind === 'canvas' && item.workflowOwnerId === ownerId)
      if (matches.length !== 1 || !object(matches[0]) || typeof matches[0].id !== 'string') throw new Error('The recovery Canvas task is unavailable or ambiguous. Retention inspection stopped.')
      return matches[0].id
    } : undefined)
  for (const draft of await recovery.listAll()) await walk(draft, `recovery/${draft.id}`)
  // Audio manifests resolve controlled protocol URLs and must survive alongside bytes.
  const manifests = join(directory, 'generated-results', 'audio', 'manifests')
  let manifestNames: string[] = []
  try { manifestNames = await readdir(manifests) } catch (error) { if (!missing(error)) throw error }
  for (const name of manifestNames) {
    if (!name.endsWith('.json')) continue
    const value = await readJson(join(manifests, name), 65536)
    if (!object(value) || value.schemaVersion !== 1 || typeof value.id !== 'string' || name !== `${value.id}.json` || typeof value.contentHash !== 'string' || !/^[a-f0-9]{64}$/u.test(value.contentHash) || typeof value.fileName !== 'string' || !value.fileName.startsWith(`${value.contentHash}.`) || /[\\/]/u.test(value.fileName)) throw new Error('An audio manifest retention root is damaged.')
    await add(`audio-manifest/${value.id}`, join(manifests, name))
    await add(`audio-content/${value.id}`, join(directory, 'generated-results', 'audio', 'content', value.fileName))
  }
  return [...result.values()]
}
