import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Film, Image, LocateFixed } from 'lucide-react'
import type { CanvasIntentBoardRequest, CanvasIntentReceipt, CanvasIntentRequest, CanvasIntentResult, CanvasIntentSelection } from '../../../../shared/creative/canvasIntent'
import type { CreativeApi, CreativeSession, CreativeTask } from '../../../../shared/creative/contracts'
import { navigateWorkspace } from '../../app/workspaceNavigation'
import { SelectMenu } from '../../components/SelectMenu'
import { creativeArtifactMediaUrl } from './CreativeArtifactCard'
import { creativeErrorMessage } from './creativeErrorMessage'
import type { CreativeObjectOpener } from './creativeObjectNavigation'
import './creative-canvas-intents.css'

type Props = {
  api: CreativeApi; projectId: string; sessionId: string; sessions: readonly CreativeSession[]; tasks: readonly CreativeTask[]; language: 'zh' | 'en'
  onReceipts?: (rows: readonly CanvasIntentReceipt[]) => void
  messages: RefObject<HTMLDivElement | null>; draft: string; attached: boolean; busy: boolean; onOpen: CreativeObjectOpener
}
const labels: Record<CanvasIntentReceipt['state'], [string, string]> = {
  ready: ['预检通过，等待确认', 'Ready for confirmation'], rejected: ['未提交，已保留节点', 'Not submitted · draft saved'],
  accepted: ['已受理', 'Accepted'], running: ['生成中', 'Generating'], retrieving: ['已生成，正在取回原件', 'Generated · retrieving original'],
  succeeded: ['已完成', 'Completed'], failed: ['生成失败', 'Failed'], cancelled: ['已取消', 'Cancelled'], unknown: ['结果待核对', 'Outcome unknown'],
}

export { labels as canvasIntentLabels }

export function CreativeCanvasIntents(props: Props) {
  const active = new Set(props.sessions.filter(s => s.projectId === props.projectId && s.value.role === 'primary' &&
    s.value.lifecycle !== 'archived').map(s => s.id))
  const boards = props.tasks.filter(t => t.projectId === props.projectId && t.value.sessionId && active.has(t.value.sessionId) &&
    t.value.phase === 'committed' && t.value.taskKind === 'canvas').sort((a, b) => a.value.sortOrder - b.value.sortOrder || a.id.localeCompare(b.id))
  if (!active.has(props.sessionId) || !boards.length) return null
  const key = JSON.stringify([props.projectId, props.sessionId, boards.map(t => [t.id, t.revision, t.value.workspaceItemId])])
  return <IntentBoard key={key} {...props} choices={boards} />
}

