import type { WorkflowInstanceIpcApi } from '../../../../../shared/ipc/workflowInstance'
import type { LocalMediaRecipe, WorkflowDocument } from '@hoodmagic/video-core'
import { Handle, Position, type NodeProps } from '@xyflow/react'
import { FileVideo, ScanLine, Scissors, Split } from 'lucide-react'
import { createContext, memo, useContext, useEffect, useId, useRef, useState } from 'react'

import { avSourceForTrack, canvasAvBlocker, canvasAvFilm, canvasAvTracks } from '../../../workflow/canvasAvRoutes'
import { canvasNodeDisplayLabel } from '../../../workflow/canvasNodeDisplayLabel'
import type { WorkflowFlowNode } from '../../../workflow/workflowAdapter'
import { CanvasFilmHistory, CanvasFilmResult, useCanvasFilmHistory } from './CanvasFilmHistory'
import { LocalMediaRecipeSettings } from './LocalMediaRecipeSettings'
import { localMediaPreviews } from './canvasAssetLocalMedia'
import { useCanvasAssetLocalMedia, type AssetLocalMediaApi } from './useCanvasAssetLocalMedia'

type RecipeFlowNode = Extract<WorkflowFlowNode, { type: 'local_media_recipe' }>
type Context = { api: AssetLocalMediaApi & Partial<WorkflowInstanceIpcApi>; workflow: WorkflowDocument; itemId: string; language: 'zh' | 'en'; disabled: boolean;
  updateRecipe(nodeId: string, revision: number, recipe: LocalMediaRecipe): boolean }
export const LocalMediaRecipeContext = createContext<Context | null>(null)
const recipeKinds = {
  extract_frame: ['Extract frame', '抽帧', ScanLine],
  separate_av: ['Separate audio and video', '音画分离', Split],
  crop_resize: ['Crop / resize', '画面适配', Scissors],
  render_sequence: ['Render timeline', '渲染时间轴', FileVideo],
} as const
export const localMediaRecipeName = (recipe: LocalMediaRecipe, language: 'zh' | 'en') => recipeKinds[recipe.kind][language === 'zh' ? 1 : 0]

const summary = (recipe: LocalMediaRecipe, language: 'zh' | 'en') => {
  const zh = language === 'zh'
  switch (recipe.kind) {
    case 'extract_frame':
      return recipe.frame.mode === 'at' ? `${recipe.frame.atMs} ms` : recipe.frame.mode === 'first' ? (zh ? '首帧' : 'First frame') : (zh ? '尾帧' : 'Last frame')
    case 'crop_resize': return `${recipe.width} × ${recipe.height}`
    case 'render_sequence': return `${recipe.width} × ${recipe.height} · ${recipe.frameRate.numerator / recipe.frameRate.denominator} fps`
    case 'separate_av': return zh ? `第 ${(recipe.audioStreamIndex ?? 0) + 1} 条音轨 + 视频` : `Audio track ${(recipe.audioStreamIndex ?? 0) + 1} + video`
  }
}

export const LocalMediaRecipeNode = memo(function LocalMediaRecipeNode({ id, data, selected, isConnectable }: NodeProps<RecipeFlowNode>) {
  const context = useContext(LocalMediaRecipeContext)
  const [open, setOpen] = useState(false)
  const detailsId = useId()
  const t = (en: string, zh: string) => context?.language === 'zh' ? zh : en
  const Icon = recipeKinds[data.recipe.kind][2]
  const language = context?.language ?? 'en'
  const film = data.recipe.kind === 'render_sequence' && context && canvasAvFilm(context.workflow, id)
  return <article className="canvas-sequence-node canvas-local-media-recipe" data-selected={selected}>
    <header className="workflow-node-title" title={data.name}>{data.name}</header>
    <div className="canvas-sequence-node__body">
      <Handle id="localMedia" type="target" position={Position.Left} isConnectable={isConnectable}
        aria-label={t('Recipe input', '配方输入')} title={t('Recipe input', '配方输入')} />
      <Icon size={17} aria-hidden="true" />
      <span>{summary(data.recipe, language)}</span>
      <button type="button" className="secondary-button nodrag nopan nokey" aria-expanded={open} aria-controls={open ? detailsId : undefined} disabled={!context}
        onClick={() => setOpen(value => !value)}>{language === 'zh' ? '任务' : 'Jobs'}</button>
    </div>
    {data.recipe.kind === 'separate_av' && <div className="canvas-av-ports" aria-label={t('Separation outputs', '音画分离输出')}>
      {canvasAvTracks.map(track => {
        const label = track === 'sequencePicture' ? t('Silent video', '无声视频') : t('Separated audio', '分离音频')
        return <div key={track} className="canvas-av-port canvas-av-port--output">
          <span>{label}</span>
          <Handle id={avSourceForTrack[track]} type="source" position={Position.Right} isConnectable={isConnectable} aria-label={label} title={label} />
        </div>
      })}
    </div>}
    {film && <div className="canvas-av-port-label">{t('Film output', '成片输出')}</div>}
    {context && <RecipeJobs key={`${context.workflow.id}:${id}`} {...context} nodeId={id} open={open} detailsId={detailsId} />}
  </article>
})

