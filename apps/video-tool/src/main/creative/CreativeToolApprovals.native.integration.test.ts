import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { AnimationApi } from '../../shared/animation/contracts'
import type { CreativeToolApproval } from '../../shared/creative/contracts'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeProjectService } from './CreativeProjectService'
// @ts-expect-error Reusable local model protocol fixture intentionally lives outside the application TS project.
import { startCreativeHarnessFixture } from '../../../../../scripts/creative-harness-fixture.mjs'
// @ts-expect-error Existing official-runtime reply parser intentionally lives outside the application TS project.
import { creativeScenarioReplies } from '../../../../../scripts/creative-harness-e2e-scenario.mjs'
// @ts-expect-error Test-only deterministic discovery choices use actual Main receipts.
import { createRuntimeDiscoveryFixture } from '../../../../../scripts/creative-runtime-discovery-fixture.mjs'

const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })
const poll = async (read: () => Promise<boolean>) => { const end = Date.now() + 90000; while (!await read()) { if (Date.now() > end) throw new Error('native_tool_review_timeout'); await new Promise(resolve => setTimeout(resolve, 30)) } }
type FixtureContext = { userText: string; body: { messages: { role: string; tool_calls?: { id: string; function: { name: string } }[] }[] }; call(name: string, args: Record<string, unknown>): { id: string; function: { name: string; arguments: string } } }

