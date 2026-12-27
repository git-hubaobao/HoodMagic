import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { CreativeSnapshot } from '../../../../shared/creative/contracts'
import { CreativeWorkCard } from './CreativeWorkCard'

const work = (value: CreativeSnapshot['work'][number]['value']): CreativeSnapshot['work'][number] => ({
  id: 'work-fixture', kind: 'work', projectId: 'project-fixture', revision: 1, createdAt: '', updatedAt: '', value,
})
const render = (value: CreativeSnapshot['work'][number]['value'], language: 'zh' | 'en' = 'zh') =>
  renderToStaticMarkup(<CreativeWorkCard work={work(value)} language={language} onControl={() => {}} />)

describe('worker card durable evidence', () => {
  it('explains failed or uncertain work without displaying private diagnostics or suggesting a retry', () => {
    expect(render({ state: 'failed', error: 'canvas_production_plan_missing' })).toContain('生成尚未开始')
    expect(render({ state: 'failed', error: 'delivery_check_failed' }, 'en')).toContain('Check the saved work')
    const unknown = render({ state: 'reconciliation_required', error: 'private diagnostic' })
    expect(unknown).toContain('避免重复提交')
    expect(unknown).not.toContain('private diagnostic')
    expect(render({ state: 'succeeded', error: 'goal_conditions_incomplete' })).not.toContain('data-work-evidence="issue"')
  })

  it('shows the actual running work timestamp and unique saved receipts without exposing contents or claiming delivery', () => {
    const html = render({ state: 'running', startedAt: '2026-11-21T12:00:00.000Z', deliveries: [
      { operationId: 'receipt-a', state: 'reconciliation_required', secretNote: 'Do not project' },
      { operationId: 'receipt-a', state: 'reconciliation_required' }, { operationId: 'receipt-b', state: 'queued' },
      { state: 'unknown' }, { operationId: '' },
    ] })
    expect(html).toContain('data-work-state="running"')
    expect(html).toMatch(/datetime="2026-11-21T12:00:00\.000Z"/i)
    expect(html).toContain('已记录 2 条回执')
    expect(html).not.toContain('receipt-a')
    expect(html).not.toContain('Do not project')
    expect(html).not.toContain('data-work-state="succeeded"')
  })

  it('shows a scoped review and ignores an old start timestamp once the work was requeued', () => {
    const html = render({ state: 'queued', startedAt: '2026-11-21T12:00:00.000Z', reviewRequired: true }, 'en')
    expect(html).toContain('Review the updated decision')
    expect(html).not.toContain('Started:')
    expect(html).not.toContain('data-work-evidence="receipts"')
  })
})
