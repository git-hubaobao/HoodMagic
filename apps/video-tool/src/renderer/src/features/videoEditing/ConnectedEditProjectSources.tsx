import { Link2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { VideoToolApi } from '../../../../shared/video'
import type { EditProject } from '../../../../shared/ipc/editProjects'
import { SelectMenu } from '../../components/SelectMenu'
import { canvasNodeDisplayLabel } from '../../workflow/canvasNodeDisplayLabel'

type CanvasLink = NonNullable<EditProject['canvas']>
export type EditProjectCanvasReader = Readonly<{
  read: (link: CanvasLink) => Promise<WorkflowDocument | undefined>
  subscribe: VideoToolApi['onWorkflowEvent']
}>

type Props = Readonly<{
  canvas: CanvasLink
  projectId: string
  reader: EditProjectCanvasReader
  language: 'en' | 'zh'
  disabled: boolean
  append: (source: { workflowId: string; sourceNodeId: string; expectedGraphRevision: number }) => Promise<void>
}>
type ReadState = { kind: 'loading' | 'missing' } | { kind: 'ready'; workflow: WorkflowDocument } | { kind: 'error'; message: string }
const message = (error: unknown) => error instanceof Error ? error.message : String(error)

export function ConnectedEditProjectSources(props: Props) {
  const { canvas, projectId } = props
  return <ConnectedSources key={JSON.stringify([projectId, canvas.workflowId, canvas.workflowOwnerId, canvas.nodeId])} {...props} />
}

function ConnectedSources({ canvas, projectId, reader, language, disabled, append }: Props) {
  const t = (en: string, zh: string) => language === 'zh' ? zh : en
  const [selection, setSelection] = useState('')
  const [read, setRead] = useState<ReadState>({ kind: 'loading' })
  const [writeError, setWriteError] = useState('')
  const [writing, setWriting] = useState(false)
  const inFlight = useRef(false)
  const newest = useRef<WorkflowDocument | undefined>(undefined)
  const [retry, setRetry] = useState(0)
  const { workflowId, workflowOwnerId, nodeId, legacySequenceRevision } = canvas
  const reload = () => { setRead({ kind: 'loading' }); setRetry(value => value + 1) }
  useEffect(() => {
    let live = true
    let updated = false
    const matches = (next: WorkflowDocument | undefined): next is WorkflowDocument =>
      next?.id === workflowId && next.projectId === workflowOwnerId
    const accept = (next: WorkflowDocument) => {
      if (!newest.current || next.revision > newest.current.revision) newest.current = next
      setRead({ kind: 'ready', workflow: newest.current })
    }
    const unsubscribe = reader.subscribe(event => {
      if (live && event.type === 'document_updated' && matches(event.workflow) &&
        (!newest.current || event.workflow.revision >= newest.current.revision)) { updated = true; accept(event.workflow) }
    })
    void reader.read({ workflowId, workflowOwnerId, nodeId, legacySequenceRevision }).then(next => {
      if (!live) return
      if (matches(next)) accept(next)
      else if (!updated) setRead({ kind: 'missing' })
    }).catch(error => { if (live && !updated) setRead({ kind: 'error', message: message(error) }) })
    return () => { live = false; unsubscribe() }
  }, [reader, workflowId, workflowOwnerId, nodeId, legacySequenceRevision, retry])

  const workflow = read.kind === 'ready' ? read.workflow : undefined
  const timeline = workflow?.nodes.find(node => node.id === nodeId)
  const linked = timeline?.type === 'edit_sequence' && timeline.data.editProjectId === projectId
  const sourceIds = new Set(linked ? workflow?.edges.filter(edge => edge.targetNodeId === nodeId && edge.targetHandle === 'sequenceMedia')
    .map(edge => edge.sourceNodeId) : [])
  const options = workflow?.nodes.flatMap(node => ((node.type === 'image_asset' || node.type === 'video_asset' || node.type === 'audio_asset') &&
    !node.data.placeholder && sourceIds.has(node.id)) ? [{ value: node.id, label: canvasNodeDisplayLabel(node, language) }] : []) ?? []
  const picked = options.find(source => source.value === selection)
  const selectionAvailable = Boolean(picked)
  useEffect(() => { if (read.kind === 'ready' && selection && !selectionAvailable) setSelection('') }, [selectionAvailable, read.kind, selection])
  const add = async () => {
    if (disabled || inFlight.current || !picked || !workflow) return
    inFlight.current = true
    setWriteError(''); setWriting(true)
    try { await append({ workflowId, sourceNodeId: picked.value, expectedGraphRevision: workflow.revision }); setSelection('') }
    catch (error) { setWriteError(message(error)); reload() }
    finally { inFlight.current = false; setWriting(false) }
  }
  return <div className="video-editing-media" aria-label={t('Connected Canvas media', '画布连线素材')}>
    {read.kind === 'loading' && <span role="status">{t('Reading Canvas connections…', '正在读取画布连线…')}</span>}
    {read.kind === 'error' && <>
      <span role="alert">{t('Could not read Canvas connections:', '无法读取画布连线：')} {read.message}</span>
      <button type="button" onClick={reload}>{t('Reload Canvas connections', '重新读取画布连线')}</button>
    </>}
    {(read.kind === 'missing' || read.kind === 'ready' && !linked) &&
      <span role="status">{t('The linked Canvas or timeline node is unavailable.', '关联的画板或时间轴节点已不可用。')}</span>}
    {linked && !sourceIds.size && <span role="status">{t('No media is connected to the Manual timeline material input.', '时间轴的「手动剪辑素材」输入没有连线。')}</span>}
    {sourceIds.size > options.length && <span role="status">{options.length
      ? t('Some connected sources are unavailable.', '部分连线来源不可用。')
      : t('The connected sources are unavailable.', '连线来源不可用。')}</span>}
    {options.length > 0 && <>
      <SelectMenu value={selection} options={options} onChange={setSelection} ariaLabel={t('Choose connected Canvas media', '选择画布连线素材')}
        displayValue={picked?.label ?? t('Connected Canvas media', '画布连线素材')} disabled={disabled || writing} />
      <button type="button" disabled={disabled || writing || !picked} onClick={() => { void add() }}>
        <Link2 size={16} aria-hidden="true" />{t('Append to end of track', '追加到轨尾')}
      </button>
    </>}
    {writeError && <span role="alert">{writeError}</span>}
  </div>
}
