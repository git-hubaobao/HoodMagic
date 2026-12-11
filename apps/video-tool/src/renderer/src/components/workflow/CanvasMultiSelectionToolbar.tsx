import { WORKFLOW_GROUP_COLORS, type WorkflowGroupColor } from '@hoodmagic/video-core'
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignStartVertical,
  BetweenHorizontalStart,
  BetweenVerticalStart,
  CopyPlus,
  Group,
  type LucideIcon,
  Palette,
  Trash2,
  Ungroup,
} from 'lucide-react'
import { type JSX, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CanvasPoint } from '../../workflow/canvasCommandModel'
import type { CanvasMultiSelectionArrangeMode } from '../../workflow/canvasMultiSelectionModel'
import {
  CANVAS_GROUP_HANDLE_TOP_OUTSET,
  CANVAS_GROUP_TOOLBAR_HANDLE_CLEARANCE,
  CANVAS_MULTI_SELECTION_TOOLBAR_OFFSET,
  type CanvasRectLike,
  canvasToolbarAnchorForFrame,
  mergeCanvasVisualBounds,
} from '../../workflow/canvasSelectionFrameModel'
import { SelectMenu } from '../SelectMenu'

export type CanvasMultiSelectionToolbarState = Readonly<{
  clientPoint: CanvasPoint
  nodeCount: number
  canGroup: boolean
  canUngroup: boolean
  selectionGroupId?: string
}>

export type CanvasMultiSelectionToolbarProps = Readonly<{
  disabled: boolean
  language: 'zh' | 'en'
  stageElement?: HTMLElement | null
  state: CanvasMultiSelectionToolbarState
  onArrange: (mode: CanvasMultiSelectionArrangeMode) => void
  onClose: () => void
  onCopy: () => void
  onDelete: () => void
  onGroup: () => void
  onUngroup: () => void
  groupColor?: WorkflowGroupColor | undefined
  onGroupColorChange?: ((color: WorkflowGroupColor) => void) | undefined
}>

type ToolbarBounds = Readonly<{
  left: number
  top: number
  width: number
  height: number
}>

const TOOLBAR_MARGIN = 12

export const resolveCanvasMultiSelectionToolbarPosition = (
  clientPoint: CanvasPoint,
  stage: ToolbarBounds,
  toolbar: Readonly<{ width: number; height: number }>,
  groupFrameBounds?: Pick<CanvasRectLike, 'bottom' | 'top'>,
  groupTitleBounds?: Pick<CanvasRectLike, 'bottom' | 'top' | 'left' | 'right'>,
): CanvasPoint => {
  const localX = clientPoint.x - stage.left
  const localY = clientPoint.y - stage.top
  const maxX = Math.max(TOOLBAR_MARGIN, stage.width - toolbar.width - TOOLBAR_MARGIN)
  const maxY = Math.max(TOOLBAR_MARGIN, stage.height - toolbar.height - TOOLBAR_MARGIN)
  const preferredY = localY - toolbar.height - CANVAS_MULTI_SELECTION_TOOLBAR_OFFSET
  const aboveGroupGrip = groupFrameBounds
    ? groupFrameBounds.top -
      stage.top -
      CANVAS_GROUP_HANDLE_TOP_OUTSET -
      CANVAS_GROUP_TOOLBAR_HANDLE_CLEARANCE -
      toolbar.height
    : undefined
  const above = aboveGroupGrip ?? preferredY
  const below = groupFrameBounds
    ? groupFrameBounds.bottom - stage.top + CANVAS_MULTI_SELECTION_TOOLBAR_OFFSET
    : localY + CANVAS_MULTI_SELECTION_TOOLBAR_OFFSET
  const x = Math.max(TOOLBAR_MARGIN, Math.min(localX - toolbar.width / 2, maxX))
  const y = above >= TOOLBAR_MARGIN ? above : below
  if (groupFrameBounds && above < TOOLBAR_MARGIN && below > maxY && groupTitleBounds) {
    // The title only occupies the left portion of the frame. When neither full
    // row fits, try the free space beside it before clamping into member content.
    const besideTitleY = Math.max(0,
      groupFrameBounds.top - stage.top - CANVAS_MULTI_SELECTION_TOOLBAR_OFFSET - toolbar.height)
    const candidates = [x, groupTitleBounds.right - stage.left + CANVAS_GROUP_TOOLBAR_HANDLE_CLEARANCE,
      groupTitleBounds.left - stage.left - toolbar.width - CANVAS_GROUP_TOOLBAR_HANDLE_CLEARANCE]
    if (besideTitleY <= maxY && stage.top + besideTitleY + toolbar.height <= groupFrameBounds.top) {
      const besideTitleX = candidates.find(candidate => candidate >= TOOLBAR_MARGIN && candidate <= maxX &&
        (stage.left + candidate >= groupTitleBounds.right + CANVAS_GROUP_TOOLBAR_HANDLE_CLEARANCE ||
          stage.left + candidate + toolbar.width <= groupTitleBounds.left - CANVAS_GROUP_TOOLBAR_HANDLE_CLEARANCE))
      if (besideTitleX !== undefined) return { x: besideTitleX, y: besideTitleY }
    }
  }
  return {
    x,
    y: Math.max(TOOLBAR_MARGIN, Math.min(y, maxY)),
  }
}

