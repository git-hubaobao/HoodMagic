import { readFileSync } from 'node:fs'
import { type AssetItem, createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { createCanvasMenuCommandDisabled } from '../../features/canvas/canvasSurfaceWorkflowHelpers'
import { useCanvasSurfaceAssetList } from '../../features/canvas/hooks/useCanvasSurfaceAssetList'
import * as canvasWorkbench from '../../views/CanvasWorkbench'
import {
  CANVAS_ASSET_DRAG_MIME,
  type CanvasCommand,
  type CanvasMenuState,
  clampMenuPosition,
} from '../../workflow/canvasCommandModel'
import * as canvasContextMenu from './CanvasContextMenu'
import { CanvasContextMenu } from './CanvasContextMenu'
import { canvasMenuItems } from './canvasContextMenuItems'

const canvasContextMenuSource = ['./CanvasContextMenu.tsx', './canvasContextMenuItems.ts']
  .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8'))
  .join('\n')
const canvasSurfaceViewSource = readFileSync(
  new URL('../../features/canvas/components/CanvasSurfaceView.tsx', import.meta.url),
  'utf8',
)
const canvasSurfaceWorkflowHelpersSource = readFileSync(
  new URL('../../features/canvas/canvasSurfaceWorkflowHelpers.ts', import.meta.url),
  'utf8',
)
const canvasSurfacePresentationSource = readFileSync(
  new URL('../../features/canvas/hooks/useCanvasSurfacePresentation.ts', import.meta.url),
  'utf8',
)
const canvasSurfaceAssetActionsSource = readFileSync(
  new URL('../../features/canvas/hooks/useCanvasSurfaceAssetActions.ts', import.meta.url),
  'utf8',
)
const canvasAssetBindingActionsSource = readFileSync(
  new URL('../../features/canvas/hooks/useCanvasAssetBindingActions.ts', import.meta.url),
  'utf8',
)
const canvasAssetUploadActionsSource = readFileSync(
  new URL('../../features/canvas/hooks/useCanvasAssetUploadActions.ts', import.meta.url),
  'utf8',
)
const canvasAssetDropActionsSource = readFileSync(
  new URL('../../features/canvas/hooks/useCanvasAssetDropActions.ts', import.meta.url),
  'utf8',
)
const canvasAssetDrawerSource = readFileSync(
  new URL('../../features/canvas/components/CanvasAssetDrawer.tsx', import.meta.url),
  'utf8',
)
const canvasNodeTypesSource = readFileSync(new URL('./CanvasNodeTypes.ts', import.meta.url), 'utf8')
const canvasWorkbenchSupportSource = readFileSync(
  new URL('../../workflow/canvasWorkbenchSupport.ts', import.meta.url),
  'utf8',
)
const canvasFlowStagePropsSource = readFileSync(
  new URL('../../features/canvas/hooks/useCanvasFlowStageProps.ts', import.meta.url),
  'utf8',
)
const canvasFlowStageEventPropsSource = readFileSync(
  new URL('../../features/canvas/hooks/createCanvasFlowStageEventProps.ts', import.meta.url),
  'utf8',
)
const canvasMenuActionsSource = readFileSync(
  new URL('../../features/canvas/hooks/useCanvasMenuActions.ts', import.meta.url),
  'utf8',
)
const canvasRunEligibilitySource = readFileSync(
  new URL('../../features/canvas/hooks/canvasRunEligibility.ts', import.meta.url),
  'utf8',
)
const canvasBasicNodeCreationActionsSource = readFileSync(
  new URL('../../features/canvas/hooks/useCanvasBasicNodeCreationActions.ts', import.meta.url),
  'utf8',
)

const state = (target: CanvasMenuState['target']): CanvasMenuState => ({
  target,
  clientPoint: { x: 320, y: 240 },
  flowPoint: { x: 500, y: 400 },
})

const renderMenu = (
  menuState: CanvasMenuState,
  options: Partial<{
    language: 'zh' | 'en'
    mutationsDisabled: boolean
    isCommandDisabled: (command: CanvasCommand) => boolean
  }> = {},
): string =>
  renderToStaticMarkup(
    <CanvasContextMenu
      language={options.language ?? 'en'}
      mutationsDisabled={options.mutationsDisabled ?? false}
      isCommandDisabled={options.isCommandDisabled}
      onClose={() => undefined}
      onCommand={() => undefined}
      stageRect={{ left: 0, top: 0, width: 1000, height: 700 }}
      state={menuState}
    />,
  )

const visibleText = (markup: string): string => markup.replace(/<[^>]*>/gu, '')

describe('CanvasContextMenu', () => {
  it('offers the restored pane actions without dispatching paid work during render', () => {
    const onCommand = vi.fn()
    const pane = renderToStaticMarkup(
      <CanvasContextMenu
        language="en"
        mutationsDisabled={false}
        state={{ target: { kind: 'pane' }, clientPoint: { x: 10, y: 10 }, flowPoint: { x: 200, y: 180 } }}
        onCommand={onCommand}
        onClose={() => undefined}
      />,
    )
    expect(pane).toContain('Text node')
    expect(pane).not.toContain('New Prompt')
    expect(pane).toContain('Image node')
    expect(pane).not.toContain('Add asset')
    const generation = renderMenu({
      target: { kind: 'node', id: 'image-1', nodeType: 'image_generation' },
      clientPoint: { x: 10, y: 10 },
      flowPoint: { x: 200, y: 180 },
    })
    expect(visibleText(generation)).toContain('Run')
    expect(visibleText(generation)).toContain('Duplicate Branch')
    const result = renderMenu({
      target: { kind: 'node', id: 'image-result-1', nodeType: 'image_result' },
      clientPoint: { x: 10, y: 10 },
      flowPoint: { x: 200, y: 180 },
    })
    expect(visibleText(result)).not.toContain('Run')
    expect(visibleText(result)).not.toContain('Duplicate Branch')
    expect(onCommand).not.toHaveBeenCalled()
  })

  it('routes click, stable-ID drop, and right-click anchor insertion through one non-running coordinator', () => {
    type Insertion = Readonly<{
      assetId: string
      position: Readonly<{ x: number; y: number }>
    }>
    type Coordinator = Readonly<{
      setAnchor: (position: Readonly<{ x: number; y: number }>) => void
      resolve: (
        assetId: string,
        fallback: Readonly<{ x: number; y: number }>,
        explicit?: Readonly<{ x: number; y: number }>,
      ) => Insertion
    }>
    type CreateCoordinator = () => Coordinator
    type InsertByStableId = (
      workflow: WorkflowDocument,
      assets: readonly AssetItem[],
      insertion: Insertion,
    ) => WorkflowDocument
    const createCoordinator = (
      canvasWorkbench as typeof canvasWorkbench & {
        createCanvasAssetInsertionCoordinator?: CreateCoordinator
      }
    ).createCanvasAssetInsertionCoordinator
    const insertByStableId = (
      canvasWorkbench as typeof canvasWorkbench & {
        insertCanvasAssetByStableId?: InsertByStableId
      }
    ).insertCanvasAssetByStableId

    expect(createCoordinator).toBeTypeOf('function')
    expect(insertByStableId).toBeTypeOf('function')
    if (!createCoordinator || !insertByStableId) return

    const coordinator = createCoordinator()
    const fallback = { x: 10, y: 20 }
    const click = coordinator.resolve('stable-asset-id', fallback)
    coordinator.setAnchor({ x: 30, y: 40 })
    const rightClick = coordinator.resolve('stable-asset-id', fallback)
    coordinator.setAnchor({ x: 50, y: 60 })
    const drop = coordinator.resolve('stable-asset-id', fallback, { x: 70, y: 80 })

    expect(click).toEqual({ assetId: 'stable-asset-id', position: fallback })
    expect(rightClick).toEqual({ assetId: 'stable-asset-id', position: { x: 30, y: 40 } })
    expect(drop).toEqual({ assetId: 'stable-asset-id', position: { x: 70, y: 80 } })
    const asset: AssetItem = {
      id: 'stable-asset-id',
      name: 'Stable asset',
      assetType: 'Video',
      status: 'Active',
      assetUrl: 'asset://stable-asset-id',
      url: 'https://signed.example.com/transient.mp4',
      createdAt: '2026-07-14T00:00:00.000Z',
      updatedAt: '2026-07-14T00:00:00.000Z',
    }
    const runWorkflowNode = vi.fn()
    for (const insertion of [click, rightClick, drop]) {
      const inserted = insertByStableId(
        createPrimaryWorkflow('asset-insertion', '2026-07-14T00:00:00.000Z'),
        [asset],
        insertion,
      )
      const node = inserted.nodes.find((candidate) => candidate.type === 'video_asset')
      expect(node?.data.assetId).toBe('stable-asset-id')
      expect(node?.position).toEqual(insertion.position)
    }
    expect(runWorkflowNode).not.toHaveBeenCalled()
  })

  it('rejects an unknown stable asset id instead of silently ignoring insertion', () => {
    type InsertByStableId = (
      workflow: WorkflowDocument,
      assets: readonly AssetItem[],
      insertion: Readonly<{
        assetId: string
        position: Readonly<{ x: number; y: number }>
      }>,
    ) => WorkflowDocument
    const insertByStableId = (
      canvasWorkbench as typeof canvasWorkbench & {
        insertCanvasAssetByStableId?: InsertByStableId
      }
    ).insertCanvasAssetByStableId

    expect(insertByStableId).toBeTypeOf('function')
    if (!insertByStableId) return
    expect(() =>
      insertByStableId(createPrimaryWorkflow('missing-asset-insertion', '2026-07-14T00:00:00.000Z'), [], {
        assetId: 'deleted-stable-id',
        position: { x: 40, y: 80 },
      }),
    ).toThrow('Only active Image, Video, or Audio assets can be added to Magic Canvas.')
  })

  it('wires the generic mixed-media drawer and stable-id drag path into the Workbench', () => {
    expect(canvasNodeTypesSource).toContain('video_asset: VideoAssetWorkflowNode')
    expect(canvasNodeTypesSource).toContain('audio_asset: AudioAssetWorkflowNode')
    expect(canvasFlowStageEventPropsSource).toContain('isCanvasConnectionValid(')
    expect(canvasFlowStagePropsSource).toContain('onConnectEnd: handleConnectEnd')
    expect(canvasSurfacePresentationSource).toContain('useCanvasSurfaceAssetList({')
    expect(canvasWorkbenchSupportSource).toContain('addAssetNode(')
    expect(canvasBasicNodeCreationActionsSource).toContain('addEmptyAssetNode(')
    expect(canvasAssetBindingActionsSource).toContain('bindAndAdoptCanvasAsset(')
    expect(canvasAssetUploadActionsSource).toContain('uploadLocalAssetFile({')
    expect(canvasSurfaceAssetActionsSource).not.toContain('addImageAssetNode(')
    expect(CANVAS_ASSET_DRAG_MIME).toBe('application/x-hoodmagic-asset')
    expect(canvasAssetDropActionsSource).toContain('CANVAS_ASSET_DRAG_MIME')
    expect(canvasAssetDrawerSource).toMatch(/onSelect:\s*\(\) => onAddAsset\(asset\.id\)/u)
    expect(canvasAssetDropActionsSource).toMatch(/handleDrop[\s\S]*?addAsset\(/u)
    const handleDropSource = canvasAssetDropActionsSource.slice(
      canvasAssetDropActionsSource.indexOf('const handleDrop = useCallback('),
      canvasAssetDropActionsSource.indexOf('return { handleDragOver, handleDrop }'),
    )
    expect(handleDropSource).not.toContain('assets.find(')
    expect(handleDropSource).toMatch(/addAsset\(\s*assetId,/u)
    expect(canvasAssetDrawerSource).toContain('formatNumber(counts[candidate], language)')
  })

  it('projects mixed-media rows, case-insensitive search and counts without hiding missing originals', () => {
    type Options = Parameters<typeof useCanvasSurfaceAssetList>[0]
    const assets: AssetItem[] = [
      {
        id: 'image-local',
        name: 'Landscape reference',
        assetUrl: 'asset://image-local',
        assetType: 'Image',
        status: 'Active',
      },
      {
        id: 'video-cloud',
        name: 'Landscape motion',
        assetUrl: 'asset://video-cloud',
        assetType: 'Video',
        status: 'Active',
      },
      { id: 'audio-local', name: 'Narration', assetUrl: 'asset://audio-local', assetType: 'Audio', status: 'Active' },
      {
        id: 'image-missing',
        name: 'Missing original',
        assetUrl: 'asset://image-missing',
        assetType: 'Image',
        status: 'Active',
        originalAvailability: 'missing',
      },
    ]
    const project = (overrides: Partial<Options> = {}) => {
      let result: ReturnType<typeof useCanvasSurfaceAssetList> | undefined
      const Projection = () => {
        result = useCanvasSurfaceAssetList({
          assets,
          textLibraryItems: [],
          assetBindingTarget: undefined,
          assetFilter: 'All',
          assetSearch: '',
          ...overrides,
        })
        return null
      }
      renderToStaticMarkup(<Projection />)
      if (!result) throw new Error('Asset list projection did not render')
      return result
    }
    const ids = (result: ReturnType<typeof project>) =>
      result.visibleLibraryItems.map((item) => item.kind === 'asset' ? item.asset.id : item.kind === 'text' ? item.text.id : item.item.placement.id)
    expect(ids(project())).toEqual(['image-local', 'video-cloud', 'audio-local', 'image-missing'])
    expect(ids(project({ assetSearch: '  LANDSCAPE  ' }))).toEqual(['image-local', 'video-cloud'])
    expect(ids(project({ assetSearch: 'AUDIO-LOCAL' }))).toEqual(['audio-local'])
    expect(ids(project({ assetFilter: 'Image' }))).toEqual(['image-local', 'image-missing'])
    expect(ids(project({ assetFilter: 'Text' }))).toEqual([])
    expect(ids(project({ assetBindingTarget: { nodeId: 'empty-image', mediaType: 'Image' } }))).toEqual([
      'image-local',
      'image-missing',
    ])
    expect(
      ids(
        project({
          assetBindingTarget: {
            kind: 'audio_prompt_material',
            nodeId: 'audio-node',
            serializedPromptWithPlaceholder: '',
          },
        }),
      ),
    ).toEqual(['audio-local'])
    expect(
      ids(
        project({
          assetBindingTarget: {
            kind: 'video_prompt_material',
            nodeId: 'video-node',
            serializedPromptWithPlaceholder: '',
          },
        }),
      ),
    ).toEqual(['image-local', 'video-cloud', 'audio-local', 'image-missing'])
    // Counts describe the complete library, not the current search/binding view.
    expect(project({ assetFilter: 'Image', assetSearch: 'not found' }).libraryCounts).toEqual({
      All: 4,
      Image: 2,
      Video: 1,
      Audio: 1,
      Text: 0,
    })
  })

  it('accepts image, video, and audio local files for matching empty nodes', () => {
    const infer = canvasWorkbench.canvasAssetTypeFromFile
    expect(infer({ type: 'image/png', name: 'reference.bin' } as File)).toBe('Image')
    expect(infer({ type: '', name: 'clip.webm' } as File)).toBe('Video')
    expect(infer({ type: '', name: 'voice.m4a' } as File)).toBe('Audio')
    expect(infer({ type: 'text/plain', name: 'notes.txt' } as File)).toBeUndefined()
  })

  it.each([
    ['en' as const, ['Text node', 'Image node', 'Video node', 'Audio node', 'Storyboard node', '3D Director node', 'Image editor node', 'Timeline node', 'Add from assets', 'Fit Canvas']],
    ['zh' as const, ['文本节点', '图片节点', '视频节点', '音频节点', '分镜节点', '3D 导演台节点', '图片编辑 节点', '时间轴节点', '从素材添加', '适应画布']],
  ])('renders the fixed generation-node pane menu in %s order', (language, labels) => {
    const markup = renderMenu(state({ kind: 'pane' }), { language })
    const buttons = markup.match(/<button[\s\S]*?<\/button>/gu) ?? []

    expect(markup).toContain('role="menu"')
    expect(markup).toContain(language === 'zh' ? 'aria-label="画布操作"' : 'aria-label="Canvas actions"')
    expect(buttons.map(visibleText)).toEqual(labels)
    expect(markup).not.toContain('aria-haspopup="menu"')
  })

  it('maps restored pane actions to the current command dispatcher contract at the click anchor', () => {
    expect(canvasMenuItems(state({ kind: 'pane' }), 'en').map((item) => item.command)).toEqual([
      { type: 'create-text', position: { x: 500, y: 400 } },
      { type: 'create-image', position: { x: 500, y: 400 } },
      { type: 'create-video', position: { x: 500, y: 400 } },
      { type: 'create-audio', position: { x: 500, y: 400 } },
      { type: 'create-storyboard', position: { x: 500, y: 400 } },
      { type: 'create-director', position: { x: 500, y: 400 } },
      { type: 'create-photocraft', position: { x: 500, y: 400 } },
      { type: 'create-sequence', position: { x: 500, y: 400 } },
      { type: 'open-assets', position: { x: 500, y: 400 } },
      { type: 'fit-view' },
    ])
  })

  it('keeps legacy generator actions first while retaining governed additions', () => {
    const markup = renderMenu(
      state({
        kind: 'node',
        id: 'video-2',
        nodeType: 'video_generation',
      }),
    )
    const text = visibleText(markup)

    expect(text).toContain('Run')
    expect(text).toContain('Duplicate Branch')
    expect(text).toContain('Delete Node')
    expect(markup.match(/role="menuitem"/gu)).toHaveLength(7)
    expect(text).toContain('Edit video')
    expect(text).toContain('Save to local assets')
    expect(text).toContain('Save to cloud assets')
    expect(text).toContain('Save to local portraits')
    expect(canvasMenuItems(state({ kind: 'node', id: 'video-2', nodeType: 'video_generation' }), 'en').find(item => item.label === 'Save to local portraits')?.command).toEqual({ type: 'save-output', nodeId: 'video-2', targetLibrary: 'portrait' })
    expect(
      canvasMenuItems(state({ kind: 'node', id: 'video-2', nodeType: 'video_generation' }), 'en').map(
        (item) => item.command.type,
      ),
    ).toEqual([
      'run-node',
      'duplicate-branch',
      'create-edit-branch',
      'save-output',
      'save-output',
      'save-output',
      'delete-node',
    ])
    const deleteButton = (markup.match(/<button[\s\S]*?<\/button>/gu) ?? []).find((button) =>
      button.includes('Delete Node'),
    )
    expect(deleteButton).toContain('class="action-menu-item"')
    expect(deleteButton).toContain('data-danger="true"')
  })

  it('keeps legacy audio-generation nodes removable without run or save actions', () => {
    const legacyAudioState = state({
      kind: 'node',
      id: 'legacy-audio-1',
      nodeType: 'audio_generation',
    })
    const markup = renderMenu(legacyAudioState)
    const text = visibleText(markup)

    expect(markup.match(/role="menuitem"/gu)).toHaveLength(1)
    expect(text).toContain('Delete Node')
    expect(text).not.toContain('Run')
    expect(text).not.toContain('Save to')

    const legacyStart = canvasContextMenuSource.search(/if \(target\.nodeType === ['"]audio_generation['"]\)/u)
    const legacyTail = canvasContextMenuSource.slice(legacyStart)
    const legacyEnd = legacyTail.search(/if \(target\.nodeType === ['"]text_generation['"]\)/u)
    const legacySource = legacyTail.slice(0, legacyEnd)
    expect(legacyStart).toBeGreaterThan(-1)
    expect(legacyEnd).toBeGreaterThan(0)
    expect(legacySource).toMatch(/type: ['"]delete-node['"]/u)
    expect(legacySource).not.toMatch(/type: ['"]run-node['"]/u)
    expect(legacySource).not.toMatch(/type: ['"]save-output['"]/u)
  })

  it.each([
    ['prompt' as const, 'Delete Node'],
    ['image_asset' as const, 'Remove from Canvas'],
    ['video_asset' as const, 'Remove from Canvas'],
    ['audio_asset' as const, 'Remove from Canvas'],
    ['video_result' as const, 'Delete Node'],
  ])('renders the correct %s delete wording', (nodeType, label) => {
    const markup = renderMenu(state({ kind: 'node', id: `${nodeType}-1`, nodeType }))

    expect(visibleText(markup)).toContain(label)
    expect(markup.match(/role="menuitem"/gu)).toHaveLength(1)
  })

  it('renders Delete Connection for an edge', () => {
    const markup = renderMenu(state({ kind: 'edge', id: 'edge-4' }))

    expect(visibleText(markup)).toContain('Delete Connection')
  })

  it.each([
    [{ kind: 'pane' } as const, 'pane', undefined],
    [{ kind: 'node', id: 'video-2', nodeType: 'video_generation' } as const, 'node', 'video-2'],
    [{ kind: 'edge', id: 'edge-4' } as const, 'edge', 'edge-4'],
  ])('exposes the non-localized target identity for %s menus', (target, kind, id) => {
    const markup = renderMenu(state(target))

    expect(markup).toContain(`data-target-kind="${kind}"`)
    if (id) {
      expect(markup).toContain(`data-target-id="${id}"`)
    } else {
      expect(markup).not.toContain('data-target-id=')
    }
  })

  it('keeps disabled Canvas-document mutations as native disabled menuitems while output saves remain available', () => {
    const markup = renderMenu(
      state({
        kind: 'node',
        id: 'video-2',
        nodeType: 'video_generation',
      }),
      { mutationsDisabled: true },
    )

    expect(markup.match(/role="menuitem"/gu)).toHaveLength(7)
    expect(markup.match(/disabled=""/gu)).toHaveLength(4)
    expect(markup.match(/aria-disabled="true"/gu)).toHaveLength(4)
    expect(markup.match(/aria-disabled="false"/gu)).toHaveLength(3)
  })

  it('uses Lucide SVG icons without emoji or text-symbol icons', () => {
    const markup = renderMenu(state({ kind: 'pane' }))

    expect(markup.match(/<svg/gu)).toHaveLength(canvasMenuItems(state({ kind: 'pane' }), 'en').length)
    expect(markup).not.toMatch(/[➕▶⎘🗑✕＋]/u)
  })

  it('pre-disables capacity-blocked creation and duplicate items while keeping other actions enabled', () => {
    const paneMarkup = renderMenu(state({ kind: 'pane' }), {
      isCommandDisabled: (command) =>
        command.type === 'create-text' ||
        command.type === 'create-image' ||
        command.type === 'create-video' ||
        command.type === 'create-audio',
    })
    const paneButtons = paneMarkup.match(/<button[\s\S]*?<\/button>/gu) ?? []

    expect(paneButtons.filter((button) => button.includes('disabled=""'))).toHaveLength(4)
    expect(paneButtons.find((button) => button.includes('Fit Canvas'))).not.toContain('disabled=""')

    const generatorMarkup = renderMenu(
      state({
        kind: 'node',
        id: 'video-2',
        nodeType: 'video_generation',
      }),
      {
        isCommandDisabled: (command) => command.type === 'duplicate-branch',
      },
    )
    const generatorButtons = generatorMarkup.match(/<button[\s\S]*?<\/button>/gu) ?? []

    expect(generatorButtons.find((button) => button.includes('Duplicate Branch'))).toContain('disabled=""')
    expect(generatorButtons.find((button) => button.includes('>Run<'))).not.toContain('disabled=""')
    expect(generatorButtons.find((button) => button.includes('Delete Node'))).not.toContain('disabled=""')
  })

  it('keeps generator creation available while model selection is unresolved', () => {
    const workflow = createPrimaryWorkflow('unconfigured-canvas-menu', '2026-09-05T00:00:00.000Z')
    const isDisabled = createCanvasMenuCommandDisabled({ workflow }, () => undefined)

    for (const type of ['create-text', 'create-image', 'create-video', 'create-audio'] as const) {
      expect(isDisabled({ type, position: { x: 500, y: 400 } })).toBe(false)
    }
  })

  it('natively disables a run-gated generator menu action while leaving delete available', () => {
    const markup = renderMenu(
      state({
        kind: 'node',
        id: 'video-audio-only',
        nodeType: 'video_generation',
      }),
      {
        isCommandDisabled: (command) => command.type === 'run-node',
      },
    )
    const buttons = markup.match(/<button[\s\S]*?<\/button>/gu) ?? []

    expect(buttons.find((button) => button.includes('>Run<'))).toContain('disabled=""')
    expect(buttons.find((button) => button.includes('>Run<'))).toContain('aria-disabled="true"')
    expect(buttons.find((button) => button.includes('Delete Node'))).not.toContain('disabled=""')
    expect(canvasSurfaceViewSource).toContain(
      'isCommandDisabled: createCanvasMenuCommandDisabled(runtimeModel, disabledReasonFor)',
    )
    expect(canvasSurfaceWorkflowHelpersSource).toMatch(
      /command\.type === ['"]run-node['"][\s\S]*?disabledReasonFor\(command\.nodeId\)/u,
    )
  })

  it('checks persistence conflict before the local submitting state in every Run affordance', () => {
    expect(canvasRunEligibilitySource.indexOf("context.persistence.status === 'conflict'")).toBeGreaterThanOrEqual(0)
    expect(canvasRunEligibilitySource.indexOf("context.persistence.status === 'conflict'")).toBeLessThan(
      canvasRunEligibilitySource.indexOf('runningNodeIds.has(nodeId)'),
    )
  })

  it('re-reads stage bounds when ResizeObserver reports an Inspector layout change', () => {
    type Bounds = Readonly<{ left: number; top: number; width: number; height: number }>
    type ObserveBounds = (
      stage: Readonly<{ getBoundingClientRect: () => Bounds }>,
      onBounds: (bounds: Bounds) => void,
      createObserver: (onResize: () => void) => Readonly<{
        observe: (stage: unknown) => void
        disconnect: () => void
      }>,
    ) => () => void
    const observeBounds = (
      canvasContextMenu as typeof canvasContextMenu & {
        observeCanvasStageBounds?: ObserveBounds
      }
    ).observeCanvasStageBounds
    expect(observeBounds).toBeTypeOf('function')
    if (!observeBounds) {
      return
    }

    let bounds: Bounds = { left: 0, top: 0, width: 1000, height: 700 }
    let notifyResize = (): void => undefined
    const disconnect = vi.fn()
    const positions: number[] = []
    const stage = { getBoundingClientRect: () => bounds }
    const stop = observeBounds(
      stage,
      (current) => positions.push(clampMenuPosition({ x: 995, y: 100 }, current, { width: 220, height: 240 }, 8).x),
      (onResize) => {
        notifyResize = onResize
        return { observe: vi.fn(), disconnect }
      },
    )

    bounds = { left: 0, top: 0, width: 600, height: 700 }
    notifyResize()
    stop()

    expect(positions).toEqual([772, 372])
    expect(disconnect).toHaveBeenCalledOnce()
  })

  it('moves focus to Fit or the menu root when availability changes', () => {
    type FocusTarget = Readonly<{ focus: (options?: FocusOptions) => void }>
    type FocusAvailability = (
      enabled: readonly boolean[],
      items: readonly (FocusTarget | null)[],
      root: FocusTarget,
    ) => void
    const focusAvailability = (
      canvasContextMenu as typeof canvasContextMenu & {
        focusCanvasMenuAvailability?: FocusAvailability
      }
    ).focusCanvasMenuAvailability
    expect(focusAvailability).toBeTypeOf('function')
    if (!focusAvailability) {
      return
    }

    const items = Array.from({ length: 4 }, () => ({ focus: vi.fn() }))
    const root = { focus: vi.fn() }
    focusAvailability([false, false, false, true], items, root)
    expect(items[3]?.focus).toHaveBeenCalledWith({ preventScroll: true })
    expect(root.focus).not.toHaveBeenCalled()

    focusAvailability([false, false, false], items, root)
    expect(root.focus).toHaveBeenCalledWith({ preventScroll: true })
  })

  it('wires live bounds and availability focus helpers into the mounted menu', () => {
    const runtime = (
      canvasContextMenu as typeof canvasContextMenu & {
        CANVAS_MENU_RUNTIME?: Readonly<{
          observeStageBounds: typeof canvasContextMenu.observeCanvasStageBounds
          focusAvailability: typeof canvasContextMenu.focusCanvasMenuAvailability
        }>
      }
    ).CANVAS_MENU_RUNTIME
    expect(runtime).toBeTypeOf('object')
    expect(runtime?.observeStageBounds).toBe(canvasContextMenu.observeCanvasStageBounds)
    expect(runtime?.focusAvailability).toBe(canvasContextMenu.focusCanvasMenuAvailability)
    expect(canvasContextMenuSource).toContain('CANVAS_MENU_RUNTIME.observeStageBounds(stageElement, setLiveStageRect)')
    expect(canvasContextMenuSource).toMatch(
      /useLayoutEffect\(\(\) => \{[\s\S]*?CANVAS_MENU_RUNTIME\.observeStageBounds\(stageElement, setLiveStageRect\)[\s\S]*?\}, \[/u,
    )
    expect(canvasContextMenuSource).toContain('CANVAS_MENU_RUNTIME.focusAvailability(enabled, itemRefs.current, root)')
    expect(canvasContextMenuSource).toMatch(/\[enabled\]/u)
    expect(canvasSurfaceViewSource).toContain('stageElement: canvasElementRef.current')
  })

  it('schedules initial menu focus in a layout effect before the next keyboard event', () => {
    const focusCall = canvasContextMenuSource.indexOf(
      'CANVAS_MENU_RUNTIME.focusAvailability(enabled, itemRefs.current, root)',
    )
    const focusEffectStart = canvasContextMenuSource.lastIndexOf('useLayoutEffect(() => {', focusCall)
    const focusEffect = canvasContextMenuSource.slice(focusEffectStart, focusCall)

    expect(focusEffectStart).toBeGreaterThanOrEqual(0)
    expect(focusCall).toBeGreaterThan(focusEffectStart)
    expect(focusEffect).toContain('useLayoutEffect(() => {')
    expect(focusEffect).not.toContain('useEffect(() => {')
  })

  it('routes Escape through the Workbench close callback with focus restoration requested', () => {
    expect(canvasContextMenuSource).toContain('onClose({ restoreFocus: true })')
    expect(canvasSurfaceViewSource).toContain('onClose: assetActions.closeCanvasMenu')
    expect(canvasMenuActionsSource).toContain('closeCanvasMenuAndRestoreFocus(')
  })
})
