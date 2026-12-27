import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, readFile, realpath } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import { sourceJsonValueEqual as same } from '@hoodmagic/video-core/src/workflowGraph'
import { hasExactKeys, isRecord } from '@hoodmagic/video-core/src/workflowSanitizerPrimitives'
import type { CanvasDelivery, CanvasPlanResult } from '../../shared/creative/canvasPlan'
import type { EditProject } from '../../shared/ipc/editProjects'
import { managedContentPreviewUrl } from '../../shared/workbench/managedContentLocator'
import { atomicWriteJson, serializeJsonPathOperation } from '../persistence/atomicJson'
import { withContentPublication } from '../persistence/ContentPublicationGate'
import { MAX_WORKBENCH_FILE_BYTES } from '../workbench/library/ManagedContentStore'
import type { WorkbenchLibraryService } from '../workbench/library/WorkbenchLibraryService'
import type { ManagedWorkbenchContent, WorkbenchStorePort } from '../workbench/WorkbenchStoreContracts'
import type { EditProjectService } from './EditProjectService'

export type EditDelivery = { editProjectId: string; revision: number; contentId: string }
const file = (directory: string) => join(directory, 'edit-projects', 'deliveries.json')
const invalid = () => new Error('Invalid edit delivery index.')
const statIfPresent = (path: string) => lstat(path).catch((e: NodeJS.ErrnoException) => { if (e.code !== 'ENOENT') throw e })

export function checkDeliveries(value: unknown, projects?: readonly Pick<EditProject, 'id' | 'revision'>[]): asserts value is EditDelivery[] {
  if (!Array.isArray(value) || value.length > 1000) throw invalid()
  const seen = new Set<string>()
  for (const item of value) {
    if (!isRecord(item) || !hasExactKeys(item, ['editProjectId', 'revision', 'contentId']) ||
        typeof item.editProjectId !== 'string' || !/^edit-[a-f0-9]{64}$/u.test(item.editProjectId) || seen.has(item.editProjectId) ||
        typeof item.contentId !== 'string' || !/^[a-f0-9]{64}\.mp4$/u.test(item.contentId) ||
        typeof item.revision !== 'number' || !Number.isSafeInteger(item.revision) || item.revision < 0 ||
        projects && !projects.some(p => p.id === item.editProjectId && p.revision >= Number(item.revision))) throw invalid()
    seen.add(item.editProjectId)
  }
}

export async function readDeliveries(directory: string): Promise<EditDelivery[]> {
  const path = file(directory)
  const parent = await statIfPresent(dirname(path))
  if (!parent) return []
  if (!parent.isDirectory() || parent.isSymbolicLink()) throw invalid()
  const stat = await statIfPresent(path)
  if (!stat) return []
  if (!stat.isFile() || stat.size > 512 * 1024) throw invalid()
  const items: unknown = JSON.parse(await readFile(path, 'utf8'))
  checkDeliveries(items)
  return items
}

function mergeDeliveries(old: EditDelivery[], items: EditDelivery[]) {
  const next = new Map(old.map(item => [item.editProjectId, item]))
  for (const item of items) {
    const previous = next.get(item.editProjectId)
    if (!previous || previous.revision <= item.revision) next.set(item.editProjectId, item)
  }
  const merged = [...next.values()]
  checkDeliveries(merged)
  return merged
}

export async function saveDeliveries(directory: string, items: EditDelivery[], restore = false) {
  checkDeliveries(items)
  const path = file(directory)
  await serializeJsonPathOperation(path, async () => {
    const old = await readDeliveries(directory)
    if (restore && old.length && !same(old, items)) throw invalid()
    const next = mergeDeliveries(old, items)
    if (!same(old, next)) await atomicWriteJson(path, next)
  })
}

// Read the authoritative local binding without triggering EditProjectService's link recovery.
// A user may have continued editing while Main rendered the frozen revision.
async function assertLocalProject(directory: string, project: EditProject) {
  const path = join(directory, 'edit-projects', 'projects.json')
  if (!(await lstat(path)).isFile()) throw invalid()
  const index: unknown = JSON.parse(await readFile(path, 'utf8'))
  if (!isRecord(index) || index.version !== 1 || !Array.isArray(index.projects)) throw invalid()
  const matches = index.projects.filter((p): p is Record<string, unknown> => isRecord(p) && p.id === project.id)
  const current = matches[0]
  if (!current || matches.length !== 1 || current.pendingCanvasLink || current.pendingStandalone || current.createdAt !== project.createdAt ||
      current.name !== project.name || !same(current.canvas, project.canvas) || typeof current.revision !== 'number' ||
      !Number.isSafeInteger(current.revision) || current.revision < project.revision ||
      !isRecord(current.sequence) || current.sequence.id !== project.id || current.sequence.revision !== current.revision ||
      project.sequence.id !== project.id || project.sequence.revision !== project.revision ||
      current.revision === project.revision && !same(current.sequence, project.sequence)) throw invalid()
}

