import {
  createCanvasPrimaryWorkflow,
  type WorkflowDocument,
  type WorkflowImageResultNode,
  type WorkflowNode,
} from '@hoodmagic/video-core'
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type ChatResultCanvasReceipt,
  ChatResultCanvasTransferError,
  type ChatResultSource,
  type ConvertChatResultCanvasNodeRequest,
} from '../../../../shared/ipc/chatResultCanvasTransfer'
import type { ImportedResultSummary } from '../../../../shared/workbench/importedResults'
import { ActionMenu } from '../../components/ActionMenu'
import { CanvasContextMenu } from '../../components/workflow/CanvasContextMenu'
import { ImageResultWorkflowNode } from '../../components/workflow/ImageResultWorkflowNode'
import type { WorkflowNodeActions } from '../../components/workflow/workflowNodeActions'
import {
  ImportedCanvasResultsProvider,
  useImportedCanvasResults,
  useImportedResultPreview,
} from '../projects/ImportedCanvasResultsContext'
import { ImportedHistoryControl } from '../projects/ImportedResultControls'
import { ImportedResultWorkflowNode } from '../projects/ImportedResultWorkflowNode'
import {
  LegacyChatResultConversionFeedback,
  LegacyChatResultConversionMenu,
} from './LegacyChatResultConversionControls'

type Slot = { value?: unknown; deps?: readonly unknown[] | undefined; cleanup?: (() => void) | undefined }
const hooks = vi.hoisted(() => ({
  name: '',
  cursor: 0,
  slots: new Map<string, Slot[]>(),
  effects: [] as Array<() => void>,
  contexts: new Map<unknown, unknown>(),
  actions: {} as WorkflowNodeActions,
}))

// Real Provider, hooks, menu JSX and event closures. Schedule React hooks in
// Node; no Chromium/portal/focus claims and no competing Electron instance.
vi.mock('react', async (original) => {
  const actual = await original<typeof import('react')>()
  const slot = () => {
    let slots = hooks.slots.get(hooks.name)
    if (!slots) {
      slots = []
      hooks.slots.set(hooks.name, slots)
    }
    const index = hooks.cursor++
    const current = slots[index] ?? {}
    slots[index] = current
    return current
  }
  const changed = (previous: readonly unknown[] | undefined, next: readonly unknown[] | undefined) =>
    !previous ||
    !next ||
    previous.length !== next.length ||
    previous.some((value, index) => !Object.is(value, next[index]))
  const memo = (create: () => unknown, deps: readonly unknown[]) => {
    const s = slot()
    if (changed(s.deps, deps)) {
      s.value = create()
      s.deps = deps
    }
    return s.value
  }
  const effect = (callback: () => undefined | (() => void), deps?: readonly unknown[]) => {
    const s = slot()
    if (changed(s.deps, deps)) {
      s.deps = deps
      hooks.effects.push(() => {
        s.cleanup?.()
        s.cleanup = callback()
      })
    }
  }
  return {
    ...actual,
    useContext: (context: unknown) => hooks.contexts.get(context) ?? null,
    useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) => getSnapshot(),
    useState: (initial: unknown) => {
      const s = slot()
      if (!Object.hasOwn(s, 'value')) s.value = typeof initial === 'function' ? initial() : initial
      return [
        s.value,
        (value: unknown) => {
          s.value = typeof value === 'function' ? value(s.value) : value
        },
      ]
    },
    useRef: (initial: unknown) => {
      const s = slot()
      s.value ??= { current: initial }
      return s.value
    },
    useMemo: memo,
    useCallback: (callback: unknown, deps: readonly unknown[]) => memo(() => callback, deps),
    useEffect: effect,
    useLayoutEffect: effect,
    useId: () => `${hooks.name}-id`,
  }
})
vi.mock('../../components/workflow/workflowNodeActions', () => ({ useWorkflowNodeActions: () => hooks.actions }))
vi.mock('../../components/workflow/nodeParts', () => ({
  ArtifactPreview: () => null,
  controlledImageUrl: () => 'hoodmagic-image://artifact/image',
  useBatchedNodeInternals: () => ({ request: vi.fn(), cancel: vi.fn() }),
}))

