import type {
  StoryboardApi,
  StoryboardCell,
  StoryboardRow,
  StoryboardCellDraft,
  StoryboardCellValue,
  StoryboardCommandEnvelope,
  StoryboardDocument,
  StoryboardOperation,
  StoryboardParameterKey,
  StoryboardScalar,
  StoryboardWriteGuard,
} from '../../../../shared/workbench/storyboardContracts'

export function storyboardValueText(value: StoryboardCellValue): string {
  switch (value.kind) {
    case 'empty':
      return ''
    case 'text':
    case 'motion':
      return value.text
    case 'scalar':
      return value.value === null ? '' : String(value.value)
    case 'inherited':
      return value.value.mode === 'value' ? String(value.value.value ?? '') : ''
    case 'media':
      return ''
  }
}

/** TSV quoting preserves line breaks and tabs instead of splitting inside a quoted field. */
export function parseStoryboardTsv(text: string): string[][] {
  const rows: string[][] = [[]]
  let value = '',
    quoted = false
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (char === '"') {
      if (quoted && text[i + 1] === '"') {
        value += '"'
        i++
      } else if (quoted || value === '') quoted = !quoted
      else value += char
    } else if (!quoted && (char === '\t' || char === '\n' || char === '\r')) {
      rows[rows.length - 1]!.push(value)
      value = ''
      if (char !== '\t') {
        if (char === '\r' && text[i + 1] === '\n') i++
        rows.push([])
      }
    } else value += char
  }
  if (quoted) throw new Error('storyboard_clipboard_unclosed_quote')
  rows[rows.length - 1]!.push(value)
  if (rows.length > 1 && rows[rows.length - 1]!.length === 1 && rows[rows.length - 1]![0] === '') rows.pop()
  return rows
}

