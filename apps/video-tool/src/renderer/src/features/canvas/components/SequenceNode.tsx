import type { WorkflowDocument } from '@hoodmagic/video-core'
import { Handle, Position, type NodeProps } from '@xyflow/react'
import { PanelsTopLeft, SquarePen } from 'lucide-react'
import { createContext, memo, useContext, useRef } from 'react'

import { VideoEditingNavigation } from '../../videoEditing/VideoEditingNavigation'
import { CanvasSequencePictureOrder } from './CanvasSequencePictureOrder'
import { canvasAvTimeline, canvasAvTracks } from '../../../workflow/canvasAvRoutes'
import { canvasNodeDisplayLabel } from '../../../workflow/canvasNodeDisplayLabel'
import type { WorkflowFlowNode } from '../../../workflow/workflowAdapter'
import { canvasSequenceCanAdopt } from '../application/canvasSequenceCanAdopt'
import { secondsText, sequenceDuration } from '../application/sequenceEditorModel'

export const SequenceNodeContext = createContext<{
  language: 'en' | 'zh'
  workflow?: WorkflowDocument
  disabled?: boolean
  canAdopt?: boolean
  open: (nodeId: string, opener: HTMLElement) => void
} | null>(null)

export const SequenceNode = memo(function SequenceNode({ id, data, selected, isConnectable }: NodeProps<Extract<WorkflowFlowNode, { type: 'edit_sequence' }>>) {
  const context = useContext(SequenceNodeContext)
  const editing = useContext(VideoEditingNavigation)
  const opener = useRef<HTMLButtonElement>(null)
  const language = context?.language ?? 'en'
  const zh = language === 'zh'
  const routed = context?.workflow && canvasAvTimeline(context.workflow, id)
  const sequence = data.sequence
  const duration = sequenceDuration(sequence)
  const clips = sequence.tracks.reduce((count, track) => count + track.clips.length, 0)
  const standalone = Boolean(data.editProjectId || (context?.canAdopt && context.workflow && canvasSequenceCanAdopt(context.workflow, id)))
  const label = standalone ? (zh ? `打开视频剪辑：${data.name}` : `Open Video editing: ${data.name}`) : zh ? `打开时间轴：${data.name}` : `Open timeline: ${data.name}`
  return (
    <article className="canvas-sequence-node" data-selected={selected} onDoubleClick={event => {
      if (event.target instanceof Element && event.target.closest('button, .react-flow__handle')) return
      event.stopPropagation()
      if (opener.current && !opener.current.disabled) context?.open(id, opener.current)
    }}>
      <header className="workflow-node-title" title={data.name}>{data.name}</header>
      <div className="canvas-sequence-node__body">
        <Handle id="sequenceMedia" type="target" position={Position.Left} isConnectable={isConnectable}
          aria-label={zh ? '手动剪辑素材' : 'Manual timeline material'} title={zh ? '手动剪辑素材' : 'Manual timeline material'} />
        <Handle id="sequence" type="source" position={Position.Right} isConnectable={isConnectable}
          aria-label={zh ? '时间轴输出' : 'Timeline output'} title={zh ? '时间轴输出' : 'Timeline output'} />
        <PanelsTopLeft size={17} aria-hidden="true" />
        <span>{data.editProjectId ? (zh ? '剪辑工程' : 'Editing project') : <>{zh ? `${clips} 个片段` : `${clips} ${clips === 1 ? 'clip' : 'clips'}`} · {secondsText(duration, language)}</>}</span>
        <button ref={opener} data-canvas-edit-project-opener type="button" className="canvas-sequence-action nodrag nopan nokey" aria-label={label} title={label}
          disabled={!context || context.disabled || Boolean(data.editProjectId && !editing)} onClick={event => { event.stopPropagation(); context?.open(id, event.currentTarget) }}>
          <SquarePen size={16} aria-hidden="true" />
        </button>
      </div>
      {data.editProjectId && !editing && <p className="canvas-sequence-node__hint" role="status">{zh
        ? '视频剪辑服务不可用。请重新打开应用后重试；旧时间轴不会替代关联工程。'
        : 'Video editing is unavailable. Reopen the app and retry; the legacy timeline cannot replace the linked project.'}</p>}
      {data.editProjectId && editing && <CanvasSequencePictureOrder key={data.editProjectId} id={data.editProjectId}
        api={editing.api} language={language} disabled={Boolean(context?.disabled)} sourceName={sourceId => {
          const source = context?.workflow?.nodes.find(node => node.id === sourceId)
          return source && canvasNodeDisplayLabel(source, language)
        }} />}
      <div className="canvas-av-ports" aria-label={zh ? '成片输入' : 'Film inputs'}>
        {canvasAvTracks.map(track => {
          const label = track === 'sequencePicture' ? (zh ? '画面' : 'Picture') : (zh ? '音频' : 'Audio')
          const edge = routed?.byTrack(track)[0]
          const source = context?.workflow?.nodes.find(node => node.id === edge?.sourceNodeId)
          const sourceLabel = source ? canvasNodeDisplayLabel(source, language) : undefined
          const input = `${label} · ${sourceLabel ?? (zh ? '未连接' : 'Not connected')}`
          return <div className="canvas-av-port" key={track}>
            <Handle id={track} type="target" position={Position.Left} isConnectable={isConnectable} aria-label={label} title={label} />
            <span title={input}>{input}</span>
          </div>
        })}
      </div>
    </article>
  )
})