const settle = async () => {
  for (let index = 0; index < 15; ++index) await Promise.resolve()
}
const deferred = <T,>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((yes) => {
    resolve = yes
  })
  return { promise, resolve }
}
function render<T>(name: string, component: () => T): T {
  hooks.name = name
  hooks.cursor = 0
  const tree = component()
  for (const effect of hooks.effects.splice(0)) effect()
  return tree
}
function elements<P>(tree: ReactNode, type: unknown): ReactElement<P>[] {
  if (!isValidElement<{ children?: ReactNode }>(tree)) return []
  return [
    ...(tree.type === type ? [tree as ReactElement<P>] : []),
    ...Children.toArray(tree.props.children).flatMap((child) => elements<P>(child, type)),
  ]
}
function text(tree: ReactNode): string {
  if (typeof tree === 'string' || typeof tree === 'number') return String(tree)
  if (Array.isArray(tree)) return tree.map(text).join('')
  return isValidElement<{ children?: ReactNode }>(tree) ? text(tree.props.children) : ''
}
function required<T>(value: T | null | undefined): NonNullable<T> {
  if (value === undefined || value === null) throw new Error('Expected a wired legacy conversion action or context')
  return value
}
type ButtonProps = {
  children: ReactNode
  disabled: boolean
  onClick(): void
  role?: string
  ref?: (button: HTMLButtonElement | null) => void
}

