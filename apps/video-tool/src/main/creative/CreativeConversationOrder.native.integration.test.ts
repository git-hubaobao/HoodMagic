import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { afterEach, describe, expect, it } from 'vitest'
import type { AnimationApi } from '../../shared/animation/contracts'
import type { CreativeConversationEvent, CreativeMessage, CreativeResponse, CreativeToolApproval } from '../../shared/creative/contracts'
import type { CreativeReviewLocation } from '../../shared/creative/reviewLocations'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeProjectService } from './CreativeProjectService'
import type { AgentModelTransport } from './runtime/contracts'
// @ts-expect-error Reusable local model fixtures live outside the application TS project.
import { creativeScenarioReplies } from '../../../../../scripts/creative-harness-e2e-scenario.mjs'
// @ts-expect-error Reusable local model fixtures live outside the application TS project.
import { createRuntimeDiscoveryFixture } from '../../../../../scripts/creative-runtime-discovery-fixture.mjs'

const executable = process.env.HOODMAGIC_OPENCODE_EXE
const turnId = 'native-conversation-order'
const tool = 'project_document'
const textA = 'A: preparing the document.'
const textB = 'B: the document is saved.'
const document = { title: 'Conversation order fixture', text: 'Editable test original.', expectedRevision: 0 }

type ScriptedCall = { id: string; type: 'function'; function: { name: string; arguments: string } }
type ModelRequest = { stage: 'discovery' | 'text-tool' | 'text-after-tool' | 'unexpected'; tool?: string }
type EventPage = { events: readonly CreativeConversationEvent[]; lastSequence: number }

const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
})

async function until<T>(label: string, observe: () => Promise<T | undefined>): Promise<T> {
  const deadline = Date.now() + 25_000
  while (Date.now() < deadline) {
    const value = await observe()
    if (value !== undefined) return value
    await delay(30)
  }
  throw new Error(`Timed out reading ${label} from Main`)
}

function result<T>(response: CreativeResponse): T {
  expect(response.error).toBeUndefined()
  expect(response.result).toBeDefined()
  return response.result as T
}