const ALIGNMENT_ACTIONS: readonly Readonly<{
  mode: CanvasMultiSelectionArrangeMode
  icon: LucideIcon
  zh: string
  en: string
  minimum: number
}>[] = [
  { mode: 'left', icon: AlignStartVertical, zh: '左对齐', en: 'Align left', minimum: 2 },
  { mode: 'center', icon: AlignCenterVertical, zh: '水平居中', en: 'Center horizontally', minimum: 2 },
  { mode: 'right', icon: AlignEndVertical, zh: '右对齐', en: 'Align right', minimum: 2 },
  { mode: 'top', icon: AlignStartHorizontal, zh: '顶部对齐', en: 'Align top', minimum: 2 },
  { mode: 'middle', icon: AlignCenterHorizontal, zh: '垂直居中', en: 'Center vertically', minimum: 2 },
  { mode: 'bottom', icon: AlignEndHorizontal, zh: '底部对齐', en: 'Align bottom', minimum: 2 },
  {
    mode: 'distribute-horizontal',
    icon: BetweenHorizontalStart,
    zh: '水平分布',
    en: 'Distribute horizontally',
    minimum: 3,
  },
  { mode: 'distribute-vertical', icon: BetweenVerticalStart, zh: '垂直分布', en: 'Distribute vertically', minimum: 3 },
]

