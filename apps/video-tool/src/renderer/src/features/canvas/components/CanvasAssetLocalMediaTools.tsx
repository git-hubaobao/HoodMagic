import type { LocalMediaRecipe, WorkflowDocument } from '@hoodmagic/video-core'
import { useInternalNode, useViewport } from '@xyflow/react'
import { Scissors, X } from 'lucide-react'
import { type CSSProperties, type RefObject, type SyntheticEvent, useEffect, useId, useRef, useState } from 'react'
import { FormSelect } from '../../../components/FormSelect'
import { ModalSurface } from '../../../components/ModalSurface'
import { defaultCanvasNodeSize } from '../../../workflow/canvasNodeGeometry'
import type { CanvasNodeComposerStageRef } from './canvasNodeComposerInteraction'
import { resolveCanvasNodeComposerScreenNodeBounds, resolveCanvasNodeTopToolsScreenPosition } from './canvasNodeComposerPosition'
import { buildLocalMediaAction, localMediaPreviews, type LocalMediaAsset, type LocalMediaChoice, type LocalMediaFields } from './canvasAssetLocalMedia'
import { observeCanvasResize, useObservedCanvasOverlaySize } from './useCanvasNodeOverlayGeometry'
import { type AssetLocalMediaApi, useCanvasAssetLocalMedia } from './useCanvasAssetLocalMedia'
import './canvas-asset-local-media.css'

const fallbackToolsSize = { width: 150, height: 40 }
const stopOverlayEvent = (event: SyntheticEvent) => event.stopPropagation()