function scriptModel() {
  const discover = createRuntimeDiscoveryFixture() as (body: Record<string, unknown>, call: (name: string, args: Record<string, unknown>) => ScriptedCall, name: string) => ScriptedCall | undefined
  const requests: ModelRequest[] = []
  const failures: string[] = []
  let releaseB = () => {}
  const finishB = new Promise<void>(resolve => { releaseB = resolve })
  const transport: AgentModelTransport = async ({ body }) => {
    try {
      expect(body.stream).toBe(true)
      const requestNumber = requests.length + 1
      const call = (name: string, input: Record<string, unknown>): ScriptedCall => ({ id: `call_order_${requestNumber}`, type: 'function', function: { name, arguments: JSON.stringify({ input }) } })
      const previousWrite = requests.find(request => request.stage === 'text-tool')
      const completedB = requests.some(request => request.stage === 'text-after-tool')
      expect(completedB).toBe(false)
      let selected: ScriptedCall | undefined
      let content: string | undefined
      let stage: ModelRequest['stage']
      if (previousWrite) {
        const receipt = creativeScenarioReplies(body).get(previousWrite.tool)
        expect(receipt).toMatchObject({ state: 'completed', result: { revision: 1 } })
        content = textB
        stage = 'text-after-tool'
      } else {
        selected = discover(body, call, tool)
        stage = 'discovery'
        if (!selected) {
          selected = call(tool, document)
          content = textA
          stage = 'text-tool'
        }
      }
      requests.push({ stage, ...(selected ? { tool: selected.id } : {}) })
      const base = { id: `chatcmpl_order_${requestNumber}`, object: 'chat.completion.chunk', created: 1_800_000_000, model: body.model }
      const encoder = new TextEncoder()
      let canceled = false
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          const chunk = (delta: Record<string, unknown>, finishReason: string | null = null) => {
            const usage = finishReason ? { usage: { prompt_tokens: 120, completion_tokens: 40, total_tokens: 160 } } : {}
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta, finish_reason: finishReason }], ...usage })}\n\n`))
          }
          chunk({ role: 'assistant' })
          if (content) chunk({ content })
          if (selected) chunk({ tool_calls: [{ index: 0, ...selected }] })
          if (stage === 'text-after-tool') await finishB
          if (canceled) return
          chunk({}, selected ? 'tool_calls' : 'stop')
          controller.enqueue(encoder.encode('data: [DONE]\n\n'))
          controller.close()
        },
        cancel() { canceled = true },
      })
      return new Response(stream, { headers: { 'content-type': 'text/event-stream' } })
    } catch (error) {
      requests.push({ stage: 'unexpected' })
      // Record only the failure category. Provider requests contain runtime instructions.
      failures.push(error instanceof Error ? error.name : 'unknown')
      return new Response(JSON.stringify({ error: { message: 'Conversation order fixture rejected an unexpected request' } }), { status: 400, headers: { 'content-type': 'application/json' } })
    }
  }
  return { transport, requests, failures, releaseB }
}

function openMain(root: string, transport: AgentModelTransport) {
  const repository = new SqliteGenerationRepository(path.join(root, 'generation.sqlite'))
  const projects = new CreativeProjectService(repository, new VideoToolDataStore(path.join(root, 'data.json')))
  const service = new CreativeHarnessService({
    projects, directory: path.join(root, 'creative'), ports: {}, animation: {} as AnimationApi,
    extensions: new CreativeExtensions({ projects, root: path.join(root, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }),
    resolveModel: async settings => {
      expect(settings.modelId).toBe('fixture-agent')
      return { binding: { providerId: 'local-order-fixture', modelId: 'fixture-agent', protocol: 'chat_completions', toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 32000 }, transport }
    },
    runtimeExecutable: async () => executable!,
    runtimeCheck: async () => ({ installed: true, state: 'ready', version: '1.19.5' }),
  })
  let closed: Promise<void> | undefined
  const close = () => closed ??= (async () => { try { await service.close() } finally { await repository.close() } })()
  cleanup.push(close)
  return { projects, service, close }
}

function evidenceEvent(event: CreativeConversationEvent | undefined) {
  if (!event) return undefined
  const { sequence, type, partId, messageId, ordered, final, state, tool } = event
  return { sequence, type, partId, messageId, ordered, final, state, tool }
}

describe.skipIf(!executable)('production Main conversation order with official OpenCode', () => {
  it('keeps streamed text A, the actual tool and streamed text B in order after a cold reopen', async () => {
    const fixture = scriptModel()
    const parent = path.resolve('../../tmp/creative-conversation-order-native')
    await mkdir(parent, { recursive: true })
    const root = await mkdtemp(path.join(parent, 'profile-'))
    const output = path.resolve(process.env.HOODMAGIC_CREATIVE_TEST_OUTPUT ?? '../../output/creative-conversation-order-native')
    await mkdir(output, { recursive: true })
    const main = openMain(root, fixture.transport)
    cleanup.push(async () => fixture.releaseB())
    const proof: Record<string, unknown> = { status: 'Failed', runtime: 'OpenCode 1.19.5', model: 'deterministic local Chat Completions transport', stages: [] }
    try {
      await main.service.initialize()
      const { projectId, sessionId } = await main.projects.createProject({ operationId: 'create-project', title: 'Conversation order fixture', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
      result(await main.service.request({ type: 'saveSettings', operationId: 'configure', expectedRevision: 0, settings: { ...(await main.service.settings()).settings, modelId: 'fixture-agent', reviewPolicy: 'manual' } }))
      const page = async (service: CreativeHarnessService, afterSequence = 0) => result<EventPage>(await service.request({ type: 'conversationEvents', sessionId, afterSequence, limit: 200 }))
      const transcript = async (service: CreativeHarnessService) => result<{ items: readonly CreativeMessage[] }>(await service.request({ type: 'sessionMessages', sessionId, limit: 100 }))
      const review = async (service: CreativeHarnessService, id: string) => result<{ items: CreativeReviewLocation[] }>(await service.request({ type: 'reviewLocations', projectId, sessionId })).items.find(item => item.id === id)
      const forTurn = (events: readonly CreativeConversationEvent[]) => events.filter(event => event.turnId === turnId)
      const liveText = (events: readonly CreativeConversationEvent[], text: string) => events.find(event => event.type === 'assistant_text' && event.text === text && event.ordered && event.final === false)
      const toolPosition = (events: readonly CreativeConversationEvent[]) => events.find(event => event.type === 'tool_position' && event.tool === tool)
      result(await main.service.request({ type: 'send', operationId: turnId, sessionId, text: 'Save the sample document and report when it is ready.' }))

      const approval = await until('pending document approval', async () => {
        const [pending] = result<CreativeToolApproval[]>(await main.service.request({ type: 'toolApprovals', projectId, sessionId }))
        return pending
      })
      expect(approval.turnId).toBe(turnId)
      expect(await main.projects.list('document', projectId)).toEqual([])
      // Approval persistence and the runtime event subscription are independent.
      // The position has to arrive while the tool is still blocked on review.
      const { pending, position, liveReview } = await until('ordered tool position during pending review', async () => {
        const pending = await page(main.service)
        const events = forTurn(pending.events)
        const position = toolPosition(events)
        const liveReview = await review(main.service, approval.id)
        proof.pendingObservation = { events: events.map(evidenceEvent), reviewLocation: liveReview }
        return position && liveReview?.toolLocation ? { pending, position, liveReview } : undefined
      })
      const pendingEvents = forTurn(pending.events)
      const before = liveText(pendingEvents, textA)
      const expectedLocation = { messageId: position.messageId, partId: position.partId }
      expect(liveReview).toEqual({ id: approval.id, kind: 'approval', turnId, pending: true, toolLocation: expectedLocation })
      proof.beforeApproval = { reviewLocation: liveReview, zeroWrites: true, textA: evidenceEvent(before), position: evidenceEvent(position), observed: pendingEvents.map(evidenceEvent) }
      // Record the live observation before releasing the next model response.
      expect(pendingEvents.some(event => event.text === textB)).toBe(false)
      result(await main.service.request({ type: 'resolveToolApproval', operationId: 'approve-document', projectId, sessionId, approvalId: approval.id, expectedRevision: approval.revision, decision: 'approve' }))

      await until('post-tool model request', async () => {
        expect(fixture.failures).toEqual([])
        return fixture.requests.some(request => request.stage === 'text-after-tool') ? true : undefined
      })
      // Read Main while B is streamed and the provider still has its finish marker held.
      const after = await until('live ordered text B', async () => {
        const { events } = await page(main.service, pending.lastSequence)
        proof.afterApprovalStream = forTurn(events).map(evidenceEvent)
        return liveText(forTurn(events), textB)
      })
      fixture.releaseB()
      await until('completed input', async () => (await main.projects.get('operation', turnId))?.value.phase === 'completed' ? true : undefined)
      const settledEvents = forTurn((await page(main.service)).events)
      const settledPosition = toolPosition(settledEvents)
      const summaries = settledEvents.filter(event => event.type === 'tool_summary' && event.tool === tool)
      const completedTool = summaries.find(event => event.state === 'completed' && event.final)
      const messages = (await transcript(main.service)).items.filter(message => message.turnId === turnId)
      const saved = await main.projects.list('document', projectId)
      proof.settled = { tool: evidenceEvent(completedTool), textB: evidenceEvent(after), projection: settledEvents.map(evidenceEvent), transcriptRoles: messages.map(message => message.role), documentRevisions: saved.map(item => item.revision) }

      const requestsBeforeReopen = fixture.requests.length
      await main.close()
      const cold = openMain(root, fixture.transport)
      await cold.service.initialize()
      const coldEvents = forTurn((await page(cold.service)).events)
      const coldMessages = (await transcript(cold.service)).items.filter(message => message.turnId === turnId)
      const coldDocuments = await cold.projects.list('document', projectId)
      proof.coldReopen = { requestsBefore: requestsBeforeReopen, requestsAfter: fixture.requests.length, sameProjection: JSON.stringify(coldEvents) === JSON.stringify(settledEvents), sameTranscript: JSON.stringify(coldMessages) === JSON.stringify(messages), documentRevisions: coldDocuments.map(item => item.revision) }

      const coldReview = await review(cold.service, approval.id)
      expect(coldReview).toEqual({ ...liveReview, pending: false })
      proof.coldReview = coldReview

      expect(before).toBeDefined()
      expect(settledPosition).toBeDefined()
      expect(position).toEqual(settledPosition)
      expect(settledEvents.filter(event => event.type === 'tool_position' && event.tool === tool)).toHaveLength(1)
      expect(completedTool).toBeDefined()
      expect(completedTool!.partId).toBe(position!.partId)
      expect(summaries.every(summary => summary.partId === position!.partId)).toBe(true)
      expect(before!.messageId).toBe(position!.messageId)
      expect(before!.partId).not.toBe(after.partId)
      expect(before!.sequence).toBeLessThan(position!.sequence)
      expect(position!.sequence).toBeLessThan(after.sequence)
      expect(completedTool!.sequence).toBeLessThan(after.sequence)
      expect(messages.find(message => message.id === before!.messageId)?.text).toContain(textA)
      expect(messages.find(message => message.id === after.messageId)?.text).toContain(textB)
      expect(saved).toHaveLength(1)
      expect(saved[0]).toMatchObject({ revision: 1, value: { title: document.title, text: document.text, sourceSessionId: sessionId } })
      expect(completedTool!.targetRefs).toContainEqual({ kind: 'document', id: saved[0]!.id, revision: 1 })
      expect(messages.find(message => message.id === after.messageId)?.refs?.some(ref => ref.id === saved[0]!.id)).toBe(true)
      expect(coldEvents).toEqual(settledEvents)
      expect(coldMessages).toEqual(messages)
      expect(coldDocuments).toEqual(saved)
      expect(fixture.requests).toHaveLength(requestsBeforeReopen)
      expect(fixture.requests.filter(request => request.stage === 'text-tool')).toHaveLength(1)
      proof.status = 'Passed'
    } finally {
      fixture.releaseB()
      proof.stages = fixture.requests.map(request => request.stage)
      proof.modelFixtureFailures = fixture.failures
      await writeFile(path.join(output, 'production-main-conversation-order.json'), JSON.stringify(proof, null, 2))
    }
  }, 100_000)
})
