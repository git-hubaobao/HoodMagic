import { readFileSync } from 'node:fs'
import { type AssetItem, createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { CanvasAssetDrawer, type CanvasAssetDrawerProps } from '../features/canvas/components/CanvasAssetDrawer'
import * as canvasCommandModel from './canvasCommandModel'
import {
  clampMenuPosition,
  commandForCanvasKeydown,
  dispatchCanvasStageCommand,
  nextMenuIndex,
  nodePositionForAnchor,
  portCreateOptionsFor,
  portCreateDisabledReasonsFor,
  reconcileCanvasSelection,
  resolveFocusedCanvasTarget,
  shouldHandleCanvasShortcut,
} from './canvasCommandModel'

const key = (
  value: string,
  modifiers: Partial<{
    shiftKey: boolean
    ctrlKey: boolean
    metaKey: boolean
  }> = {},
) => ({
  key: value,
  shiftKey: false,
  ctrlKey: false,
  metaKey: false,
  ...modifiers,
})

const canvasSurfaceViewSource = readFileSync(
  new URL('../features/canvas/components/CanvasSurfaceView.tsx', import.meta.url),
  'utf8',
)
const canvasSurfaceWorkflowHelpersSource = readFileSync(
  new URL('../features/canvas/canvasSurfaceWorkflowHelpers.ts', import.meta.url),
  'utf8',
)
const canvasSurfaceAssetInsertionSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasSurfaceAssetInsertionActions.ts', import.meta.url),
  'utf8',
)
const canvasSurfaceRuntimeModelSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasSurfaceRuntimeModel.ts', import.meta.url),
  'utf8',
)
const canvasViewportStateSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasViewportState.ts', import.meta.url),
  'utf8',
)
const canvasToolbarSource = readFileSync(
  new URL('../features/canvas/components/CanvasToolbar.tsx', import.meta.url),
  'utf8',
)
const canvasContextMenuItemsSource = readFileSync(
  new URL('../components/workflow/canvasContextMenuItems.ts', import.meta.url),
  'utf8',
)
const canvasAssetDropActionsSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasAssetDropActions.ts', import.meta.url),
  'utf8',
)
const canvasCommandDispatcherSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasCommandDispatcher.ts', import.meta.url),
  'utf8',
)
const canvasMenuActionsSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasMenuActions.ts', import.meta.url),
  'utf8',
)
const canvasStageKeyboardActionsSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasStageKeyboardActions.ts', import.meta.url),
  'utf8',
)
const canvasResultActionsSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasResultActions.ts', import.meta.url),
  'utf8',
)
const promptMentionActionsSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasPromptMentionActions.ts', import.meta.url),
  'utf8',
)

const sourceSection = (start: string, end: string, source: string): string => {
  const startIndex = source.indexOf(start)
  const endIndex = source.indexOf(end, startIndex + start.length)
  expect(startIndex, `Missing source section start: ${start}`).toBeGreaterThanOrEqual(0)
  expect(endIndex, `Missing source section end: ${end}`).toBeGreaterThan(startIndex)
  return source.slice(startIndex, endIndex)
}

const workflowWithEdge = (): WorkflowDocument => {
  const workflow = createPrimaryWorkflow('canvas-commands', '2026-07-13T00:00:00.000Z')
  return {
    ...workflow,
    edges: [
      ...workflow.edges,
      {
        id: 'edge-present',
        sourceNodeId: 'prompt-1',
        sourceHandle: 'text',
        targetNodeId: 'video-1',
        targetHandle: 'prompt',
        order: 0,
      },
    ],
  }
}

