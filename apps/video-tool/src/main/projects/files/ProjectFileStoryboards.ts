import type { PortableProjectBundle } from '../../../shared/workbench/portableProject'
import type { PortableStoryboardBook, PortableStoryboardDocument } from '../../../shared/workbench/portableStoryboard'
import type { StoryboardMediaSource } from '../../../shared/workbench/storyboardContracts'
import type { ProjectFileDirectors } from './ProjectFileDirectors'
import type { CreativeArchivePayload } from '../../creative/CreativeArchiveModel'
import { creativeFingerprint } from '../../creative/CreativeStore'
import type { WorkbenchStorePort } from '../../workbench/WorkbenchStoreContracts'
import { parsePortableStoryboard, sanitizePortableStoryboard } from '../../workbench/storyboard/StoryboardPortable'
import { unsupported } from './ProjectFileLibrary'
import { privateStoryboardInventory } from './ProjectFileStoryboardInventory'

export async function captureProjectStoryboards(store: WorkbenchStorePort, directory: string) {
  const inventory = await privateStoryboardInventory(directory)
  const document = await store.workbench({ type: 'captureStoryboardPortable', input: {
    bookIds: inventory.map(b => b.bookId), includeHistory: true,
  } })
  const books = new Map(document.books.map(b => [b.document.book.bookId, b]))
  if (books.size !== inventory.length) throw unsupported()
  for (const expected of inventory) {
    const book = books.get(expected.bookId)
    if (!book || book.document.book.revision !== expected.revision || book.versions.length !== expected.versions ||
        book.snapshots.length !== expected.snapshots) throw unsupported()
    const recipes = new Map(book.snapshots.map(s => [s.snapshotId, s]))
    for (const link of expected.links) {
      const recipe = recipes.get(String(link.command_id))
      const owner = recipe?.snapshot.canvasOwner as { workflowId?: string; nodeId?: string } | undefined
      if (!recipe || recipe.rowId !== link.row_id || recipe.snapshot.cellId !== link.cell_id ||
          recipe.snapshot.sourceRunId !== link.run_id || owner?.workflowId !== link.workflow_id || owner?.nodeId !== link.node_id) throw unsupported()
    }
  }
  return document
}

type Outputs = ReadonlyMap<string, ProjectFileDirectors['outputs'][number]>

// Only the project's verified sidecar can own an export, including an older
// revision no longer selected by any cell. Equal pixels are not an identity.
function checkDirectorSource(source: StoryboardMediaSource, outputs: Outputs) {
  const ref = source.director
  if (!ref) return
  const output = outputs.get(ref.exportId), frozen = output?.snapshot
  if (!output || !frozen || source.availability !== 'available' || source.contentId !== output.contentId ||
      source.sourceRunId !== undefined || source.sourceArtifactId !== undefined ||
      source.mediaKind !== frozen.kind || ref.sceneId !== frozen.sceneId || ref.sceneRevision !== frozen.sceneRevision ||
      ref.shotId !== frozen.shotId || ref.cameraId !== frozen.cameraId ||
      (source.width !== undefined && source.width !== frozen.width) ||
      (source.height !== undefined && source.height !== frozen.height)) throw unsupported()
}

