import type { StoryboardShotPlanReceipt } from '../../../../shared/creative/storyboardPlan'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CreativeApi } from '../../../../shared/creative/contracts'
import { managedContentPreviewUrl } from '../../../../shared/workbench/managedContentLocator'
import type {
  CanvasDelivery,
  CanvasPlanReceipt,
  CanvasPlanRequest,
  CanvasPlanResult,
  CanvasPlanScope,
  CanvasPlanStepState,
} from '../../../../shared/creative/canvasPlan'
import type { CreativeObjectOpener } from './creativeObjectNavigation'
import './CanvasPlans.css'

type Props = CanvasPlanScope & {
  api: CreativeApi
  language: 'zh' | 'en'
  locked: boolean
  onOpen?: CreativeObjectOpener
  group?: StoryboardShotPlanReceipt
  selection?: { ids: readonly string[]; revision: number; flush(): Promise<void> }
}
const labels: Record<CanvasPlanStepState, string> = {
  ready: '待确认',
  blocked: '等待依赖',
  rejected: '未通过预检',
  accepted: '已受理',
  running: '生成中',
  retrieving: '取回中',
  succeeded: '成果已核验',
  failed: '失败',
  cancelled: '已取消',
  unknown: '待核对，不重发',
}
export function CanvasPlans(props: Props) {
  // Creating or undoing a group changes the graph, not the board selection.
  return (
    <PlanList
      key={JSON.stringify([
        props.projectId,
        props.sessionId,
        props.boardId,
        props.selectionRevision,
        props.selection?.revision,
      ])}
      {...props}
    />
  )
}
function reviewableGroup({ group, boardId, selection }: Props, result?: CanvasPlanResult) {
  if (
    !group?.current ||
    group.boardId !== boardId ||
    group.graphRevision !== selection?.revision ||
    group.nodeIds.length !== 3 ||
    new Set(group.nodeIds).size !== 3 ||
    !result ||
    result.workflowId !== group.workflowId ||
    result.workflowRevision !== group.graphRevision ||
    result.plans.some((p) => p.operationId === `storyboard-${group.operationId}`)
  )
    return
  return group
}
function PlanList(props: Props) {
  const { api, projectId, sessionId, boardId, selectionRevision, selection, locked, onOpen } = props
  const zh = props.language === 'zh'
  const [deliveries, setDeliveries] = useState<readonly CanvasDelivery[]>([])
  const [result, setResult] = useState<CanvasPlanResult>()
  const plans = result?.plans ?? [],
    group = reviewableGroup(props, result)
  const [failed, setFailed] = useState(false),
    [busy, setBusy] = useState(false)
  const current = useRef({ selection, group, locked }),
    epoch = useRef(0),
    writing = useRef(false)
  const takeover = useRef(0)
  useLayoutEffect(() => {
    if (locked && !current.current.locked) takeover.current++
    current.current = { selection, group, locked }
  }, [selection, group, locked])
  const run = useCallback(
    async (action: 'list' | 'prepare' | 'shots' | 'confirm' | 'resume' | 'cancel', plan?: CanvasPlanReceipt) => {
      const mutate = action !== 'list'
      if (writing.current || (mutate && current.current.locked)) return
      const token = ++epoch.current,
        scope = { type: 'canvasPlan' as const, projectId, sessionId, boardId, selectionRevision }
      if (mutate) {
        writing.current = true
        setBusy(true)
      }
      try {
        const { selection: captured, group } = current.current,
          beforeFlush = takeover.current
        if (mutate && action !== 'cancel') await captured?.flush()
        if (token !== epoch.current || beforeFlush !== takeover.current) return
        let request: CanvasPlanRequest
        if (action === 'list') request = { ...scope, action }
        else if (action === 'shots') {
          if (!group || current.current.group !== group) return
          request = {
            ...scope,
            action: 'prepare',
            operationId: `storyboard-${group.operationId}`,
            expectedWorkflowRevision: group.graphRevision,
            targetNodeIds: group.nodeIds,
          }
        } else if (action === 'prepare') {
          const latest = current.current.selection
          if (
            !captured?.ids.length ||
            latest?.revision !== captured.revision ||
            JSON.stringify(latest.ids) !== JSON.stringify(captured.ids)
          )
            throw new Error()
          request = {
            ...scope,
            action,
            operationId: crypto.randomUUID(),
            expectedWorkflowRevision: captured.revision,
            targetNodeIds: captured.ids,
          }
        } else if (plan && !plan.historical && action === 'confirm' && plan.fingerprint) {
          request = { ...scope, action, operationId: plan.operationId, fingerprint: plan.fingerprint }
        } else if (plan && !plan.historical && action === 'resume' && plan.canResume)
          request = { ...scope, action, operationId: plan.operationId }
        else if (plan && !plan.historical && action === 'cancel' && plan.canCancel)
          request = { ...scope, action, operationId: plan.operationId }
        else throw new Error()
        const response = await api.creative(request),
          data = response.result as CanvasPlanResult
        if (
          response.error ||
          data?.boardId !== boardId ||
          data.projectId !== projectId ||
          data.sessionId !== sessionId ||
          data.selectionRevision !== selectionRevision ||
          !Array.isArray(data.plans) ||
          data.plans.some(
            (p) =>
              p.workflowId !== data.workflowId ||
              p.boardId !== boardId ||
              p.projectId !== projectId ||
              p.sessionId !== sessionId ||
              !Array.isArray(p.steps),
          )
        )
          throw new Error()
        if (request.action === 'prepare') {
          const prepared = data.plans.find((p) => p.operationId === request.operationId)
          if (
            !prepared ||
            prepared.historical ||
            prepared.selectionRevision !== selectionRevision ||
            prepared.workflowRevision !== request.expectedWorkflowRevision ||
            JSON.stringify(prepared.targetNodeIds) !== JSON.stringify(request.targetNodeIds) ||
            (action === 'shots' && data.workflowId !== group?.workflowId)
          )
            throw new Error()
        }
        if (token === epoch.current) {
          setResult(data)
          setFailed(false)
          if (action === 'list') setDeliveries(data.deliveries ?? [])
        }
      } catch {
        if (token === epoch.current) setFailed(true)
      } finally {
        if (mutate && token === epoch.current) {
          writing.current = false
          setBusy(false)
        }
      }
    },
    [api, projectId, sessionId, boardId, selectionRevision],
  )
  useLayoutEffect(() => {
    writing.current = false
    setBusy(false)
    void run('list')
    return () => {
      epoch.current++
    }
  }, [run])
  useEffect(() => {
    if (
      busy ||
      failed ||
      !plans.some((p) => !p.historical && p.steps.some((s) => ['running', 'accepted', 'retrieving'].includes(s.state)))
    )
      return
    const timer = setTimeout(() => void run('list'), 2500)
    return () => clearTimeout(timer)
  }, [plans, busy, failed, run])
  if (!group && !deliveries.length && !plans.length && !selection?.ids.length && !failed) return null
  return (
    <section className="canvas-plan-list" aria-label={zh ? '工作流' : 'Workflows'}>
      <div className="canvas-plan-row">
        {group && (
          <button
            type="button"
            className="ghost-button"
            disabled={locked || busy || failed}
            onClick={() => void run('shots')}
          >
            {zh ? '预检刚创建的三镜' : 'Review the three new shots'}
          </button>
        )}
        {selection?.ids.length ? (
          <button
            type="button"
            className="ghost-button"
            disabled={locked || busy || failed || selection.ids.length > 32}
            onClick={() => void run('prepare')}
          >
            {zh ? `预检所选生成节点 (${selection.ids.length})` : `Preflight selection (${selection.ids.length})`}
          </button>
        ) : null}
        <button type="button" className="ghost-button" disabled={busy} onClick={() => void run('list')}>
          {zh ? '核对工作流' : 'Refresh workflow'}
        </button>
      </div>
      {failed && (
        <small role="alert">
          {zh ? '请核对选区和最新回执。不会自动重试。' : 'Check the selection and receipts. No automatic retry.'}
        </small>
      )}
      {onOpen &&
        deliveries.map((d) => (
          <article key={d.editProjectId} className="canvas-plan-delivery">
            <strong>
              {zh ? '成片' : 'Export'} · {d.name} · r{d.revision}
            </strong>
            {!d.current && (
              <small>{zh ? '剪辑已有新修改，此为上次导出。' : 'The edit has changed since this export.'}</small>
            )}
            {/* biome-ignore lint/a11y/useMediaCaption: Export receipts have no separate caption track. */}
            <video controls preload="metadata" src={managedContentPreviewUrl(d.contentId)} aria-label={d.name} />
            <div className="canvas-plan-row">
              <button type="button" className="ghost-button" onClick={() => onOpen('task', boardId, projectId)}>
                {zh ? '打开画板' : 'Open board'}
              </button>
              <button
                type="button"
                className="ghost-button"
                onClick={() =>
                  onOpen('edit_project', d.editProjectId, projectId, {
                    kind: 'edit_project',
                    id: d.editProjectId,
                    revision: d.revision,
                  })
                }
              >
                {zh ? '继续剪辑' : 'Continue editing'}
              </button>
            </div>
          </article>
        ))}
      {plans.map((plan) => {
        const done = plan.steps.filter((s) => s.state === 'succeeded' && s.outputRefs.length).length
        const allowed = !locked && !busy && !failed && !plan.historical
        return (
          <details key={plan.operationId} open={!!plan.fingerprint || undefined} data-plan-id={plan.operationId}>
            <summary>
              {plan.historical ? (zh ? '历史工作流' : 'Archived workflow') : zh ? '工作流' : 'Workflow'} · {done}/
              {plan.steps.length} {zh ? '已交付' : 'delivered'}
            </summary>
            <ol>
              {plan.steps.map((step) => (
                <li key={step.nodeId}>
                  <div className="canvas-plan-row">
                    <strong>{step.label}</strong>
                    <small>{zh ? labels[step.state] : step.state}</small>
                    {onOpen && (
                      <button
                        type="button"
                        className="ghost-button"
                        onClick={() =>
                          onOpen('canvas_node', step.nodeId, projectId, {
                            kind: 'canvas_node',
                            id: step.nodeId,
                            parentId: plan.workflowId,
                            revision: plan.workflowRevision,
                            workspaceItemId: boardId,
                          })
                        }
                      >
                        {zh ? '定位' : 'Locate'}
                      </button>
                    )}
                  </div>
                  <small>
                    {step.modelLabel} · {step.nodeId}
                  </small>
                  {step.dependsOn.length > 0 && (
                    <p>
                      {zh ? '依赖' : 'Depends on'}: {step.dependsOn.join(', ')}
                    </p>
                  )}
                  {step.diagnostics.map((d) => (
                    <p key={d}>{d}</p>
                  ))}
                </li>
              ))}
            </ol>
            {plan.diagnostics.map((d) => (
              <p key={d}>{d}</p>
            ))}
            {!plan.historical && plan.fingerprint && (
              <>
                <p>
                  {zh
                    ? `本轮最多调用 ${plan.budget.maxCalls} 次，可能产生费用。`
                    : `Up to ${plan.budget.maxCalls} calls. Charges may apply.`}
                </p>
                <p>
                  {zh ? '可能上传的节点' : 'Possible uploads'}:{' '}
                  {plan.budget.uploadNodeIds.join(', ') || (zh ? '无' : 'None')}
                </p>
                <button
                  type="button"
                  className="primary-button"
                  disabled={!allowed}
                  onClick={() => void run('confirm', plan)}
                >
                  {zh ? '确认执行本轮' : 'Approve this batch'}
                </button>
              </>
            )}
            {plan.cancelRequested && (
              <p>
                {zh
                  ? '已撤回授权。已提交的步骤以原始回执为准。'
                  : 'Approval withdrawn. Check individual runs for final status.'}
              </p>
            )}
            {!plan.historical && plan.canCancel && (
              <button
                type="button"
                className="ghost-button"
                disabled={!allowed}
                onClick={() => void run('cancel', plan)}
              >
                {zh ? '撤回授权并停止' : 'Withdraw and stop'}
              </button>
            )}
            {!plan.historical && plan.canResume && (
              <button
                type="button"
                className="secondary-button"
                disabled={!allowed}
                onClick={() => void run('resume', plan)}
              >
                {zh ? '预检未完成步骤' : 'Review remaining steps'}
              </button>
            )}
          </details>
        )
      })}
    </section>
  )
}
