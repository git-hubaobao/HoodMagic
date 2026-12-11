import { ArrowDown, ArrowUp } from 'lucide-react'
import { useState } from 'react'
import type { EditProjectIpcApi } from '../../../../../shared/ipc/editProjects'
import { useEditProjectMutations } from '../../videoEditing/useEditProjectMutations'
import { useEditProjectSnapshot } from '../../videoEditing/useEditProjectSnapshot'
import { canvasPictureMove, canvasPrimaryPictureOrder } from '../application/canvasPictureOrder'
import { clipEnd, secondsText } from '../application/sequenceEditorModel'

export function CanvasSequencePictureOrder({ api, id, language, disabled, sourceName }: Readonly<{
  api: EditProjectIpcApi
  id: string
  language: 'en' | 'zh'
  disabled: boolean
  sourceName: (id: string) => string | undefined
}>) {
  const { project, accept, error: readError, refresh } = useEditProjectSnapshot(api, id)
  const { apply, pending, unknown, check } = useEditProjectMutations(api, id, language, accept)
  const [error, setError] = useState('')
  const zh = language === 'zh'
  if (!project) return readError ? <div className="canvas-sequence-node__hint nodrag nopan nokey">
    <p role="alert">{zh ? '无法读取关联工程；旧时间轴未被改动。' : 'Could not read the linked project; the legacy timeline was not changed.'}</p>
    <button type="button" className="canvas-sequence-action" disabled={disabled} title={readError} onClick={event => {
      event.stopPropagation(); refresh()
    }}>{zh ? '重新读取工程' : 'Retry project read'}</button>
  </div> : <p className="canvas-sequence-node__hint" role="status">{zh ? '正在读取工程…' : 'Reading project…'}</p>
  const { clips, simple } = canvasPrimaryPictureOrder(project.sequence)
  if (!unknown && !clips.length && !project.sequence.tracks.some(track => track.clips.length || track.cues?.length)) return null
  const lock = disabled || pending || Boolean(unknown)
  const action = (operation: () => Promise<unknown>) => {
    setError(''); void operation().catch(failure => setError(failure instanceof Error ? failure.message : String(failure)))
  }
  return <div className="canvas-sequence-node__order nodrag nopan nokey" onKeyDown={event => event.stopPropagation()}>
    {clips.length > 0 && <ol aria-label={zh ? '主画面片段顺序' : 'Main picture clip order'}>
      {clips.map(clip => {
        const name = sourceName(clip.source.nodeId) ?? clip.source.nodeId
        return <li key={clip.id}>
          <span title={name}>{name}</span><small>{secondsText(clipEnd(clip) - clip.startMs, language)}</small>
          {([-1, 1] as const).map(direction => {
            const clipIds = canvasPictureMove(project.sequence, clip.id, direction)
            const label = zh ? `${name}：${direction === -1 ? '前移' : '后移'}` : `${name}: move ${direction === -1 ? 'earlier' : 'later'}`
            const Icon = direction === -1 ? ArrowUp : ArrowDown
            return <button key={direction} type="button" className="canvas-sequence-action" aria-label={label} title={label}
              aria-disabled={lock || !clipIds} onClick={event => {
                event.stopPropagation()
                if (!lock && clipIds) action(() => apply(project.revision, { type: 'reorder', clipIds }))
              }}><Icon size={14} aria-hidden="true" /></button>
          })}
        </li>
      })}
    </ol>}
    {!simple && <p className="canvas-sequence-node__hint">{zh ? '此顺序请在视频剪辑中调整。' : 'Adjust this order in Video editing.'}</p>}
    {unknown && <button type="button" className="canvas-sequence-action" disabled={pending} onClick={event => {
      event.stopPropagation(); action(async () => { if (!await check()) setError(zh ? '尚未读到原操作的确证。' : 'No confirmed result for the original operation yet.') })
    }}>{zh ? '核对原操作' : 'Check original operation'}</button>}
    {error && <p role="alert" className="canvas-sequence-node__hint">{error}</p>}
  </div>
}