// Portable Canvas permits missing originals and current-only exports. A project
// file must own all versions, including media no longer selected by a live slot.
function validateBook({ document, versions, snapshots, retainedOnly }: PortableStoryboardBook, used: Set<string>, outputs: Outputs) {
  if (retainedOnly || document.book.deletedAt || !document.book.revision) throw unsupported()
  const cells = new Map(document.cells.map(cell => [cell.cellId, cell]))
  const byVersion = new Map(versions.map(v => [v.versionId, v]))
  const frozen = new Map(snapshots.map(s => [s.snapshotId, s]))
  const rows = new Set(document.rows.filter(r => !r.deletedAt).map(r => r.rowId))
  const columns = new Set(document.columns.filter(c => !c.deletedAt).map(c => c.columnId))
  if (document.cells.filter(c => rows.has(c.rowId) && columns.has(c.columnId)).length !== rows.size * columns.size) throw unsupported()
  for (const version of versions) {
    if (version.frozenInputId) {
      const recipe = frozen.get(version.frozenInputId)
      if (!recipe || recipe.rowId !== cells.get(version.cellId)?.rowId) throw unsupported()
      if (recipe.compilerVersion === 'storyboard-cell/1' && recipe.snapshot.canvasOwner &&
          (recipe.snapshot.cellId !== version.cellId || recipe.snapshot.sourceRunId !== version.sourceRunId ||
           (version.mediaSource && (!version.sourceArtifactId ||
            (version.mediaSource.sourceArtifactId && version.mediaSource.sourceArtifactId !== version.sourceArtifactId) ||
            (version.mediaSource.sourceRunId && version.mediaSource.sourceRunId !== version.sourceRunId))))) throw unsupported()
    }
    if (version.mediaSource) {
      if (version.mediaSource.availability !== 'available') throw unsupported()
      if (version.mediaSource.director && (version.origin === 'generation' || version.sourceRunId !== undefined ||
          version.sourceArtifactId !== undefined || version.frozenInputId !== undefined)) throw unsupported()
      checkDirectorSource(version.mediaSource, outputs)
      used.add(version.mediaSource.contentId)
    }
  }
  for (const { value } of [...document.cells, ...versions]) {
    if (value?.kind !== 'media' && value?.kind !== 'motion') continue
    for (const slot of value.slots) if (slot.selectedVersionId && !byVersion.get(slot.selectedVersionId)?.mediaSource) throw unsupported()
  }
  for (const draft of [...document.cells.map(c => c.draft), ...document.columns.map(c => c.generationDefaults)]) {
    for (const { source } of draft.references ?? []) {
      if ('contentId' in source) used.add(source.contentId)
      if (source.kind === 'document') used.add(source.textContentId)
    }
  }
  const checkVersions = (value: unknown): void => {
    if (!value || typeof value !== 'object') return
    const ref = value as { versionId?: string; cellId?: string; source?: StoryboardMediaSource; original?: StoryboardMediaSource }
    if ('director' in value) checkDirectorSource(value as StoryboardMediaSource, outputs)
    if (ref.source && ref.versionId !== undefined) {
      const owner = byVersion.get(ref.versionId)
      if (ref.source.director || owner?.mediaSource?.director) {
        if (!owner || !ref.source.director || owner.mediaSource?.director?.exportId !== ref.source.director.exportId ||
            (ref.cellId !== undefined && owner.cellId !== ref.cellId)) throw unsupported()
        if (ref.original && (ref.original.contentId !== ref.source.contentId || ref.original.mediaKind !== ref.source.mediaKind)) throw unsupported()
      }
    }
    for (const [key, child] of Object.entries(value)) {
      if ((key === 'versionId' || key === 'sourceVersionId') && (typeof child !== 'string' || !byVersion.has(child))) throw unsupported()
      checkVersions(child)
    }
  }
  for (const snapshot of snapshots) {
    if (snapshot.compilerVersion === 'storyboard-cell/1' && snapshot.snapshot.canvasOwner !== undefined) {
      const { cellId, sourceRunId, canvasOwner } = snapshot.snapshot
      const owner = canvasOwner as { workflowId?: unknown; nodeId?: unknown } | null
      if (typeof cellId !== 'string' || cells.get(cellId)?.rowId !== snapshot.rowId ||
          ![sourceRunId, owner?.workflowId, owner?.nodeId].every(id => typeof id === 'string' && id.length)) throw unsupported()
    }
    for (const id of snapshot.contentIds) used.add(id)
    checkVersions(snapshot.snapshot)
  }
}

export function validateProjectStoryboards(payload: CreativeArchivePayload, boards: Map<string, PortableProjectBundle>, directors?: ProjectFileDirectors) {
  const outputs = new Map(directors?.outputs.map(output => [output.exportId, output]))
  if (outputs.size !== (directors?.outputs.length ?? 0)) throw unsupported()
  const root = parsePortableStoryboard(payload.storyboards)
  if (root.scope !== 'history' || creativeFingerprint(sanitizePortableStoryboard(root)) !== creativeFingerprint({ bindingHints: [], ...payload.storyboards })) throw unsupported()
  const originals = new Map(payload.originals.map(o => [o.contentId, o]))
  const books = new Map(root.books.map(b => [b.document.book.bookId, creativeFingerprint(b)]))
  const checkContents = (document: PortableStoryboardDocument) => {
    const used = new Set<string>()
    for (const book of document.books) validateBook(book, used, outputs)
    for (const content of document.contents) {
      if (content.kind !== 'managed' || !used.delete(content.contentId)) throw unsupported()
      const original = originals.get(content.contentId)
      if (!original || original.sha256 !== content.sha256 || original.sizeBytes !== content.sizeBytes || original.mimeType !== content.mimeType ||
          !content.contentId.startsWith(`${content.sha256}.`)) throw unsupported()
    }
    if (used.size) throw unsupported()
  }
  checkContents(root)
  for (const task of payload.tasks) {
    const board = boards.get(task.workspaceItemId)!
    const nested = board.storyboards
    if (!nested) continue // The portable validator rejects storyboard nodes on v1 Canvas.
    if (nested.scope !== 'history') throw unsupported()
    const required = new Set<string>()
    const shots = new Map(nested.books.flatMap(book => book.snapshots.map(s => [s.snapshotId, s] as const)))
    for (const node of board.canvas.nodes) {
      if (node.type === 'storyboard_source') required.add(node.data.bookId)
      if (node.type !== 'video_generation') continue
      const input = node.data.storyboardInput
      if (input?.source) required.add(input.source.bookId)
      if (input?.retainedSnapshotId) {
        const shot = shots.get(input.retainedSnapshotId)
        const owner = shot?.snapshot.canvasOwner as { workflowId?: string; nodeId?: string } | undefined
        if (!shot || shot.compilerVersion === 'storyboard-cell/1' || owner?.workflowId !== task.sourceWorkflowId || owner?.nodeId !== node.id ||
            (input.source && (shot.bookId !== input.source.bookId || shot.rowId !== input.source.rowId))) throw unsupported()
        required.add(shot.bookId)
      }
    }
    for (const edge of [...board.canvas.edges, ...(board.canvas.archivedEdges ?? [])]) {
      if (edge.binding?.mode === 'storyboard_row' && edge.binding.sourceNodeId !== edge.sourceNodeId) throw unsupported()
    }
    for (const book of nested.books) {
      const id = book.document.book.bookId
      if (!required.delete(id) || books.get(id) !== creativeFingerprint(book)) throw unsupported()
    }
    if (required.size || !nested.books.length) throw unsupported()
    checkContents(nested)
  }
  return books
}