type JobDetails = { open: boolean; detailsId: string }
function RecipeJobs(props: Context & JobDetails & { nodeId: string }) {
  const node = props.workflow.nodes.find(candidate => candidate.id === props.nodeId)
  return node?.type === 'local_media_recipe' ? <RecipeJobControls {...props} node={node} /> : null
}

function RecipeJobControls({ api, workflow, itemId, disabled, language, updateRecipe, node, open, detailsId }:
  Context & JobDetails & { node: Extract<WorkflowDocument['nodes'][number], { type: 'local_media_recipe' }> }) {
  const t = (en: string, zh: string) => language === 'zh' ? zh : en
  // Keep the task mounted while the drawer is collapsed so a pending receipt can
  // be reconciled and its state is visible on a cold reopen of this Canvas.
  const task = useCanvasAssetLocalMedia({ api, workflow, node, open: true, disabled, getItemId: () => itemId })
  const connected = workflow.edges.some(edge => edge.targetNodeId === node.id && edge.targetHandle === 'localMedia')
  const renderRecipe = node.data.recipe.kind === 'render_sequence'
  const film = renderRecipe ? canvasAvFilm(workflow, node.id) : undefined
  const history = useCanvasFilmHistory(api, { workflowId: workflow.id, nodeId: node.id }, renderRecipe && open)
  const humanFilm = history.films?.find(film => film.ownedByHuman === true)
  const { operationId, restore } = task
  useEffect(() => {
    if (open && renderRecipe && !operationId && humanFilm) restore(humanFilm.operationId)
  }, [open, renderRecipe, operationId, humanFilm, restore])
  const [templateOutput, setTemplateOutput] = useState(false)
  useEffect(() => {
    if (!renderRecipe || !api.getWorkflowInstance) return
    let alive = true
    void api.getWorkflowInstance({ workspaceItemId: itemId }).then(view => {
      if (alive) setTemplateOutput(Boolean(view?.instance.sequenceAv && view.instance.renderNodeId === node.id))
    }).catch(() => { if (alive) setTemplateOutput(false) })
    return () => { alive = false }
  }, [api, itemId, node.id, renderRecipe])
  const graphBlocker = film && !templateOutput && !film.hasFrozenInputs && (!film.ready ? 'workflow_av_track_routes_invalid' : film.nonempty ? 'workflow_av_timeline_not_empty' : undefined)
  const [settings, setSettings] = useState<{ recipe: LocalMediaRecipe; revision: number }>()
  const opener = useRef<HTMLButtonElement>(null)
  const [filmName, setFilmName] = useState('')
  const name = filmName.trim()
  const invalidName = film !== undefined && /[\p{Cc}\p{Zl}\p{Zp}]/u.test(filmName)
  const [save, setSave] = useState<{ key: string; status: 'pending' | 'saved' | 'failed' }>()
  const receipt = task.receipt
  const receiptStatus = canvasAvBlocker(receipt?.errorCode, language)
  const status = task.phase === 'starting' ? t('Submitting…', '正在提交…')
    : receipt?.errorCode === 'workflow_av_receipt_pending' ? receiptStatus
    : task.running && task.cancelRequested ? t('Waiting for cancellation…', '正在等待取消…')
    : task.running ? (receipt?.workflowRun ? (receipt.lineage ? t('Rendering film…', '正在渲染成片…')
      : t('Preparing routed inputs…', '正在准备连线输入…')) : t('Running locally…', '正在本地执行…'))
    : task.phase === 'checking' ? t('Checking original job…', '正在查询原任务…')
    : task.unknown ? (receiptStatus ?? t('Original job status unknown. Check the same job before trying again.', '原任务状态未知。请先查询原任务，不要重复提交。'))
    : receipt?.state === 'succeeded' ? (receipt.current === false ? t('Result from earlier inputs or revision', '结果来自之前的输入或版本')
      : receipt.workflowRun ? t('Film ready', '成片已就绪') : t('Completed', '已完成'))
    : receipt?.state === 'failed' ? (receiptStatus ?? (receipt.errorCode === 'storage_full' ? t('Not enough disk space', '磁盘空间不足') : t('Processing failed', '处理失败')))
    : receipt?.state === 'cancelled' ? t('Cancelled', '已取消') : undefined
  const issue = task.issue === 'save' ? t('Wait for the current Canvas revision to save, then try again.', '请等待当前画板版本保存后重试。')
    : task.issue === 'busy' ? t('Another local media job is running.', '另一个本地媒体任务正在执行。')
    : task.issue === 'denied' ? t('The connected source is not available for local processing.', '已连接的源素材无法在本地处理。')
    : task.issue === 'cancel' ? t('Cancellation is unconfirmed.', '取消尚未确认。')
    : task.issue === 'workflow_av_receipt_pending' && !operationId ? t('Another film job is waiting for a receipt. Refresh film history to check its status.', '另一个成片任务正在等待回执。请刷新成片记录以查看状态。')
    : canvasAvBlocker(task.issue, language)
  const shownStatus = status && <p role="status" title={receipt?.errorCode}>{receipt?.name && <strong>{receipt.name} · </strong>}{status}</p>
  if (!open) return shownStatus ? <div className="canvas-av-port-label">{shownStatus}</div> : null
  const previews = localMediaPreviews(receipt)
  const recoveringFilm = renderRecipe && (history.initialReadPending || Boolean(!operationId && humanFilm))
  return <div className="canvas-local-media-recipe__jobs nodrag nopan nowheel" data-film-jobs={renderRecipe} id={detailsId}>
    {film && <>
      <p>{t('Timeline', '时间轴')} · {canvasNodeDisplayLabel(film.timeline, language)}</p>
      <ul className="canvas-av-inputs">
        {canvasAvTracks.map(track => {
          const picture = track === 'sequencePicture'
          const edge = film.byTrack(track)[0]
          const source = workflow.nodes.find(candidate => candidate.id === edge?.sourceNodeId)
          return <li key={track}>{picture ? t('Picture', '画面') : t('Audio', '音频')} · {source
            ? `${canvasNodeDisplayLabel(source, language)} / ${picture ? t('Silent video', '无声视频') : t('Separated audio', '分离音频')}`
            : t('Not connected', '未连接')}</li>
        })}
      </ul>
      <label className="field">
        <span>{t('Film name (optional)', '成片名称（可选）')}</span>
        <input className="nodrag nopan nokey" type="text" maxLength={160} value={filmName} aria-invalid={invalidName}
          disabled={disabled || task.running || task.unknown || task.phase !== 'idle'} onChange={event => setFilmName(event.currentTarget.value)} />
      </label>
      {invalidName && <p role="alert">{canvasAvBlocker('workflow_av_name_invalid', language)}</p>}
    </>}
    <div className="canvas-local-media-recipe__actions">
      <button type="button" className="primary-button compact-primary"
        disabled={disabled || recoveringFilm || !connected || Boolean(graphBlocker) || invalidName || task.running || task.unknown || task.phase !== 'idle'}
        onClick={() => void task.start({ kind: 'run_recipe', ...(film && name ? { name } : {}) })}>
        {film ? t('Render film', '渲染成片') : t('Run locally', '本地执行')}
      </button>
      <button type="button" className="secondary-button" ref={opener} disabled={disabled}
        onClick={() => setSettings({ recipe: node.data.recipe, revision: workflow.revision })}>{t('Settings', '参数')}</button>
      {settings && <LocalMediaRecipeSettings recipe={settings.recipe} opener={opener} language={language} disabled={disabled}
        close={() => setSettings(undefined)} save={recipe => updateRecipe(node.id, settings.revision, recipe)} />}
      {task.running && <button type="button" className="secondary-button" disabled={disabled || task.cancelRequested || task.phase !== 'idle'}
        onClick={() => void task.cancel()}>{t('Cancel', '取消')}</button>}
      {(task.unknown || task.issue === 'workflow_av_receipt_pending') && task.check && <button type="button" className="secondary-button" disabled={task.phase !== 'idle'}
        onClick={() => task.check && void task.check()}>{t('Check original', '查询原任务')}</button>}
    </div>
    {!connected && <p>{t('Connect an input to run this recipe.', '连接输入后即可执行此配方。')}</p>}
    {graphBlocker && graphBlocker !== receipt?.errorCode && <p>{canvasAvBlocker(graphBlocker, language)}</p>}
    {shownStatus}
    {issue && <p role="alert">{issue}</p>}
    {receipt?.workflowRun && receipt.state === 'succeeded' && <CanvasFilmResult key={receipt.operationId}
      api={api} film={receipt} language={language} disabled={disabled} ownFilm />}
    {task.receipt?.audioStatus === 'no_track' && <p>{t('The selected audio track was not found.', '未找到选定的音轨。')}</p>}
    {previews.map(({ role, contentId }) => {
      const operationId = task.receipt!.operationId
      const key = `${operationId}:${contentId}`
      const button = role === 'audio' ? t('Save audio', '保存音频') : role === 'image' ? t('Save image', '保存图像') : receipt?.workflowRun ? t('Save film to assets', '将成片保存到素材库') : t('Save video', '保存视频')
      return api.saveCanvasLocalMediaOriginal && <button type="button" className="secondary-button" key={key}
        disabled={disabled || save?.status === 'pending' || (save?.key === key && save.status === 'saved')}
        onClick={async () => {
          setSave({ key, status: 'pending' })
          try { await api.saveCanvasLocalMediaOriginal!({ workflowId: workflow.id, operationId, role }); setSave({ key, status: 'saved' }) }
          catch { setSave({ key, status: 'failed' }) }
        }}>{save?.key === key && save.status === 'saved' ? t('Saved', '已保存') : button}</button>
    })}
    {save?.status === 'failed' && <p role="alert">{t('Could not save this result.', '未能保存此结果。')}</p>}
    {renderRecipe && <CanvasFilmHistory api={api} history={history} language={language} disabled={disabled} activeId={operationId} />}
  </div>
}
