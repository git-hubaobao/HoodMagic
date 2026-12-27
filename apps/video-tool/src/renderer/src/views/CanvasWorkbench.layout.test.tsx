import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../test-support/runElectronRendererAudit'
import { CanvasStageOverlays } from '../features/canvas/components/CanvasStageOverlays'

const inspectorShellSource = readFileSync(
  new URL('../features/canvas/components/CanvasSurfaceInspector.tsx', import.meta.url),
  'utf8',
)
const canvasWorkbenchSource = readFileSync(new URL('./CanvasWorkbench.tsx', import.meta.url), 'utf8')
const popoverCss = readFileSync(new URL('../components/popover-controls.css', import.meta.url), 'utf8')
const canvasCss = readFileSync(new URL('../canvas.css', import.meta.url), 'utf8')
const canvasAssetsCss = readFileSync(new URL('../components/workflow/canvas-assets.css', import.meta.url), 'utf8')
const surfaceViewSource = readFileSync(
  new URL('../features/canvas/components/CanvasSurfaceView.tsx', import.meta.url),
  'utf8',
)
const designSystemCss = readFileSync(new URL('../app-design-system.css', import.meta.url), 'utf8')
const imageNodeSource = readFileSync(
  new URL('../components/workflow/ImageGenerationWorkflowNode.tsx', import.meta.url),
  'utf8',
)
const videoNodeSource = readFileSync(
  new URL('../components/workflow/VideoGenerationWorkflowNode.tsx', import.meta.url),
  'utf8',
)
const textNodeSource = readFileSync(
  new URL('../components/workflow/TextGenerationWorkflowNode.tsx', import.meta.url),
  'utf8',
)
const audioNodeSource = readFileSync(new URL('../components/workflow/AudioWorkflowNodes.tsx', import.meta.url), 'utf8')
const inspectorSource = readFileSync(new URL('../components/workflow/CanvasInspector.tsx', import.meta.url), 'utf8')
const promptEditorSource = readFileSync(
  new URL('../components/workflow/PromptMentionEditor.tsx', import.meta.url),
  'utf8',
)
const toolbarSource = readFileSync(new URL('../features/canvas/components/CanvasToolbar.tsx', import.meta.url), 'utf8')
const multiSelectionToolbarSource = readFileSync(
  new URL('../components/workflow/CanvasMultiSelectionToolbar.tsx', import.meta.url),
  'utf8',
)
const assetDrawerSource = readFileSync(
  new URL('../features/canvas/components/CanvasAssetDrawer.tsx', import.meta.url),
  'utf8',
)
const flowStageSource = readFileSync(
  new URL('../features/canvas/components/CanvasFlowStage.tsx', import.meta.url),
  'utf8',
)
const flowStagePropsSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasFlowStageProps.ts', import.meta.url),
  'utf8',
)
const flowStageEventPropsSource = readFileSync(
  new URL('../features/canvas/hooks/createCanvasFlowStageEventProps.ts', import.meta.url),
  'utf8',
)
const stageOverlaysSource = readFileSync(
  new URL('../features/canvas/components/CanvasStageOverlays.tsx', import.meta.url),
  'utf8',
)