function IntentBoard({ api, projectId, sessionId, choices, language, messages, draft, busy, attached, onOpen, onReceipts }:
  Props & { choices: CreativeTask[] }) {
  const c = (zh: string, en: string) => language === 'zh' ? zh : en
  const [selection, setSelection] = useState<CanvasIntentSelection>()
  const [result, setResult] = useState<CanvasIntentResult>()
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const sequence = useRef(0), writing = useRef(false), reveal = useRef('')
  const boardId = selection?.target?.boardId ?? '', selectionRevision = selection?.selectionRevision ?? 0
  const request = useCallback(async (action: CanvasIntentRequest) => {
    const write = action.action !== 'list' && action.action !== 'selection'
    if (writing.current) return
    const key = ++sequence.current
    if (write) { writing.current = true; setPending(true) }
    if (action.action === 'select' || action.action === 'selection') { setResult(undefined); setSelection(undefined) }
    try {
      // Stopping an existing operation neither edits nor navigates the canvas.
      if (write && action.action !== 'cancel') await navigateWorkspace(() => {})
      if (key !== sequence.current) return
      let boardAction: CanvasIntentBoardRequest
      if (action.action === 'selection' || action.action === 'select') {
        const response = await api.creative(action)
        if (key !== sequence.current) return
        if (response.error) throw { assistantError: response.error }
        const scope = response.result as CanvasIntentSelection
        if (scope?.projectId !== projectId || scope.sessionId !== sessionId || !Number.isSafeInteger(scope.selectionRevision) ||
          scope.selectionRevision < 0 || (action.action === 'select' && (scope.selectionRevision !== action.selectionRevision + 1 ||
          scope.target?.boardId !== action.boardId || scope.target.taskId !== action.taskId || scope.target.taskRevision !== action.taskRevision))) {
          throw new Error('Unexpected board selection.')
        }
        setSelection(scope)
        setError('')
        if (!scope.target) return
        boardAction = { type: 'canvasIntent', action: 'list', projectId, sessionId, boardId: scope.target.boardId, selectionRevision: scope.selectionRevision }
      } else boardAction = action
      const response = await api.creative(boardAction)
      if (key !== sequence.current) return
      if (response.error) throw { assistantError: response.error }
      const data = response.result as CanvasIntentResult
      if (data?.projectId !== projectId || data.sessionId !== sessionId || data.boardId !== boardAction.boardId ||
          data.selectionRevision !== boardAction.selectionRevision || !Array.isArray(data.receipts) || !data.receipts.every(r =>
            r.sessionId === sessionId && r.projectId === projectId && r.boardId === boardAction.boardId && r.workflowId === data.workflowId &&
            (r.state !== 'ready' || (r.selectionRevision ?? 0) === data.selectionRevision))) throw new Error('Unexpected board receipt.')
      if (action.action === 'prepare' || action.action === 'cancel' || action.action === 'confirm') reveal.current = action.operationId
      setResult(data)
      setError('')
    } catch (cause) {
      if (key !== sequence.current) return
      setResult(undefined)
      // A bridge failure is not proof that the generation or cancellation failed.
      setError(action.action === 'confirm' || action.action === 'cancel'
        ? language === 'zh' ? '操作结果待核对，请核对画板，勿重复提交。' : 'Outcome unconfirmed. Check the canvas before submitting again.'
        : creativeErrorMessage(cause, language))
    } finally {
      if (write) { writing.current = false; setPending(false) }
    }
  }, [api, projectId, sessionId, language])
  const refresh = useCallback(() => request({ type: 'canvasIntent', projectId, sessionId, action: 'selection' }), [request, projectId, sessionId])
  const read = useCallback(() => request({ type: 'canvasIntent', projectId, sessionId, boardId, selectionRevision, action: 'list' }),
    [request, projectId, sessionId, boardId, selectionRevision])
  useEffect(() => { void refresh(); return () => { sequence.current++ } }, [refresh])
  const select = (id: string) => {
    const task = choices.find(t => t.value.workspaceItemId === id)
    if (!selection || !task || id === boardId && !error) return
    void request({ type: 'canvasIntent', action: 'select', projectId, sessionId, boardId: id, taskId: task.id, taskRevision: task.revision, selectionRevision })
  }
  useEffect(() => {
    if (error || pending || !result?.receipts.some(r => ['accepted', 'running', 'retrieving'].includes(r.state))) return
    const timer = setTimeout(() => void read(), 2400)
    return () => clearTimeout(timer)
  }, [result, pending, read, error])
  useEffect(() => {
    if (!reveal.current) return
    const card = [...messages.current?.querySelectorAll<HTMLElement>('[data-canvas-intent]') ?? []].find(node => node.dataset.canvasIntent === reveal.current)
    reveal.current = ''
    card?.scrollIntoView({ block: 'nearest' })
    const focus = card?.querySelector<HTMLElement>('[data-confirm-intent]') ?? card?.querySelector('output')
    focus?.focus({ preventScroll: true })
  }, [result, messages])
  const current = choices.find(t => t.id === selection?.target?.taskId && t.revision === selection.target.taskRevision && t.value.workspaceItemId === boardId)
  useEffect(() => {
    onReceipts?.(current && result ? result.receipts : [])
  }, [onReceipts, current, result])
  useEffect(() => () => onReceipts?.([]), [onReceipts])
  const disabled = pending || busy || !current || !result || !!error
  const canPrepare = !disabled && !!draft.trim() && !attached
  const prepare = (kind: 'image' | 'video', source?: CanvasIntentReceipt) => {
    if (!canPrepare || !result) return
    void request({ type: 'canvasIntent', action: 'prepare', projectId, sessionId, boardId, selectionRevision, expectedWorkflowRevision: result.workflowRevision,
      operationId: crypto.randomUUID(), kind, prompt: draft, sourceNodeIds: source ? [source.nodeId] : [],
      ...(kind === 'video' ? { videoMode: source?.kind === 'video' ? 'edit' : 'reference' } : {}) })
  }
  const hint = attached ? c('请移除会话附件；媒体参考从结果卡选择。', 'Remove chat attachments. Choose media from a result card.')
    : c('用输入框里的提示词创建画板节点，确认后才提交。', 'Use the current prompt to create a node. Submission requires confirmation.')
  return <>
    <details className="creative-intent-tools">
      <summary>{c('手动画板操作', 'Manual canvas tools')}</summary>
      <div className="creative-intent-actions" aria-busy={pending}>
      <SelectMenu key={selectionRevision} appearance="text" ariaLabel={c('目标画板', 'Target canvas')} disabled={pending || busy || !selection}
        value={current ? boardId : ''} displayValue={current ? undefined : c('选择画板', 'Choose canvas')}
        options={choices.map(({ value }, index) => ({ value: value.workspaceItemId, label: `${index + 1} · ${value.title || value.workspaceItemId}` }))} onChange={select} />
      <button type="button" title={hint} disabled={!canPrepare} onClick={() => prepare('image')}><Image size={15}/>{c('生图', 'Generate image')}</button>
      <button type="button" title={hint} disabled={!canPrepare} onClick={() => prepare('video')}><Film size={15}/>{c('生视频', 'Generate video')}</button>
      </div>
    </details>
      {error || selection?.target && !current ? <div className="creative-intent-actions creative-intent-tools"><span role="alert">{error || c('画板已变化，请重新选择。', 'Canvas changed. Select again.')}</span><button type="button" disabled={pending} onClick={() => void refresh()}>{c('核对画板', 'Check canvas')}</button></div> : null}
    {messages.current && current && result ? createPortal(result.receipts.map(r => {
      const source = result.receipts.find(item => item.nodeId === r.sourceNodeIds[0])
      const ready = r.state === 'ready' && !!r.fingerprint
      const stoppable = r.canCancel && r.runId && (r.state === 'accepted' || r.state === 'running')
      const cancel = () => void request({ type: 'canvasIntent', action: 'cancel', projectId, sessionId, boardId, selectionRevision,
        operationId: r.operationId, ...(stoppable ? { runId: r.runId } : {}) })
      return <section className="creative-intent-card" key={r.operationId} data-canvas-intent={r.operationId} data-node-id={r.nodeId} data-run-id={r.runId}>
        <strong>{r.kind === 'image' ? c('图片', 'Image') : r.videoMode === 'edit' ? c('视频编辑', 'Video edit') : c('全能参考', 'Omni reference')} · {r.modelLabel || c('未配置模型', 'Model not configured')}</strong>
        <p>{r.prompt}</p>
        {source ? <small>{c('引用', 'Reference')}: {source.prompt.slice(0, 100)}</small> : null}
        <output tabIndex={-1}>{c(...labels[r.state])}
          {r.state === 'running' && r.progress !== undefined ? ` · ${r.progress}%` : ''}</output>
        {r.diagnostics.map((message, index) => <p key={index}>{message}</p>)}
        {r.outputRefs.map(output => {
          const url = creativeArtifactMediaUrl(output.previewUrl)
          return !url ? null : r.kind === 'image' ? <img loading="lazy" key={output.artifactId} src={url} alt={r.prompt}/>
            : <video key={output.artifactId} src={url} controls preload="metadata" aria-label={r.prompt}/>
        })}
        {r.state === 'ready' ? <small>{r.sourceNodeIds.length ? c('将发送提示词并上传所选参考素材，可能产生费用。', 'The prompt and selected reference will be sent. Charges may apply.') : c('将发送提示词，可能产生费用。', 'The prompt will be sent. Charges may apply.')}</small> : null}
        {stoppable ? <small>{c('取消后仍可能产生费用。', 'Charges may still apply after cancellation.')}</small> : null}
        {r.state === 'unknown' ? <small>{c('请先核对原任务，避免重复付费。', 'Check the original task first to avoid duplicate charges.')}</small> : null}
        <div className="creative-intent-actions">
          {ready ? <button className="primary" type="button" data-confirm-intent="" disabled={disabled} onClick={() => void request({ type: 'canvasIntent', action: 'confirm', projectId, sessionId, boardId, selectionRevision, operationId: r.operationId, fingerprint: r.fingerprint! })}>{c('确认生成', 'Confirm generation')}</button> : null}
          {ready || stoppable ? <button type="button" data-cancel-intent="" disabled={pending} onClick={cancel}>{ready ? c('撤回生成', 'Withdraw request') : c('取消生成', 'Cancel generation')}</button> : null}
          {r.state === 'unknown' ? <button type="button" disabled={pending} onClick={() => void read()}>{c('核对原任务', 'Check original task')}</button> : null}
          {r.state === 'succeeded' && r.outputRefs.length === 1 ? <button type="button" disabled={!canPrepare} title={hint} onClick={() => prepare('video', r)}>{r.kind === 'image' ? c('用此图生视频', 'Use image for video') : c('编辑此视频', 'Edit this video')}</button> : null}
          <button type="button" disabled={pending} onClick={() => onOpen('canvas_node', r.nodeId, projectId, { kind: 'canvas_node', id: r.nodeId, parentId: r.workflowId, revision: r.workflowRevision, workspaceItemId: boardId })}><LocateFixed size={15}/>{c('在画板定位', 'Show on canvas')}</button>
        </div>
      </section>
    }), messages.current) : null}
  </>
}
