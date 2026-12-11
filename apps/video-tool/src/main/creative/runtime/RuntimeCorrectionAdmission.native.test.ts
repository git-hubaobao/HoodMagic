/** Actual official SDK process/request loop. Slot occupancy is real concurrent
 * inference; the local rejection deliberately shrinks this test's request cap. */
import { createHash } from 'node:crypto'
import { appendFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { AnimationApi } from '../../../shared/animation/contracts'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../../videoToolDataStore'
import { CreativeProjectService } from '../CreativeProjectService'
import { CreativeHarnessService } from '../CreativeHarnessService'
import { CreativeExtensions } from '../CreativeExtensions'
import { OpenCodeRuntimeAdapter } from './OpenCodeRuntimeAdapter'
import { AgentModelGateway } from './AgentModelGateway'
import { OPENCODE_WINDOWS_EXE_SHA256, type RuntimeProgressState, type RuntimeEvent } from './contracts'
import { RUNTIME_NO_PROGRESS_CORRECTION } from './RuntimeToolLoopGuard'
// @ts-expect-error Existing authorized deterministic local model protocol fixture.
import { startCreativeHarnessFixture } from '../../../../../../scripts/creative-harness-fixture.mjs'

type Json = Record<string, unknown>
type Call = { id: string; function: { name: string; arguments: string } }
type Model = { origin: string; evidence: unknown[]; diagnostics: { firstError: unknown }; close(): Promise<void> }
const executable = process.env.HOODMAGIC_OPENCODE_EXE
const outputRoot = resolve('../../output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/runtime/correction-admission-official')
const pause = (ms: number) => new Promise(done => setTimeout(done, ms))
async function poll(check: () => boolean, label: string) { const began = Date.now(); while (!check()) { if (Date.now() - began > 65000) throw Error(`correction_admission_timeout:${label}`); await pause(15) } }

describe.skipIf(!executable)('official runtime correction requires actual inference admission', () => {
  it.each(['local-rejection', 'inference-slot-and-events'] as const)('%s does not count a prepared correction as delivered', async mode => {
    const temporary = resolve('../../tmp/autonomy-r2-runtime/correction-admission'); await mkdir(temporary, { recursive: true }); await mkdir(outputRoot, { recursive: true })
    const profile = await mkdtemp(join(temporary, 'profile-')), output = await mkdtemp(join(outputRoot, `${mode}-`)), repository = new SqliteGenerationRepository(join(profile, 'generation.sqlite')), data = new VideoToolDataStore(join(profile, 'data.json')); await data.read()
    const projects = new CreativeProjectService(repository, data), created = await projects.createProject({ operationId: 'correction-admission-project', title: 'Real correction admission boundary', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
    let uiNotifications = 0
    const noModelFromProjection = async (): Promise<never> => { throw Error('A projection-only event must not request a runtime or model.') }
    const projection = new CreativeHarnessService({ projects, directory: join(profile, 'projection-only-main'), extensions: new CreativeExtensions({ projects, root: join(profile, 'projection-only-extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }), ports: {}, animation: {} as AnimationApi, resolveModel: noModelFromProjection, runtimeExecutable: noModelFromProjection, runtimeCheck: noModelFromProjection, onConversationChanged: () => { uiNotifications++ } })
    const binding = { providerId: 'existing-local-protocol', modelId: 'fixture-agent', protocol: 'chat_completions' as const, toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 128000, maxInputChars: 2500000 }
    const wires: Json[] = [], states: RuntimeProgressState[] = [], events: RuntimeEvent[] = [], boundary: Json[] = []
    let releasePrepared!: () => void, releaseSlot!: () => void, prepared = false, slotEntered = false, capShrunk = false
    const preparedHold = new Promise<void>(done => { releasePrepared = done }), slotHold = new Promise<void>(done => { releaseSlot = done })
    const fixture = await startCreativeHarnessFixture({ delayMs: 0, outputDirectory: join(output, 'actual-model-protocol'), scenario: { steps: [], selectCalls: ({ body, userText, call }: { body: Json; userText: string; call(name: string, args: Json): Call }) => {
      if (userText.includes('OWNED_INFERENCE_SLOT_BLOCKER') || JSON.stringify(body).includes(RUNTIME_NO_PROGRESS_CORRECTION)) return []
      const selected = call('project_context', {}); selected.function.arguments = JSON.stringify({ input: {} }); return [selected]
    }, finalText: () => 'The actual admitted correction was consumed and the read-only original facts suffice.' } }) as Model
    const runtime = new OpenCodeRuntimeAdapter({ executablePath: executable!, profileDirectory: join(profile, 'runtime'), binding, maxConcurrency: 1, tools: { definitions: [{ name: 'project_context', description: 'Read this one actual Main project snapshot without modification.', parameters: { type: 'object', properties: {}, additionalProperties: false }, access: 'read' }], execute: async invocation => ({ operationId: invocation.callId, state: 'read', targetRefs: [], snapshot: await projects.contextSnapshot(created.projectId) }) }, progress: {
      persist: async (sessionId, inputId, state) => {
        states.push(structuredClone(state)); await appendFile(join(output, 'actual-progress-states.jsonl'), `${JSON.stringify(state)}\n`)
        const id = `real-progress:${sessionId}:${inputId}`, old = await projects.get('operation', id)
        await projects.commit(`persist-progress:${sessionId}:${inputId}:${state.sequence}:${states.length}`, { sessionId, inputId, state }, [{ kind: 'operation', id, projectId: created.projectId, expectedRevision: old?.revision ?? 0, value: { kind: 'runtime_progress', sessionId, inputId, state } }], null)
        if (state.correction && !state.correction.transportedAt && !prepared) {
          prepared = true; boundary.push({ kind: 'actual-tool-observations-prepared-correction', sessionId, inputId, state: structuredClone(state), wireCount: wires.length })
          if (mode === 'local-rejection') { binding.maxInputChars = 1; capShrunk = true }
          else await preparedHold
        }
      },
      commitStop: async () => { throw Error('This scenario must never produce a stop proof.') },
    }, transport: async ({ body, signal, runtimeInput }) => {
      const slot = JSON.stringify(body).includes('OWNED_INFERENCE_SLOT_BLOCKER')
      wires.push({ index: wires.length, slot, corrected: JSON.stringify(body).includes(RUNTIME_NO_PROGRESS_CORRECTION), runtimeInput, body: structuredClone(body) })
      if (slot) { slotEntered = true; await slotHold }
      return fetch(`${fixture.origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
    } })
    const abortEvents = new AbortController(); let observing: Promise<void> | undefined, aSession = '', bSession = '', inputResult: unknown, blockerResult: unknown, status: 'Passed' | 'Failed' = 'Failed', failure: unknown
    try {
      expect(createHash('sha256').update(await readFile(executable!)).digest('hex')).toBe(OPENCODE_WINDOWS_EXE_SHA256)
      await runtime.start(); aSession = await runtime.createSession({ title: 'Original correction input' }); bSession = await runtime.createSession({ title: 'Test-owned actual inference slot' })
      observing = (async () => { try { for await (const event of runtime.events(abortEvents.signal)) events.push(structuredClone(event)) } catch (error) { if (!abortEvents.signal.aborted) throw error } })()
      const sending = runtime.send(aSession, 'Read this existing project only, answer from the facts, and do not create or change anything.', 'msg_77777777777777777777777777777771').then(value => ({ value }), error => ({ error: String(error) }))
      await poll(() => prepared, 'actual repeated observations')
      const gateway = (runtime as unknown as { gateway: AgentModelGateway }).gateway
      if (mode === 'local-rejection') {
        inputResult = await sending; expect(capShrunk).toBe(true)
        const observation = gateway.inputObservation(aSession, 'msg_77777777777777777777777777777771')!
        expect(observation.localRejections).toContain('agent_input_character_budget_exceeded')
        expect(wires.some(wire => wire.corrected)).toBe(false); expect(states.some(state => state.correction?.transportedAt)).toBe(false)
        boundary.push({ kind: 'actual-official-next-request-local-refusal', observation, wireCount: wires.length, latest: states.at(-1) })
      } else {
        const blocker = runtime.send(bSession, 'OWNED_INFERENCE_SLOT_BLOCKER: hold this actual local inference before returning the read-only answer.', 'msg_77777777777777777777777777777772').then(value => ({ value }), error => ({ error: String(error) }))
        await poll(() => slotEntered, 'real second inference acquired slot'); releasePrepared()
        const queued = gateway as unknown as { modelQueue: unknown[] }
        await poll(() => queued.modelQueue.length === 1, 'original actual request waiting inference slot')
        const beforeEvents = events.length; await poll(() => events.length > beforeEvents, 'actual official runtime events while inference queued')
        expect(wires.some(wire => wire.corrected)).toBe(false); expect(states.filter(state => state.sessionId === aSession).at(-1)?.correction?.transportedAt).toBeUndefined()
        boundary.push({ kind: 'actual-inference-queued-runtime-events-without-delivery', queueLength: queued.modelQueue.length, eventCount: events.length, eventsAfterWait: events.slice(beforeEvents), originalState: states.filter(state => state.sessionId === aSession).at(-1), originalObservation: gateway.inputObservation(aSession, 'msg_77777777777777777777777777777771'), wires: wires.length })
        const beforeUi = structuredClone(states.filter(state => state.sessionId === aSession).at(-1)), beforeUiWires = wires.length
        const publish = projection as unknown as { publishConversation(sessionId: string, turnId: string, event: Json): Promise<void> }
        await publish.publishConversation(created.sessionId, 'msg_77777777777777777777777777777771', { type: 'tool_summary', partId: 'prepared-correction-ui-only', tool: 'native_goal_check', state: 'running', messageZh: '已准备纠正说明，等待推理槽。', messageEn: 'Correction prepared; waiting for inference capacity.' })
        await publish.publishConversation(created.sessionId, 'msg_77777777777777777777777777777771', { type: 'status', state: 'running' })
        const projected = (await projection.request({ type: 'conversationEvents', sessionId: created.sessionId })).result as { events: Json[] }
        expect(projected.events.some(event => event.partId === 'prepared-correction-ui-only')).toBe(true); expect(uiNotifications).toBe(2)
        expect(wires).toHaveLength(beforeUiWires); expect(states.filter(state => state.sessionId === aSession).at(-1)).toEqual(beforeUi)
        expect(states.filter(state => state.sessionId === aSession).at(-1)?.correction?.transportedAt).toBeUndefined()
        boundary.push({ kind: 'production-main-ui-projection-only-not-correction-transport', origin: 'Test invokes production Main publishConversation with user-visible data only while the actual original official request is queued.', owningTurnId: 'msg_77777777777777777777777777777771', uiNotifications, projected, beforeUi, afterUi: states.filter(state => state.sessionId === aSession).at(-1), beforeUiWires, afterUiWires: wires.length })
        releaseSlot(); [inputResult, blockerResult] = await Promise.all([sending, blocker])
        expect(objectError(inputResult)).toBeUndefined(); expect(objectError(blockerResult)).toBeUndefined()
        expect(wires.filter(wire => wire.corrected)).toHaveLength(1)
        expect(states.filter(state => state.sessionId === aSession).at(-1)?.correction).toMatchObject({ transportedAt: expect.any(String), protocol: 'chat_completions' })
        expect((wires.find(wire => wire.corrected)!.runtimeInput as Json).inputId).toBe('msg_77777777777777777777777777777771')
      }
      expect(fixture.diagnostics.firstError).toBeNull(); status = 'Passed'
    } catch (error) { failure = { message: String(error), stack: error instanceof Error ? error.stack : undefined }; throw error }
    finally {
      releasePrepared(); releaseSlot(); abortEvents.abort(); await runtime.close(); await observing; await fixture.close(); await projection.close()
      const sources = ['apps/video-tool/src/main/creative/runtime/RuntimeCorrectionAdmission.native.test.ts', 'apps/video-tool/src/main/creative/runtime/AgentModelGateway.ts', 'apps/video-tool/src/main/creative/runtime/OpenCodeRuntimeAdapter.ts', 'apps/video-tool/src/main/creative/runtime/RuntimeToolLoopGuard.ts', 'apps/video-tool/src/main/creative/CreativeHarnessService.ts']
      await writeFile(join(output, 'actual-official-correction-admission-proof.json'), JSON.stringify({ status, mode, failure, boundary: 'Actual fixed official OpenCode/SDK process, complete tool loop and real gateway, production Main read-only project snapshots and durable SQLite progress observations. Local rejection is deliberately injected by shrinking this isolated test binding maxInputChars after the real correction is prepared. Slot wait is genuine second official runtime session occupying the one real gateway inference slot. Runtime events are actual official SSE; UI-only test events go through production Main conversation projection/notification and public read API but are not a packaged renderer gesture. No real model autonomy, media supplier, packaged App or user process.', profile, created, runtimeSha256: OPENCODE_WINDOWS_EXE_SHA256, aSession, bSession, inputResult, blockerResult, capShrunk, boundaryFacts: boundary, states, events, wires, sources: await Promise.all(sources.map(async file => ({ file, sha256: createHash('sha256').update(await readFile(resolve('../..', file))).digest('hex') }))), fixtureEvidence: fixture.evidence, fixtureDiagnostics: fixture.diagnostics, realAutonomousModel: 'Unrun', packagedUi: 'Unrun' }, null, 2), { flag: 'wx' }); repository.close()
    }
  }, 150000)
})
function objectError(value: unknown) { return value && typeof value === 'object' ? (value as Json).error : undefined }