export const serializeStoryboardTsv = (rows: readonly (readonly string[])[]): string =>
  rows
    .map((row) =>
      row.map((value) => (/[\t\r\n"]/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value)).join('\t'),
    )
    .join('\n')

export function storyboardCommandGuard(
  document: StoryboardDocument,
  operation: StoryboardOperation,
): StoryboardWriteGuard {
  const ids =
    operation.kind === 'batchSetValues'
      ? operation.values.map((v) => v.cellId)
      : 'cellId' in operation
        ? [operation.cellId]
        : []
  const cells = ids.map((cellId) => {
    const cell = document.cells.find((value) => value.cellId === cellId)
    if (!cell) throw new Error('storyboard_cell_unavailable')
    return operation.kind === 'saveCellDraft'
      ? { cellId, expectedDraftRevision: cell.draftRevision }
      : { cellId, expectedValueRevision: cell.valueRevision }
  })
  if (cells.length) return { cells }
  if (operation.kind === 'renameBook') return { bookRevision: document.book.revision }
  if (operation.kind === 'setDefaults' || operation.kind === 'setColumnGenerationDefaults')
    return { defaultsRevision: document.book.defaultsRevision }
  if (operation.kind === 'renameRow') {
    const row = document.rows.find((value) => value.rowId === operation.rowId)
    if (!row) throw new Error('storyboard_row_unavailable')
    return { rows: [{ rowId: row.rowId, expectedRevision: row.revision }] }
  }
  return { structureRevision: document.book.structureRevision }
}

const correctableInputErrors = new Set([
  'storyboard_input_invalid',
  'storyboard_parameter_invalid',
  'storyboard_cell_type_mismatch',
  'storyboard_limit_exceeded',
])
type PendingEdit = { operation: StoryboardOperation; guard: StoryboardWriteGuard; sequence: number }
export type StoryboardEditorState = Readonly<{
  document?: StoryboardDocument
  saving: boolean
  dirty: boolean
  composing: boolean
  error?: string
  uncertainCommandId?: string
  canUndo: boolean
  canRedo: boolean
}>

/** One document owner. Uncertain writes retain their original identity and payload. */
export class StoryboardEditorController {
  private document: StoryboardDocument | undefined
  private cellIndex = new Map<string, StoryboardCell>()
  private rowIndex = new Map<string, StoryboardRow>()
  private parameterColumns = new Map<StoryboardParameterKey,string>()
  private addressedCells = new Map<string,string>()
  private readonly pending = new Map<string, PendingEdit>()
  private uncertain: StoryboardCommandEnvelope | undefined
  private historyPending:
    | { direction: 'undo' | 'redo'; request: { commandId: string; bookId: string; targetCommandId: string } }
    | undefined
  private timer: ReturnType<typeof setTimeout> | undefined
  private running: Promise<void> | undefined
  private composing = new Set<string>()
  private sequence = 0
  private epoch = 0
  private error: string | undefined
  private readonly undoStack: string[] = []
  private readonly redoStack: string[] = []
  private readonly listeners = new Set<() => void>()
  private disposed = false
  constructor(
    readonly api: StoryboardApi,
    readonly bookId: string,
    readonly clientId: string,
    private readonly uuid: () => string = () => crypto.randomUUID(),
  ) {}
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  private emit() {
    if (!this.disposed) for (const listener of this.listeners) listener()
  }
  get state(): StoryboardEditorState {
    return {
      ...(this.document ? { document: this.document } : {}),
      saving: Boolean(this.running),
      dirty: this.pending.size > 0 || Boolean(this.uncertain || this.historyPending),
      composing: this.composing.size > 0,
      ...(this.error ? { error: this.error } : {}),
      ...(this.uncertain || this.historyPending
        ? { uncertainCommandId: this.uncertain?.commandId ?? this.historyPending!.request.commandId }
        : {}),
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
    }
  }
  /** Used by a multi-host save barrier to revisit edits made while another host awaited Main. */
  get editRevision(): number { return this.sequence }
  getCell(cellId: string): StoryboardCell | undefined {
    const cell = this.cellIndex.get(cellId)
    if (!cell) return undefined
    const value = this.pending.get('value:' + cellId)?.operation
    const draft = this.pending.get('draft:' + cellId)?.operation
    if (!value && !draft) return cell
    return {
      ...cell,
      ...(value?.kind === 'setCellValue' ? { value: value.value } : {}),
      ...(draft?.kind === 'saveCellDraft' ? { draft: draft.draft } : {}),
    }
  }
  getEffectiveParameterValue(rowId:string,key:StoryboardParameterKey):StoryboardScalar|undefined {
    const columnId=this.parameterColumns.get(key),cellId=columnId?this.addressedCells.get(JSON.stringify([rowId,columnId])):undefined
    const value=cellId?this.getCell(cellId)?.value:undefined
    if(value?.kind==='scalar')return value.value
    if(value?.kind==='inherited'&&value.value.mode==='value')return value.value.value
    if(value?.kind==='inherited'&&value.value.mode==='disabled')return undefined
    return this.getDefaults()?.defaults.configuration[key]
  }
  getDefaults() {
    const operation = this.pending.get('book:defaults')?.operation
    return operation?.kind === 'setDefaults'
      ? { defaults: operation.defaults, globalContext: operation.globalContext }
      : this.document
        ? { defaults: this.document.book.defaults, globalContext: this.document.book.globalContext }
        : undefined
  }
  getBookTitle(): string | undefined {
    const pending = this.pending.get('book:title')?.operation
    return pending?.kind === 'renameBook' ? pending.title : this.document?.book.title
  }
  getRow(rowId: string) {
    const row = this.rowIndex.get(rowId),
      pending = this.pending.get('row:' + rowId)?.operation
    return row && pending?.kind === 'renameRow' ? { ...row, title: pending.title, shotNumber: pending.shotNumber } : row
  }
  editMetadata(operation: Extract<StoryboardOperation, { kind: 'renameBook' | 'renameRow' | 'setDefaults' }>): void {
    this.edit(
      operation.kind === 'renameBook'
        ? 'book:title'
        : operation.kind === 'setDefaults'
          ? 'book:defaults'
          : 'row:' + operation.rowId,
      operation,
    )
  }
  async load(): Promise<void> {
    const epoch = ++this.epoch
    const document = await this.api.getStoryboardBook(this.bookId)
    if (
      !this.disposed &&
      epoch === this.epoch &&
      (!this.document || document.book.revision >= this.document.book.revision)
    ) {
      this.document = document
      this.cellIndex = new Map(document.cells.map((cell) => [cell.cellId, cell]))
      this.rowIndex = new Map(document.rows.map((row) => [row.rowId, row]))
      this.parameterColumns = new Map(document.columns.flatMap(column=>!column.deletedAt&&column.binding.kind==='parameter'?[[column.binding.parameterKey,column.columnId] as const]:[]))
      this.addressedCells = new Map(document.cells.map(cell=>[JSON.stringify([cell.rowId,cell.columnId]),cell.cellId]))
      this.emit()
    }
  }
  setComposing(cellId: string, value: boolean): void {
    if (value) this.composing.add(cellId)
    else this.composing.delete(cellId)
    this.emit()
    if (!value) this.schedule()
  }
  editValue(cellId: string, value: StoryboardCellValue): void {
    this.edit('value:' + cellId, { kind: 'setCellValue', cellId, value })
  }
  editDraft(cellId: string, draft: StoryboardCellDraft): void {
    this.edit('draft:' + cellId, { kind: 'saveCellDraft', cellId, draft })
  }
  private edit(key: string, operation: StoryboardOperation) {
    if (!this.document) throw new Error('storyboard_document_unavailable')
    if (correctableInputErrors.has(this.error ?? '')) this.error = undefined
    const old = this.pending.get(key)
    this.pending.set(key, {
      operation,
      guard: old?.guard ?? storyboardCommandGuard(this.document, operation),
      sequence: ++this.sequence,
    })
    this.emit()
    this.schedule()
  }
  private schedule() {
    clearTimeout(this.timer)
    if (this.composing.size || this.uncertain || this.error) return
    this.timer = setTimeout(() => {
      void this.flush().catch(() => {})
    }, 300)
  }
  private failure(error: unknown) {
    this.error =
      typeof error === 'object' && error && 'code' in error && typeof error.code === 'string'
        ? error.code
        : 'storyboard_save_unconfirmed'
    if (correctableInputErrors.has(this.error)) this.uncertain = undefined
    this.emit()
  }
  private async send(command: StoryboardCommandEnvelope): Promise<void> {
    this.uncertain = command
    try {
      await this.api.applyStoryboardCommand(command)
      await this.load()
      this.uncertain = undefined
      this.error = undefined
      if (!this.undoStack.includes(command.commandId)) this.undoStack.push(command.commandId)
      this.redoStack.length = 0
    } catch (error) {
      this.failure(error)
      throw error
    }
  }
  async flush(): Promise<void> {
    clearTimeout(this.timer)
    if (this.composing.size) throw new Error('storyboard_composition_pending')
    if (this.running) {
      await this.running
      return this.flush()
    }
    if (this.uncertain || this.historyPending) throw new Error('storyboard_save_unconfirmed')
    if (!this.pending.size) return
    const execute = async () => {
      while (this.pending.size) {
        // A previous acknowledgement can arrive after a new IME composition starts.
        if (this.composing.size) throw new Error('storyboard_composition_pending')
        const [key, entry] = this.pending.entries().next().value as [string, PendingEdit]
        const command: StoryboardCommandEnvelope = {
          commandId: this.uuid(),
          clientId: this.clientId,
          bookId: this.bookId,
          guard: entry.guard,
          operation: entry.operation,
        }
        await this.send(command)
        const current = this.pending.get(key)
        if (current?.sequence === entry.sequence) this.pending.delete(key)
        else if (current && this.document)
          this.pending.set(key, { ...current, guard: storyboardCommandGuard(this.document, current.operation) })
        this.emit()
      }
    }
    this.running = execute()
    this.emit()
    try {
      await this.running
    } finally {
      this.running = undefined
      this.emit()
    }
  }
  /** Explicit recovery only: reconcile by replaying the exact idempotent document command. */
  async reconcile(): Promise<void> {
    if (this.running) return this.running
    if (this.historyPending) return this.reconcileHistory()
    const command = this.uncertain
    if (!command) {
      this.error = undefined
      return this.flush()
    }
    const perform = async () => {
      await this.send(command)
      for (const [key, entry] of this.pending) {
        if (JSON.stringify(entry.operation) === JSON.stringify(command.operation)) this.pending.delete(key)
        else if (
          'cellId' in command.operation &&
          'cellId' in entry.operation &&
          command.operation.cellId === entry.operation.cellId &&
          this.document
        ) {
          this.pending.set(key, { ...entry, guard: storyboardCommandGuard(this.document, entry.operation) })
        }
      }
    }
    this.running = perform()
    this.emit()
    try {
      await this.running
    } finally {
      this.running = undefined
      this.emit()
    }
    await this.flush()
  }
  async apply(operation: StoryboardOperation): Promise<void> {
    await this.flush()
    if (this.composing.size) throw new Error('storyboard_composition_pending')
    if (!this.document) throw new Error('storyboard_document_unavailable')
    const command = {
      commandId: this.uuid(),
      clientId: this.clientId,
      bookId: this.bookId,
      guard: storyboardCommandGuard(this.document, operation),
      operation,
    }
    this.running = this.send(command)
    this.emit()
    try {
      await this.running
    } finally {
      this.running = undefined
      this.emit()
    }
  }
  async history(direction: 'undo' | 'redo'): Promise<void> {
    await this.flush()
    if (this.composing.size) throw new Error('storyboard_composition_pending')
    const source = direction === 'undo' ? this.undoStack : this.redoStack
    const targetCommandId = source.at(-1)
    if (!targetCommandId) return
    this.historyPending = { direction, request: { commandId: this.uuid(), bookId: this.bookId, targetCommandId } }
    await this.reconcileHistory()
  }
  private async reconcileHistory(): Promise<void> {
    const pending = this.historyPending
    if (!pending) return
    const work = async () => {
      try {
        await (pending.direction === 'undo'
          ? this.api.undoStoryboardCommand(pending.request)
          : this.api.redoStoryboardCommand(pending.request))
        await this.load()
        const source = pending.direction === 'undo' ? this.undoStack : this.redoStack
        const destination = pending.direction === 'undo' ? this.redoStack : this.undoStack
        if (source.at(-1) === pending.request.targetCommandId) {
          source.pop()
          destination.push(pending.request.targetCommandId)
        }
        this.historyPending = undefined
        this.error = undefined
      } catch (error) {
        this.failure(error)
        throw error
      }
    }
    this.running = work()
    this.emit()
    try {
      await this.running
    } finally {
      this.running = undefined
      this.emit()
    }
  }
  /** Only a definitive revision rejection permits an explicit user-selected rebase. */
  async resolveConflict(keepLocal: boolean): Promise<void> {
    if (this.running || !['storyboard_revision_conflict', 'storyboard_input_changed'].includes(this.error ?? ''))
      throw new Error('storyboard_conflict_resolution_unavailable')
    const rejected = this.uncertain
    if (this.historyPending && keepLocal) throw new Error('storyboard_history_conflict_requires_review')
    await this.load()
    if (!this.document) throw new Error('storyboard_document_unavailable')
    if (!keepLocal) this.pending.clear()
    else
      for (const [key, entry] of this.pending)
        this.pending.set(key, { ...entry, guard: storyboardCommandGuard(this.document, entry.operation) })
    this.uncertain = undefined
    this.historyPending = undefined
    this.error = undefined
    this.emit()
    if (
      keepLocal &&
      rejected &&
      ![...this.pending.values()].some(
        (entry) =>
          entry.operation.kind === rejected.operation.kind &&
          ('cellId' in entry.operation && 'cellId' in rejected.operation
            ? entry.operation.cellId === rejected.operation.cellId
            : 'rowId' in entry.operation && 'rowId' in rejected.operation
              ? entry.operation.rowId === rejected.operation.rowId
              : true),
      )
    )
      await this.apply(rejected.operation)
    else if (keepLocal) await this.flush()
  }
  /** Return local edits for explicit conflict recovery, never overwrite the current document. */
  exportUnsavedEdits(): string {
    return JSON.stringify(
      {
        bookId: this.bookId,
        pending: [...this.pending.values()].map((p) => p.operation),
        uncertain: this.uncertain,
        history: this.historyPending,
      },
      null,
      2,
    )
  }
  activate(): void {
    this.disposed = false
  }
  dispose(): void {
    this.disposed = true
    clearTimeout(this.timer)
    this.listeners.clear()
    this.epoch++
  }
}
