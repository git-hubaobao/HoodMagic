import { useEffect, useRef, useState, type RefObject } from 'react'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { useCanvasReferencePickerActions } from '../hooks/useCanvasReferencePickerActions'
import { canvasNodeDisplayLabel } from '../../../workflow/canvasNodeDisplayLabel'
import './canvas-node-picking.css'
type Actions = ReturnType<typeof useCanvasReferencePickerActions>
export function CanvasNodePickingLayer({
  actions,
  stageRef,
  workflow,
}: {
  actions: Actions
  stageRef: RefObject<HTMLDivElement | null>
  workflow: WorkflowDocument
}) {
  const session = actions.referencePickerIntent
  const latest = useRef(actions)
  latest.current = actions
  const [candidate, setCandidate] = useState<string>()
  const workflowRef = useRef(workflow)
  workflowRef.current = workflow
  useEffect(() => {
    const stage = stageRef.current
    if (!session || !stage) return
    let down: { id: string; x: number; y: number; pointer: number } | undefined
    let space = false
    setCandidate(undefined)
    stage.dataset.nodePicking = 'true'
    const nodeAt = (target: EventTarget | null) =>
      target instanceof Element ? target.closest<HTMLElement>('.react-flow__node')?.dataset.id : undefined
    const stop = (event: Event) => {
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    const pointerdown = (event: PointerEvent) => {
      const id = nodeAt(event.target)
      if (!id || event.button !== 0 || space) return
      down = { id, x: event.clientX, y: event.clientY, pointer: event.pointerId }
      stop(event)
    }
    const pointermove = (event: PointerEvent) => {
      if (down && Math.hypot(event.clientX - down.x, event.clientY - down.y) > 5) down = undefined
    }
    const pointerup = (event: PointerEvent) => {
      const start = down
      down = undefined
      if (event.button !== 0 || space) return
      const id = nodeAt(event.target)
      if (id) stop(event)
      if (
        start &&
        start.pointer === event.pointerId &&
        start.id === id &&
        Math.hypot(event.clientX - start.x, event.clientY - start.y) <= 5
      )
        void latest.current.handleCanvasNodePick(id!, session.token)
    }
    const blockClick = (event: MouseEvent) => {
      if (nodeAt(event.target) && event.button === 0 && !space) stop(event)
    }
    const cancel = () => {
      down = undefined
      space = false
    }
    const keydown = (event: KeyboardEvent) => {
      const editing = event.target instanceof Element && event.target.closest('input,textarea,[contenteditable="true"]')
      if (event.key === 'Escape') {
        stop(event)
        latest.current.closeReferencePicker()
        return
      }
      if (editing) return
      if (event.code === 'Space') {
        space = true
        return
      }
      if (['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Enter'].includes(event.key)) {
        stop(event)
        const target = workflowRef.current.nodes.find((n) => n.id === session.targetNodeId)
        const mixed =
          (target?.type === 'video_generation' &&
            ['reference', 'edit'].includes(target.data.generationMode ?? '') &&
            (!session.purpose || session.purpose === 'reference')) ||
          target?.type === 'audio_generation' || target?.type === 'text_generation'
        const ids = workflowRef.current.nodes
          .filter((n) => {
            const kind = n.type === 'imported_result' ? n.data.mediaKind : n.type === 'prompt' ? 'text' : n.type.split('_')[0]
            return (
              n.id !== session.targetNodeId &&
              (mixed ? ['image', 'video', 'audio', ...(target?.type === 'text_generation' ? ['text'] : [])].includes(kind ?? '') : kind === session.mediaType.toLowerCase())
            )
          })
          .map((n) => n.id)
        if (!ids.length) return
        if (event.key === 'Enter') {
          if (active) void latest.current.handleCanvasNodePick(active, session.token)
          return
        }
        const index = ids.indexOf(active ?? '')
        const direction = ['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : -1
        active = ids[(index + direction + ids.length) % ids.length]
        setCandidate(active)
      }
    }
    let active: string | undefined
    const keyup = (event: KeyboardEvent) => {
      if (event.code === 'Space') space = false
    }
    stage.addEventListener('pointerdown', pointerdown, true)
    stage.addEventListener('pointermove', pointermove, true)
    stage.addEventListener('pointerup', pointerup, true)
    stage.addEventListener('pointercancel', cancel, true)
    stage.addEventListener('click', blockClick, true)
    stage.addEventListener('dblclick', blockClick, true)
    stage.addEventListener('keydown', keydown, true)
    stage.addEventListener('keyup', keyup, true)
    window.addEventListener('blur', cancel)
    return () => {
      delete stage.dataset.nodePicking
      stage.removeEventListener('pointerdown', pointerdown, true)
      stage.removeEventListener('pointermove', pointermove, true)
      stage.removeEventListener('pointerup', pointerup, true)
      stage.removeEventListener('pointercancel', cancel, true)
      stage.removeEventListener('click', blockClick, true)
      stage.removeEventListener('dblclick', blockClick, true)
      stage.removeEventListener('keydown', keydown, true)
      stage.removeEventListener('keyup', keyup, true)
      window.removeEventListener('blur', cancel)
    }
  }, [session?.token, stageRef])
  if (!session) return null
  const zh = actions.language === 'zh'
  const textTarget = workflow.nodes.find(node => node.id === session.targetNodeId && node.type === 'text_generation')
  const candidateNode = workflow.nodes.find((node) => node.id === candidate)
  const candidateLabel = candidateNode ? canvasNodeDisplayLabel(candidateNode, actions.language) : undefined
  const label =
    session.purpose === 'first_frame'
      ? zh
        ? '选择首帧'
        : 'Choose first frame'
      : session.purpose === 'last_frame'
        ? zh
          ? '选择尾帧'
          : 'Choose last frame'
        : zh
          ? '从画板选择'
          : 'Choose from canvas'
  return (
    <div className="canvas-node-picking nodrag nopan" data-canvas-node-picking="true">
      <div className="canvas-node-picking__bar">
        <span role="status" aria-live="polite">
          {label} ·{' '}
          {actions.nodePickPending
            ? zh
              ? '正在连接'
              : 'Connecting'
            : `${zh ? '已选' : 'Selected'} ${actions.referencePickerCurrentCount}`}
          {candidateLabel ? ` · ${candidateLabel}` : ''}
        </span>
        <button
          type="button"
          onClick={() => actions.closeReferencePicker()}
          aria-label={zh ? '退出素材点选' : 'Exit material selection'}
        >
          {zh ? '退出' : 'Exit'} ×
        </button>
      </div>
      {textTarget ? (
        <p className="canvas-node-picking__help">
          {zh ? '文字 / Markdown 上下文；图片与视频按当前模型能力校验，支持时视频仅抽帧画面，不分析声音；音频可保留引用，但理解或转写服务尚未接入，暂不可生成。' : 'Text / Markdown context; images and video are checked against the current model. Supported video uses visual-only frame analysis, not audio. Audio references can be retained, but generation is blocked until understanding or transcription is integrated.'}
        </p>
      ) : null}
      {actions.nodePickError ? <output className="canvas-node-picking__error">{actions.nodePickError}</output> : null}
    </div>
  )
}
