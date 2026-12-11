export type TemplateTextOwner = Readonly<
  | { kind: 'chat'; workspaceItemId: string; field: string }
  | { kind: 'canvas'; workspaceItemId: string; workflowId: string; nodeId: string; field: string }
  | { kind: 'storyboard'; bookId: string; rowId: string; columnId: string; cellId: string; field: string }
>
export type TemplateTextSelection = Readonly<{ start: number; end: number }>
export type CapturedTemplateTextTarget = Readonly<{
  owner: TemplateTextOwner; label: string; revision: number; originalText: string; selection: TemplateTextSelection
  apply(text: string, mode: 'insert' | 'replace'): void
}>
export class TemplateTextTargetError extends Error {
  readonly code = 'template_text_target_changed'
  constructor() { super('The captured text field changed or was closed. The selected template remains available to copy; open it again from the intended text field.'); this.name = 'TemplateTextTargetError' }
}
const identity = (owner: TemplateTextOwner) => JSON.stringify(owner.kind === 'chat' ? [owner.kind, owner.workspaceItemId, owner.field]
  : owner.kind === 'storyboard' ? [owner.kind, owner.bookId, owner.rowId, owner.columnId, owner.cellId, owner.field]
    : [owner.kind, owner.workspaceItemId, owner.workflowId, owner.nodeId, owner.field])

/** Local compare-and-set: template use has no access to models, references or operation selectors. */
export class TemplateTextTarget {
  private generation = 0
  private revision = 0
  private live = true
  private current: { owner: TemplateTextOwner; value: string; set(value: string): void } | undefined
  update(owner: TemplateTextOwner, value: string, set: (value: string) => void): void {
    if (!this.current || identity(owner) !== identity(this.current.owner)) this.generation += 1
    if (!this.current || identity(owner) !== identity(this.current.owner) || value !== this.current.value) this.revision += 1
    this.current = { owner: { ...owner }, value, set }
  }
  activate(): void { this.live = true }
  close(): void { this.live = false; this.generation += 1 }
  /** Call before any explicit text mutation, even an A→B→A batch rendered as one update. */
  invalidate(): void { this.revision += 1 }
  capture(label: string, selection?: TemplateTextSelection): CapturedTemplateTextTarget {
    const current = this.current
    if (!current || !this.live) throw new TemplateTextTargetError()
    const revision = this.revision, generation = this.generation, value = current.value
    const range = selection ?? { start: value.length, end: value.length }
    if (!Number.isSafeInteger(range.start) || !Number.isSafeInteger(range.end) || range.start < 0 || range.end < range.start || range.end > value.length) throw new TemplateTextTargetError()
    const owner = Object.freeze({ ...current.owner }), acceptedRange = Object.freeze({ ...range })
    let consumed = false
    return Object.freeze({ owner, label, revision, originalText: value, selection: acceptedRange, apply: (text: string, mode: 'insert' | 'replace') => {
      if (typeof text !== 'string' || !['insert', 'replace'].includes(mode)) throw new TypeError('A template applies only text in insert or replace mode.')
      const target = this.current
      if (consumed || !this.live || !target || this.generation !== generation || this.revision !== revision || identity(target.owner) !== identity(owner) || target.value !== value) throw new TemplateTextTargetError()
      const next = mode === 'replace' ? text : value.slice(0, range.start) + text + value.slice(range.end)
      // Mark consumed before handing the single text update to the editor so repeated
      // clicks, synchronous observers or unmounts cannot apply it twice.
      consumed = true; this.revision += 1; this.current = { ...target, value: next }
      target.set(next)
    } })
  }
}