// Only accept the native SequenceRenderService stage. Do not reopen the chosen destination.
async function verifyStage(directory: string, path: string, digest: string) {
  const render = join(await realpath(directory), 'edit-projects', 'render')
  if (dirname(dirname(path)) !== render || !/^local-video-[a-zA-Z0-9]+$/u.test(basename(dirname(path))) ||
      basename(path) !== 'sequence.mp4' || await realpath(path) !== path) throw invalid()
  const info = await lstat(path)
  if (!info.isFile() || info.nlink !== 1 || !info.size || info.size > MAX_WORKBENCH_FILE_BYTES) throw invalid()
  // importFile registers a managed blob before it returns. Check the job hash before that side effect.
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  if (hash.digest('hex') !== digest) throw invalid()
}

function matchesVideo(content: ManagedWorkbenchContent, contentId: string) {
  return content.contentKind === 'video' && content.mimeType === 'video/mp4' && content.id === contentId &&
    `${content.sha256}.mp4` === contentId && content.relativePath === `blobs/${contentId}`
}

async function verifiedOriginal(library: Pick<WorkbenchLibraryService, 'managed'>, contentId: string) {
  const original = await library.managed.resolve(contentId).catch(() => undefined)
  return !!original && matchesVideo(original.content, contentId)
}

export function projectPublisher(directory: string, library: WorkbenchLibraryService, store: WorkbenchStorePort) {
  return async (project: EditProject, path: string, digest: string) => {
    if (resolve(library.managed.dataDirectory) !== resolve(directory) || library.managed.store !== store) throw invalid()
    const item = { editProjectId: project.id, revision: project.revision, contentId: `${digest}.mp4` }
    checkDeliveries([item])
    await library.initialize()
    const index = file(directory)
    // Lease before the index lock: GC must not race import, source sync or the receipt.
    const published = await withContentPublication(directory, () => serializeJsonPathOperation(index, async () => {
      const old = await readDeliveries(directory)
      await assertLocalProject(directory, project)
      const previous = old.find(row => row.editProjectId === item.editProjectId)
      if (previous && previous.revision > item.revision) return false
      // A matching receipt with a missing original must not suppress a real re-export.
      const duplicate = same(previous, item)
      if (duplicate && await verifiedOriginal(library, item.contentId)) return false
      const next = mergeDeliveries(old, [item])
      await verifyStage(directory, path, digest)
      const title = `${project.name} · r${project.revision}`
      const { content } = await library.managed.importFile(path, { originalName: `${title}.mp4` })
      if (!matchesVideo(content, item.contentId)) throw invalid()
      const [source] = await store.workbench({ type: 'syncSources', input: { sources: [{
        creativeOutput: true, source: { kind: 'managed_file', fileId: content.id }, contentKind: 'video', title, createdAt: content.createdAt,
        metadata: { availability: 'available', mimeType: content.mimeType, sizeBytes: content.sizeBytes, previewUrl: managedContentPreviewUrl(content.id) },
        placements: [{ scope: { kind: 'local' }, folderId: null }],
      }] } })
      if (!source?.entry.id || source.entry.source.kind !== 'managed_file' || source.entry.source.fileId !== content.id ||
          source.entry.contentKind !== 'video') throw invalid()
      if (!duplicate) await atomicWriteJson(index, next)
      return true
    }))
    if (published) library.notifyContentPublished()
  }
}

export async function boardDeliveries(directory: string, result: CanvasPlanResult, graph: WorkflowDocument,
  edits: Pick<EditProjectService, 'get'>, library: Pick<WorkbenchLibraryService, 'managed'>) {
  // resolveCanvasIntentScope already mapped the visible board to its (possibly legacy) owner.
  if (result.workflowId !== graph.id || result.workflowRevision !== graph.revision ||
      resolve(library.managed.dataDirectory) !== resolve(directory)) return []
  const output: CanvasDelivery[] = []
  // A broken optional index must not take down plan listing. Writes and archive capture remain strict.
  const items = await readDeliveries(directory).catch(() => [])
  for (const node of graph.nodes) {
    if (node.type !== 'edit_sequence' || !node.data.editProjectId) continue
    const id = node.data.editProjectId, item = items.find(i => i.editProjectId === id)
    if (!item) continue
    const project = await edits.get(id).catch(() => undefined)
    if (!project?.canvas || project.id !== id || project.canvas.workflowId !== graph.id || project.canvas.nodeId !== node.id ||
        project.canvas.workflowOwnerId !== graph.projectId || project.canvas.legacySequenceRevision !== node.data.sequence.revision ||
        project.revision < item.revision) continue
    if (!await verifiedOriginal(library, item.contentId)) continue
    output.push({ ...item, nodeId: node.id, name: project.name, current: project.revision === item.revision })
  }
  return output
}
