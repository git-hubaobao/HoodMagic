import type { CanvasOperation } from './canvasOperationTypes'
import type {
  WorkflowDocument,
  WorkflowEdge,
  WorkflowNodeBase,
  WorkflowVideoGenerationNode,
} from './shared/types/workflow'
import { hasExactKeys, isNonBlankString, isRecord } from './workflowSanitizerPrimitives'

export type StoryboardShotHandle = `shot:${string}`
export const storyboardShotHandle = (rowId: string): StoryboardShotHandle => {
  if (
    !isNonBlankString(rowId, 256) ||
    rowId.trim() !== rowId ||
    [...rowId].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)
  )
    throw new TypeError('Invalid storyboard row identity.')
  return `shot:${rowId}`
}
export const storyboardRowIdFromHandle = (handle: unknown): string | undefined => {
  if (typeof handle !== 'string' || !handle.startsWith('shot:')) return undefined
  const rowId = handle.slice(5)
  return isNonBlankString(rowId, 256) &&
    rowId.trim() === rowId &&
    ![...rowId].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)
    ? rowId
    : undefined
}
export type WorkflowStoryboardSourceNode = WorkflowNodeBase & {
  type: 'storyboard_source'
  data: {
    bookId: string
    /** Local display label only. */
    name?: string
    rowScope: { kind: 'all' } | { kind: 'selected'; rowIds: readonly string[] }
  }
}
export const STORYBOARD_OVERRIDE_PARAMETERS = [
  'modelConfigId',
  'mode',
  'aspectRatio',
  'resolution',
  'durationSeconds',
  'generateAudio',
  'seed',
] as const
export type WorkflowStoryboardOverrides = Readonly<{
  configuration?: Readonly<
    Partial<Record<(typeof STORYBOARD_OVERRIDE_PARAMETERS)[number], string | number | boolean | null>>
  >
  disabledParameters?: readonly (typeof STORYBOARD_OVERRIDE_PARAMETERS)[number][]
  prompt?: Readonly<{ mode: 'replace' | 'append'; text: string; contextEdit?: Readonly<{ sourceText: string; text: string }> }>
}>
export type WorkflowStoryboardInput = Readonly<{
  overrides: WorkflowStoryboardOverrides
  /** Main has applied the reference-only target-model binding policy. */
  bindingPolicyVersion?: 1
  /** Navigation/recovery hint only. A live validated edge or accepted snapshot is still required to execute. */
  source?: Readonly<{ bookId: string; rowId: string }>
  /** Safe local draft, captured once at explicit connection. Never a second book. */
  localDraft?: Omit<WorkflowVideoGenerationNode['data'], 'storyboardInput'>
  /** Only Main may bind a retained snapshot after validating its ownership. */
  retainedSnapshotId?: string
}>
export const sanitizeStoryboardSourceData = (value: unknown): WorkflowStoryboardSourceNode['data'] | undefined => {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, ['bookId', 'rowScope'], ['name']) ||
    !isNonBlankString(value.bookId, 256) ||
    !isRecord(value.rowScope)
  )
    return undefined
  if (value.name !== undefined && (typeof value.name !== 'string' || value.name.length > 500)) return undefined
  const display = typeof value.name === 'string' ? { name: value.name } : {}
  const scope = value.rowScope
  if (scope.kind === 'all' && hasExactKeys(scope, ['kind']))
    return { ...display, bookId: value.bookId, rowScope: { kind: 'all' } }
  if (
    scope.kind !== 'selected' ||
    !hasExactKeys(scope, ['kind', 'rowIds']) ||
    !Array.isArray(scope.rowIds) ||
    scope.rowIds.length > 10_000 ||
    !scope.rowIds.every((id) => isNonBlankString(id, 256)) ||
    new Set(scope.rowIds).size !== scope.rowIds.length
  )
    return undefined
  return { ...display, bookId: value.bookId, rowScope: { kind: 'selected', rowIds: [...scope.rowIds] as string[] } }
}
export const sanitizeStoryboardOverrides = (value: unknown): WorkflowStoryboardOverrides | undefined => {
  if (!isRecord(value) || !hasExactKeys(value, [], ['configuration', 'disabledParameters', 'prompt'])) return undefined
  if (
    value.configuration !== undefined &&
    (!isRecord(value.configuration) ||
      Object.entries(value.configuration).some(
        ([key, entry]) =>
          !(STORYBOARD_OVERRIDE_PARAMETERS as readonly string[]).includes(key) ||
          !(
            entry === null ||
            typeof entry === 'boolean' ||
            (typeof entry === 'number' && Number.isFinite(entry)) ||
            (typeof entry === 'string' && entry.length <= 500)
          ),
      ))
  )
    return undefined
  if (
    value.disabledParameters !== undefined &&
    (!Array.isArray(value.disabledParameters) ||
      value.disabledParameters.some((key) => !(STORYBOARD_OVERRIDE_PARAMETERS as readonly unknown[]).includes(key)) ||
      new Set(value.disabledParameters).size !== value.disabledParameters.length)
  )
    return undefined
  if (
    value.prompt !== undefined &&
    (!isRecord(value.prompt) ||
      !hasExactKeys(value.prompt, ['mode', 'text'], ['contextEdit']) ||
      !['replace', 'append'].includes(String(value.prompt.mode)) ||
      typeof value.prompt.text !== 'string' ||
      value.prompt.text.length > 20_000 ||
      (value.prompt.contextEdit !== undefined && (!isRecord(value.prompt.contextEdit) ||
        !hasExactKeys(value.prompt.contextEdit, ['sourceText', 'text']) ||
        typeof value.prompt.contextEdit.sourceText !== 'string' || value.prompt.contextEdit.sourceText.length > 20_000 ||
        typeof value.prompt.contextEdit.text !== 'string' || value.prompt.contextEdit.text.length > 20_000)))
  )
    return undefined
  return structuredClone(value) as WorkflowStoryboardOverrides
}
/** A user may edit the composed appendix; a changed upstream source becomes authoritative again. */
export const resolveStoryboardContextPrompt = (prompt: WorkflowStoryboardOverrides['prompt'], sourceText: string): string =>
  prompt?.contextEdit?.sourceText === sourceText ? prompt.contextEdit.text : sourceText
