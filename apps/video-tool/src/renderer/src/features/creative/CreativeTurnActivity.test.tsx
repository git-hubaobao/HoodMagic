import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { CreativeConversationEvent, CreativeRunState } from '../../../../shared/creative/contracts'
import type { VideoToolApi } from '../../../../shared/video'
import { CreativeTurnActivity } from './CreativeTurnActivity'
import { creativeActivitySteps, creativeTurnExecutionPresentation, creativeVisibleActivitySteps } from './creativeRuntimePresentation'

const event = (sequence: number, state: CreativeRunState = 'completed', tool = 'project_context_read'): CreativeConversationEvent => ({ projectId: 'P', sessionId: 'A', turnId: 'turn', sequence, partId: `part-${sequence}`, type: 'tool_summary', state, tool, messageZh: '安全摘要', messageEn: 'Safe summary', activity: { action: { zh: '读取项目资料内容', en: 'Read project record contents' }, object: { zh: '镜头清单', en: 'Shot list' }, category: 'read' } })
const scope = { sessionId: 'A', turnId: 'turn', language: 'en' as const }

describe('turn execution activity projection', () => {
  it('uses current exact execution state and preserves unresolved operations over a final successful reply', () => {
    const completed = event(1), execution = { sessionId: 'A', turnId: 'turn', state: 'running' as const }
    expect(creativeTurnExecutionPresentation({ ...scope, tools: [completed], execution })).toMatchObject({ state: 'running', dynamic: true, action: 'Processing your request' })
    expect(creativeTurnExecutionPresentation({ ...scope, tools: [event(2, 'reconciliation_required'), completed], status: { ...event(3), type: 'status' }, execution: { ...execution, state: 'completed' } })).toMatchObject({ state: 'reconciliation_required', phase: 'reconciliation_required', dynamic: false })
  })

  it('distinguishes active work, review, decision, media, known failure and a confirmed stop without inferring from pause', () => {
    const project = (state: CreativeRunState, patch = {}) => creativeTurnExecutionPresentation({ ...scope, tools: [event(1)], execution: { sessionId: 'A', turnId: 'turn', state, ...patch } })
    expect(project('waiting_tool')).toMatchObject({ phase: 'waiting_tool', dynamic: true })
    expect(project('waiting_media')).toMatchObject({ phase: 'waiting_media', dynamic: true, label: 'Waiting for media' })
    expect(project('waiting_user', { waitingReason: 'approval' })).toMatchObject({ phase: 'approval', dynamic: false, label: 'Waiting for review' })
    expect(project('waiting_user', { waitingReason: 'decision' })).toMatchObject({ phase: 'decision', dynamic: false, label: 'Waiting for your decision' })
    expect(project('waiting_user')).toMatchObject({ phase: 'waiting_user', label: 'Waiting for you' })
    expect(project('paused')).toMatchObject({ phase: 'paused', label: 'Paused' })
    expect(project('paused', { outcome: 'stopped' })).toMatchObject({ phase: 'stopped', dynamic: false, label: 'Stopped' })
    expect(project('failed')).toMatchObject({ phase: 'failed', dynamic: false, label: 'Failed' })
    expect(project('failed_before_submit')).toMatchObject({ label: 'Not submitted' })
  })

  it('isolates tool, status, execution and error facts by exact session and turn', () => {
    const error = { code: 'model_failed', scope: 'model' as const, retryable: false, messageZh: '安全错误', messageEn: 'Safe error' }
    const result = creativeTurnExecutionPresentation({ ...scope, tools: [event(1), { ...event(2, 'failed'), sessionId: 'B' }, { ...event(3, 'reconciliation_required'), turnId: 'other' }], status: { ...event(4, 'failed'), sessionId: 'B' }, execution: { sessionId: 'B', turnId: 'turn', state: 'failed', error } })
    expect(result).toMatchObject({ state: 'completed', phase: 'completed', dynamic: false, error: undefined })
    expect(result.tools).toHaveLength(1)
    const wrongTurn = creativeTurnExecutionPresentation({ ...scope, tools: [event(1)], execution: { sessionId: 'A', turnId: 'other', state: 'failed', error } })
    expect(wrongTurn.error).toBeUndefined()
    expect(wrongTurn.state).toBe('completed')
  })

  it('retains the last confirmed action while reconnecting without depicting it as live execution', () => {
    const result = creativeTurnExecutionPresentation({ ...scope, tools: [{ ...event(1, 'waiting_tool'), activity: { action: { zh: '修改画板', en: 'Edit canvas' }, object: { zh: '开场', en: 'Opening' }, category: 'write' } }], execution: { sessionId: 'A', turnId: 'turn', state: 'waiting_tool', synchronizing: true } })
    expect(result).toMatchObject({ state: 'waiting_tool', phase: 'waiting_tool', dynamic: false, label: 'Synchronizing · Last confirmed state', action: 'Edit canvas · Opening' })
  })

  it('uses only Main current unresolved operation identities for current blocking while retaining every original outcome', () => {
    const original = event(1, 'reconciliation_required')
    const base = { ...scope, tools: [original, event(2)], execution: { sessionId: 'A', turnId: 'turn', state: 'running' as const, unresolvedOperationIds: [] as readonly string[] } }
    expect(creativeTurnExecutionPresentation(base)).toMatchObject({ state: 'running', dynamic: true, tools: [original, event(2)] })
    expect(creativeTurnExecutionPresentation({ ...base, execution: { ...base.execution, unresolvedOperationIds: ['part-1'] } })).toMatchObject({ state: 'reconciliation_required', dynamic: false })
    expect(creativeTurnExecutionPresentation({ ...base, execution: { ...base.execution, unresolvedOperationIds: ['a-new-gate-operation'] } })).toMatchObject({ state: 'running', dynamic: true })
  })

  it('coalesces only consecutive completed reads with matching safe action and object while preserving every receipt', () => {
    const write = { ...event(5), tool: 'canvas_apply', activity: { action: { zh: '修改画板', en: 'Edit canvas' }, category: 'write' as const } }
    const tools = [event(1), event(2), { ...event(3), activity: { ...event(3).activity!, object: { zh: '角色', en: 'Characters' } } }, event(4, 'failed_before_submit'), write, { ...write, sequence: 6, partId: 'part-6' }, event(7, 'reconciliation_required'), event(8, 'waiting_media'), event(9)]
    const steps = creativeActivitySteps(tools)
    expect(steps).toHaveLength(8)
    expect(steps[0]?.events.map(item => item.sequence)).toEqual([1, 2])
    expect(steps.flatMap(step => step.events)).toEqual(tools)
    expect(steps.filter(step => step.latest.state !== 'completed')).toHaveLength(3)
  })

  it('limits visible long successful history while keeping all unresolved and failure steps visible and auditable', () => {
    const tools = Array.from({ length: 100 }, (_, index) => ({ ...event(index + 1), tool: 'canvas_apply', activity: { action: { zh: '修改画板', en: 'Edit canvas' }, category: 'write' as const } }))
    tools[1] = { ...tools[1]!, state: 'failed_before_submit' }
    tools[2] = { ...tools[2]!, state: 'reconciliation_required' }
    const steps = creativeActivitySteps(tools), { earlier, visible } = creativeVisibleActivitySteps(steps)
    expect(earlier).toHaveLength(90); expect(visible).toHaveLength(10)
    expect(visible.map(step => step.latest.sequence)).toEqual([2, 3, 93, 94, 95, 96, 97, 98, 99, 100])
    expect([...earlier, ...visible].flatMap(step => step.events).map(item => item.sequence).sort((a, b) => a - b)).toEqual(tools.map(item => item.sequence))
    expect(creativeActivitySteps(Array.from({ length: 100 }, (_, index) => event(index + 1)))).toHaveLength(1)
  })

  it.each(['zh', 'en'] as const)('keeps collapsed current work and the real motion flag visible without mounting history or making API reads in %s', language => {
    const creative = vi.fn(), api = { creative } as unknown as VideoToolApi
    const render = (state: CreativeRunState, tools: readonly CreativeConversationEvent[] = []) => renderToStaticMarkup(<CreativeTurnActivity tools={tools} sessionId="A" turnId="turn" execution={{ sessionId: 'A', turnId: 'turn', state }} finalTargets={[]} api={api} language={language} onOpen={() => {}} />)
    for (const state of ['running', 'waiting_tool', 'waiting_media', 'stopping'] as const) {
      const html = render(state)
      expect(html).toContain('data-execution-dynamic="true"'); expect(html).toContain('role="status"')
      expect(html).toContain('creative-turn-activity-latest'); expect(html).not.toContain('data-part-id=')
      expect(html).not.toContain('data-testid="creative-execution-step"')
    }
    for (const state of ['completed', 'waiting_user', 'queued', 'paused', 'failed', 'reconciliation_required'] as const) expect(render(state)).toContain('data-execution-dynamic="false"')
    const activeTool = render('waiting_tool', [{ ...event(1, 'waiting_tool', 'canvas_create_nodes'), activity: { action: { zh: '添加画板节点', en: 'Add canvas nodes' }, object: { zh: '开场镜头', en: 'Opening shot' }, category: 'write' } }])
    expect(activeTool).toContain(language === 'zh' ? '添加画板节点 · 开场镜头' : 'Add canvas nodes · Opening shot')
    expect(activeTool).not.toContain('canvas_create_nodes')
    expect(creative).not.toHaveBeenCalled()
  })
})
