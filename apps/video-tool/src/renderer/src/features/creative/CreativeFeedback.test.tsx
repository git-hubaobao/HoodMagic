import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { CreativeConversationEvent, CreativeRunState, CreativeSession, CreativeSettings, CreativeSnapshot, CreativeTask, CreativeToolApproval } from '../../../../shared/creative/contracts'
import type { VideoToolApi } from '../../../../shared/video'
import { CreativeConversationMessages } from './CreativeConversationMessages'
import { CreativeTurnActivity, creativeTurnActivityState } from './CreativeTurnActivity'
import { projectCreativeToolSummaries } from './creativeMessageProjection'
import { creativeTaskTree } from './CreativeTaskTree'
import { CreativeProjectSidebar } from './CreativeProjectSidebar'
import { CreativeAssistantSettingsView } from './CreativeAssistantSettingsView'
import { CreativeToolApprovalCard, readCreativeToolApprovalReceipt } from './CreativeToolApprovals'
import { creativeVisibleEffectGates } from './CreativeReconciliation'

const at = '2026-11-10T00:00:00Z', base = { revision: 1, createdAt: at, updatedAt: at }
const event = (sequence: number, turnId = 'turn', sessionId = 'A'): CreativeConversationEvent => ({ projectId: 'P', sessionId, turnId, sequence, partId: `tool-${sequence}`, type: 'tool_summary', state: 'completed', messageZh: `真实摘要${sequence}`, messageEn: `Actual summary ${sequence}` })
const session = (id: string, projectId = 'P'): CreativeSession => ({ ...base, id, projectId, kind: 'session', value: { title: id, workspaceId: `workspace-${id}`, role: 'primary', draft: '', messages: [] } })
const task = (id: string, sessionId?: string, projectId = 'P'): CreativeTask => ({ ...base, id, kind: 'task', projectId, value: { workspaceItemId: `native-${id}`, taskKind: 'canvas', sortOrder: 1, operationId: `operation-${id}`, phase: 'committed', ...(sessionId ? { sessionId } : {}) } })
const approval: CreativeToolApproval = { id: 'approval', revision: 4, projectId: 'P', sessionId: 'A', turnId: 'turn', toolName: 'canvas_apply', summary: { zh: '修改真实画板', en: 'Change the actual canvas' }, status: 'pending', createdAt: at, updatedAt: at }

