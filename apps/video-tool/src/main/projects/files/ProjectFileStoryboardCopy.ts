import { randomUUID } from 'node:crypto'
import type { PortableStoryboardDocument, StoryboardIdentityMap } from '../../../shared/workbench/portableStoryboard'
import type { StoryboardMediaSource } from '../../../shared/workbench/storyboardContracts'
import type { ProjectFileDirectors } from './ProjectFileDirectors'
import type { ProjectIdentityMap } from '../../workbench/projects/PortableProjectIdentityMap'
import { allocateStoryboardIdentities, remapPortableStoryboard } from '../../workbench/storyboard/StoryboardPortable'
import { unsupported } from './ProjectFileLibrary'

export function preservedStoryboardIds(document: PortableStoryboardDocument): StoryboardIdentityMap {
  const ids = allocateStoryboardIdentities(document)
  const preserve = (group: Readonly<Record<string, string>>) => Object.fromEntries(Object.keys(group).map(id => [id, id]))
  return {
    books: preserve(ids.books), rows: preserve(ids.rows), columns: preserve(ids.columns), cells: preserve(ids.cells),
    slots: preserve(ids.slots), versions: preserve(ids.versions), snapshots: preserve(ids.snapshots), history: preserve(ids.history),
  }
}

// Standalone portable imports synthesize one revision-one scene per export.
// In a project, restore the actual copied frozen identities instead. Key this
// lookup by the temporary history ID, never by a hash, title or local shot ID.
function bindDirectorSources(document: PortableStoryboardDocument, mapped: PortableStoryboardDocument,
  history: Record<string, string>, remap: Record<string, string>, directors?: ProjectFileDirectors) {
  const outputs = new Map(directors?.outputs.map(output => [output.exportId, output]))
  if (outputs.size !== (directors?.outputs.length ?? 0)) throw unsupported()
  const refs = new Map<string, NonNullable<StoryboardMediaSource['director']>>()
  const owners = new Map<string, string>()
  for (const book of document.books) for (const { mediaSource } of book.versions) {
    const old = mediaSource?.director
    if (!old) continue
    if (!Object.hasOwn(remap, old.exportId)) throw unsupported()
    const exportId = remap[old.exportId]
    const output = exportId && outputs.get(exportId)
    const temporary = history[old.exportId]
    if (!output || !temporary || exportId === old.exportId || output.contentId !== mediaSource.contentId ||
        output.snapshot.kind !== mediaSource.mediaKind || output.snapshot.sceneRevision !== old.sceneRevision ||
        (Object.hasOwn(remap, old.sceneId) && remap[old.sceneId] !== output.snapshot.sceneId) ||
        (owners.has(output.exportId) && owners.get(output.exportId) !== old.exportId)) throw unsupported()
    owners.set(output.exportId, old.exportId)
    const { sceneId, sceneRevision, shotId, cameraId } = output.snapshot
    refs.set(temporary, { exportId: output.exportId, sceneId, sceneRevision, shotId, cameraId })
  }
  if (!refs.size) return
  // remapPortableStoryboard returns a freshly parsed tree, not the source.
  function bind(value: unknown): void {
    if (!value || typeof value !== 'object') return
    if ('director' in value) {
      const ref = refs.get((value.director as { exportId: string }).exportId)
      if (!ref) throw unsupported()
      value.director = { ...ref }
    }
    for (const child of Object.values(value)) bind(child)
  }
  for (const book of mapped.books) {
    for (const version of book.versions) bind(version.mediaSource)
    for (const shot of book.snapshots) bind(shot.snapshot)
  }
}

// The single-Canvas mapper assigns its own workflow to every retained snapshot.
// A shared book can have recipes from *different* boards with identical node IDs.
// Map the root once, then project its exact books back into each nested package.
export function copyProjectStoryboards(document: PortableStoryboardDocument, workflows: Map<string, ProjectIdentityMap>, remap: Record<string, string>, directors?: ProjectFileDirectors) {
  const ids = allocateStoryboardIdentities(document)
  const history = { ...ids.history }
  // A workflow, node and historical run may all have the same spelling.
  // Use temporary keys for scoped fields, not aliases of the original IDs.
  const scopedIds = new Map<string, string>()
  function scopedId(workflow: string, node?: string) {
    const key = JSON.stringify([workflow, node])
    const existing = scopedIds.get(key)
    if (existing) return existing
    const temporary = randomUUID(), board = workflows.get(workflow)
    const next = node === undefined ? board?.workflowId : board && Object.hasOwn(board.nodes, node) ? board.nodes[node] : undefined
    history[temporary] = next ?? randomUUID()
    scopedIds.set(key, temporary)
    return temporary
  }
  const scoped = { ...document, books: document.books.map(book => ({ ...book, snapshots: book.snapshots.map(shot => {
    const owner = shot.snapshot.canvasOwner as { workflowId: string; nodeId: string } | undefined
    if (!owner) return shot
    if (typeof owner.workflowId !== 'string' || !owner.workflowId || typeof owner.nodeId !== 'string' || !owner.nodeId) throw unsupported()
    const workflow = owner.workflowId
    const snapshot = structuredClone(shot.snapshot)
    function bindNodes(value: unknown, inGraph = false): void {
      if (!value || typeof value !== 'object') return
      const record = value as Record<string,unknown>
      for (const [key,child] of Object.entries(value)) {
        if (key === 'workflowId') {
          if (child !== workflow) throw unsupported()
          record[key] = scopedId(workflow)
        } else if (typeof child === 'string' && child && ['nodeId','sourceNodeId','ownerNodeId','targetNodeId'].includes(key)) {
          // Compiled mentions can be cell references. Inside the Canvas graph
          // even an identically named source is a node, not that cell.
          if (!inGraph && key === 'sourceNodeId' && Object.hasOwn(ids.cells,child)) continue
          record[key] = scopedId(workflow, child)
        } else bindNodes(child, inGraph || key === 'graph')
      }
    }
    bindNodes(snapshot)
    return { ...shot, snapshot }
  }) })) }
  const mapped = remapPortableStoryboard(scoped, { ...ids, history })
  bindDirectorSources(document, mapped, history, remap, directors)
  const fields = ['books','rows','columns','cells','slots','versions','snapshots'] as const
  // Never let an aliased storyboard identity overwrite a shared asset or director.
  const reserved = new Set([
    ...Array.from(workflows.values()).flatMap(board => Object.values(board.materials)),
    ...(directors?.scenes.map(d => d.scene.id) ?? []), ...(directors?.outputs.map(o => o.exportId) ?? []),
  ])
  for (const field of fields) for (const id of Object.keys(ids[field])) if (reserved.has(remap[id]!)) throw unsupported()
  for (const field of fields) Object.assign(remap, ids[field])
  const books = new Map(mapped.books.map(book => [book.document.book.bookId, book]))
  const nested = (board: PortableStoryboardDocument) => ({ ...board, books: board.books.map(item => {
    const book = books.get(item.document.book.bookId)
    if (!book) throw unsupported()
    return book
  }) })
  return { ids, mapped, nested }
}