const drawerProps = (overrides: Partial<CanvasAssetDrawerProps>): CanvasAssetDrawerProps => ({
  labels: {
    assets: 'Assets',
    activeAssets: 'Active assets',
    closeAssets: 'Close assets',
    searchAssetsLabel: 'Search assets',
    searchAssets: 'Search assets',
    refreshAssets: 'Refresh assets',
    assetFilterAll: 'All',
    dragAsset: 'Drag asset',
  },
  language: 'en',
  drawerRef: null,
  search: '',
  filter: 'All',
  counts: { All: 0, Image: 0, Video: 0, Audio: 0, Text: 0 },
  items: [],
  emptyLabel: 'No assets',
  refreshing: false,
  mutationsDisabled: false,
  nodeCapacityAvailable: true,
  resizeHandle: {
    label: 'Resize assets',
    side: 'end',
    value: 340,
    minimum: 220,
    maximum: 640,
    onBlur: vi.fn(),
    onKeyDown: vi.fn(),
    onPointerDown: vi.fn(),
  },
  onClose: vi.fn(),
  onSearchChange: vi.fn(),
  onRefresh: vi.fn(),
  onFilterChange: vi.fn(),
  onAddAsset: vi.fn(),
  onAddText: vi.fn(),
  ...overrides,
})