describe('creative assistant user feedback behaviors', () => {
  it('folds dozens of operations into one activity per loaded turn without dropping the earlier turn or message anchors', () => {
    const tools = [event(1, 'older'), ...Array.from({ length: 45 }, (_, index) => event(index + 2)), { ...event(99), partId: 'tool-20', messageEn: 'Calibrated receipt' }, event(100, 'turn', 'B'), { ...event(101), projectId: 'foreign' }]
    expect(projectCreativeToolSummaries(tools, 'A').filter(item => item.turnId === 'older')).toHaveLength(1)
    const messages = [{ id: 'u-old', role: 'user' as const, text: 'Old input', turnId: 'older', createdAt: at }, { id: 'a-old', role: 'assistant' as const, text: 'Old answer', turnId: 'older', createdAt: at }, { id: 'u', role: 'user' as const, text: 'Current input', turnId: 'turn', createdAt: at }]
    const creative = vi.fn()
    const html = renderToStaticMarkup(<CreativeConversationMessages messages={messages} events={tools} sessionId="A" projectId="P" api={{ creative } as unknown as VideoToolApi} language="en" onCopy={() => {}} onSave={() => {}} onOpen={() => {}} />)
    expect(html.match(/data-testid="creative-turn-activity"/g)).toHaveLength(2)
    expect(html).toContain('45 actions'); expect(html).toContain('data-message-id="a-old"')
    expect(html).not.toContain('data-part-id='); expect(html).not.toContain('100 actions')
    expect(creative).not.toHaveBeenCalled()
  })
  it('keeps running, failed and unknown outcomes readable in the folded activity', () => {
    const completed = event(1), running = { ...event(2), state: 'waiting_tool' as const }, failed = { ...event(3), state: 'failed_before_submit' as const }, unknown = { ...event(4), state: 'reconciliation_required' as const }
    expect(creativeTurnActivityState([completed, running])).toBe('waiting_tool')
    expect(creativeTurnActivityState([completed, failed, running])).toBe('failed_before_submit')
    expect(creativeTurnActivityState([unknown, completed, running])).toBe('reconciliation_required')
    expect(creativeTurnActivityState([completed], { ...event(8), type: 'status', state: 'paused' })).toBe('paused')
    const finished = { ...event(9), type: 'status' as const, state: 'completed' as const }
    expect(creativeTurnActivityState([failed, completed], finished)).toBe('completed')
    expect(creativeTurnActivityState([unknown, failed, completed], finished)).toBe('reconciliation_required')
    const html = renderToStaticMarkup(<CreativeConversationMessages messages={[{ id: 'done', role: 'assistant', text: 'Saved after correcting the parameters', turnId: 'turn', createdAt: at }]} events={[failed, completed, finished]} sessionId="A" projectId="P" api={{ creative: vi.fn() } as unknown as VideoToolApi} language="en" onCopy={() => {}} onSave={() => {}} onOpen={() => {}} />)
    expect(html).toContain('data-activity-state="completed"'); expect(html).toContain('Ended · 1 not submitted')
    expect(html).not.toContain('creative-turn-activity-latest')
    expect(html).not.toContain('data-part-id=')
  })
  it.each(['zh', 'en'] as const)('keeps completed summaries compact and necessary pending feedback readable in %s', language => {
    const creative = vi.fn(), latest = event(1)
    const render = (state: CreativeRunState) => renderToStaticMarkup(<CreativeTurnActivity tools={[{ ...latest, state }]} sessionId="A" turnId="turn" finalTargets={[]} api={{ creative } as unknown as VideoToolApi} language={language} onOpen={() => {}} />)
    const completed = render('completed')
    expect(completed).toContain(language === 'zh' ? '执行活动' : 'Activity')
    expect(completed).toContain(language === 'zh' ? '1 项操作' : '1 action')
    expect(completed).not.toContain('creative-turn-activity-latest')
    expect(completed).not.toContain(language === 'zh' ? latest.messageZh! : latest.messageEn!)
    for (const state of ['submitting', 'running', 'waiting_tool', 'waiting_media', 'stopping', 'waiting_user', 'paused', 'queued', 'interrupted', 'reconciliation_required', 'failed_before_submit'] as const) {
      const html = render(state)
      expect(html).toContain(`data-activity-state="${state}"`)
      expect(html).toContain('creative-turn-activity-latest')
      expect(html).toContain(language === 'zh' ? latest.messageZh! : latest.messageEn!)
    }
    expect(creative).not.toHaveBeenCalled()
  })
  it('nests exact native tasks under their persisted primary session and keeps unknown history at project scope', () => {
    const tasks = [task('a', 'A'), task('b', 'B'), task('old'), task('missing', 'deleted-session'), task('foreign-owner', 'C'), task('foreign-project', 'A', 'Q')]
    const sessions = [session('A'), session('B'), session('C', 'Q')], tree = creativeTaskTree(tasks, sessions, 'P')
    expect(tree.bySession.get('A')?.map(item => item.id)).toEqual(['a'])
    expect(tree.bySession.get('B')?.map(item => item.id)).toEqual(['b'])
    expect(tree.projectTasks.map(item => item.id)).toEqual(['old', 'missing', 'foreign-owner'])
    const snapshot: CreativeSnapshot = { projects: [{ ...base, kind: 'project', id: 'P', value: { title: 'Project', brief: '', lifecycle: 'active', creationMode: 'mixed' } }], sessions, tasks, documents: [], work: [], links: [], events: [], lastSequence: 0 }
    const html = renderToStaticMarkup(<CreativeProjectSidebar snapshot={snapshot} projectId="P" sessionId="B" language="en" busy={false} request={async () => ({})} onSelect={() => {}} onCreate={async () => {}} onCreateSession={async () => {}} onProjectInfo={() => {}} onOpenLifecycle={() => {}} onOpenSettings={() => {}} onImport={() => {}} onError={() => {}} />)
    expect(html).toMatch(/data-testid="creative-session-branch" data-session-id="A"[\s\S]*?data-testid="creative-session-branch" data-session-id="B"/)
    expect(html).not.toMatch(/data-workspace-id=|creative-project-level-works|native-foreign-project/)
  })
  it('exposes automatic and manual review without weakening existing authorization or making a model call', () => {
    const draft: CreativeSettings = { modelId: '', providerId: '', runtimeExecutable: '', inferenceConcurrency: 2, generationBudget: 20, renderConcurrency: 1, creationMode: 'mixed' }
    const actions = { onUpdate: vi.fn(), onSave: vi.fn(), onDiscard: vi.fn(), onRuntime: vi.fn(), onCancel: vi.fn(), onTest: vi.fn() }
    for (const language of ['zh', 'en'] as const) {
      const html = renderToStaticMarkup(<CreativeAssistantSettingsView language={language} runtime={{ state: 'ready', version: '1.19.5' }} draft={draft} busy={false} cancelling={false} dirty={false} catalogState="ready" models={[]} {...actions} />)
      expect(html).toContain('data-value="automatic"')
      expect(html).toContain(language === 'zh' ? '执行审核' : 'Execution review')
      expect(html).toContain(language === 'zh' ? '切换策略不会批准已经等待审核的操作' : 'Changing this setting does not approve actions already awaiting review')
    }
    expect(actions.onTest).not.toHaveBeenCalled(); expect(actions.onUpdate).not.toHaveBeenCalled()
  })
  it('shows direct scoped approve/reject actions and accepts only the exact authoritative receipt', () => {
    const html = renderToStaticMarkup(<CreativeToolApprovalCard item={approval} api={{ creative: vi.fn() }} language="en" refresh={async () => []} onResolved={async () => {}} />)
    expect(html).toContain('Approve action'); expect(html).toContain('Reject action'); expect(html).not.toContain('<input')
    expect(html).toContain('Canvas action'); expect(html).toContain('Awaiting review'); expect(html).toContain(approval.summary.en)
    expect(html).not.toContain('<small>'); expect(html).not.toContain('canvas_apply')
    const input = { projectId: 'P', sessionId: 'A', approvalId: 'approval', expectedRevision: 4, decision: 'approve' as const }, receipt = { ...approval, revision: 5, status: 'approved' as const }
    expect(readCreativeToolApprovalReceipt({ result: receipt }, input)).toEqual(receipt)
    for (const patch of [{ sessionId: 'B' }, { projectId: 'Q' }, { revision: 4 }, { status: 'rejected' }]) expect(() => readCreativeToolApprovalReceipt({ result: { ...receipt, ...patch } }, input)).toThrow('receipt_mismatch')
    const interrupted = renderToStaticMarkup(<CreativeToolApprovalCard item={{ ...approval, status: 'interrupted' }} api={{ creative: vi.fn() }} language="zh" refresh={async () => []} onResolved={async () => {}} />)
    expect(interrupted).not.toContain('<button'); expect(interrupted).toContain('请发送新的明确指令')
  })
  it('shows only unknown gates belonging to this actual project/session or one of its exact works', () => {
    const gate = (id: string, projectId: string, level: string, targetId: string) => ({ ...base, id, kind: 'operation' as const, projectId, value: { active: true, level, targetId } })
    expect(creativeVisibleEffectGates([gate('project', 'P', 'project', 'P'), gate('session', 'P', 'session', 'A'), gate('work', 'P', 'work', 'actual-work'), gate('foreign-session', 'P', 'session', 'B'), gate('foreign-project', 'Q', 'project', 'Q')], 'P', 'A', ['actual-work']).map(item => item.id)).toEqual(['project', 'session', 'work'])
  })
})
