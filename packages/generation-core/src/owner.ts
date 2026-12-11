export type GenerationOwner = Readonly<
  | { kind: 'canvas'; workspaceItemId: string; workflowId: string; nodeId: string }
  | { kind: 'chat'; workspaceItemId: string; messageId: string }
  | { kind: 'storyboard'; bookId: string; rowId: string; columnId: string; cellId: string }
>

/** An execution partition is not a WorkflowDocument and must never appear as a hidden canvas. */
export type GenerationExecutionScope = Readonly<{
  id: string
  createdAt: string
  deletedAt?: string
} & ({ kind: 'canvas' | 'chat'; workspaceItemId: string } | { kind: 'storyboard'; bookId: string })>

export type GenerationRunOrigin = Readonly<{
  runId: string
  owner: GenerationOwner
  logicalTaskId: string
  attemptId: string
}>

export class GenerationOwnerError extends Error {
  readonly code = 'generation_owner_invalid'
  constructor(message: string) { super(message); this.name = 'GenerationOwnerError' }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

export function generationOwnerIdentity(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim() || value !== value.trim() || value.length > 256 || /[\u0000-\u001f\u007f]/u.test(value)) {
    throw new GenerationOwnerError(`${label} must be a stable, non-empty identity.`)
  }
  return value
}

/** Whitelist fields rather than serializing a renderer object or guessing ownership from an ID prefix. */
export function parseGenerationOwner(value: unknown): GenerationOwner {
  if (!isObject(value)) throw new GenerationOwnerError('A generation owner is required.')
  if (value.kind === 'storyboard') {
    if (Object.keys(value).some((key) => !['kind', 'bookId', 'rowId', 'columnId', 'cellId'].includes(key))) throw new GenerationOwnerError('Unexpected storyboard owner field.')
    return Object.freeze({ kind: 'storyboard', bookId: generationOwnerIdentity(value.bookId, 'bookId'), rowId: generationOwnerIdentity(value.rowId, 'rowId'), columnId: generationOwnerIdentity(value.columnId, 'columnId'), cellId: generationOwnerIdentity(value.cellId, 'cellId') })
  }
  const workspaceItemId = generationOwnerIdentity(value.workspaceItemId, 'workspaceItemId')
  if (value.kind === 'chat') {
    if (Object.keys(value).some((key) => !['kind', 'workspaceItemId', 'messageId'].includes(key))) {
      throw new GenerationOwnerError('A Chat owner cannot contain canvas or provider execution fields.')
    }
    return Object.freeze({ kind: 'chat', workspaceItemId, messageId: generationOwnerIdentity(value.messageId, 'messageId') })
  }
  if (value.kind === 'canvas') {
    if (Object.keys(value).some((key) => !['kind', 'workspaceItemId', 'workflowId', 'nodeId'].includes(key))) {
      throw new GenerationOwnerError('Unexpected canvas owner field.')
    }
    return Object.freeze({ kind: 'canvas', workspaceItemId, workflowId: generationOwnerIdentity(value.workflowId, 'workflowId'), nodeId: generationOwnerIdentity(value.nodeId, 'nodeId') })
  }
  throw new GenerationOwnerError('Unknown generation owner kind.')
}

/** The execution partition remains an internal scheduler key, never the source document. */
export function generationOwnerForExecution(value: unknown, execution: { workflowId: string; nodeId: string; graphSnapshot?: unknown }): GenerationOwner {
  const owner = parseGenerationOwner(value)
  generationOwnerIdentity(execution.workflowId, 'executionScopeId')
  generationOwnerIdentity(execution.nodeId, 'executionSlotId')
  if (owner.kind === 'canvas') {
    if (owner.workflowId !== execution.workflowId || owner.nodeId !== execution.nodeId) throw new GenerationOwnerError('Canvas ownership does not match its execution slot.')
  } else if (owner.kind === 'storyboard') {
    if (owner.cellId !== execution.nodeId) throw new GenerationOwnerError('Storyboard ownership does not match its cell execution slot.')
    if (execution.graphSnapshot !== undefined) throw new GenerationOwnerError('A storyboard invocation cannot carry a fabricated Canvas graph snapshot.')
  } else {
    if (owner.messageId !== execution.nodeId) throw new GenerationOwnerError('Chat ownership does not match its message execution slot.')
    if (execution.graphSnapshot !== undefined) throw new GenerationOwnerError('A Chat invocation cannot carry a fabricated Canvas graph snapshot.')
  }
  return owner
}

export function generationOwnerKey(owner: GenerationOwner): string {
  const validated = parseGenerationOwner(owner)
  if (validated.kind === 'storyboard') return JSON.stringify(['storyboard', validated.bookId, validated.rowId, validated.columnId, validated.cellId])
  return validated.kind === 'chat'
    ? JSON.stringify(['chat', validated.workspaceItemId, validated.messageId])
    : JSON.stringify(['canvas', validated.workspaceItemId, validated.workflowId, validated.nodeId])
}

export function sameGenerationOwner(left: GenerationOwner, right: GenerationOwner): boolean {
  return generationOwnerKey(left) === generationOwnerKey(right)
}
