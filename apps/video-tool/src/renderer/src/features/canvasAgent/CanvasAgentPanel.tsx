import { CreativeToolApprovals } from '../creative/CreativeToolApprovals'
import {CanvasPlans} from '../creative/CanvasPlans'
import { RefreshCw, SendHorizontal, Square, Undo2 } from 'lucide-react'
import { type ReactNode, useId, useRef, useState } from 'react'
import type { CanvasWorkerSummary } from '../../../../shared/creative/canvasWorker'
import { canRollback, canStop, currentReferences, type Props, states } from './canvasAgentScope'
import { creativeRoleLabel } from '../creative/creativeActivityLabel'
import '../creative/agent-status.css'
import { useCanvasAgent } from './useCanvasAgent'
import { creativeEnterSends, useAgentSendKey } from '../creative/agentSendKey'
import './CanvasAgentPanel.css'

export { selectedNodes } from './canvasAgentScope'

export function CanvasAgentPreview({ language, title, state, onRefresh }: {
  language: Props['language']
  title: string
  state: 'loading' | 'error' | 'unavailable'
  onRefresh(): void
}) {
  const zh = language === 'zh'
  const message = {
    loading: zh ? '正在核对画板所属会话…' : 'Checking board ownership…',
    error: zh ? '无法读取工程信息，请重试。' : 'Could not load the project. Try again.',
    unavailable: zh ? '未找到画板所属会话。请在全页会话中检查工程后重试。' : 'Check the project in Full conversation, then try again.',
  }[state]
  return (
    <section className="board-agent" aria-label={zh ? '画板助手' : 'Canvas agent'} lang={language}
      onKeyDown={event => event.stopPropagation()} onKeyUp={event => event.stopPropagation()}>
      <div className="board-agent-board" title={title}>{title}</div>
      <output>{message}</output>
      {state !== 'loading' && <div className="board-agent-bar">
        <button type="button" className="ghost-button" onClick={onRefresh}>
          <RefreshCw size={14} aria-hidden />{zh ? '重试' : 'Retry'}
        </button>
      </div>}
    </section>
  )
}

/** Only the projection belongs to this dock. Closing it never cancels parent work. */
export function CanvasAgentPanel(p: Props) {
  const { projectId, sessionId, task } = p
  return (
    <BoardPanel
      key={JSON.stringify([projectId, sessionId, task.id, task.revision, task.value.workspaceItemId])}
      {...p}
    />
  )
}

function WorkCard({ work, zh, role, children }: { work: CanvasWorkerSummary; zh: boolean; role?: string; children?: ReactNode }) {
  const label = role ? creativeRoleLabel(role, zh ? 'zh' : 'en') : undefined
  return (
    <article>
      <small>{role && <>{zh ? '子 Agent' : 'Subagent'} · {label} · </>}<span data-work-state={work.state}>{states[work.state][zh ? 0 : 1]}</span></small>
      <p className="board-agent-objective">{work.objective}</p>
      {work.answer && <p>{work.answer}</p>}
      {work.batch && (
        <div className="board-agent-bar">
          <small title={work.batch.changedNodeIds.join(', ')}>
            {zh
              ? `本次更改涉及 ${work.batch.changedNodeIds.length} 个节点`
              : `Nodes changed: ${work.batch.changedNodeIds.length}`}
          </small>
          {work.batch.rolledBack && <small>{zh ? '已撤销' : 'Undone'}</small>}
        </div>
      )}
      {children}
    </article>
  )
}

