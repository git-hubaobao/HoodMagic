import {
  createCanvasPrimaryWorkflow,
  type VideoAnnotationMaterialProjection,
  type WorkflowDocument,
  type WorkflowEdge,
  type WorkflowNode,
} from '@hoodmagic/video-core'
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportedResultPreview, ImportedResultSummary } from '../../../../../shared/workbench/importedResults'
import { ComposerMaterialItem, ComposerMaterialStack, MaterialPreview } from '../../../components/generation/ComposerMaterialStack'
import { ActionMenu } from '../../../components/ActionMenu'
import { VideoAnnotationMaterialItem } from '../../../components/generation/VideoAnnotationMaterials'
import type { WorkflowNodeActions } from '../../../components/workflow/workflowNodeActions'
import { ImportedCanvasResultsProvider } from '../../projects/ImportedCanvasResultsContext'
import { CanvasComposerReferences } from './CanvasComposerReferences'
import { CanvasReferenceRemovalContext } from './CanvasReferenceRemovalContext'

type Slot = { value?: unknown; deps?: readonly unknown[] | undefined; cleanup?: (() => void) | undefined }
const hooks = vi.hoisted(() => ({
  name: '',
  cursor: 0,
  slots: new Map<string, Slot[]>(),
  effects: [] as Array<() => void>,
  contexts: new Map<unknown, unknown>(),
  actions: {} as WorkflowNodeActions,
}))

