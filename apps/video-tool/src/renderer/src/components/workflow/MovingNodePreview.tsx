import type { NodeProps } from '@xyflow/react'
import { createContext, useContext, useLayoutEffect, useState, type ComponentType } from 'react'
import { getCopy } from '../../i18n'
import { UnifiedNodeHandles } from './WorkflowNodeMediaPresentation'
import { useWorkflowNodeActions } from './workflowNodeActions'

/** Local to one viewport. Only *new* cards revealed by a gesture can defer
 * their editors. Never replace a mounted editor (selection, IME, drafts). */
export function createCanvasMotion() {
  const pending = new Set<() => void>()
  let overview = false
  return {
    moving(zoom: number) { overview = zoom < 0.55 },
    defer: () => overview,
    subscribe(show: () => void) {
      if (overview) pending.add(show)
      else show()
      return () => { pending.delete(show) }
    },
    settle() {
      overview = false
      for (const show of pending) show()
      pending.clear()
    },
  }
}

export const CanvasMotionContext = createContext<ReturnType<typeof createCanvasMotion> | null>(null)

type Card = Pick<NodeProps, 'id' | 'width' | 'height' | 'selected'> & {
  type: 'prompt' | 'image_generation' | 'video_generation' | 'text_generation'
  data: { label: string; text?: string; documentText?: string; prompt?: string; functionMode?: string }
}

export function withMovingPreview<P extends Card>(Editor: ComponentType<P>) {
  return function MovingPreview(props: P) {
    const motion = useContext(CanvasMotionContext)
    const [deferred] = useState(() => Boolean(motion?.defer() && props.width && props.height && !props.selected))
    if (!deferred) return <Editor {...props} />
    return <DraftPreview {...props}><Editor {...props} /></DraftPreview>
  }
}

function DraftPreview({ id, width, height, type, data, children, selected }: Card & { children: React.ReactNode }) {
  const motion = useContext(CanvasMotionContext)
  const [pending, setPending] = useState(true)
  const reveal = () => setPending(false)
  const actions = useWorkflowNodeActions(id)
  const node = actions.workflow.nodes.find(item => item.id === id)
  const view = actions.textGenerationViews?.get(id) ?? actions.imageGenerationViews?.get(id) ?? actions.videoGenerationViews?.get(id)
  const full = Boolean(selected || !node || ('importedSelection' in node && node.importedSelection) || data.functionMode ||
      actions.runningNodeIds.has(id) || actions.runsByNodeId.get(id)?.length || view?.selection || view?.runs.length ||
      'selectedOutputId' in data || 'selection' in data || 'output' in data)
  useLayoutEffect(() => {
    if (!pending) return
    if (full || !motion) setPending(false)
    else return motion.subscribe(() => setPending(false))
  }, [motion, pending, full])
  if (!pending || full) return children
  const t = getCopy(actions.language).canvas
  const input = type === 'text_generation' ? t.contextInput : t.referenceInput
  const output = type === 'image_generation' ? t.imageOutput : type === 'video_generation' ? t.videoOutput : t.textOutput
  return <article className={`workflow-node workflow-motion-preview${type === 'prompt' ? '' : ' workflow-node-unified'}`} style={{ width, height }}
    data-canvas-node-interaction-region="content" onPointerEnter={reveal} onFocus={reveal}>
    <UnifiedNodeHandles nodeId={id} inputLabel={input} outputLabel={output} />
    <strong>{data.label}</strong>
    <span>{(data.documentText ?? data.text ?? data.prompt ?? '').slice(0, 160)}</span>
  </article>
}