describe('CanvasWorkbench minimal surface layout', () => {
  it('keeps the query and Provider shell below the B12 coordinator budget', () => {
    expect(canvasWorkbenchSource.split(/\r?\n/u).length).toBeLessThan(400)
  })

  it('limits the top left island to history while contextual board operations remain available', () => {
    expect(toolbarSource).toContain('canvas-view-island')
    expect(toolbarSource).toContain("type: 'undo'")
    expect(toolbarSource).toContain("type: 'redo'")
    expect(toolbarSource).not.toContain("type: 'fit-view'")
    expect(toolbarSource).not.toContain('<ActionMenu')
    expect(toolbarSource).not.toContain("type: 'duplicate-branch'")
    expect(toolbarSource).not.toContain("type: 'delete-selection'")
    expect(multiSelectionToolbarSource).toContain('onArrange')
    expect(multiSelectionToolbarSource).toContain('onCopy')
    expect(multiSelectionToolbarSource).toContain('onDelete')
    expect(multiSelectionToolbarSource).toContain('onGroup')
    expect(multiSelectionToolbarSource).toContain('onUngroup')
    expect(toolbarSource).not.toContain('CanvasCreationIsland')
    expect(stageOverlaysSource).toContain('<CanvasPortCreateMenu')
    expect(stageOverlaysSource).toContain('<CanvasContextMenu')
    expect(canvasCss).toMatch(/\.canvas-workbench \.canvas-toolbar\s*\{[^}]*justify-content:\s*flex-start;/su)
  })

  it('keeps Composer and shared top tools in the stage overlay instead of the transformed viewport', () => {
    expect(stageOverlaysSource).toContain('<CanvasNodeComposerLayer')
    expect(stageOverlaysSource).toContain('nodeTopToolsRef={topToolsRef}')
    expect(stageOverlaysSource).toContain(
      '<CanvasNodeTopToolsLayer {...nodeTopTools} composerPlacement={composerPlacement} topToolsRef={topToolsRef} />',
    )
    expect(stageOverlaysSource).not.toContain('ViewportPortal')
    expect(canvasCss).toMatch(
      /\.canvas-workbench \.canvas-node-composer\s*\{[^}]*pointer-events:\s*auto;[^}]*user-select:\s*text;/su,
    )
    expect(canvasCss).toMatch(/\.canvas-workbench \.canvas-node-top-tools\s*\{[^}]*pointer-events:\s*auto;/su)
  })

  it('keeps the toolbar stationary when the stage-local asset drawer opens', () => {
    const closed = renderToStaticMarkup(<CanvasStageOverlays />)
    const opened = renderToStaticMarkup(
      <CanvasStageOverlays
        assetDrawer={{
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
            onBlur: () => undefined,
            onKeyDown: () => undefined,
            onPointerDown: () => undefined,
          },
          onClose: () => undefined,
          onSearchChange: () => undefined,
          onRefresh: () => undefined,
          onFilterChange: () => undefined,
          onAddAsset: () => undefined,
          onAddText: () => undefined,
        }}
      />,
    )
    expect(closed).not.toContain('<aside')
    expect(opened).toMatch(/<aside[^>]*aria-label="Assets"[^>]*class="[^"]*\bcanvas-asset-drawer\b[^"]*"/u)
    // Compare placement in one source, not unrelated offsets in different files.
    expect(surfaceViewSource).toMatch(/<CanvasFlowStage[\s\S]*?<CanvasNodePickingLayer[^>]*\/>\s*<CanvasStageOverlays/u)
    expect(surfaceViewSource.indexOf('<CanvasToolbar')).toBeLessThan(surfaceViewSource.indexOf('<CanvasFlowStage'))
    // Absolute stage overlay cannot add a board column or push the toolbar.
    expect(canvasAssetsCss).toMatch(
      /\.canvas-workbench \.canvas-asset-drawer\.canvas-assets-drawer\s*\{[^}]*position:\s*absolute;/su,
    )
    expect(canvasAssetsCss).not.toMatch(/\.canvas-toolbar|grid-template-columns/u)
    expect(canvasCss).not.toMatch(/\[data-drawer-open=["']true["']\][^{]*\.canvas-toolbar/u)
    expect(toolbarSource).not.toContain('canvas-create-island')
  })

  it('keeps Assets resizable while node details are an on-demand overlay without a second canvas column', () => {
    expect(assetDrawerSource).toContain('<CanvasPanelResizeHandle {...resizeHandle} />')
    expect(inspectorShellSource).toContain('className="canvas-node-details-backdrop"')
    expect(inspectorShellSource).toContain('className="canvas-node-details-dialog"')
    expect(inspectorShellSource).toContain('aria-modal="true"')
    expect(inspectorShellSource).toContain('showConfiguration={false}')
    expect(inspectorShellSource).not.toContain('CanvasPanelResizeHandle')
    expect(inspectorSource).not.toContain('resizeHandle')
    // The board remains one column; nested Composer toolbars may use their own grids.
    const boardColumns = [...canvasCss.matchAll(/(?:^|\})\s*\.canvas-workbench\s*\{([^}]*)\}/gu)]
      .flatMap((rule) => [...(rule[1] ?? '').matchAll(/grid-template-columns:\s*([^;]+);/gu)])
      .map((declaration) => declaration[1]?.trim())
    expect(boardColumns).toEqual(['minmax(0, 1fr)'])
    expect(canvasCss).toMatch(/\.canvas-workbench \.canvas-stage\s*\{[^}]*grid-column:\s*1;/su)
    expect(canvasCss).toMatch(
      /\.canvas-workbench \.canvas-node-details-backdrop\s*\{[^}]*position:\s*absolute;[^}]*inset:\s*0;/su,
    )
    expect(canvasCss).not.toContain('canvas-controls-inspector-offset')
    expect(canvasCss).not.toContain('canvas-overlay-safe-width')
  })

  it('uses Bezier geometry for saved edges and connection previews', () => {
    expect(flowStagePropsSource).toContain('connectionLineType: ConnectionLineType.Bezier')
    expect(flowStagePropsSource).toContain("defaultEdgeOptions: { type: 'default' }")
    expect(flowStagePropsSource).not.toMatch(/ConnectionLineType\.(?:Step|SmoothStep)/u)
    expect(flowStagePropsSource).not.toMatch(/type:\s*["'](?:step|smoothstep)["']/u)
  })

  it('uses primary-drag marquee with Space and middle-button panning while preserving input isolation', () => {
    expect(flowStagePropsSource).toMatch(/panOnDrag: spacePanActive \? \[0, 1\] : \[1\]/u)
    expect(flowStagePropsSource).toContain("selectionKeyCode: 'Shift'")
    expect(flowStagePropsSource).toMatch(/selectionOnDrag: !spacePanActive/u)
    const presentation = readFileSync(new URL('../features/canvas/hooks/useCanvasSurfacePresentation.ts', import.meta.url), 'utf8')
    expect(presentation).toContain('wheel: settings.desktopPreferences?.wheel')
    expect(flowStagePropsSource).not.toContain('zoomActivationKeyCode')
    expect(flowStagePropsSource).not.toContain('PanOnScrollMode')
    expect(flowStageSource).toContain("data-space-pan={spacePanActive ? 'true' : 'false'}")
    expect(promptEditorSource).toContain('className="prompt-mention-editor-surface nodrag nokey"')
    expect(promptEditorSource).not.toContain('nowheel')
    expect(imageNodeSource).not.toContain('nowheel')
  })

  it('zooms by default, pans by preference and leaves Space in the focused editor', async () => {
    type Viewport = { x: number; y: number; zoom: number }
    const { result } = await runElectronRendererAudit<Array<{
      wheel: string
      editorIsolated: boolean
      spacePan: boolean
      marquee: boolean
      before: Viewport
      after: Viewport
    }>>({
      label: 'workbench-wheel-and-focus', graphics: 'warp', width: 800, height: 640,
      module: `
import '@xyflow/react/dist/style.css'
import '/src/renderer/src/styles/renderer.css'
import { createElement as h, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { CanvasFlowStage } from '/src/renderer/src/features/canvas/components/CanvasFlowStage.tsx'
import { useCanvasFlowStageProps } from '/src/renderer/src/features/canvas/hooks/useCanvasFlowStageProps.ts'
import { useCanvasWorkbenchOverlayState } from '/src/renderer/src/features/canvas/hooks/useCanvasWorkbenchOverlayState.ts'
import { auditBridge, nextPaint, runRendererAudit, waitForAudit as wait } from '/src/test-support/rendererAuditClient.ts'
const host = document.body.appendChild(document.createElement('main'))
host.className = 'canvas-workbench'
host.style.cssText = 'position:fixed;inset:0;display:grid;grid-template:100% / 100%'
const root = createRoot(host)
const noop = () => {}
let flow, moves, stageProps
function Stage({wheel}) {
  const overlay = useCanvasWorkbenchOverlayState()
  stageProps = useCanvasFlowStageProps({
    ...overlay, wheel, canvasElementRef: useRef(null), flowNodes: [], flowEdges: [],
    initialViewport: {x:0, y:0, zoom:1}, theme:'dark', stageAriaLabel:'Canvas', graphAriaLabel:'Graph',
    closeCanvasMenu: noop, handleMoveEnd: () => moves++,
  })
  return h(CanvasFlowStage, {...stageProps, onInit: api => { flow = api }},
    h('input', {className:'nokey nodrag', 'aria-label':'Draft'}))
}
runRendererAudit(async () => {
  const cases = []
  for (const wheel of [undefined, 'zoom', 'pan']) {
    flow = undefined
    moves = 0
    root.render(h(Stage, {key: wheel ?? 'default', wheel}))
    await wait(() => flow?.viewportInitialized, 'stage viewport')
    const stage = host.querySelector('.canvas-stage'), input = host.querySelector('input')
    const space = async type => { await auditBridge().input({type, keyCode:'Space'}); await nextPaint() }
    input.focus()
    await space('keyDown')
    const editorIsolated = document.activeElement === input && stage.dataset.spacePan === 'false'
    await space('keyUp')
    stage.focus()
    await space('keyDown')
    const spacePan = stage.dataset.spacePan === 'true' && !stageProps.selectionOnDrag && stageProps.panOnDrag.join() === '0,1'
    await space('keyUp')
    const marquee = stage.dataset.spacePan === 'false' && stageProps.selectionOnDrag && stageProps.panOnDrag.join() === '1'
    const before = flow.getViewport()
    const previousMoves = moves
    await auditBridge().input({type:'mouseWheel', x:400, y:320, deltaY:-120})
    await wait(() => moves > previousMoves, 'wheel gesture completed')
    const after = flow.getViewport()
    cases.push({wheel: wheel ?? 'default', editorIsolated, spacePan, marquee, before, after})
  }
  root.unmount()
  return cases
})
`,
    })
    expect(result.map(({ wheel }) => wheel)).toEqual(['default', 'zoom', 'pan'])
    for (const entry of result) {
      expect(entry).toMatchObject({ editorIsolated: true, spacePan: true, marquee: true })
      const { before, after } = entry
      if (entry.wheel === 'pan') {
        expect(after.zoom).toBe(before.zoom)
        expect(after.y).not.toBe(before.y)
      } else {
        expect(after.zoom).not.toBe(before.zoom)
      }
    }
  }, 75_000)

  it('omits retired toolbar creation and template entries while retaining persistence metadata', () => {
    expect(toolbarSource).not.toContain('CanvasCreationIsland')
    expect(toolbarSource).not.toContain('canvas-run-selection')
    expect(toolbarSource).not.toContain('runSelection')
    expect(toolbarSource).not.toContain('<small>')
    expect(toolbarSource).not.toContain('acknowledgedRevision')
    expect(toolbarSource).toContain('canvas-save-indicator')
    expect(toolbarSource).toContain('canvas-active-runs')
  })

  it('gives compact generator cards stable media-specific geometry', () => {
    expect(imageNodeSource).toContain('workflow-node-image-generator workflow-node-unified workflow-node-restored-card')
    expect(videoNodeSource).toContain('workflow-node-video-generator workflow-node-unified workflow-node-restored-card')
    expect(textNodeSource).toContain('workflow-node-text-generator workflow-node-unified workflow-node-restored-card')
    expect(audioNodeSource).toContain('workflow-node-audio-generator workflow-node-unified workflow-node-restored-card')
    expect(canvasCss).toMatch(
      /\.canvas-workbench \.workflow-node\.workflow-node-generator\.workflow-node-unified\.workflow-node-image-generator\s*\{[^}]*--canvas-media-node-width:\s*256px;[^}]*--canvas-media-node-height:\s*256px;/su,
    )
    expect(canvasCss).toMatch(
      /\.canvas-workbench \.workflow-node\.workflow-node-generator\.workflow-node-unified\.workflow-node-text-generator\s*\{[^}]*--canvas-media-node-width:\s*360px;[^}]*--canvas-media-node-height:\s*240px;/su,
    )
    expect(canvasCss).toMatch(/\.canvas-workbench \.workflow-node-text-generator\s*\{[^}]*aspect-ratio:\s*3 \/ 2;/su)
    expect(canvasCss).toMatch(
      /\.canvas-workbench \.workflow-node\.workflow-node-generator\.workflow-node-unified\.workflow-node-video-generator\s*\{[^}]*--canvas-media-node-width:\s*256px;[^}]*--canvas-media-node-height:\s*144px;/su,
    )
    expect(canvasCss).toMatch(
      /\.canvas-workbench \.workflow-node\.workflow-node-generator\.workflow-node-unified\.workflow-node-audio-generator\s*\{[^}]*--canvas-media-node-width:\s*256px;[^}]*--canvas-media-node-height:\s*132px;/su,
    )
  })

  it('keeps the node-details Dialog Run action centered in a fixed footer below its scroll area', () => {
    expect(inspectorShellSource.lastIndexOf('canvas-node-details-backdrop')).toBeLessThan(
      inspectorShellSource.lastIndexOf('CanvasWorkbenchInspector'),
    )
    expect(inspectorSource.indexOf('className="workflow-inspector-scroll"')).toBeLessThan(
      inspectorSource.indexOf('className="workflow-inspector-run-footer"'),
    )
    expect(canvasCss).toMatch(
      /\.canvas-workbench \.workflow-inspector\s*\{[^}]*grid-template-rows:\s*54px minmax\(0, 1fr\) auto;/su,
    )
    expect(canvasCss).toMatch(
      /\.canvas-workbench \.workflow-inspector-run-footer\s*\{[^}]*justify-content:\s*center;/su,
    )
  })

  it('separates marquee selection from node editing and opens a release-anchored batch toolbar', () => {
    expect(flowStageEventPropsSource).toContain('onSelectionStart: () =>')
    expect(flowStageEventPropsSource).toContain('onSelectionEnd: (event) =>')
    expect(flowStageEventPropsSource).toContain('selectionGestureActiveRef.current = true')
    expect(flowStageEventPropsSource).toContain('x: event.clientX')
    expect(flowStageEventPropsSource).toContain('y: event.clientY')
    expect(stageOverlaysSource).toContain('<CanvasMultiSelectionToolbar')
    expect(flowStageEventPropsSource).toContain('expandCanvasSelectionIds(')
    const selectionStartSource = flowStageEventPropsSource.slice(
      flowStageEventPropsSource.indexOf('onSelectionStart: () =>'),
      flowStageEventPropsSource.indexOf('onSelectionEnd: (event) =>'),
    )
    expect(selectionStartSource).toContain('closeNodeComposer?.({ restoreFocus: false })')
    // Selection no longer mounts an inline image editor. The native entry
    // requires an explicit click and positively pinned source/bridge identity.
    expect(imageNodeSource).not.toContain('<ImageMaskEditor')
    expect(imageNodeSource).toContain(
      'disabled={!editorEntry || !nativeWindow?.available || actions.mutationsDisabled}',
    )
    expect(imageNodeSource).toContain("void nativeWindow.open(editorEntry, 'edit')")
  })

  it('uses tonal canvas surfaces without resting perimeter outlines', () => {
    expect(designSystemCss).toMatch(
      /\.canvas-workbench \.workflow-node\s*\{[^}]*border:\s*0;[^}]*background:\s*transparent;[^}]*box-shadow:\s*none;/su,
    )
    expect(designSystemCss).toMatch(
      /\.canvas-workbench \.workflow-inspector-section\s*\{[^}]*border:\s*0;[^}]*background:\s*transparent;[^}]*box-shadow:\s*none;/su,
    )
  })

  it('elevates canvas menus and keeps the node surface stable with localized selection without a ring', () => {
    expect(popoverCss).toContain('box-shadow: var(--shadow-popover);')
    expect(designSystemCss).toMatch(
      /\.canvas-workbench \.workflow-node\[data-selected="true"\]\s*\{[^}]*box-shadow:\s*none;[^}]*background:\s*transparent;/su,
    )
  })

  it('keeps canvas controls filled and the stage usable at compact desktop sizes', () => {
    expect(designSystemCss).toMatch(
      /\.canvas-workbench :where\(input, textarea\)\s*\{[^}]*border:\s*0;[^}]*background:\s*var\(--surface-control\)/su,
    )
    expect(canvasCss).toContain('@media (max-width: 1080px)')
    expect(canvasCss).toContain('.canvas-workbench .canvas-node-details-backdrop')
    expect(canvasCss).toContain('width: min(760px, 100%)')
  })

  it('localizes every alignment command instead of exposing internal mode names', () => {
    for (const label of [
      '左对齐',
      '水平居中',
      '右对齐',
      '顶部对齐',
      '垂直居中',
      '底部对齐',
      'Align left',
      'Center horizontally',
      'Align right',
      'Align top',
      'Center vertically',
      'Align bottom',
    ]) {
      expect(multiSelectionToolbarSource).toContain(label)
    }
    expect(toolbarSource).not.toContain('ALIGNMENT_LABELS')
    expect(multiSelectionToolbarSource).toContain('ALIGNMENT_ACTIONS')
  })
})