// Schedule the real provider, composer, preview JSX and removal closures in Node.
// This follows the existing imported-provider fixture without launching Electron.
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
    !previous || !next || previous.length !== next.length || previous.some((v, i) => !Object.is(v, next[i]))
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
  }
})
vi.mock('../../../components/workflow/workflowNodeActions', () => ({
  useWorkflowNodeActions: () => hooks.actions,
}))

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
function materialItemTree(tree: ReactNode): ReactNode {
  const item = elements<Parameters<typeof ComposerMaterialItem>[0]>(tree, ComposerMaterialItem)[0]
  return item ? ComposerMaterialItem(item.props) : tree
}
const settle = async () => {
  for (let i = 0; i < 15; i++) await Promise.resolve()
}
const deferred = <T,>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((yes) => {
    resolve = yes
  })
  return { promise, resolve }
}
const fixed = { snapshotId: 'H1', outputId: 'output-2' }
const mediaUrl = `hoodmagic-image://workbench/${'a'.repeat(64)}.png`
const preview = (reference = fixed): ImportedResultPreview => ({
  reference,
  name: 'image H1 output 2',
  mediaKind: 'image',
  availability: 'available',
  sourceLabel: 'Functional UI audit history',
  mimeType: 'image/png',
  sizeBytes: 103,
  mediaUrl,
})
function fixture() {
  const source: Extract<WorkflowNode, { type: 'image_generation' }> = {
    id: 'source',
    type: 'image_generation',
    position: { x: 0, y: 0 },
    data: {
      label: 'Image',
      prompt: '',
      providerProfileId: '',
      modelConfigId: '',
      size: '1024x1024',
      quality: 'high',
      outputFormat: 'png',
      count: 1,
    },
    importedSelection: { snapshotId: 'H3', outputId: 'newer', mode: 'fallback' },
  }
  const target: Extract<WorkflowNode, { type: 'video_generation' }> = {
    id: 'target',
    type: 'video_generation',
    position: { x: 100, y: 0 },
    data: {
      label: 'Video',
      prompt: '',
      resolution: '720p',
      ratio: '16:9',
      duration: 5,
      generationMode: 'reference',
      generateAudio: false,
      enableWebSearch: false,
      watermark: false,
      returnLastFrame: false,
    },
  }
  const edge: WorkflowEdge = {
    id: 'fixed-edge',
    sourceNodeId: source.id,
    sourceHandle: 'image',
    targetNodeId: target.id,
    targetHandle: 'referenceImages',
    order: 0,
    binding: { mode: 'imported', sourceNodeId: source.id, ...fixed },
  }
  let workflow: WorkflowDocument = {
    ...createCanvasPrimaryWorkflow('canvas-A'),
    nodes: [source, target],
    edges: [edge],
  }
  const summary = (): ImportedResultSummary => ({
    id: fixed.snapshotId,
    workflowId: workflow.id,
    workspaceItemId: workflow.projectId,
    sourceNodeId: source.id,
    mediaKind: 'image',
    name: 'H1',
    sourceSummary: { label: 'Imported' },
    createdAt: '2026-10-01T00:00:00.000Z',
    outputs: [
      { id: 'output-1', index: 0, role: 'primary', name: 'H1 output 1', mediaKind: 'image' },
      { id: fixed.outputId, index: 1, role: 'alternate', name: 'image H1 output 2', mediaKind: 'image' },
    ],
  })
  const api = {
    listImportedCanvasResults: vi.fn(async (): Promise<readonly ImportedResultSummary[]> => [summary()]),
    previewImportedCanvasResult: vi.fn(async (_id: string, ref: typeof fixed) => preview(ref)),
    exportImportedCanvasResult: vi.fn(async () => ({ cancelled: false })),
    selectImportedCanvasResult: vi.fn(async () => workflow),
    getWorkflowForCanvasItem: vi.fn(async () => workflow),
    getChatResultCanvasLegacySource: vi.fn(async () => undefined),
    convertChatResultCanvasNode: vi.fn(),
    getChatResultCanvasTransferReceipt: vi.fn(async () => undefined),
    onChatResultCanvasTransferred: vi.fn(() => () => {}),
  }
  const adoptWorkflow = vi.fn()
  const remove = vi.fn((id: string) => {
    workflow = { ...workflow, edges: workflow.edges.filter((e) => e.id !== id) }
  })
  hooks.contexts.set(CanvasReferenceRemovalContext, remove)
  const draw = () => {
    const provider = render('provider', () =>
      ImportedCanvasResultsProvider({
        api,
        workflow,
        language: 'zh',
        readWorkflow: () => workflow,
        flushWorkflow: async () => workflow,
        adoptWorkflow,
        children: null,
      }),
    )
    const context = provider.type as { _context?: unknown }
    hooks.contexts.set(context._context ?? provider.type, provider.props.value)
    hooks.actions = {
      language: 'zh',
      workflow,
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
    const tree = render('composer', () => CanvasComposerReferences({ node: target, assets: [] }))
    const stack = elements<Parameters<typeof ComposerMaterialStack>[0]>(tree, ComposerMaterialStack)[0]
    const items = stack?.props.items ?? []
    const material = items[0]
    const image = material ? render('material-preview', () => MaterialPreview({ item: material })) : null
    return {
      tree,
      stack,
      items,
      images: elements<{ src: string }>(image, 'img'),
      unavailable: elements<{ className?: string }>(image, 'span'),
    }
  }
  const ready = async () => {
    draw()
    await settle()
    draw()
    await settle()
    return draw()
  }
  return {
    api,
    source,
    target,
    edge,
    summary,
    remove,
    adoptWorkflow,
    draw,
    ready,
    read: () => workflow,
    change: (next: WorkflowDocument) => {
      workflow = next
    },
  }
}

beforeEach(() => {
  hooks.slots.clear()
  hooks.contexts.clear()
  hooks.effects.length = 0
})
afterEach(() => {
  for (const slots of hooks.slots.values()) for (const slot of slots) slot.cleanup?.()
  vi.unstubAllGlobals()
})

describe('fixed imported composer references (Node-only production components)', () => {
  it('offers upload, library and Canvas video input for an unconfigured audio draft', async () => {
    const f = fixture(); await f.ready()
    const sound: WorkflowNode = { id: 'sound-unselected', type: 'audio_generation', position: { x: 0, y: 0 }, data: { label: 'Sound', prompt: '', providerId: '', model: '', audioIntent: 'video_to_sound' } }
    hooks.actions = { ...hooks.actions, workflow: { ...f.read(), nodes: [sound], edges: [] }, onOpenContextPicker: vi.fn(), onBindAudioVideoReference: vi.fn(async () => true) }
    const tree = render('unselected-audio', () => CanvasComposerReferences({ node: sound, assets: [], referenceCapability: { supported: true, mediaType: 'Video' } }))
    const menu = elements<Parameters<typeof ActionMenu>[0]>(tree, ActionMenu)[0]
    expect(menu?.props.label).toBe('添加视频')
    expect(menu?.props.disabled).toBe(false)
    expect(menu?.props.items.map((item) => item.label)).toEqual(['本地文件', '素材库', '画板'])
    expect(hooks.actions.onBindAudioVideoReference).not.toHaveBeenCalled()
    expect(hooks.actions.workflow.nodes[0]?.type).toBe('audio_generation')
  })
  it('merges annotations with auxiliary pins in one slot and dispatches each item by its exact identity', async () => {
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn(() => 0),
    )
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    const f = fixture()
    f.target.data = {
      ...f.target.data,
      generationMode: 'edit',
      primarySource: { kind: 'asset', assetId: 'primary-video' },
      sourceAsset: {
        assetId: 'primary-video',
        assetUrl: 'asset://primary-video',
        name: 'Primary video',
        namespace: 'hoodmagic',
        status: 'Active',
      },
    }
    await f.ready()
    const annotationMaterials: VideoAnnotationMaterialProjection[] = [4, 2].map((timestamp) => ({
      entryId: timestamp === 2 ? f.edge.id : 'later-frame',
      frameId: `frame-${timestamp}`,
      timestamp,
      imageAssetId: `image-${timestamp}`,
      previewUrl: mediaUrl,
      description: '',
    }))
    const onOpenAnnotation = vi.fn()
    const onAnnotationActions = vi.fn()
    const props = { node: f.target, assets: [], annotationMaterials, onOpenAnnotation, onAnnotationActions }
    const tree = render('composer', () => CanvasComposerReferences(props))
    const stacks = elements<Parameters<typeof ComposerMaterialStack>[0]>(tree, ComposerMaterialStack)
    expect(stacks).toHaveLength(2)
    const merged = stacks[1]
    expect(merged?.props.items.map((item) => item.id)).toEqual([
      `annotation:${f.edge.id}`,
      'annotation:later-frame',
      f.edge.id,
    ])
    const first = merged?.props.items[0]
    expect(first).toBeDefined()
    const annotationTree = first && merged?.props.renderItem?.(first)
    const annotationItem = elements<Parameters<typeof VideoAnnotationMaterialItem>[0]>(
      annotationTree,
      VideoAnnotationMaterialItem,
    )[0]
    expect(annotationItem?.props.material).toEqual(annotationMaterials[1])
    const anchor = {} as HTMLButtonElement
    annotationItem?.props.onOpen('frame-2')
    annotationItem?.props.onActions?.(f.edge.id, anchor)
    expect(onOpenAnnotation).toHaveBeenCalledExactlyOnceWith('frame-2')
    expect(onAnnotationActions).toHaveBeenCalledExactlyOnceWith(f.edge.id, anchor)
    expect(f.remove).not.toHaveBeenCalled()
    expect(
      elements<{ className?: string }>(annotationTree, 'button').some(
        (button) => button.props.className === 'canvas-composer-reference-remove',
      ),
    ).toBe(false)
    const ordinary = merged?.props.items.find((item) => item.id === f.edge.id)
    const ordinaryTree = ordinary && merged?.props.renderItem?.(ordinary)
    const remove = elements<{ className?: string; onClick(event: { stopPropagation(): void }): void }>(
      materialItemTree(ordinaryTree),
      'button',
    ).find((button) => button.props.className?.split(' ').includes('canvas-composer-reference-remove'))
    expect(remove).toBeDefined()
    remove?.props.onClick({ stopPropagation: vi.fn() })
    expect(f.remove).toHaveBeenCalledExactlyOnceWith(f.edge.id)
    expect(f.read().edges).toEqual([])
    expect(onOpenAnnotation).toHaveBeenCalledTimes(1)
    expect(annotationMaterials.map((material) => material.entryId)).toEqual(['later-frame', f.edge.id])
    f.draw()
    const remainingTree = render('composer', () => CanvasComposerReferences(props))
    const remaining = elements<Parameters<typeof ComposerMaterialStack>[0]>(remainingTree, ComposerMaterialStack)
    expect(remaining[1]?.props.items.map((item) => item.id)).toEqual([
      `annotation:${f.edge.id}`,
      'annotation:later-frame',
    ])
  })

  it('renders H1 output 2 from its scoped Main DTO while the source selects H3, and keeps that pin after selection changes', async () => {
    const f = fixture(),
      before = structuredClone(f.read())
    let result = await f.ready()
    expect(result.items).toMatchObject([
      { id: 'fixed-edge', mode: 'imported', label: 'image H1 output 2', previewUrl: mediaUrl },
    ])
    expect(result.items[0]?.unavailable).toBeUndefined()
    expect(result.images.map((e) => e.props.src)).toEqual([mediaUrl])
    expect(result.unavailable).toHaveLength(0)
    expect(f.api.previewImportedCanvasResult).toHaveBeenCalledExactlyOnceWith(f.read().id, fixed)
    expect(f.read()).toEqual(before)
    f.change({
      ...f.read(),
      revision: f.read().revision + 1,
      nodes: [{ ...f.source, importedSelection: { snapshotId: 'H4', outputId: 'later', mode: 'pinned' } }, f.target],
    })
    result = await f.ready()
    expect(result.images.map((e) => e.props.src)).toEqual([mediaUrl])
    expect(f.read().edges).toEqual(before.edges)
    expect(f.api.previewImportedCanvasResult).toHaveBeenCalledTimes(1)
    expect(f.api.selectImportedCanvasResult).not.toHaveBeenCalled()
    expect(f.adoptWorkflow).not.toHaveBeenCalled()
  })

  it('keeps duplicate pins as distinct ordered edges and removes only the clicked item', async () => {
    const f = fixture()
    f.change({ ...f.read(), edges: [{ ...f.edge, id: 'second-edge', order: 1 }, f.edge] })
    const result = await f.ready()
    expect(result.items.map((item) => item.id)).toEqual(['fixed-edge', 'second-edge'])
    expect(result.items.every((item) => item.previewUrl === mediaUrl && !item.unavailable)).toBe(true)
    const item = result.items[1]
    if (!item || !result.stack?.props.renderItem) throw Error('Missing connected material')
    const buttons = elements<{ className?: string; onClick(event: { stopPropagation(): void }): void }>(
      materialItemTree(result.stack.props.renderItem(item)),
      'button',
    )
    buttons
      .find((button) => button.props.className?.split(' ').includes('canvas-composer-reference-remove'))
      ?.props.onClick({ stopPropagation: vi.fn() })
    expect(f.remove).toHaveBeenCalledExactlyOnceWith('second-edge')
    expect(f.read().edges).toEqual([f.edge])
  })

  it.each(['workflow', 'workspace', 'owner', 'media', 'output'] as const)(
    'rejects a %s mismatch in the imported directory before requesting media',
    async (field) => {
      const f = fixture(),
        summary = f.summary()
      const invalid: ImportedResultSummary = {
        ...summary,
        ...(field === 'workflow' ? { workflowId: 'foreign-workflow' } : {}),
        ...(field === 'workspace' ? { workspaceItemId: 'foreign-canvas' } : {}),
        ...(field === 'owner' ? { sourceNodeId: 'foreign-source' } : {}),
        ...(field === 'media'
          ? {
              mediaKind: 'video',
              outputs: summary.outputs.map((output) => ({ ...output, mediaKind: 'video' as const })),
            }
          : {}),
        ...(field === 'output' ? { outputs: [] } : {}),
      }
      f.api.listImportedCanvasResults.mockResolvedValue([invalid])
      const result = await f.ready()
      expect(result.items[0]?.unavailable).toBeTruthy()
      expect(result.images).toHaveLength(0)
      expect(f.api.previewImportedCanvasResult).not.toHaveBeenCalled()
    },
  )

  it('rejects a conflicting imported result card rather than following its own reference', async () => {
    const f = fixture()
    f.change({
      ...f.read(),
      nodes: [
        {
          id: f.source.id,
          type: 'imported_result',
          position: f.source.position,
          data: { name: 'Different fixed card', mediaKind: 'image', reference: { ...fixed, outputId: 'output-1' } },
        },
        f.target,
      ],
    })
    const result = await f.ready()
    expect(result.items[0]?.unavailable).toBeTruthy()
    expect(result.images).toHaveLength(0)
    expect(f.api.previewImportedCanvasResult).not.toHaveBeenCalled()
  })

  it('previews an exact imported result card through the same Main cache even when its originating node differs', async () => {
    const f = fixture()
    const { binding: _binding, ...edge } = f.edge
    f.change({
      ...f.read(),
      nodes: [
        {
          id: f.source.id,
          type: 'imported_result',
          position: f.source.position,
          data: { name: 'Fixed card', mediaKind: 'image', reference: fixed },
        },
        f.target,
      ],
      edges: [edge],
    })
    f.api.listImportedCanvasResults.mockResolvedValue([{ ...f.summary(), sourceNodeId: 'original-generation' }])
    const result = await f.ready()
    expect(result.images.map((e) => e.props.src)).toEqual([mediaUrl])
    expect(result.items[0]?.unavailable).toBeUndefined()
    expect(f.api.previewImportedCanvasResult).toHaveBeenCalledExactlyOnceWith(f.read().id, fixed)
  })

  it('rejects an edge whose binding owner differs from its source endpoint', async () => {
    const f = fixture()
    f.change({
      ...f.read(),
      edges: [{ ...f.edge, binding: { mode: 'imported', sourceNodeId: 'foreign-source', ...fixed } }],
    })
    const result = await f.ready()
    expect(result.items[0]?.unavailable).toBe('来源绑定无效或存在冲突')
    expect(result.images).toHaveLength(0)
    expect(f.api.previewImportedCanvasResult).not.toHaveBeenCalled()
  })

  it('reports a rejected scoped preview as a preview failure without changing or following the pin', async () => {
    const f = fixture()
    f.api.previewImportedCanvasResult.mockRejectedValue(new Error('Scoped original preview failed'))
    const result = await f.ready()
    expect(result.items[0]?.unavailable).toBe('导入预览读取失败')
    expect(result.images).toHaveLength(0)
    expect(f.api.previewImportedCanvasResult).toHaveBeenCalledExactlyOnceWith(f.read().id, fixed)
    expect(f.read().edges).toEqual([f.edge])
  })

  it.each(['missing', 'reference', 'media', 'unsafe'] as const)(
    'keeps a %s Main preview explicitly unavailable without fallback',
    async (field) => {
      const f = fixture()
      f.api.previewImportedCanvasResult.mockResolvedValue({
        ...preview(),
        ...(field === 'missing' ? { availability: 'missing' } : {}),
        ...(field === 'reference' ? { reference: { ...fixed, outputId: 'output-1' } } : {}),
        ...(field === 'media' ? { mediaKind: 'video' } : {}),
        ...(field === 'unsafe' ? { mediaUrl: 'file:///private/image.png' } : {}),
      })
      const result = await f.ready()
      expect(f.api.previewImportedCanvasResult).toHaveBeenCalledExactlyOnceWith(f.read().id, fixed)
      expect(result.images).toHaveLength(0)
      expect(result.items[0]?.unavailable).toBeTruthy()
      expect(f.read().edges).toEqual([f.edge])
    },
  )

  it('discards the previous Canvas response for identical snapshot/output IDs, including the render before new effects finish', async () => {
    const f = fixture(),
      old = deferred<ImportedResultPreview>()
    const firstWorkflow = f.read().id
    f.api.previewImportedCanvasResult.mockReturnValueOnce(old.promise)
    await f.ready()
    f.change({ ...f.read(), id: 'workflow-B', projectId: 'canvas-B' })
    f.api.previewImportedCanvasResult.mockResolvedValueOnce({
      ...preview(),
      mediaUrl: mediaUrl.replace(/a{64}/, 'b'.repeat(64)),
    })
    expect(f.draw().images).toHaveLength(0)
    const next = await f.ready()
    expect(next.images[0]?.props.src).toContain('b'.repeat(64))
    old.resolve(preview())
    await settle()
    expect(f.draw().images[0]?.props.src).toContain('b'.repeat(64))
    expect(f.api.previewImportedCanvasResult.mock.calls.map(([id]) => id)).toEqual([firstWorkflow, 'workflow-B'])
  })

  it('discards a late removed-edge preview after rebinding the same edge ID to another fixed output', async () => {
    const f = fixture(),
      old = deferred<ImportedResultPreview>()
    f.api.previewImportedCanvasResult.mockReturnValueOnce(old.promise)
    await f.ready()
    f.change({
      ...f.read(),
      edges: [{ ...f.edge, binding: { mode: 'imported', sourceNodeId: f.source.id, ...fixed, outputId: 'output-1' } }],
    })
    const nextUrl = mediaUrl.replace(/a{64}/, 'c'.repeat(64))
    f.api.previewImportedCanvasResult.mockResolvedValueOnce({
      ...preview({ ...fixed, outputId: 'output-1' }),
      mediaUrl: nextUrl,
    })
    expect(f.draw().images).toHaveLength(0)
    expect((await f.ready()).images[0]?.props.src).toBe(nextUrl)
    old.resolve(preview())
    await settle()
    expect(f.draw().images[0]?.props.src).toBe(nextUrl)
    expect(f.read().edges[0]?.binding).toMatchObject({ ...fixed, outputId: 'output-1' })
  })
})