describe('embedded agent + Main durable tool review', () => {
  it('waits with zero side effects, approves A and rejects B in their owning sessions without replaying either input', async () => {
    const observed: { tool: string; receipt: Record<string, unknown> }[] = [], discover = createRuntimeDiscoveryFixture()
    const fixture = await startCreativeHarnessFixture({ delayMs: 15, scenario: { selectCalls: async (context: FixtureContext) => {
      if (!context.userText.includes('FIXTURE_TOOL_REVIEW')) return []
      const messages = context.body.messages, lastUser = messages.map(message => message.role).lastIndexOf('user'), calls = messages.slice(lastUser + 1).flatMap(message => message.tool_calls ?? []), replies = creativeScenarioReplies(context.body)
      for (const call of calls) { const receipt = replies.get(call.id); if (receipt && !observed.some(item => item.receipt.operationId === receipt.operationId)) observed.push({ tool: call.function.name, receipt }) }
      if (calls.some(call => call.function.name === 'project_document')) return []
      const discovery = discover(context.body, context.call, 'project_document')
      if (discovery) return [discovery]
      const session = context.userText.includes('REVIEW_REJECT_B') ? 'B' : 'A'
      const args = { title: `Reviewed ${session}`, text: `Actual editable original ${session}`, expectedRevision: 0 }, selected = context.call('project_document', args)
      selected.function.arguments = JSON.stringify({ input: args }); return [selected]
    } } }); cleanup.push(() => fixture.close())
    const parent = path.resolve('../../tmp/creative-assistant-feedback-2026-11-10/native-review'); await mkdir(parent, { recursive: true })
    const root = await mkdtemp(path.join(parent, 'profile-')), repository = new SqliteGenerationRepository(path.join(root, 'generation.sqlite')); cleanup.push(() => repository.close())
    const projects = new CreativeProjectService(repository, new VideoToolDataStore(path.join(root, 'data.json')))
    const created = await projects.createProject({ operationId: 'project', title: 'Actual runtime review', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
    const b = await projects.createSession({ operationId: 'session-b', projectId: created.projectId, title: 'Review B' }) as { sessionId: string }
    const service = new CreativeHarnessService({ projects, directory: path.join(root, 'creative'), ports: {}, animation: {} as AnimationApi,
      extensions: new CreativeExtensions({ projects, root: path.join(root, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }),
      resolveModel: async settings => {
        requireFixtureAgentModel(settings.modelId)
        return { binding: { providerId: 'local-protocol-fixture', modelId: 'fixture-agent', protocol: 'chat_completions', toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 32000 }, transport: ({ body, signal }) => fetch(`${fixture.origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal }) }
      },
      runtimeCheck: async () => ({ installed: true, state: 'ready', version: '1.19.5' }),
    }); cleanup.push(() => service.close()); await service.initialize()
    await service.request({ type: 'saveSettings', operationId: 'manual', expectedRevision: 0, settings: { ...(await service.settings()).settings, modelId: 'fixture-agent', reviewPolicy: 'manual' } })
    await service.request({ type: 'send', operationId: 'review-input-a', sessionId: created.sessionId, text: 'FIXTURE_TOOL_REVIEW REVIEW_APPROVE_A: save the actual document after structured approval.' })
    await service.request({ type: 'send', operationId: 'review-input-b', sessionId: b.sessionId, text: 'FIXTURE_TOOL_REVIEW REVIEW_REJECT_B: user will reject this action.' })
    const list = async (sessionId: string) => (await service.request({ type: 'toolApprovals', projectId: created.projectId, sessionId })).result as CreativeToolApproval[]
    await poll(async () => {
      for (const id of ['review-input-a', 'review-input-b']) {
        const turn = await projects.get('operation', id)
        if (turn && ['failed_before_submit', 'failed', 'reconciliation_required'].includes(String(turn.value.phase))) {
          throw new Error(`native_tool_review_unavailable:${id}:${turn.value.phase}:${(turn.value.error as { code?: string } | undefined)?.code}`)
        }
      }
      return (await list(created.sessionId)).length === 1 && (await list(b.sessionId)).length === 1
    })
    const aApproval = (await list(created.sessionId))[0]!, bApproval = (await list(b.sessionId))[0]!
    expect(await projects.list('document', created.projectId)).toEqual([])
    expect((await service.readiness({ sessionId: created.sessionId })).run.state).toBe('waiting_user')
    expect((await service.readiness({ sessionId: b.sessionId })).run.state).toBe('waiting_user')
    expect(aApproval.turnId).toBe('review-input-a'); expect(bApproval.turnId).toBe('review-input-b')
    await service.request({ type: 'resolveToolApproval', operationId: 'approve-a', projectId: created.projectId, sessionId: created.sessionId, approvalId: aApproval.id, expectedRevision: aApproval.revision, decision: 'approve' })
    await poll(async () => (await projects.get('operation', 'review-input-a'))?.value.phase === 'completed')
    expect(await list(b.sessionId)).toHaveLength(1)
    const original = (await projects.list('document', created.projectId))[0]!
    expect(original.value).toMatchObject({ title: 'Reviewed A', text: 'Actual editable original A', sourceSessionId: created.sessionId })
    await service.request({ type: 'resolveToolApproval', operationId: 'reject-b', projectId: created.projectId, sessionId: b.sessionId, approvalId: bApproval.id, expectedRevision: bApproval.revision, decision: 'reject' })
    await poll(async () => (await projects.get('operation', 'review-input-b'))?.value.phase === 'completed')
    expect(await projects.list('document', created.projectId)).toHaveLength(1)
    expect(await service.gates.list(created.projectId)).toEqual([])
    expect(fixture.evidence.flatMap((request: { emittedToolNames: string[] }) => request.emittedToolNames).filter((name: string) => name === 'project_document')).toHaveLength(2)
    const beforeRestart = fixture.evidence.length
    await service.close()
    const restarted = new CreativeHarnessService({ ...service.d }); cleanup.push(() => restarted.close()); await restarted.initialize()
    expect(fixture.evidence).toHaveLength(beforeRestart)
    expect((await projects.get('document', original.id))!.value.text).toBe('Actual editable original A')
    expect((await restarted.toolApprovals.list(created.projectId, created.sessionId, true))[0]!.status).toBe('approved')
    expect((await restarted.toolApprovals.list(created.projectId, b.sessionId, true))[0]!.status).toBe('rejected')
    const output = path.resolve(process.env.HOODMAGIC_CREATIVE_TEST_OUTPUT ? path.join(process.env.HOODMAGIC_CREATIVE_TEST_OUTPUT, 'native-tool-approvals') : '../../output/creative-assistant-feedback-2026-11-10'); await mkdir(output, { recursive: true })
    await writeFile(path.join(output, 'native-tool-review-proof.json'), JSON.stringify({ status: 'Passed', evidenceClass: 'Actual embedded agent + reused local model protocol fixture + production Main Harness and SQLite. No packaged App or paid-provider claims.', profileDirectory: root, projectId: created.projectId, sessionIds: [created.sessionId, b.sessionId], reviews: [aApproval, bApproval], inputOperations: ['review-input-a', 'review-input-b'], zeroWritesBeforeApproval: true, original: { id: original.id, revision: original.revision, text: original.value.text }, rejectionWrites: 0, unknownGates: 0, automaticResubmissions: 0, requestsBeforeRestart: beforeRestart, requestsAfterRestart: fixture.evidence.length, observed, fixtureEvidence: fixture.evidence, paidRequests: 0 }, null, 2))
  }, 120000)
})

function requireFixtureAgentModel(modelConfigId: string): void {
  if (modelConfigId !== 'fixture-agent') throw new Error('Select the explicit local fixture Agent model configuration.')
}
