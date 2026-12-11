import type { WorkflowDocument, WorkflowVideoGenerationNode } from '@hoodmagic/video-core'
import type { StoryboardChangedEvent, StoryboardShotPreview } from '../../../shared/workbench/storyboardContracts'

export type StoryboardDependentTarget = Readonly<{ workflowId: string; nodeId: string; bookId: string; rowId: string }>
type Entry = StoryboardDependentTarget & {
  signature: string
  overrides: WorkflowVideoGenerationNode['data']['storyboardInput']
  projection?: StoryboardShotPreview
  epoch: number
}
const key = (workflowId: string, nodeId: string) => JSON.stringify([workflowId, nodeId])
/** Rebuildable, non-authoritative Main projection index. Never changes graphs, undo stacks or accepted runs. */
export class StoryboardDependencyIndex {
  private readonly targets = new Map<string, Entry>()
  private readonly books = new Map<string, Set<string>>()
  private readonly rows = new Map<string, Set<string>>()
  private readonly workflows = new Map<string, Set<string>>()
  private readonly sequences = new Map<string, number>()
  private readonly graphRevisions = new Map<string, number>()
  private epoch = 0
  updateWorkflow(workflow: WorkflowDocument): void {
    if ((this.graphRevisions.get(workflow.id) ?? -1) > workflow.revision) return
    this.graphRevisions.set(workflow.id, workflow.revision)
    const retained = new Set<string>()
    const nodes = new Map(workflow.nodes.map((node) => [node.id, node]))
    for (const edge of workflow.edges) {
      if (edge.binding?.mode !== 'storyboard_row') continue
      const node = nodes.get(edge.targetNodeId),
        source = nodes.get(edge.sourceNodeId)
      if (
        node?.type !== 'video_generation' ||
        source?.type !== 'storyboard_source' ||
        source.data.bookId !== edge.binding.bookId ||
        node.data.storyboardInput?.retainedSnapshotId
      )
        continue
      const id = key(workflow.id, node.id)
      const signature = JSON.stringify({ edge, input: node.data.storyboardInput })
      retained.add(id)
      const old = this.targets.get(id)
      if (old?.signature === signature) continue
      this.removeTarget(id)
      const entry: Entry = {
        workflowId: workflow.id,
        nodeId: node.id,
        bookId: edge.binding.bookId,
        rowId: edge.binding.rowId,
        signature,
        overrides: node.data.storyboardInput,
        epoch: ++this.epoch,
      }
      this.targets.set(id, entry)
      let book = this.books.get(entry.bookId)
      if (!book) {
        book = new Set()
        this.books.set(entry.bookId, book)
      }
      book.add(id)
      const rowKey = key(entry.bookId, entry.rowId)
      let row = this.rows.get(rowKey)
      if (!row) {
        row = new Set()
        this.rows.set(rowKey, row)
      }
      row.add(id)
    }
    for (const id of this.workflows.get(workflow.id) ?? []) if (!retained.has(id)) this.removeTarget(id)
    this.workflows.set(workflow.id, retained)
  }
  removeWorkflow(workflowId: string): void {
    for (const id of this.workflows.get(workflowId) ?? []) this.removeTarget(id)
    this.workflows.delete(workflowId)
    this.graphRevisions.delete(workflowId)
  }
  private removeTarget(id: string): void {
    const old = this.targets.get(id)
    if (!old) return
    this.targets.delete(id)
    const book = this.books.get(old.bookId)
    book?.delete(id)
    if (!book?.size) this.books.delete(old.bookId)
    const rowKey = key(old.bookId, old.rowId),
      row = this.rows.get(rowKey)
    row?.delete(id)
    if (!row?.size) this.rows.delete(rowKey)
  }
  capture(workflowId: string, nodeId: string): number | undefined {
    return this.targets.get(key(workflowId, nodeId))?.epoch
  }
  project(workflowId: string, nodeId: string, epoch: number | undefined, projection: StoryboardShotPreview): boolean {
    const entry = this.targets.get(key(workflowId, nodeId))
    if (!entry || entry.epoch !== epoch || entry.bookId !== projection.bookId || entry.rowId !== projection.rowId)
      return false
    entry.projection = structuredClone(projection)
    return true
  }
  projection(workflowId: string, nodeId: string): StoryboardShotPreview | undefined {
    const projection = this.targets.get(key(workflowId, nodeId))?.projection
    return projection ? structuredClone(projection) : undefined
  }
  invalidate(event: StoryboardChangedEvent): readonly StoryboardDependentTarget[] {
    const previous = this.sequences.get(event.bookId)
    if (previous !== undefined && event.sequence <= previous) return []
    this.sequences.set(event.bookId, event.sequence)
    const gap = previous !== undefined && event.sequence > previous + 1
    if (!gap && !event.effectiveInputsMayHaveChanged) return []
    const rows = new Set(event.changedRowIds)
    const affected: StoryboardDependentTarget[] = []
    const candidates =
      !gap && !event.structureChanged && rows.size
        ? new Set([...rows].flatMap((rowId) => [...(this.rows.get(key(event.bookId, rowId)) ?? [])]))
        : (this.books.get(event.bookId) ?? [])
    for (const id of candidates) {
      const entry = this.targets.get(id)
      if (!entry || (!gap && !event.structureChanged && rows.size && !rows.has(entry.rowId))) continue
      const defaults = gap ? undefined : event.defaultChanges
      if (
        defaults &&
        !defaults.globalContextChanged &&
        defaults.configurationKeys.every(
          (field) =>
            Object.hasOwn(entry.overrides?.overrides.configuration ?? {}, field) ||
            entry.overrides?.overrides.disabledParameters?.includes(field),
        )
      )
        continue
      delete entry.projection
      entry.epoch = ++this.epoch
      affected.push({ workflowId: entry.workflowId, nodeId: entry.nodeId, bookId: entry.bookId, rowId: entry.rowId })
    }
    return affected
  }
  clear(): void {
    this.targets.clear()
    this.books.clear()
    this.rows.clear()
    this.workflows.clear()
    this.sequences.clear()
    this.graphRevisions.clear()
  }
}