function BoardPanel(p: Props) {
  const { language, references, task } = p
  const zh = language === 'zh'
  const {
    view,
    result,
    nodes,
    draft,
    setDraft,
    includeShotText,setIncludeShotText,
    pending,
    blockedId,
    canSend,
    readiness,
    checkModel,
    modelReady,
    submit,
    refresh,
    pendingWorkId,
    unknownStop,
    unknownRollback,
  } = useCanvasAgent(p)
  const composing = useRef(false)
  const [ime, setIme] = useState(false)
  const sendKey = useAgentSendKey(zh)
  const hint = useId()
  const modelHint = useId()
  const blocker = readiness?.blockers.find(item => item.scope === 'runtime' || item.scope === 'model')
  const name = zh ? '画板助手' : 'Canvas agent'
  const title = p.boardTitle || task.value.title || task.value.workspaceItemId
  const refreshLabel = zh ? '刷新' : 'Refresh'
  const error = view.type === 'failed' && view.detail
  const attached = references.length > 0
  const activeGroup = result?.workers.find(w => !w.historical && w.batch?.storyboardGroup?.current)?.batch?.storyboardGroup
  const history = result?.workers.filter((work) => work.historical) ?? []
  const share = !!result && currentReferences(p, result.workflowRevision)
  const send = () => {
    if (canSend && !composing.current && !ime) void submit('delegate')
  }
  return (
    <section
      className="board-agent"
      aria-label={name}
      lang={language}
      onKeyDown={(event) => event.stopPropagation()}
      onKeyUp={(event) => event.stopPropagation()}
    >
      <header className="board-agent-bar">
        <div className="board-agent-board" title={[title, p.sessionTitle].filter(Boolean).join(' · ')}>
          {title}{p.sessionTitle && ' · '}{p.sessionTitle}
        </div>
        <button
          className="ghost-button board-agent-refresh"
          type="button"
          disabled={!!pending}
          aria-label={refreshLabel}
          title={refreshLabel}
          onClick={() => { void checkModel(); void refresh('refresh') }}
        >
          <RefreshCw size={14} aria-hidden />
          <span>{pending === 'refresh' ? (zh ? '刷新中…' : 'Refreshing…') : refreshLabel}</span>
        </button>
        {result && (
          <button
            className="ghost-button"
            type="button"
            disabled={!!pending}
            onClick={() => void submit(result.takenOver ? 'release' : 'takeover')}
          >
            {pending === 'takeover' || pending === 'release'
              ? zh
                ? '处理中…'
                : 'Updating…'
              : result.takenOver
                ? zh
                  ? '解除接管'
                  : 'Release'
                : zh
                  ? '停止并接管'
                  : 'Stop and take over'}
          </button>
        )}
      </header>
      {view.type === 'loading' && <output>{zh ? '正在核对画板权限…' : 'Checking board access…'}</output>}
      {view.type === 'other' && (
        <button
          className="ghost-button"
          type="button"
          disabled={!!pending}
          onClick={() => void refresh('select', view.selectionRevision)}
        >
          {pending === 'select'
            ? zh
              ? '正在切换画板…'
              : 'Switching boards…'
            : zh
              ? '将父会话切换到此画板'
              : 'Use this board in the parent session'}
        </button>
      )}
      {!result && <div className="board-agent-spacer" />}
      {result && (
        <div className="board-agent-log" role="log" aria-label={zh ? '本板工作' : 'Work on this board'}>
          {result.delegated?.map(work => <WorkCard key={work.workItemId} work={work} role={work.role} zh={zh} />)}
          {p.api.projectFileWindow && <CanvasPlans api={p.api} language={language} projectId={p.projectId} sessionId={p.sessionId}
            boardId={task.value.workspaceItemId} selectionRevision={result.selectionRevision} locked={!!pending||result.takenOver}
            {...(activeGroup ? {group:activeGroup}: {})}
            selection={{ids:nodes??[],revision:result.workflowRevision,flush:p.beforeSubmit}}/>}
          {!result.delegated?.length && !result.workers.length && <small>{zh ? '此画板暂无助手工作。' : 'No agent work on this board yet.'}</small>}
          {result.workers
            .filter((work) => !work.historical)
            .map((work) => (
              <WorkCard key={work.workItemId} work={work} zh={zh}>
                {canStop(work) && !result.takenOver && (
                  <div className="board-agent-action">
                    {pending === 'stop' && pendingWorkId === work.workItemId ? (
                      <output>{zh ? '正在停止…' : 'Stopping…'}</output>
                    ) : unknownStop(work) ? (
                      <small>{zh ? '停止回执待核对' : 'Stop unconfirmed'}</small>
                    ) : (
                      <button
                        type="button"
                        className="ghost-button"
                        disabled={!!pending || ime}
                        aria-label={`${zh ? '停止此工作' : 'Stop this work'}: ${work.objective}`}
                        onClick={() => void submit('stop', work)}
                      >
                        <Square size={13} aria-hidden />
                        {zh ? '停止此工作' : 'Stop this work'}
                      </button>
                    )}
                  </div>
                )}
                {work.batch && !work.batch.rolledBack && work.state === 'succeeded' && (
                  <div className="board-agent-action">
                    {pending === 'rollback' && pendingWorkId === work.workItemId ? (
                      <output>{zh ? '撤销中…' : 'Undoing…'}</output>
                    ) : unknownRollback(work) ? (
                      <small>{zh ? '撤销回执待核对' : 'Undo unconfirmed'}</small>
                    ) : canRollback(result, work) ? (
                      <button
                        type="button"
                        className="ghost-button"
                        disabled={!!pending || ime}
                        onClick={() => void submit('rollback', work)}
                      >
                        <Undo2 size={14} aria-hidden />
                        {zh ? '撤销本次更改' : 'Undo this change'}
                      </button>
                    ) : (
                      <small>
                        {work.batch.workflowRevision !== result.workflowRevision
                          ? zh
                            ? '画板已变化，无法撤销'
                            : 'Board changed. Undo unavailable.'
                          : zh
                            ? '当前无法撤销'
                            : 'Undo unavailable'}
                      </small>
                    )}
                  </div>
                )}
              </WorkCard>
            ))}
          {history.length > 0 && (
            <details className="board-agent-history" open>
              <summary>
                {zh ? `历史工作（只读）· ${history.length}` : `Work history (read-only) · ${history.length}`}
              </summary>
              {history.map((work) => (
                <WorkCard key={work.workItemId} work={work} zh={zh} />
              ))}
            </details>
          )}
        </div>
      )}
      {view.type === 'failed' && (error || view.unconfirmed || !blockedId) && (
        <p role="alert">
          {error && (zh ? error.messageZh : error.messageEn)}
          {view.unconfirmed === 'stop' &&
            (zh
              ? '未确认停止结果，已阻止重复停止。请刷新核对。'
              : 'Stop unconfirmed. Another stop is blocked. Refresh to check.')}
          {view.unconfirmed === 'rollback' &&
            (zh
              ? '未确认撤销结果，已阻止重复撤销。请刷新核对。'
              : 'Undo unconfirmed. Another undo is blocked. Refresh to check.')}
          {!error &&
            !view.unconfirmed &&
            !blockedId &&
            (zh
              ? '无法核对画板、选区或权限，请刷新后检查。'
              : 'Could not verify the board, selection or permissions. Refresh to check.')}
        </p>
      )}
      {blockedId && pending !== 'delegate' && (
        <p role="alert">
          {zh
            ? '指令回执未确认，已阻止重复发送。请在父会话核对原操作：'
            : 'Instruction unconfirmed. Sending is blocked. Check the original operation in the parent conversation: '}
          {blockedId}
        </p>
      )}
      {!!result?.approvalIds?.length && <CreativeToolApprovals api={p.api} projectId={p.projectId} sessionId={p.sessionId}
        language={zh?'zh':'en'} approvalIds={result.approvalIds} onResolved={()=>refresh('refresh')}/>}
      {attached && (
        <div className="board-agent-bar">
          <span>{zh ? `已附加 ${references.length} 项` : `${references.length} attached`}</span>
          <button className="ghost-button" type="button" disabled={!!pending} onClick={p.clearReferences}>
            {zh ? '清除' : 'Clear'}
          </button>
          {!p.projectId.startsWith('home-canvas-') && <button className="ghost-button" type="button" disabled={!!pending || ime || !share} onClick={p.onParent}
            title={zh ? '仅附加选区到创作助手草稿，不发送指令' : 'Attach only the selection to the assistant draft without sending'}>
            {zh ? '交给创作助手' : 'Attach to assistant draft'}
          </button>}
        </div>
      )}
      {!!nodes?.length && <label className="board-agent-bar">
        <input type="checkbox" checked={includeShotText} disabled={!!pending||!!blockedId}
          onChange={event=>setIncludeShotText(event.currentTarget.checked)}/>
        {zh?'附加所选分镜正文':'Include selected storyboard text'}
      </label>}
      <small id={hint}>
        {result &&
          (result.takenOver
            ? zh
              ? '已由你接管。解除接管不会重发指令。'
              : 'You have control. Releasing will not resend instructions.'
            : !nodes
              ? zh
                ? '选区已变化或不是完整节点，请重新附加。'
                : 'Selection changed. Reattach whole nodes from this board.'
              : nodes.length
                ? zh
                  ? `已选 ${nodes.length} 个节点，更改需确认。`
                  : `Selected nodes (${nodes.length}). Changes require approval.`
                : zh
                  ? '未附加节点，仅可新增提示词节点。'
                  : 'No nodes attached. Only a new prompt node can be added.')}
      </small>
      {!modelReady && <div className="board-agent-bar board-agent-status">
        <output id={modelHint}>{readiness === undefined ? (zh ? '正在检查助手模型…' : 'Checking assistant model…')
          : readiness?.model.state === 'missing' ? (zh ? '未选择助手模型。可先编辑指令，选择模型后发送。' : 'No assistant model selected. Draft your instruction now and choose a model to send it.')
          : blocker ? (zh ? blocker.messageZh : blocker.messageEn)
          : (zh ? '无法确认模型或运行环境，请刷新。' : 'Unable to verify the model or runtime. Refresh to retry.')}</output>
        {p.onOpenSettings && <button className="ghost-button" type="button" onClick={p.onOpenSettings}>{zh ? '助手设置' : 'Assistant settings'}</button>}
      </div>}
      <div className="board-agent-composer">
        <textarea
          maxLength={8000}
          rows={3}
          value={draft}
          readOnly={!!pending || !result || result.takenOver || !!blockedId}
          aria-label={zh ? '画板指令' : 'Canvas instruction'}
          title={sendKey.hint}
          aria-describedby={modelReady ? hint : hint + ' ' + modelHint}
          placeholder={zh ? '输入画板指令…' : 'Enter a board instruction…'}
          onChange={(event) => setDraft(event.target.value)}
          onCompositionStart={() => {
            composing.current = true
            setIme(true)
          }}
          onCompositionEnd={(event) => {
            composing.current = false
            setIme(false)
            setDraft(event.currentTarget.value)
          }}
          onKeyDown={(event) => {
            if (!creativeEnterSends(event, composing.current, sendKey.shortcut)) return
            event.preventDefault()
            if (!event.repeat) send()
          }}
        />
        <div className="board-agent-bar">
          <small>{sendKey.label}</small>
          <button type="button" className="primary-button" disabled={!canSend || ime} onClick={send}>
            <SendHorizontal aria-hidden size={16} />
            {pending === 'delegate' ? (zh ? '提交中…' : 'Submitting…') : zh ? '发送指令' : 'Send instruction'}
          </button>
        </div>
      </div>
    </section>
  )
}