describe('canvas command model', () => {
  it('offers the image editor from a library image output', () => {
    const source = { id: 'library-image', type: 'image_asset' as const, position: { x: 0, y: 0 }, data: { assetId: 'original', assetUrl: 'hoodmagic-asset://local/original', name: 'Original', namespace: 'hoodmagic' as const, status: 'Active' as const } }
    expect(portCreateOptionsFor(source, 'source')).toEqual(['image', 'image_editor', 'video', 'text'])
    expect(portCreateDisabledReasonsFor(source, 'source', undefined, 'zh')).toEqual({ text: '请先配置支持图片输入的文本模型' })
    expect(portCreateDisabledReasonsFor(source, 'target', undefined, 'zh')).toEqual({})
  })
  it('offers only video editing from a video generator output', () => {
    const workflow = createPrimaryWorkflow('video-output-options', '2026-08-11T00:00:00.000Z')
    const video = workflow.nodes.find((node) => node.type === 'video_generation')

    expect(portCreateOptionsFor(video, 'source')).toEqual(['video', 'video_editor', 'video_extender'])
  })

  it('publishes the frozen Chat image anchor and inserts the exact artifact as an image result', () => {
    const api = canvasCommandModel as typeof canvasCommandModel & {
      CHAT_IMAGE_ARTIFACT_CANVAS_ANCHOR?: Readonly<{ x: number; y: number }>
      applyInsertImageArtifactCommand?: (...args: any[]) => WorkflowDocument
    }
    expect(api.CHAT_IMAGE_ARTIFACT_CANVAS_ANCHOR).toEqual({ x: 500, y: 400 })
    expect(Object.isFrozen(api.CHAT_IMAGE_ARTIFACT_CANVAS_ANCHOR)).toBe(true)
    expect(api.applyInsertImageArtifactCommand).toBeTypeOf('function')
    if (!api.CHAT_IMAGE_ARTIFACT_CANVAS_ANCHOR || !api.applyInsertImageArtifactCommand) return
    const artifact = {
      id: 'artifact-chat-1',
      taskId: 'task-chat-1',
      outputId: 'output-chat-1',
      outputIndex: 0,
      fileUrl: 'hoodmagic-image://artifact/artifact-chat-1',
      mimeType: 'image/png',
      sizeBytes: 3,
      source: 'provider_base64',
      contentHash: 'b'.repeat(64),
      contentIdentity: 'identity-chat-1',
      promotions: [],
      createdAt: '2026-07-17T00:00:00.000Z',
    } as const
    const workflow = createPrimaryWorkflow('chat-insert', artifact.createdAt)
    const result = api.applyInsertImageArtifactCommand(
      workflow,
      {
        type: 'insert_image_artifact',
        source: { kind: 'image_artifact', artifactId: artifact.id },
        position: api.CHAT_IMAGE_ARTIFACT_CANVAS_ANCHOR,
      },
      [artifact],
    )
    expect(result.nodes.at(-1)).toMatchObject({
      type: 'image_result',
      position: { x: 371, y: 231.5 },
      data: { source: { kind: 'image_artifact', artifactId: artifact.id } },
    })
    expect(workflow.nodes.some((node) => node.type === 'image_result')).toBe(false)
  })

  it('ignores editable, .nokey, and composing shortcut targets', () => {
    expect(shouldHandleCanvasShortcut({ tagName: 'TEXTAREA' }, false)).toBe(false)
    expect(shouldHandleCanvasShortcut({ tagName: 'DIV', contentEditable: true }, false)).toBe(false)
    expect(shouldHandleCanvasShortcut({ tagName: 'DIV', classNames: ['nokey'] }, false)).toBe(false)
    expect(shouldHandleCanvasShortcut({ tagName: 'DIV' }, true)).toBe(false)
  })

  it('maps one Delete keydown to one command and supports undo/redo/create', () => {
    expect(commandForCanvasKeydown(key('Delete'))).toBe('delete-selection')
    expect(commandForCanvasKeydown(key('Backspace'))).toBe('delete-selection')
    expect(commandForCanvasKeydown(key('z', { ctrlKey: true }))).toBe('undo')
    expect(commandForCanvasKeydown(key('Z', { ctrlKey: true, shiftKey: true }))).toBe('redo')
    expect(commandForCanvasKeydown(key('y', { ctrlKey: true }))).toBe('redo')
    expect(commandForCanvasKeydown(key('c', { ctrlKey: true }))).toBe('copy-selection')
    expect(commandForCanvasKeydown(key('V', { metaKey: true }))).toBe('paste-selection')
    expect(commandForCanvasKeydown(key('A', { shiftKey: true }))).toBe('open-create-menu')
    const execute = vi.fn()
    expect(dispatchCanvasStageCommand('copy-selection', execute)).toBe(true)
    expect(dispatchCanvasStageCommand('paste-selection', execute)).toBe(true)
    expect(execute.mock.calls).toEqual([[{ type: 'copy-selection' }], [{ type: 'paste-selection' }]])
  })

  it('centers node kinds on the saved flow anchor', () => {
    expect(nodePositionForAnchor('prompt', { x: 500, y: 400 })).toEqual({ x: 360, y: 295 })
    expect(nodePositionForAnchor('video', { x: 500, y: 400 })).toEqual({ x: 336, y: 240 })
    expect(nodePositionForAnchor('image', { x: 500, y: 400 })).toEqual({ x: 390, y: 297 })
  })

  it('clamps a menu to all four stage edges', () => {
    expect(clampMenuPosition({ x: 995, y: 695 }, { width: 1000, height: 700 }, { width: 220, height: 240 }, 8)).toEqual(
      { x: 772, y: 452 },
    )
    expect(clampMenuPosition({ x: -10, y: -20 }, { width: 1000, height: 700 }, { width: 220, height: 240 }, 8)).toEqual(
      { x: 8, y: 8 },
    )
  })

  it('skips disabled menu entries and resolves focused stable data ids', () => {
    expect(nextMenuIndex(0, 'ArrowDown', [true, false, true])).toBe(2)
    expect(
      resolveFocusedCanvasTarget({
        className: 'react-flow__node',
        dataId: 'video-2',
        nodeType: 'video_generation',
      }),
    ).toEqual({ kind: 'node', id: 'video-2', nodeType: 'video_generation' })
    expect(
      resolveFocusedCanvasTarget({
        className: 'react-flow__edge',
        dataId: 'edge-4',
      }),
    ).toEqual({ kind: 'edge', id: 'edge-4' })
  })

  it('uses stable pane focus and wraps across enabled entries', () => {
    expect(resolveFocusedCanvasTarget({ className: 'react-flow__pane' })).toEqual({ kind: 'pane' })
    expect(nextMenuIndex(2, 'ArrowDown', [true, false, true])).toBe(0)
    expect(nextMenuIndex(0, 'ArrowUp', [true, false, true])).toBe(2)
    expect(nextMenuIndex(2, 'Home', [false, true, true])).toBe(1)
    expect(nextMenuIndex(0, 'End', [true, true, false])).toBe(1)
  })

  it('removes stale node and edge ids after undo or deletion', () => {
    const result = reconcileCanvasSelection(workflowWithEdge(), {
      nodeId: 'deleted-node',
      edgeIds: new Set(['edge-present', 'edge-deleted']),
    })

    expect(result.nodeId).toBeUndefined()
    expect([...result.edgeIds]).toEqual(['edge-present'])
  })

  it('pre-disables canvas commands from the shared domain capacity decision', () => {
    type CapacityDisabled = (
      workflow: WorkflowDocument,
      command:
        | Readonly<{ type: 'create-text'; position: { x: number; y: number } }>
        | Readonly<{ type: 'create-audio'; position: { x: number; y: number } }>
        | Readonly<{ type: 'open-assets'; position: { x: number; y: number } }>
        | Readonly<{ type: 'duplicate-branch'; nodeId: string }>,
    ) => boolean
    const isDisabled = (
      canvasCommandModel as typeof canvasCommandModel & {
        isCanvasCommandCapacityDisabled?: CapacityDisabled
      }
    ).isCanvasCommandCapacityDisabled
    expect(isDisabled).toBeTypeOf('function')
    if (!isDisabled) {
      return
    }

    const base = workflowWithEdge()
    const prompt = base.nodes.find((node) => node.type === 'prompt')!
    const fullNodes: WorkflowDocument = {
      ...base,
      nodes: [
        ...base.nodes,
        ...Array.from({ length: 498 }, (_, index) => ({
          ...structuredClone(prompt),
          id: `command-capacity-node-${index}`,
        })),
      ],
    }
    const edge = base.edges[0]!
    const fullEdges: WorkflowDocument = {
      ...base,
      edges: Array.from({ length: 1_000 }, (_, index) => ({
        ...edge,
        id: `command-capacity-edge-${index}`,
        targetNodeId: 'video-1',
      })),
    }

    expect(isDisabled(fullNodes, { type: 'create-text', position: { x: 0, y: 0 } })).toBe(true)
    expect(isDisabled(fullNodes, { type: 'create-audio', position: { x: 0, y: 0 } })).toBe(true)
    expect(isDisabled(fullNodes, { type: 'open-assets', position: { x: 0, y: 0 } })).toBe(true)
    expect(isDisabled(fullEdges, { type: 'duplicate-branch', nodeId: 'video-1' })).toBe(true)
    expect(isDisabled(base, { type: 'duplicate-branch', nodeId: 'video-1' })).toBe(false)
  })

  it('routes context-menu creation entries through the command dispatcher with capacity preflight', () => {
    for (const commandType of ['create-text', 'create-image', 'create-video', 'create-audio'] as const) {
      expect(canvasContextMenuItemsSource).toContain(`type: '${commandType}'`)
    }
    expect(canvasToolbarSource).not.toContain('CanvasCreationIsland')

    expect(
      canvasCommandDispatcherSource.indexOf('isCanvasCommandCapacityDisabled(historyRef.current.present, command)'),
    ).toBeLessThan(canvasCommandDispatcherSource.indexOf('switch (command.type)'))

    const addAsset = sourceSection(
      'const addAsset = useCallback(',
      'const drop = useCanvasAssetDropActions({',
      canvasSurfaceAssetInsertionSource,
    )
    expect(addAsset).toContain("hasWorkflowCapacityFor(historyRef.current.present, { type: 'add-node' })")

    const handleDrop = sourceSection(
      'const handleDrop = useCallback(',
      'return { handleDragOver, handleDrop }',
      canvasAssetDropActionsSource,
    )
    expect(handleDrop).toContain("hasWorkflowCapacityFor(historyRef.current.present, { type: 'add-node' })")

    const createResult = sourceSection(
      'const createResult = useCallback(',
      'const createImageResult = useCallback(',
      canvasResultActionsSource,
    )
    const capacityIndex = createResult.indexOf(
      "hasWorkflowCapacityFor(historyRef.current.present, { type: 'add-node' })",
    )
    expect(capacityIndex).toBeGreaterThanOrEqual(0)
    expect(capacityIndex).toBeLessThan(createResult.indexOf('createVideoResultNode('))

    expect(canvasSurfaceViewSource).toContain(
      'isCommandDisabled: createCanvasMenuCommandDisabled(runtimeModel, disabledReasonFor)',
    )
    expect(canvasSurfaceWorkflowHelpersSource).toContain('Boolean(disabledReasonFor(command.nodeId))')
    expect(canvasSurfaceWorkflowHelpersSource).toContain(
      'isCanvasCommandCapacityDisabled(runtimeModel.workflow, command)',
    )
  })

  it.each([
    { name: 'normal insertion', options: {}, asset: {}, disabled: false },
    { name: 'node capacity exhausted', options: { nodeCapacityAvailable: false }, asset: {}, disabled: true },
    {
      name: 'source binding needs no new node',
      options: { nodeCapacityAvailable: false, bindingMediaType: 'Image' },
      asset: {},
      disabled: false,
    },
    {
      name: 'mutations disabled even during binding',
      options: { mutationsDisabled: true, bindingMediaType: 'Image' },
      asset: {},
      disabled: true,
    },
    {
      name: 'audio prompt rejects images',
      options: { bindingMode: 'audio_prompt_material' },
      asset: {},
      disabled: true,
    },
    {
      name: 'audio prompt accepts audio at full capacity',
      options: { bindingMode: 'audio_prompt_material', nodeCapacityAvailable: false },
      asset: { assetType: 'Audio' },
      disabled: false,
    },
    { name: 'missing original', options: {}, asset: { originalAvailability: 'missing' }, disabled: true },
    { name: 'processing asset', options: {}, asset: { status: 'Processing' }, disabled: true },
    {
      name: 'absent preview does not mean missing original',
      options: {},
      asset: { originalAvailability: 'available' },
      disabled: false,
    },
  ] satisfies readonly {
    name: string
    options: Partial<CanvasAssetDrawerProps>
    asset: Partial<AssetItem>
    disabled: boolean
  }[])('renders native disabled and drag admission for $name', ({ options, asset, disabled }) => {
    const candidate: AssetItem = {
      id: 'drawer-stable-id',
      name: 'Drawer admission fixture',
      assetUrl: 'asset://drawer-stable-id',
      assetType: 'Image',
      status: 'Active',
      ...asset,
    }
    const onAddAsset = vi.fn()
    const markup = renderToStaticMarkup(
      createElement(
        CanvasAssetDrawer,
        drawerProps({
          ...options,
          items: [{ kind: 'asset', asset: candidate }],
          onAddAsset,
        }),
      ),
    )
    const rows = (markup.match(/<button\b[^>]*>[\s\S]*?<\/button>/gu) ?? []).filter((button) =>
      button.includes(`data-selection-id="${candidate.id}"`),
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatch(/class="[^"]*\bcanvas-asset-item(?:\s|")/u)
    expect(rows[0]).toContain('aria-label="Drawer admission fixture"')
    expect(/\sdisabled=""/u.test(rows[0]!)).toBe(disabled)
    expect(rows[0]).toContain(`draggable="${!disabled}"`)
    expect(rows[0]).toContain('Drawer admission fixture')
    expect(onAddAsset).not.toHaveBeenCalled()
  })

  it('derives Workbench UI capacity from the current workflow decision', () => {
    expect(canvasSurfaceRuntimeModelSource).toContain(
      "nodeCapacityAvailable: hasWorkflowCapacityFor(workflow, { type: 'add-node' })",
    )
  })

  it('passes the current workflow into inline node actions without mounting the legacy Inspector', () => {
    expect(canvasSurfaceViewSource).toContain('workflow,')
    expect(canvasSurfaceViewSource).toContain('<CanvasWorkflowNodeActionsProvider')
    expect(canvasSurfaceViewSource).toContain(
      'workflow: { ...nodeActions, ...videoNodeCardActions, onTextDocumentAction,',
    )
    expect(canvasSurfaceViewSource).toContain('...nodeActions, ...videoNodeCardActions')
  })

  it('restores focus to a captured SVG edge instead of the stage fallback', () => {
    type FocusTarget = Readonly<{ focus: (options?: FocusOptions) => void }>
    type RestoreFocus = (target: FocusTarget | undefined, fallback: FocusTarget) => void
    const restoreFocus = (
      canvasCommandModel as typeof canvasCommandModel & {
        restoreCanvasMenuFocus?: RestoreFocus
      }
    ).restoreCanvasMenuFocus
    expect(restoreFocus).toBeTypeOf('function')
    if (!restoreFocus) {
      return
    }

    const svgEdge = { focus: vi.fn() }
    const stage = { focus: vi.fn() }
    restoreFocus(svgEdge, stage)

    expect(svgEdge.focus).toHaveBeenCalledWith({ preventScroll: true })
    expect(stage.focus).not.toHaveBeenCalled()
  })

  it('falls back to the canvas stage when the captured edge was replaced', () => {
    type FocusTarget = Readonly<{
      focus: (options?: FocusOptions) => void
      isConnected?: boolean
    }>
    type RestoreFocus = (target: FocusTarget | undefined, fallback: FocusTarget) => void
    const restoreFocus = (
      canvasCommandModel as typeof canvasCommandModel & {
        restoreCanvasMenuFocus?: RestoreFocus
      }
    ).restoreCanvasMenuFocus
    expect(restoreFocus).toBeTypeOf('function')
    if (!restoreFocus) {
      return
    }

    const replacedEdge = { focus: vi.fn(), isConnected: false }
    const stage = { focus: vi.fn(), isConnected: true }
    restoreFocus(replacedEdge, stage)

    expect(replacedEdge.focus).not.toHaveBeenCalled()
    expect(stage.focus).toHaveBeenCalledWith({ preventScroll: true })
  })

  it('restores the current same-id edge before falling back to the stage', () => {
    type FocusTarget = Readonly<{
      focus: (options?: FocusOptions) => void
      isConnected?: boolean
    }>
    type RestoreFocus = (target: FocusTarget | undefined, fallback: FocusTarget, replacement?: FocusTarget) => void
    const restoreFocus = (
      canvasCommandModel as typeof canvasCommandModel & {
        restoreCanvasMenuFocus?: RestoreFocus
      }
    ).restoreCanvasMenuFocus
    expect(restoreFocus).toBeTypeOf('function')
    if (!restoreFocus) {
      return
    }

    const replacedEdge = { focus: vi.fn(), isConnected: false }
    const currentSameIdEdge = { focus: vi.fn(), isConnected: true }
    const stage = { focus: vi.fn(), isConnected: true }
    restoreFocus(replacedEdge, stage, currentSameIdEdge)

    expect(replacedEdge.focus).not.toHaveBeenCalled()
    expect(currentSameIdEdge.focus).toHaveBeenCalledWith({ preventScroll: true })
    expect(stage.focus).not.toHaveBeenCalled()
  })

  it('reconciles focus again when React replaces a still-connected target after the first frame', () => {
    type FocusTarget = { focus: (options?: FocusOptions) => void; isConnected?: boolean }
    type CloseMenu = (
      options: Readonly<{ restoreFocus: boolean }>,
      close: () => void,
      target: FocusTarget | undefined,
      fallback: FocusTarget | undefined,
      schedule: (callback: () => void) => void,
      resolveReplacement?: () => FocusTarget | undefined,
    ) => void
    const closeMenu = (
      canvasCommandModel as typeof canvasCommandModel & {
        closeCanvasMenuAndRestoreFocus?: CloseMenu
      }
    ).closeCanvasMenuAndRestoreFocus
    expect(closeMenu).toBeTypeOf('function')
    if (!closeMenu) return

    const original = { focus: vi.fn(), isConnected: true }
    const replacement = { focus: vi.fn(), isConnected: true }
    const stage = { focus: vi.fn(), isConnected: true }
    const frames: Array<() => void> = []
    closeMenu(
      { restoreFocus: true },
      vi.fn(),
      original,
      stage,
      (callback) => frames.push(callback),
      () => replacement,
    )

    expect(frames).toHaveLength(1)
    frames.shift()?.()
    expect(original.focus).toHaveBeenCalledWith({ preventScroll: true })
    original.isConnected = false
    expect(frames).toHaveLength(1)
    frames.shift()?.()
    expect(replacement.focus).toHaveBeenCalledWith({ preventScroll: true })
    expect(stage.focus).not.toHaveBeenCalled()
  })

  it('cancels a stale second-frame focus restore after a newer menu opens', () => {
    type FocusTarget = { focus: (options?: FocusOptions) => void; isConnected?: boolean }
    type CloseMenu = (
      options: Readonly<{ restoreFocus: boolean }>,
      close: () => void,
      target: FocusTarget | undefined,
      fallback: FocusTarget | undefined,
      schedule: (callback: () => void) => void,
      resolveReplacement?: () => FocusTarget | undefined,
      shouldRestore?: () => boolean,
    ) => void
    const closeMenu = (
      canvasCommandModel as typeof canvasCommandModel & {
        closeCanvasMenuAndRestoreFocus?: CloseMenu
      }
    ).closeCanvasMenuAndRestoreFocus
    expect(closeMenu).toBeTypeOf('function')
    if (!closeMenu) return

    const original = { focus: vi.fn(), isConnected: true }
    const replacement = { focus: vi.fn(), isConnected: true }
    const stage = { focus: vi.fn(), isConnected: true }
    const frames: Array<() => void> = []
    let restoreIsCurrent = true
    closeMenu(
      { restoreFocus: true },
      vi.fn(),
      original,
      stage,
      (callback) => frames.push(callback),
      () => replacement,
      () => restoreIsCurrent,
    )

    frames.shift()?.()
    expect(original.focus).toHaveBeenCalledOnce()
    expect(frames).toHaveLength(1)

    restoreIsCurrent = false
    frames.shift()?.()
    expect(original.focus).toHaveBeenCalledOnce()
    expect(replacement.focus).not.toHaveBeenCalled()
    expect(stage.focus).not.toHaveBeenCalled()

    const closeBinding = sourceSection(
      'const closeCanvasMenu = useCallback(',
      'const selectOnlyCanvasTarget = useCallback(',
      canvasMenuActionsSource,
    )
    const openBinding = sourceSection(
      'const openCanvasMenu = useCallback(',
      'const showCanvasMenu = useCallback(',
      canvasMenuActionsSource,
    )
    expect(canvasMenuActionsSource).toContain('menuFocusGenerationRef')
    expect(closeBinding).toContain('menuFocusGenerationRef.current === focusGeneration')
    expect(openBinding).toContain('menuFocusGenerationRef.current += 1')
  })

  it('wires Escape close through scheduled production focus restoration', () => {
    type FocusTarget = Readonly<{ focus: (options?: FocusOptions) => void }>
    type CloseMenu = (
      options: Readonly<{ restoreFocus: boolean }>,
      close: () => void,
      target: FocusTarget | undefined,
      fallback: FocusTarget | undefined,
      schedule: (callback: () => void) => void,
    ) => void
    const closeMenu = (
      canvasCommandModel as typeof canvasCommandModel & {
        closeCanvasMenuAndRestoreFocus?: CloseMenu
      }
    ).closeCanvasMenuAndRestoreFocus
    expect(closeMenu).toBeTypeOf('function')
    if (!closeMenu) {
      return
    }

    const close = vi.fn()
    const edge = { focus: vi.fn() }
    const stage = { focus: vi.fn() }
    let scheduled: (() => void) | undefined
    closeMenu({ restoreFocus: true }, close, edge, stage, (callback) => {
      scheduled = callback
    })

    expect(close).toHaveBeenCalledOnce()
    expect(edge.focus).not.toHaveBeenCalled()
    expect(scheduled).toBeTypeOf('function')
    scheduled?.()
    expect(edge.focus).toHaveBeenCalledWith({ preventScroll: true })
    expect(stage.focus).not.toHaveBeenCalled()
    const closeBinding = sourceSection(
      'const closeCanvasMenu = useCallback(',
      'const selectOnlyCanvasTarget = useCallback(',
      canvasMenuActionsSource,
    )
    expect(closeBinding).toContain('closeCanvasMenuAndRestoreFocus(')
    expect(closeBinding).toContain('{ restoreFocus },')
    expect(canvasMenuActionsSource).toContain('closeCanvasMenuAndRestoreFocus(')
    expect(canvasSurfaceViewSource).toContain('onClose: assetActions.closeCanvasMenu')
  })

  it('wires SVG-capable focus capture into mouse and keyboard menu paths', () => {
    type FocusTarget = Readonly<{ focus: (options?: FocusOptions) => void }>
    type CaptureFocus = (candidate: unknown, fallback?: FocusTarget) => FocusTarget | undefined
    const captureFocus = (
      canvasCommandModel as typeof canvasCommandModel & {
        captureCanvasMenuFocusTarget?: CaptureFocus
      }
    ).captureCanvasMenuFocusTarget
    expect(captureFocus).toBeTypeOf('function')
    if (!captureFocus) {
      return
    }

    const svgEdge = { focus: vi.fn(), namespaceURI: 'http://www.w3.org/2000/svg' }
    const stage = { focus: vi.fn() }
    expect(captureFocus(svgEdge, stage)).toBe(svgEdge)
    const menuFocusSource = `${canvasSurfaceViewSource}\n${canvasMenuActionsSource}\n${canvasStageKeyboardActionsSource}`
    expect(menuFocusSource.match(/captureCanvasMenuFocusTarget/gu)?.length).toBeGreaterThanOrEqual(4)
  })

  it('wires stable menu target ids into Escape focus replacement lookup', () => {
    expect(canvasMenuActionsSource).toContain('menuStableTargetRef.current = state.target')
    expect(canvasMenuActionsSource).toContain('resolveCurrentMenuFocusTarget')
    expect(canvasMenuActionsSource).toContain('.react-flow__node[data-id=')
    expect(canvasMenuActionsSource).toContain('.react-flow__edge[data-id=')
    const closeBinding = sourceSection(
      'const closeCanvasMenu = useCallback(',
      'const selectOnlyCanvasTarget = useCallback(',
      canvasMenuActionsSource,
    )
    expect(closeBinding).toContain('resolveCurrentMenuFocusTarget')
  })

  it('keeps the viewport stable because node details are an on-demand dialog', () => {
    const api = canvasCommandModel as typeof canvasCommandModel & {
      compactViewportForSelection?: unknown
    }
    expect(api.compactViewportForSelection).toBeUndefined()
    expect(canvasViewportStateSource).toContain('ensureCompactSelectionVisible')
    expect(canvasViewportStateSource).toMatch(
      /ensureCompactSelectionVisible\s*=\s*useCallback\(async \(\): Promise<boolean> => false/u,
    )
    expect(canvasViewportStateSource).not.toContain('compactViewportForSelection')
    expect(canvasViewportStateSource).not.toContain('ResizeObserver')
    expect(canvasCommandDispatcherSource).toContain('.then(() => ensureCompactSelectionVisible())')
  })

  it('binds prompt mentions with the latest interface language', () => {
    expect(promptMentionActionsSource).toMatch(
      /bindPromptAssetMention\([\s\S]*?nextSerializedText,\s*languageRef\.current,?\s*\)/u,
    )
    expect(promptMentionActionsSource).not.toMatch(
      /bindPromptAssetMention\([\s\S]*?nextSerializedText,\s*language,?\s*\)/u,
    )
  })
})