export function CanvasAssetLocalMediaTools({ api, node, workflow, language, disabled, stageRef, topToolsRef, onSaveRecipe }: {
  api: AssetLocalMediaApi
  node: LocalMediaAsset
  workflow: WorkflowDocument
  language: 'en' | 'zh'
  disabled: boolean
  onSaveRecipe?: ((nodeId: string, recipe: LocalMediaRecipe) => boolean) | undefined
  stageRef: CanvasNodeComposerStageRef
  topToolsRef: RefObject<HTMLFieldSetElement | null>
}) {
  const text = (en: string, zh: string) => language === 'zh' ? zh : en
  const video = node.type === 'video_asset'
  const [open, setOpen] = useState(false)
  const [fields, setFields] = useState<LocalMediaFields>(() => ({
    choice: video ? 'first' : 'crop', atMs: '0', width: String(node.data.width ?? (video ? 1280 : 1024)),
    height: String(node.data.height ?? (video ? 720 : 1024)), useRegion: false, x: '0', y: '0',
    cropWidth: node.data.width === undefined ? '' : String(node.data.width),
    cropHeight: node.data.height === undefined ? '' : String(node.data.height),
  }))
  const viewport = useViewport()
  const internal = useInternalNode(node.id)
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 })
  useEffect(() => {
    const stage = stageRef.current
    return observeCanvasResize(stage, () => {
      const width = stage?.clientWidth ?? 0
      const height = stage?.clientHeight ?? 0
      setStageSize(previous => previous.width === width && previous.height === height ? previous : { width, height })
    })
  }, [stageRef])
  const toolbarSize = useObservedCanvasOverlaySize(topToolsRef, fallbackToolsSize)
  const { x, y } = internal?.internals.positionAbsolute ?? node.position
  const fallbackSize = defaultCanvasNodeSize(node)
  const screen = resolveCanvasNodeComposerScreenNodeBounds({ node: {
    x, y, width: internal?.measured.width ?? fallbackSize.width, height: internal?.measured.height ?? fallbackSize.height,
  }, viewport })
  const position = resolveCanvasNodeTopToolsScreenPosition({ node: screen, tools: toolbarSize, stage: stageSize })
  const style = { left: position.left, top: position.top,
    '--canvas-node-overlay-stage-width': stageSize.width ? `${stageSize.width}px` : '100%' } as CSSProperties
  const label = text('Local media', '本地媒体处理')
  const titleId = useId()
  const choiceId = useId()
  const openerRef = useRef<HTMLButtonElement>(null)
  const task = useCanvasAssetLocalMedia({ api, node, open, workflow, disabled,
    getItemId: () => stageRef.current?.closest<HTMLElement>('.canvas-workbench[data-workspace-id]')?.dataset.workspaceId })
  const action = buildLocalMediaAction(node, fields)
  const locked = disabled || task.running || task.unknown || task.phase !== 'idle'
  const setField = <K extends keyof LocalMediaFields>(key: K, value: LocalMediaFields[K]) =>
    setFields(previous => ({ ...previous, [key]: value }))
  const numberField = (key: 'atMs' | 'width' | 'height' | 'x' | 'y' | 'cropWidth' | 'cropHeight', label: string, min: number, max?: number, step = 1) => (
    <label className="field">
      <span>{label}</span>
      <input name={key} type="number" required min={min} max={max} step={step} value={fields[key]}
        onChange={event => setField(key, event.target.value)} />
    </label>
  )
  const status = task.phase === 'starting' ? text('Submitting…', '正在提交…')
    : task.running && task.cancelRequested ? text('Waiting for cancellation…', '正在等待取消…')
    : task.running ? text('Processing locally…', '正在本地处理…')
    : task.phase === 'checking' ? text('Checking operation…', '正在查询任务…')
    : task.unknown ? text('Operation status unknown', '任务状态未知')
    : task.receipt?.state === 'succeeded' ? text('Processing complete', '处理完成')
    : task.receipt?.state === 'cancelled' ? text('Operation cancelled', '任务已取消')
    : task.receipt?.state === 'failed' ? (task.receipt.errorCode === 'storage_full' ? text('Not enough disk space', '磁盘空间不足') : text('Processing failed', '处理失败')) : undefined
  const issue = task.issue === 'save' ? text('Wait for the Canvas to save this source, then try again.', '请等待画板保存此素材后重试。')
    : task.issue === 'busy' ? text('Another local media operation is running.', '另一个本地媒体任务正在运行。')
    : task.issue === 'denied' ? text('This source is unavailable for local processing.', '此素材无法进行本地处理。')
    : task.issue === 'cancel' ? text('Cancellation is unconfirmed.', '取消尚未确认。') : undefined
  const previews = localMediaPreviews(task.receipt)
  const saveOriginal = api.saveCanvasLocalMediaOriginal
  const [savedOriginals, setSavedOriginals] = useState<Record<string, 'saving' | 'saved' | 'failed'>>({})
  const save = async (operationId: string, role: 'image' | 'audio' | 'video') => {
    if (!saveOriginal) return
    const key = `${operationId}:${role}`
    if (savedOriginals[key] === 'saving' || savedOriginals[key] === 'saved') return
    setSavedOriginals(previous => ({ ...previous, [key]: 'saving' }))
    try {
      await saveOriginal({ workflowId: workflow.id, operationId, role })
      setSavedOriginals(previous => ({ ...previous, [key]: 'saved' }))
    } catch { setSavedOriginals(previous => ({ ...previous, [key]: 'failed' })) }
  }

  return <fieldset aria-label={label} className="canvas-node-top-tools nodrag nopan nowheel" data-node-id={node.id}
    data-placement={position.placement} ref={topToolsRef} style={style} onClick={stopOverlayEvent} onDoubleClick={stopOverlayEvent}
    onKeyDown={stopOverlayEvent} onPointerDown={stopOverlayEvent} onPointerUp={stopOverlayEvent} onWheel={stopOverlayEvent}>
    <button type="button" className="secondary-button canvas-asset-local-media-trigger" aria-haspopup="dialog" aria-expanded={open}
      onClick={() => setOpen(true)} ref={openerRef}><Scissors aria-hidden="true" size={15} />{label}</button>
    <ModalSurface open={open} portal labelledBy={titleId} openerRef={openerRef} onClose={() => setOpen(false)}
      backdropClassName="canvas-asset-local-media-backdrop" surfaceClassName="canvas-asset-local-media-dialog">
      <header>
        <h2 id={titleId}>{label}</h2>
        <button type="button" className="icon-button" aria-label={text('Close', '关闭')} onClick={() => setOpen(false)}>
          <X aria-hidden="true" size={18} />
        </button>
      </header>
      <p className="canvas-asset-local-media-source">{node.data.name}</p>
      <form onSubmit={event => { event.preventDefault(); if (action && !locked) void task.start(action) }}>
        <fieldset disabled={locked}>
          {video && <div className="field">
            <label htmlFor={choiceId}>{text('Operation', '操作')}</label>
            <FormSelect id={choiceId} value={fields.choice} disabled={locked} onChange={event => setField('choice', event.target.value as LocalMediaChoice)}>
              <option value="first">{text('Extract first frame', '抽取首帧')}</option>
              <option value="last">{text('Extract last frame', '抽取尾帧')}</option>
              <option value="at">{text('Extract at timestamp', '按时间抽帧')}</option>
              <option value="separate">{text('Separate audio and video', '分离音画')}</option>
              <option value="crop">{text('Crop / resize', '裁切 / 缩放')}</option>
            </FormSelect>
          </div>}
          {fields.choice === 'at' && numberField('atMs', text('Timestamp (ms)', '时间点（毫秒）'), 0)}
          {fields.choice === 'crop' && <>
            <div className="canvas-asset-local-media-fields">
              {numberField('width', text('Output width (px)', '输出宽度（像素）'), video ? 2 : 1, 8192, video ? 2 : 1)}
              {numberField('height', text('Output height (px)', '输出高度（像素）'), video ? 2 : 1, 8192, video ? 2 : 1)}
            </div>
            {video && <small>{text('Video output dimensions must be even.', '视频输出宽高须为偶数。')}</small>}
            <label className="canvas-asset-local-media-region">
              <input type="checkbox" checked={fields.useRegion} onChange={event => setField('useRegion', event.target.checked)} />
              {text('Use a source crop region', '指定源素材裁切区域')}
            </label>
            {fields.useRegion && <div className="canvas-asset-local-media-fields">
              {numberField('x', text('Left (px)', '左边距（像素）'), 0)}
              {numberField('y', text('Top (px)', '上边距（像素）'), 0)}
              {numberField('cropWidth', text('Crop width (px)', '裁切宽度（像素）'), 1, 8192)}
              {numberField('cropHeight', text('Crop height (px)', '裁切高度（像素）'), 1, 8192)}
            </div>}
            {fields.useRegion && !action && <small>{text('Enter valid sizes and keep the crop region inside the source.', '请输入有效尺寸，并确保裁切区域位于源素材内。')}</small>}
          </>}
        </fieldset>
        <footer>
          {task.running && <button type="button" className="secondary-button" disabled={task.phase !== 'idle' || task.cancelRequested}
            onClick={() => { void task.cancel() }}>{text('Cancel operation', '取消任务')}</button>}
          {task.unknown && task.check && <button type="button" className="secondary-button" disabled={task.phase !== 'idle'}
            onClick={() => { void task.check?.() }}>{text('Check original operation', '查询原任务')}</button>}
          {onSaveRecipe && <button type="button" className="secondary-button" disabled={locked || !action} onClick={() => {
            if (action && onSaveRecipe(node.id, action)) setOpen(false)
          }}>{text('Add recipe node', '添加配方节点')}</button>}
          <button type="submit" className="primary-button compact-primary" disabled={locked || !action}>
            {text('Process locally', '开始本地处理')}
          </button>
        </footer>
      </form>
      {status && <p role="status" title={task.receipt?.errorCode}>{status}</p>}
      {issue && <p role="alert">{issue}</p>}
      {task.receipt?.state === 'succeeded' && task.receipt.audioStatus === 'no_track' && <p>{text('Source has no audio track.', '源素材没有音轨。')}</p>}
      {task.receipt?.state === 'succeeded' && task.receipt.timestampMs !== undefined && <p>{text('Frame timestamp', '帧时间点')} · {Math.round(task.receipt.timestampMs)} ms</p>}
      {previews.map(artifact => {
        const operationId = task.receipt!.operationId
        const saved = savedOriginals[`${operationId}:${artifact.role}`]
        return <div key={`${operationId}:${artifact.role}:${artifact.contentId}`}>
          <LocalMediaPreview role={artifact.role} url={artifact.previewUrl} language={language} />
          {saveOriginal && <button type="button" className="secondary-button"
            disabled={saved === 'saving' || saved === 'saved'} onClick={() => void save(operationId, artifact.role)}>
            {saved === 'saved' ? text('Saved to local library', '已存到本地库') : saved === 'saving' ? text('Saving…', '正在保存…') : text('Save to local library', '保存到本地库')}
          </button>}
          {saved === 'failed' && <p role="alert">{text('The result could not be saved.', '无法保存此产物。')}</p>}
        </div>
      })}
      {task.receipt?.state === 'succeeded' && !previews.length && <p role="alert">{text('Managed preview unavailable.', '受管预览不可用。')}</p>}
    </ModalSurface>
  </fieldset>
}

function LocalMediaPreview({ role, url, language }: { role: 'image' | 'video' | 'audio'; url: string; language: 'en' | 'zh' }) {
  const [failed, setFailed] = useState(false)
  const error = () => setFailed(true)
  if (failed) return <p role="alert">{language === 'zh' ? '无法读取受管预览。' : 'Could not read the managed preview.'}</p>
  if (role === 'image') return <img src={url} alt={language === 'zh' ? '图像产物' : 'Image result'} onError={error} />
  if (role === 'audio') return <audio src={url} controls preload="none" aria-label={language === 'zh' ? '音频产物' : 'Audio result'} onError={error} />
  return <video src={url} controls playsInline preload="metadata" aria-label={language === 'zh' ? '视频产物' : 'Video result'} onError={error} />
}
