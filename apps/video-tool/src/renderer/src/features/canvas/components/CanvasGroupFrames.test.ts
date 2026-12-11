import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { CANVAS_GROUP_FRAME_INSETS, CANVAS_SELECTION_FRAME_INSETS } from '../../../workflow/canvasSelectionFrameModel'

const source = readFileSync(new URL('./CanvasGroupFrames.tsx', import.meta.url), 'utf8')
const css = readFileSync(new URL('../../../canvas.css', import.meta.url), 'utf8')

describe('CanvasGroupFrames interaction contract', () => {
  it('renders an accessible handle and border hit zones without making the group a workflow node', () => {
    expect(source).toContain('选择并移动编组')
    expect(source).toContain('选择编组，')
    expect(source).toContain('个节点（只读）')
    expect(source).toContain('aria-disabled={mutationsDisabled || undefined}')
    expect(source).not.toContain('disabled={mutationsDisabled}')
    expect(source).toContain('onKeyDown={onKeyDown}')
    expect(source).toContain('startGroupPointer')
    expect(source).toContain('moveGroupPointer')
    expect(source).toContain('stopGroupPointer')
    expect(source).toContain('onPointerCancel={onPointerCancel}')
    expect(source).toContain('consumeGroupPointerClick')
    expect(source).toContain('onClick={(event) => {')
    expect(source).toContain('event.stopPropagation()')
    expect(source).toContain('window.setTimeout(() => actions.openGroupSelection')
    expect(source).toContain('requestAnimationFrame')
    expect(source).toContain('cancelAnimationFrame')
    expect(source).toContain('className={`canvas-group-frame')
    expect(source).toContain('CanvasGroupNameEditor')
    expect(source).toContain("data-dragging={draggingGroupId === frame.groupId ? 'true' : 'false'}")
    expect(source).toContain('resolveGroupName?.(frame.groupId) ?? frame.groupId')
    expect(source).toContain('...(onRenameGroup ? { onRenameGroup } : {})')
    expect(source).not.toContain('aria-hidden={true}')
    expect(source).not.toContain('parentId')
  })

  it('draws one backdrop behind nodes while keeping overlay and native selection rectangles transparent', () => {
    const groupFramesRule = css.match(/\.canvas-workbench \.canvas-group-frames\s*\{([^}]*)\}/u)?.[1] ?? ''

    expect(groupFramesRule).toMatch(/z-index:\s*30;/u)
    expect(css).toMatch(/\.canvas-workbench \.canvas-group-frame\s*\{[^}]*pointer-events:\s*none;/su)
    expect(css).toMatch(/\.canvas-workbench \.canvas-group-frame__hit-zone\s*\{[^}]*pointer-events:\s*auto;/su)
    expect(css).toMatch(
      /\.canvas-workbench \.canvas-group-frame__hit-zone\[data-blocked="true"\]\s*\{[^}]*pointer-events:\s*none;/su,
    )
    expect(css).toContain('background: transparent;')
    expect(css).not.toContain('background: color-mix(in srgb, var(--canvas-node) 62%, transparent);')
    expect(css).not.toContain('background: color-mix(in srgb, var(--primary) 7%, transparent);')
    const backdropLayer = css.match(/\.canvas-workbench \.canvas-group-backdrops\s*\{([^}]*)\}/u)?.[1] ?? ''
    expect(backdropLayer).toMatch(/z-index:\s*0;/u)
    expect(backdropLayer).toMatch(/pointer-events:\s*none;/u)
    expect(source).toContain('className="canvas-group-backdrop"')
    const nativeSelection = css.match(/\.canvas-workbench \.canvas-stage \.react-flow__nodesselection-rect\s*\{([^}]*)\}/u)?.[1] ?? ''
    expect(nativeSelection).toMatch(/background:\s*transparent;/u)
    expect(nativeSelection).toMatch(/pointer-events:\s*none;/u)
    expect(nativeSelection).not.toMatch(/(?:margin|padding):/u)
    expect(css).toMatch(/\.canvas-workbench \.canvas-group-frame\.is-selected\s*\{[^}]*background:\s*transparent;/su)
    expect(source).toContain('CANVAS_GROUP_HANDLE_TITLE_CLEARANCE')
    expect(source).toContain('resolveCanvasGroupFrameHitZoneObstruction')
    expect(source).toContain("data-blocked={frame.blockedHitZones[side] ? 'true' : 'false'}")
  })

  it('keeps compact title-inclusive padding and the external handle clear of node titles', () => {
    const handleRule = css.match(/\.canvas-workbench \.canvas-group-frame__handle\s*\{([^}]*)\}/u)?.[1] ?? ''
    const top = Number(handleRule.match(/top:\s*(-?\d+)px/u)?.[1])
    const height = Number(handleRule.match(/height:\s*(\d+)px/u)?.[1])
    const handleBottomOffset = top + height
    const handleToNearestTitleGap = CANVAS_GROUP_FRAME_INSETS.top - handleBottomOffset

    expect(CANVAS_SELECTION_FRAME_INSETS).toEqual({ bottom: 18, left: 18, right: 18, top: 28 })
    expect(CANVAS_GROUP_FRAME_INSETS).toEqual({ bottom: 12, left: 12, right: 12, top: 12 })
    expect(handleToNearestTitleGap).toBe(18)
    expect(CANVAS_SELECTION_FRAME_INSETS.top).toBeGreaterThanOrEqual(24)
    expect(CANVAS_GROUP_FRAME_INSETS.top).toBe(12)
    expect(handleToNearestTitleGap).toBeGreaterThanOrEqual(8)
    expect(css).not.toMatch(/workflow-flow-node-grouped[^}]*::after/u)
  })
})