export const findStoryboardInputEdge = (workflow: WorkflowDocument, nodeId: string) =>
  workflow.edges.find((edge) => edge.targetNodeId === nodeId && edge.targetHandle === 'shotInput')
export const createStoryboardRowEdge = (
  source: WorkflowStoryboardSourceNode,
  rowId: string,
  targetNodeId: string,
  edgeId: string,
): WorkflowEdge => ({
  id: edgeId,
  sourceNodeId: source.id,
  sourceHandle: storyboardShotHandle(rowId),
  targetNodeId,
  targetHandle: 'shotInput',
  order: 0,
  binding: {
    mode: 'storyboard_row',
    sourceNodeId: source.id,
    bookId: source.data.bookId,
    rowId,
    policy: 'follow_latest',
  },
})
/** A single existing Canvas command envelope owns this operation list and undo unit. */
export const createStoryboardVideosOperations = (
  source: WorkflowStoryboardSourceNode,
  rows: readonly { rowId: string; node: WorkflowVideoGenerationNode; edgeId: string }[],
): readonly CanvasOperation[] => {
  if (!rows.length || rows.length > 500 || new Set(rows.map((row) => row.rowId)).size !== rows.length)
    throw new TypeError('Choose unique storyboard rows.')
  return [
    {
      type: 'add_nodes',
      nodes: rows.map(({ node, rowId }) => ({
        ...node,
        data: {
          ...node.data,
          generationMode: 'reference',
          storyboardInput: {
            overrides: {},
            bindingPolicyVersion: 1,
            source: { bookId: source.data.bookId, rowId },
          },
        },
      })),
    },
    {
      type: 'connect_edges',
      edges: rows.map((row) => createStoryboardRowEdge(source, row.rowId, row.node.id, row.edgeId)),
    },
  ]
}
/** Disconnecting a shot clears its input recipe while retaining the real node's results. */
export const clearStoryboardVideoInput = (node: WorkflowVideoGenerationNode): WorkflowVideoGenerationNode => {
  const data = node.data
  return { ...node, data: { label: data.label,
    ...(data.labelMode ? { labelMode: data.labelMode } : {}),
    ...(data.modelConfigId ? { modelConfigId: data.modelConfigId } : {}),
    ...(data.provider ? { provider: data.provider } : {}),
    ...(data.model ? { model: data.model } : {}),
    ...(data.selectedRunId ? { selectedRunId: data.selectedRunId } : {}),
    ...(data.selection ? { selection: data.selection } : {}),
    prompt: '', generationMode: 'reference', ratio: '16:9',
    resolution: '720p', duration: 5, generateAudio: false, enableWebSearch: false,
    watermark: false, returnLastFrame: false } }
}

export const clearDisconnectedStoryboardInputs = (
  nodes: readonly WorkflowDocument['nodes'][number][],
  removedEdges: readonly WorkflowEdge[],
): WorkflowDocument['nodes'] => {
  const targets = new Set(removedEdges.filter(edge => edge.binding?.mode === 'storyboard_row').map(edge => edge.targetNodeId))
  return nodes.map(node => node.type === 'video_generation' && targets.has(node.id) ? clearStoryboardVideoInput(node) : node)
}

/** Source removal uses the same ordinary disconnect semantics. The name remains for compatibility. */
export const retainDeletedStoryboardSourceHints = (
  nodes: readonly WorkflowDocument['nodes'][number][],
  edges: readonly WorkflowEdge[],
  removedNodeIds: ReadonlySet<string>,
): WorkflowDocument['nodes'] =>
  nodes.map((node) => {
    if (
      node.type !== 'video_generation' ||
      removedNodeIds.has(node.id) ||
      node.data.storyboardInput?.retainedSnapshotId
    )
      return node
    const edge = edges.find(
      (item) =>
        item.targetNodeId === node.id &&
        item.binding?.mode === 'storyboard_row' &&
        removedNodeIds.has(item.sourceNodeId),
    )
    if (edge?.binding?.mode !== 'storyboard_row') return node
    return clearStoryboardVideoInput(node)
  })

export const storyboardOverridesFromDraft = (
  data: WorkflowVideoGenerationNode['data'],
): WorkflowStoryboardOverrides => ({
  configuration: {
    ...(data.modelConfigId ? { modelConfigId: data.modelConfigId } : {}),
    mode: 'reference',
    aspectRatio: data.ratio,
    resolution: data.resolution,
    durationSeconds: data.duration,
    generateAudio: data.generateAudio,
    ...(data.seed !== undefined ? { seed: data.seed } : {}),
  },
  ...(data.prompt !== undefined ? { prompt: { mode: 'replace', text: data.prompt } as const } : {}),
})
