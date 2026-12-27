import type { WorkflowStoryboardSourceNode } from '@hoodmagic/video-core'
import { libraryRecord } from '../../../shared/workbench/libraryValidation'
import type { PortableProjectBundle } from '../../../shared/workbench/portableProject'
import type { PortableStoryboardDocument } from '../../../shared/workbench/portableStoryboard'
import { parseVideoInputReference } from '../../features/generation/video/VideoGenerationInputReferences'
import { unsupported } from './ProjectFileLibrary'

// Changing just the kind or origin must not turn a shot into a generic
// attachment. Standalone cell references have neither a shot nor a Canvas owner.
function claimsStoryboardShot(value: Record<string, unknown>): boolean {
  if (value.origin === 'storyboard') return value.kind !== 'storyboard_cell_content' || 'snapshotId' in value || 'ownerNodeId' in value
  return value.kind === 'workbench_content' && ['snapshotId', 'bookId', 'rowId', 'ownerNodeId'].some(key => Object.hasOwn(value, key))
}

// A portable Canvas has no authoritative workflow identity. Only the enclosing
// project can check this edge, including when two boards use the same node ID.
export function storyboardValidationBoard(board: PortableProjectBundle, workflowId: string): PortableProjectBundle {
  if (!board.transferredHistories?.length) return board
  const shots = new Map(board.storyboards?.books.flatMap(book => book.snapshots.map(shot => [shot.snapshotId, shot] as const)))
  const contents = new Map(board.storyboards?.contents.flatMap(c => c.kind === 'managed' ? [[c.contentId, c] as const] : []))
  const originals = new Map(board.inputs.filter(input => input.kind === 'transfer_original').map(input => [input.inputId, input.content]))
  const required = new Set<string>()
  const nodes = new Map(board.canvas.nodes.map(node => [node.id, node]))
  for (const history of board.transferredHistories) {
    const node = nodes.get(history.nodeId)
    const owner = node && 'materialOrigin' in node && node.materialOrigin ? node.materialOrigin.node : node
    for (const item of [...history.versions, ...(history.archivedAttempts ?? [])]) {
      let snapshotId: string | undefined
      function visit(value: unknown): void {
        if (!value || typeof value !== 'object') return
        if (libraryRecord(value) && claimsStoryboardShot(value)) {
          const ref = parseVideoInputReference(value)
          if (ref?.kind !== 'workbench_content' || owner?.type !== 'video_generation' || owner.id !== history.nodeId ||
              ref.ownerNodeId !== history.nodeId || (snapshotId !== undefined && snapshotId !== ref.snapshotId)) throw unsupported()
          const shot = shots.get(ref.snapshotId), canvas = shot?.snapshot.canvasOwner
          const content = contents.get(ref.contentId), original = originals.get(ref.contentId)
          if (!shot || shot.compilerVersion === 'storyboard-cell/1' || shot.bookId !== ref.bookId || shot.rowId !== ref.rowId ||
              !libraryRecord(canvas) || canvas.workflowId !== workflowId || canvas.nodeId !== ref.ownerNodeId ||
              !shot.contentIds.includes(ref.contentId) || !content || content.sha256 !== ref.contentHash ||
              !content.mimeType.startsWith(`${ref.mediaKind}/`) || original?.kind !== 'managed' || original.contentId !== ref.contentId ||
              original.sha256 !== content.sha256 || original.sizeBytes !== content.sizeBytes || original.mimeType !== content.mimeType) throw unsupported()
          // Membership in contentIds alone does not prove which image was
          // bound at this position, or even that the record is a video shot.
          const graph = shot.snapshot.graph
          const frozen = libraryRecord(graph) && Array.isArray(graph.references) && graph.references[ref.order]
          if (!libraryRecord(frozen) || !libraryRecord(frozen.source) || frozen.source.contentId !== ref.contentId ||
              frozen.order !== ref.order || frozen.mediaKind !== ref.mediaKind || frozen.role !== ref.role) throw unsupported()
          snapshotId = ref.snapshotId
          required.add(ref.bookId)
        }
        for (const child of Object.values(value)) visit(child)
      }
      visit(item.inputSnapshot)
      visit(item.configurationSnapshot)
    }
  }
  for (const node of board.canvas.nodes) {
    if (node.type === 'storyboard_source') required.delete(node.data.bookId)
    if (node.type === 'video_generation' && node.data.storyboardInput?.source) required.delete(node.data.storyboardInput.source.bookId)
  }
  if (!required.size) return board
  // The existing book-closure check enumerates source nodes. Project historical
  // dependencies into that check only; never restore a removed binding or node.
  const sources = Array.from(required, (bookId): WorkflowStoryboardSourceNode => ({
    id: `history:${bookId}`, type: 'storyboard_source', position: { x: 0, y: 0 }, data: { bookId, rowScope: { kind: 'all' } },
  }))
  return { ...board, canvas: { ...board.canvas, nodes: [...board.canvas.nodes, ...sources] } }
}

export function validateFrozenStoryboardGraphs(document: PortableStoryboardDocument): void {
  for (const book of document.books) for (const shot of book.snapshots) {
    const { canvasOwner, graph } = shot.snapshot
    if (graph === undefined || shot.compilerVersion === 'storyboard-cell/1') continue
    if (!libraryRecord(canvasOwner) || typeof canvasOwner.workflowId !== 'string' || !canvasOwner.workflowId ||
        typeof canvasOwner.nodeId !== 'string' || !canvasOwner.nodeId || !libraryRecord(graph) || graph.workflowId !== canvasOwner.workflowId ||
        graph.targetNodeId !== canvasOwner.nodeId || !libraryRecord(graph.storyboard) ||
        graph.storyboard.snapshotId !== shot.snapshotId || graph.storyboard.rowId !== shot.rowId ||
        graph.storyboard.bookId !== shot.bookId || graph.storyboard.semanticHash !== shot.semanticHash ||
        !Array.isArray(graph.references)) throw unsupported()
    for (const ref of graph.references) {
      if (!libraryRecord(ref) || ref.origin !== 'storyboard' || !libraryRecord(ref.source) ||
          ref.source.kind !== 'workbench_content' || ref.source.snapshotId !== shot.snapshotId ||
          ref.source.bookId !== shot.bookId || ref.source.rowId !== shot.rowId || ref.source.ownerNodeId !== canvasOwner.nodeId ||
          typeof ref.source.contentId !== 'string' || !shot.contentIds.includes(ref.source.contentId) ||
          ref.contentHash !== ref.source.contentId.split('.')[0] || ref.contentIdentity !== `sha256:${ref.contentHash}`) throw unsupported()
    }
  }
}