function fixture(kind: 'image_result' | 'imported_result' = 'image_result', language: 'zh' | 'en' = 'zh') {
  const image: WorkflowImageResultNode = {
    id: 'legacy-node',
    type: 'image_result',
    position: { x: 1, y: 2 },
    data: {
      name: 'Exact legacy image',
      source: { kind: 'image_artifact', artifactId: 'original-image' },
      snapshot: {
        id: 'original-image',
        taskId: 'task',
        outputId: 'output',
        outputIndex: 0,
        promotions: [],
        fileUrl: 'hoodmagic-image://artifact/original-image',
        mimeType: 'image/png',
        sizeBytes: 5,
        source: 'provider_url',
        createdAt: '2026-10-01T00:00:00.000Z',
      },
    },
  }
  const imported: Extract<WorkflowNode, { type: 'imported_result' }> = {
    id: 'legacy-node',
    type: 'imported_result',
    position: { x: 1, y: 2 },
    data: {
      name: 'Exact legacy audio',
      mediaKind: 'audio',
      reference: { snapshotId: 'original-snapshot', outputId: 'original-audio' },
    },
  }
  const node = kind === 'image_result' ? image : imported
  let workflow: WorkflowDocument = { ...createCanvasPrimaryWorkflow('owning-canvas'), revision: 6, nodes: [node] }
  const source: ChatResultSource =
    kind === 'image_result'
      ? { kind: 'image_artifact', workspaceItemId: 'original-chat', taskId: 'task', artifactId: 'original-image' }
      : { kind: 'generation_artifact', workspaceItemId: 'original-chat', runId: 'run-A', artifactId: 'original-audio' }
  const receipt: ChatResultCanvasReceipt = {
    operationId: '',
    state: 'published',
    conversion: true,
    workflowId: workflow.id,
    nodeId: node.id,
    targetWorkspaceItemId: workflow.projectId,
    targetTitle: workflow.name,
    runId: 'transferred-V1',
    artifactId: 'retained-original',
    graphRevision: 7,
  }
  const api = {
    listImportedCanvasResults: vi.fn(async (): Promise<readonly ImportedResultSummary[]> => []),
    previewImportedCanvasResult: vi.fn(async (_workflowId: string, reference: typeof imported.data.reference) => ({
      reference,
      name: 'Original',
      mediaKind: 'audio' as const,
      availability: 'available' as const,
      sourceLabel: 'Imported',
      mediaUrl: `hoodmagic-workbench://content/${'a'.repeat(64)}.mp3`,
    })),
    exportImportedCanvasResult: vi.fn(async () => ({ cancelled: false })),
    selectImportedCanvasResult: vi.fn(async () => workflow),
    getWorkflowForCanvasItem: vi.fn(async () => workflow),
    getChatResultCanvasLegacySource: vi.fn(async (): Promise<ChatResultSource | undefined> => source),
    convertChatResultCanvasNode: vi.fn(async (request: ConvertChatResultCanvasNodeRequest) => ({
      ...receipt,
      operationId: request.operationId,
    })),
    getChatResultCanvasTransferReceipt: vi.fn(
      async (_id: string): Promise<ChatResultCanvasReceipt | undefined> => undefined,
    ),
    onChatResultCanvasTransferred: vi.fn(() => () => {}),
  }
  const flushWorkflow = vi.fn(async () => structuredClone(workflow)),
    adoptWorkflow = vi.fn()
  const provider = () => {
    const tree = render('provider', () =>
      ImportedCanvasResultsProvider({
        api,
        workflow,
        language,
        readWorkflow: () => workflow,
        flushWorkflow,
        adoptWorkflow,
        children: null,
      }),
    )
    const contextType = tree.type as { _context?: unknown }
    hooks.contexts.set(contextType._context ?? tree.type, tree.props.value)
    return tree
  }
  const menu = () =>
    render('node-menu', () =>
      LegacyChatResultConversionMenu({ nodeId: node.id, disabled: hooks.actions.mutationsDisabled }),
    )
  const feedback = () =>
    render('node-feedback', () =>
      LegacyChatResultConversionFeedback({ nodeId: node.id, disabled: hooks.actions.mutationsDisabled }),
    )
  const items = () => {
    const tree = menu()
    return elements<Parameters<typeof ActionMenu>[0]>(tree, ActionMenu)[0]?.props.items ?? []
  }
  const onCommand = vi.fn(),
    onClose = vi.fn()
  const rightClick = (
    target: Parameters<typeof CanvasContextMenu>[0]['state']['target'] = { kind: 'node', id: node.id, nodeType: kind },
  ) =>
    render('right-click', () =>
      CanvasContextMenu({
        language,
        mutationsDisabled: hooks.actions.mutationsDisabled,
        state: { target, clientPoint: { x: 100, y: 100 }, flowPoint: { x: 0, y: 0 } },
        onCommand,
        onClose,
      }),
    )
  hooks.actions = {
    language,
    workflow: createCanvasPrimaryWorkflow('globally-current-UNRELATED'),
    mutationsDisabled: false,
    runsByNodeId: new Map(),
    runningNodeIds: new Set(),
    modifiedNodeIds: new Set(),
    getMentionCandidates: () => [],
    hasMentionConsumers: () => false,
    onPromptChange: vi.fn(),
    onPromptMentionSelect: () => false,
    onRunNode: vi.fn(),
    getRunDisabledReason: () => undefined,
  }
  return {
    api,
    provider,
    menu,
    feedback,
    items,
    rightClick,
    image,
    imported,
    node,
    flushWorkflow,
    adoptWorkflow,
    onCommand,
    onClose,
    read: () => workflow,
    change: (next: WorkflowDocument) => {
      workflow = next
    },
    context: () => render('context-reader', () => useImportedCanvasResults()),
  }
}
beforeEach(() => {
  hooks.slots.clear()
  hooks.contexts.clear()
  hooks.effects.length = 0
  vi.stubGlobal('document', { addEventListener: vi.fn(), removeEventListener: vi.fn(), activeElement: null })
})
afterEach(() => {
  for (const slots of hooks.slots.values()) for (const slot of slots) slot.cleanup?.()
  vi.unstubAllGlobals()
})