export const CanvasMultiSelectionToolbar = ({
  disabled,
  language,
  stageElement,
  state,
  onArrange,
  onClose,
  onCopy,
  onDelete,
  onGroup,
  onUngroup,
  groupColor = 'neutral',
  onGroupColorChange,
}: CanvasMultiSelectionToolbarProps): JSX.Element => {
  const rootRef = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<CanvasPoint>({
    x: TOOLBAR_MARGIN,
    y: TOOLBAR_MARGIN,
  })
  const zh = language === 'zh'

  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) return
    let active = true
    const measure = (): void => {
      if (!active) return
      const stageBounds = stageElement?.getBoundingClientRect() ?? {
        left: 0,
        top: 0,
        width: window.innerWidth,
        height: window.innerHeight,
      }
      const groupFrameBounds = state.selectionGroupId
        ? stageElement
            ?.querySelector<HTMLElement>(`.canvas-group-frame[data-group-id="${CSS.escape(state.selectionGroupId)}"]`)
            ?.getBoundingClientRect()
        : undefined
      const groupTitleBounds = state.selectionGroupId
        ? stageElement?.querySelector<HTMLElement>(`.canvas-group-frame[data-group-id="${CSS.escape(state.selectionGroupId)}"] .canvas-group-frame__name-shell`)?.getBoundingClientRect()
        : undefined
      const selectedBounds = stageElement
        ? mergeCanvasVisualBounds(
            [...stageElement.querySelectorAll<HTMLElement>('.react-flow__node.selected')].flatMap((node) => {
              const title = node.querySelector<HTMLElement>('.workflow-node-title')
              return [node.getBoundingClientRect(), ...(title ? [title.getBoundingClientRect()] : [])]
            }),
          )
        : undefined
      const anchor = groupFrameBounds
        ? { x: (groupFrameBounds.left + groupFrameBounds.right) / 2, y: groupFrameBounds.top }
        : selectedBounds
          ? canvasToolbarAnchorForFrame(selectedBounds)
          : state.clientPoint
      const nextPosition = resolveCanvasMultiSelectionToolbarPosition(
        anchor,
        stageBounds,
        root.getBoundingClientRect(),
        groupFrameBounds,
        groupTitleBounds,
      )
      setPosition((current) => (current.x === nextPosition.x && current.y === nextPosition.y ? current : nextPosition))
    }
    measure()
    const frameObserver =
      stageElement && typeof MutationObserver !== 'undefined' ? new MutationObserver(measure) : undefined
    if (frameObserver && stageElement) {
      frameObserver.observe(stageElement, {
        attributes: true,
        attributeFilter: ['class', 'style'],
        childList: true,
        subtree: true,
      })
    }
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure)
      return () => {
        active = false
        frameObserver?.disconnect()
        window.removeEventListener('resize', measure)
      }
    }
    const observer = new ResizeObserver(measure)
    if (stageElement) observer.observe(stageElement)
    observer.observe(root)
    window.addEventListener('resize', measure)
    return () => {
      active = false
      observer.disconnect()
      frameObserver?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [stageElement, state.clientPoint, state.selectionGroupId])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !(event.target as Element | null)?.closest?.('.select-menu-popover')) onClose()
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  const groupLabel = zh ? '编组' : 'Group'
  const ungroupLabel = zh ? '取消编组' : 'Ungroup'
  const copyLabel = zh ? '复制所选节点' : 'Copy selected nodes'
  const deleteLabel = zh ? '删除所选节点' : 'Delete selected nodes'
  const countLabel = zh ? `${state.nodeCount} 个节点` : `${state.nodeCount} nodes`

  return (
    <div
      aria-label={zh ? '多选节点操作' : 'Multi-selection actions'}
      className="canvas-multi-selection-toolbar"
      data-selection-group-id={state.selectionGroupId}
      onPointerDown={(event) => event.stopPropagation()}
      ref={rootRef}
      role="toolbar"
      style={{ left: position.x, top: position.y }}
    >
      <div className="canvas-multi-selection-toolbar__row canvas-multi-selection-toolbar__row--primary">
        <span className="canvas-multi-selection-count">{countLabel}</span>
        <button
          aria-label={groupLabel}
          className="canvas-multi-selection-structure-action"
          disabled={disabled || !state.canGroup}
          onClick={onGroup}
          title={groupLabel}
          type="button"
        >
          <Group aria-hidden="true" size={15} />
        </button>
        <button
          aria-label={ungroupLabel}
          className="canvas-multi-selection-structure-action"
          disabled={disabled || !state.canUngroup}
          onClick={onUngroup}
          title={ungroupLabel}
          type="button"
        >
          <Ungroup aria-hidden="true" size={15} />
          <span>{ungroupLabel}</span>
        </button>
        {state.selectionGroupId && onGroupColorChange ? (
          <SelectMenu
            appearance="text"
            ariaLabel={zh ? '编组颜色' : 'Group color'}
            displayValue={zh ? '颜色' : 'Color'}
            leadingIcon={<Palette size={15} aria-hidden="true" />}
            value={groupColor}
            disabled={disabled}
            onChange={(value) => onGroupColorChange(value as WorkflowGroupColor)}
            options={WORKFLOW_GROUP_COLORS.map((value, index) => ({
              value,
              label:
                (zh
                  ? ['中性', '绿色', '蓝色', '紫色', '琥珀', '玫红']
                  : ['Neutral', 'Green', 'Blue', 'Purple', 'Amber', 'Rose'])[index] ?? value,
            }))}
          />
        ) : null}
        <span aria-hidden="true" className="canvas-multi-selection-divider" />
        <button
          aria-label={deleteLabel}
          className="canvas-multi-selection-delete"
          disabled={disabled}
          onClick={onDelete}
          title={deleteLabel}
          type="button"
        >
          <Trash2 aria-hidden="true" size={15} />
        </button>
        <button aria-label={copyLabel} disabled={disabled} onClick={onCopy} title={copyLabel} type="button">
          <CopyPlus aria-hidden="true" size={15} />
        </button>
      </div>
      <div className="canvas-multi-selection-toolbar__row canvas-multi-selection-toolbar__row--arrange">
        {ALIGNMENT_ACTIONS.map(({ mode, icon: Icon, zh: zhLabel, en, minimum }) => {
          const label = zh ? zhLabel : en
          return (
            <button
              aria-label={label}
              disabled={disabled || state.nodeCount < minimum}
              key={mode}
              onClick={() => onArrange(mode)}
              title={label}
              type="button"
            >
              <Icon aria-hidden="true" size={15} />
            </button>
          )
        })}
      </div>
    </div>
  )
}
