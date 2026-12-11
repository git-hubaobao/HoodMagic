import { useEffect, useRef, useState } from 'react'
import type { CanvasOriginalRetryEntry } from '../../../../shared/creative/contracts'
import type { VideoToolApi } from '../../../../shared/video'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'

type Props = Readonly<{
  api: VideoToolApi
  projectId: string
  sessionId: string
  language: string
  receiptSequence: number
  onApplied: () => Promise<void>
}>

function entries(raw: unknown): readonly CanvasOriginalRetryEntry[] {
  if (!Array.isArray(raw)) return []
  return raw.filter((value): value is CanvasOriginalRetryEntry => {
    if (!value || typeof value !== 'object') return false
    const { originalOperationId, turnId, operationRevision, workflowId, graphRevision } = value
    return [originalOperationId, turnId, workflowId].every(id => typeof id === 'string' && id.length > 0) &&
      Number.isSafeInteger(operationRevision) && operationRevision > 0 &&
      Number.isSafeInteger(graphRevision) && graphRevision >= 0
  })
}

/** Main supplies the only eligible original operations. This never constructs
 * new graph arguments and does not offer retry for generic unknown effects. */
export function CreativeOriginalCanvasRetry({ api, projectId, sessionId, language, receiptSequence, onApplied }: Props) {
  const [rows, setRows] = useState<readonly CanvasOriginalRetryEntry[]>([])
  const [active, setActive] = useState<string | undefined>(undefined)
  const [notice, setNotice] = useState('')
  const admission = useRef<string | undefined>(undefined)
  const alive = useRef(false)
  const inspectEpoch = useRef(0)
  const c = (zh: string, en: string) => language.startsWith('zh') ? zh : en
  const inspect = async () => {
    const response = await api.creative({ type: 'inspectCanvasOriginal', projectId, sessionId })
    return entries(response.result)
  }
  useEffect(() => {
    alive.current = true
    let current = true
    const epoch = ++inspectEpoch.current
    void inspect().then(value => { if (current && epoch === inspectEpoch.current && !admission.current) setRows(value) }).catch(() => {
      if (current && epoch === inspectEpoch.current && !admission.current) setRows([])
    })
    return () => { current = false; alive.current = false }
  }, [api, projectId, sessionId, receiptSequence])

  const retry = async (row: CanvasOriginalRetryEntry) => {
    if (admission.current) return
    inspectEpoch.current++
    admission.current = row.originalOperationId
    setActive(row.originalOperationId)
    setNotice('')
    try {
      await workspaceLeaveBarrier.prepare('workspace')
      if (!alive.current) return
      const fresh = (await inspect()).find(value => value.originalOperationId === row.originalOperationId)
      if (!alive.current) return
      if (!fresh || fresh.operationRevision !== row.operationRevision || fresh.graphRevision !== row.graphRevision) {
        setNotice(c('原命令或画板版本已变化，请重新核对。', 'The original command or board revision changed. Check it again.'))
        return
      }
      const reply = await api.creative({ type: 'retryCanvasOriginal', projectId, sessionId, originalOperationId: row.originalOperationId, expectedOperationRevision: row.operationRevision })
      if (!reply.result) throw new Error('original_canvas_retry_missing_receipt')
      if (!alive.current) return
      setRows(value => value.filter(item => item.originalOperationId !== row.originalOperationId))
      setNotice(c('已收到原命令回执。', 'Original command receipt received.'))
      await onApplied().catch(() => {})
    } catch {
      if (alive.current) setNotice(c('尚未收到明确回执，请先核对原命令。未自动重发。', 'No confirmed receipt. Check the original command first. No automatic resend was made.'))
    } finally {
      admission.current = undefined
      if (alive.current) {
        setActive(undefined)
        // Recheck only. An uncertain reply must not trigger a second write.
        const epoch = ++inspectEpoch.current
        void inspect().then(value => { if (alive.current && epoch === inspectEpoch.current && !admission.current) setRows(value) }).catch(() => {
          if (alive.current && epoch === inspectEpoch.current && !admission.current) setRows([])
        })
      }
    }
  }

  if (!rows.length && !notice) return null
  return <section className="creative-turn-review" aria-label={c('原画板命令', 'Original Canvas commands')}>
    {rows.map(row => <div className="creative-row" key={row.originalOperationId}>
      <small>{c('已确认这条画板命令尚未派发。', 'This Canvas command is confirmed not dispatched.')}</small>
      <button type="button" disabled={!!active} onClick={() => { void retry(row) }}>
        {active === row.originalOperationId ? c('核对中…', 'Checking…') : c('重试原画板命令', 'Retry original Canvas command')}
      </button>
    </div>)}
    {notice ? <output>{notice}</output> : null}
  </section>
}