describe('real legacy result node menus and provider behavior (Node-only)', () => {
  it.each(['image_generation', 'video_generation', 'audio_generation'] as const)(
    'uses only native version controls after Chat conversion to %s while keeping ordinary imported history',
    async (type) => {
      const f = fixture('imported_result')
      f.api.listImportedCanvasResults.mockResolvedValue([
        {
          id: f.imported.data.reference.snapshotId,
          workflowId: f.read().id,
          workspaceItemId: f.read().projectId,
          sourceNodeId: f.node.id,
          mediaKind: 'audio',
          name: 'Retained old Chat snapshot',
          sourceSummary: { label: 'Retained old Chat snapshot' },
          createdAt: '2026-10-01T00:00:00.000Z',
          outputs: [
            { id: f.imported.data.reference.outputId, index: 0, role: 'primary', mediaKind: 'audio', name: 'Original' },
          ],
        },
      ])
      f.provider()
      await settle()
      f.provider()
      const history = () => render('imported-history', () => ImportedHistoryControl({ nodeId: f.node.id }))
      expect(text(history())).toContain('工程')
      const identity = { id: f.node.id, position: f.node.position }
      const recipe = { version: 1 as const, source: 'chat_result' as const, inputs: [], missingFields: [] }
      const node: WorkflowNode =
        type === 'image_generation'
          ? {
              ...identity,
              type,
              data: {
                label: 'Exact converted image',
                providerProfileId: 'provider',
                modelConfigId: 'model',
                size: 'auto',
                quality: 'high',
                outputFormat: 'png',
                count: 4,
                transferRecipe: recipe,
              },
            }
          : type === 'video_generation'
            ? {
                ...identity,
                type,
                data: {
                  label: 'Exact converted video',
                  resolution: '720p',
                  ratio: '16:9',
                  duration: 4,
                  generateAudio: false,
                  enableWebSearch: false,
                  watermark: false,
                  returnLastFrame: false,
                  transferRecipe: recipe,
                },
              }
            : {
                ...identity,
                type,
                data: {
                  label: 'Exact converted audio',
                  providerId: '',
                  model: '',
                  prompt: 'Original speech',
                  transferRecipe: recipe,
                },
              }
      f.change({ ...f.read(), nodes: [node] })
      f.provider()
      expect(history()).toBeNull()
      expect(f.api.selectImportedCanvasResult).not.toHaveBeenCalled()
      // Undo returns the same retained ordinary snapshot, not a blanket history removal.
      f.change({ ...f.read(), nodes: [f.imported] })
      f.provider()
      expect(text(history())).toContain('工程')
    },
  )
  it.each(['image_result', 'imported_result'] as const)(
    'hides %s conversion while unverified, absent or failed; preserves the actual delete menu',
    async (kind) => {
      const f = fixture(kind),
        lookup = deferred<ChatResultSource | undefined>()
      f.api.getChatResultCanvasLegacySource.mockImplementation(() => lookup.promise)
      f.provider()
      expect(f.menu()).toBeNull()
      expect(text(f.rightClick())).not.toContain('转为生成节点')
      expect(text(f.rightClick())).toContain('删除节点')
      lookup.resolve(undefined)
      await settle()
      expect(f.menu()).toBeNull()
      expect(text(f.rightClick())).not.toContain('转为生成节点')
      expect(f.api.convertChatResultCanvasNode).not.toHaveBeenCalled()
      f.change({ ...f.read(), revision: 7 })
      f.provider()
      f.api.getChatResultCanvasLegacySource.mockRejectedValue(new Error('private diagnostics'))
      f.menu()
      await settle()
      expect(f.menu()).toBeNull()
      expect(text(f.rightClick())).not.toMatch(/转为生成节点|private/u)
    },
  )
  it.each(['image_result', 'imported_result'] as const)(
    'renders real %s node controls without replacing preview/history/original actions',
    async (kind) => {
      const f = fixture(kind)
      f.provider()
      const tree =
        kind === 'image_result'
          ? render('image-node', () =>
              ImageResultWorkflowNode({ id: f.image.id, data: f.image.data, selected: true } as Parameters<
                typeof ImageResultWorkflowNode
              >[0]),
            )
          : render('imported-node', () =>
              ImportedResultWorkflowNode({ id: f.imported.id, data: f.imported.data, selected: true } as Parameters<
                typeof ImportedResultWorkflowNode
              >[0]),
            )
      const wired = elements<Parameters<typeof LegacyChatResultConversionMenu>[0]>(tree, LegacyChatResultConversionMenu)
      expect(wired).toHaveLength(1)
      expect(wired[0]?.props.nodeId).toBe(f.node.id)
      expect(elements(tree, LegacyChatResultConversionFeedback)).toHaveLength(1)
      if (kind === 'imported_result') expect(elements(tree, ImportedHistoryControl)).toHaveLength(1)
      f.menu()
      await settle()
      expect(f.items().map((item) => item.label)).toEqual(['转为生成节点'])
      expect(elements<ButtonProps>(f.rightClick(), 'button').map((button) => text(button.props.children))).toEqual([
        '转为生成节点',
        '删除节点',
      ])
      expect(f.api.getChatResultCanvasLegacySource).toHaveBeenCalledTimes(1)
      expect(f.api.getChatResultCanvasLegacySource).toHaveBeenCalledWith({ workflowId: f.read().id, nodeId: f.node.id })
      expect(f.api.convertChatResultCanvasNode).not.toHaveBeenCalled()
      expect(f.adoptWorkflow).not.toHaveBeenCalled()
    },
  )
  it('dispatches header and right-click double activation through one context-bound saved operation, not global current Canvas', async () => {
    const f = fixture('imported_result'),
      publication = deferred<ChatResultCanvasReceipt>()
    f.provider()
    f.menu()
    await settle()
    const nodeAction = required(f.items()[0]),
      menuButton = required(elements<ButtonProps>(f.rightClick(), 'button')[0])
    f.api.convertChatResultCanvasNode.mockImplementation(() => publication.promise)
    nodeAction.onSelect()
    menuButton.props.onClick()
    await settle()
    expect(f.flushWorkflow).toHaveBeenCalledTimes(1)
    expect(f.api.convertChatResultCanvasNode).toHaveBeenCalledTimes(1)
    const request = required(f.api.convertChatResultCanvasNode.mock.calls[0]?.[0])
    expect(request).toMatchObject({ workflowId: f.read().id, nodeId: f.node.id, expectedGraphRevision: 6 })
    expect(request.workflowId).not.toBe(hooks.actions.workflow.id)
    expect(f.onCommand).not.toHaveBeenCalled()
    expect(f.onClose).toHaveBeenCalledWith({ restoreFocus: false })
    expect(text(f.feedback())).toContain('正在转换')
    publication.resolve({
      operationId: request.operationId,
      state: 'published',
      conversion: true,
      workflowId: request.workflowId,
      nodeId: f.node.id,
      graphRevision: 7,
      targetTitle: f.read().name,
      targetWorkspaceItemId: f.read().projectId,
      runId: 'V1',
      artifactId: 'V1-original',
    })
    await settle()
    expect(text(f.feedback())).toContain('已转为生成节点')
    expect(f.items()).toHaveLength(0)
    expect(f.adoptWorkflow).not.toHaveBeenCalled()
  })
  it('honors mutation disablement in both real menus, including stale onSelect callbacks', async () => {
    const f = fixture()
    f.provider()
    f.menu()
    await settle()
    const stale = required(f.items()[0])
    hooks.actions = { ...hooks.actions, mutationsDisabled: true }
    const item = required(f.items()[0])
    expect(item.disabled).toBe(true)
    stale.onSelect()
    item.onSelect()
    const conversion = required(elements<ButtonProps>(f.rightClick(), 'button')[0])
    expect(conversion.props.disabled).toBe(true)
    conversion.props.onClick()
    await settle()
    expect(f.api.convertChatResultCanvasNode).not.toHaveBeenCalled()
    expect(f.flushWorkflow).not.toHaveBeenCalled()
  })
  it('shows safe local uncertain feedback and recovers the original operation through either menu', async () => {
    const f = fixture()
    f.api.convertChatResultCanvasNode.mockRejectedValueOnce(new Error('private/path?key=secret'))
    f.provider()
    f.menu()
    await settle()
    required(f.items()[0]).onSelect()
    await settle()
    const original = required(f.api.convertChatResultCanvasNode.mock.calls[0]?.[0])
    expect(text(f.feedback())).toMatch(/转换未确认.*查询并重试/u)
    expect(text(f.feedback())).not.toMatch(/private|secret|key|path/u)
    expect(f.items()[0]?.label).toBe('查询并重试')
    const retry = required(elements<ButtonProps>(f.rightClick(), 'button')[0])
    expect(text(retry.props.children)).toBe('查询并重试')
    retry.props.onClick()
    await settle()
    expect(f.api.convertChatResultCanvasNode.mock.calls[1]?.[0]).toEqual(original)
    expect(f.flushWorkflow).toHaveBeenCalledTimes(1)
    expect(text(f.feedback())).toContain('已转为生成节点')
  })
  it('invalidates a saved source synchronously on node/revision changes and rejects an old callback after context switch', async () => {
    const f = fixture()
    f.provider()
    f.menu()
    await settle()
    const oldAction = required(f.items()[0])
    f.change({ ...f.read(), revision: 7 })
    f.provider()
    expect(f.menu()).toBeNull()
    f.change({ ...f.read(), id: 'other-workflow', projectId: 'other-canvas' })
    f.provider()
    f.menu()
    await settle()
    f.menu()
    oldAction.onSelect()
    await settle()
    expect(f.api.convertChatResultCanvasNode).not.toHaveBeenCalled()
    expect(f.flushWorkflow).not.toHaveBeenCalled()
  })
  it('keeps the real right-click Enter action and Escape focus-return contract', async () => {
    const f = fixture()
    f.provider()
    f.menu()
    await settle()
    const tree = f.rightClick()
    const button = required(elements<ButtonProps>(tree, 'button')[0])
    const fake = { focus: vi.fn() } as unknown as HTMLButtonElement
    button.props.ref?.(fake)
    Object.assign(document, { activeElement: fake })
    const preventDefault = vi.fn(),
      stopPropagation = vi.fn()
    tree.props.onKeyDown({
      key: 'Enter',
      nativeEvent: { isComposing: false },
      preventDefault,
      stopPropagation,
    } as never)
    await settle()
    expect(f.api.convertChatResultCanvasNode).toHaveBeenCalledTimes(1)
    expect(f.onCommand).not.toHaveBeenCalled()
    expect(f.onClose).toHaveBeenCalledWith({ restoreFocus: false })
    tree.props.onKeyDown({
      key: 'Escape',
      nativeEvent: { isComposing: false },
      preventDefault,
      stopPropagation,
    } as never)
    expect(f.onClose).toHaveBeenLastCalledWith({ restoreFocus: true })
    expect(preventDefault).toHaveBeenCalledTimes(2)
  })
  it('never offers conversion on pane, edge, group-wide selection, or ordinary generation nodes', async () => {
    const f = fixture()
    f.provider()
    f.menu()
    await settle()
    for (const target of [
      { kind: 'pane' },
      { kind: 'edge', id: 'edge-A' },
      { kind: 'node', id: f.node.id, nodeType: 'image_generation' },
    ] as const) {
      expect(text(f.rightClick(target))).not.toContain('转为生成节点')
    }
    hooks.contexts.clear()
    expect(f.menu()).toBeNull()
    expect(text(f.rightClick())).not.toContain('转为生成节点')
    expect(f.api.convertChatResultCanvasNode).not.toHaveBeenCalled()
  })
  it('uses the current bilingual provider copy without diagnostic codes', async () => {
    const f = fixture('imported_result', 'en')
    f.provider()
    f.menu()
    await settle()
    expect(f.items()[0]?.label).toBe('Convert to generation node')
    expect(text(f.rightClick())).toContain('Convert to generation node')
    required(f.items()[0]).onSelect()
    await settle()
    expect(text(f.feedback())).toBe('Converted to a generation node')
  })
  it.each(['zh', 'en'] as const)(
    'explains a terminal deleted Canvas in %s without offering a nonexistent recovery or rebuilding it',
    async (language) => {
      const f = fixture('image_result', language),
        before = structuredClone(f.read())
      f.api.convertChatResultCanvasNode.mockRejectedValue(
        new ChatResultCanvasTransferError('transfer_target_missing', false),
      )
      f.provider()
      f.menu()
      await settle()
      required(f.items()[0]).onSelect()
      await settle()
      const feedback = f.feedback()
      expect(text(feedback)).toBe(language === 'zh' ? '节点所属画板已不可用。' : 'The node’s Canvas is unavailable.')
      expect(elements(feedback, 'button')).toHaveLength(0)
      expect(f.context()?.legacyConversion.snapshot().pending).toBeUndefined()
      expect(f.api.convertChatResultCanvasNode).toHaveBeenCalledTimes(1)
      expect(f.read()).toEqual(before)
      expect(f.adoptWorkflow).not.toHaveBeenCalled()
      expect(f.api.getWorkflowForCanvasItem).not.toHaveBeenCalled()
    },
  )
})

describe('legacy provider integration preserves imported preview and cache behavior (Node-only)', () => {
  it('does not requery equivalent reference objects but preserves explicit original-preview retry', async () => {
    const f = fixture('imported_result'),
      reference = f.imported.data.reference
    f.provider()
    const preview = () => render('preview-client', () => useImportedResultPreview({ ...reference }))
    preview()
    await settle()
    expect(preview().preview?.reference).toEqual(reference)
    for (let index = 0; index < 8; ++index) preview()
    expect(f.api.previewImportedCanvasResult).toHaveBeenCalledTimes(1)
    expect(f.api.previewImportedCanvasResult).toHaveBeenCalledWith(f.read().id, reference)
    preview().retry()
    preview()
    await settle()
    expect(preview().preview?.reference).toEqual(reference)
    expect(f.api.previewImportedCanvasResult).toHaveBeenCalledTimes(2)
    expect(f.api.convertChatResultCanvasNode).not.toHaveBeenCalled()
    expect(f.api.selectImportedCanvasResult).not.toHaveBeenCalled()
  })
  it('rejects a late preview from the previous owning Canvas, even when output identities are unchanged', async () => {
    const f = fixture('imported_result'),
      reference = f.imported.data.reference,
      oldWorkflowId = f.read().id
    const oldPreview = deferred<Awaited<ReturnType<typeof f.api.previewImportedCanvasResult>>>()
    f.api.previewImportedCanvasResult.mockReturnValueOnce(oldPreview.promise)
    f.provider()
    const preview = () => render('preview-client', () => useImportedResultPreview({ ...reference }))
    preview()
    f.change({ ...f.read(), id: 'new-owning-workflow', projectId: 'new-owning-canvas' })
    f.api.previewImportedCanvasResult.mockResolvedValueOnce({
      reference,
      name: 'New Canvas original',
      mediaKind: 'audio',
      availability: 'available',
      sourceLabel: 'Imported',
      mediaUrl: `hoodmagic-workbench://content/${'b'.repeat(64)}.mp3`,
    })
    f.provider()
    preview()
    await settle()
    expect(preview().preview?.name).toBe('New Canvas original')
    oldPreview.resolve({
      reference,
      name: 'Stale other Canvas original',
      mediaKind: 'audio',
      availability: 'available',
      sourceLabel: 'Imported',
      mediaUrl: `hoodmagic-workbench://content/${'a'.repeat(64)}.mp3`,
    })
    await settle()
    expect(preview().preview?.name).toBe('New Canvas original')
    expect(f.api.previewImportedCanvasResult.mock.calls.map(([workflowId]) => workflowId)).toEqual([
      oldWorkflowId,
      'new-owning-workflow',
    ])
    expect(f.adoptWorkflow).not.toHaveBeenCalled()
    expect(f.api.getWorkflowForCanvasItem).not.toHaveBeenCalled()
  })
  it('keeps manual summary reload as an effect signal and clears the original-preview cache', async () => {
    const f = fixture('imported_result')
    f.provider()
    await settle()
    const context = required(f.context())
    await context.preview(f.imported.data.reference)
    await context.preview({ ...f.imported.data.reference })
    expect(f.api.listImportedCanvasResults).toHaveBeenCalledTimes(1)
    expect(f.api.previewImportedCanvasResult).toHaveBeenCalledTimes(1)
    context.reload()
    f.provider()
    await settle()
    await required(f.context()).preview(f.imported.data.reference)
    expect(f.api.listImportedCanvasResults).toHaveBeenCalledTimes(2)
    expect(f.api.previewImportedCanvasResult).toHaveBeenCalledTimes(2)
    expect(f.api.convertChatResultCanvasNode).not.toHaveBeenCalled()
    expect(f.api.selectImportedCanvasResult).not.toHaveBeenCalled()
  })
  it('retains the 200-entry preview cache bound and evicts only the oldest entry', async () => {
    const f = fixture('imported_result')
    f.provider()
    const context = required(f.context())
    for (let index = 0; index <= 200; ++index)
      await context.preview({ snapshotId: `snapshot-${index}`, outputId: `output-${index}` })
    expect(f.api.previewImportedCanvasResult).toHaveBeenCalledTimes(201)
    await context.preview({ snapshotId: 'snapshot-1', outputId: 'output-1' })
    expect(f.api.previewImportedCanvasResult).toHaveBeenCalledTimes(201)
    await context.preview({ snapshotId: 'snapshot-0', outputId: 'output-0' })
    expect(f.api.previewImportedCanvasResult).toHaveBeenCalledTimes(202)
    expect(f.api.previewImportedCanvasResult).toHaveBeenLastCalledWith(f.read().id, {
      snapshotId: 'snapshot-0',
      outputId: 'output-0',
    })
    expect(f.api.exportImportedCanvasResult).not.toHaveBeenCalled()
    expect(f.api.getWorkflowForCanvasItem).not.toHaveBeenCalled()
  })
})
