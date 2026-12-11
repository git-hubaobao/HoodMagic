/** C01: actual native preflight -> production Harness/OpenCode -> model request,
 * plus the actual registered Main handler, production Preload and UI projector.
 * The local model makes deterministic choices; no provider generation occurs. */
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import type { CanvasCommandResult, WorkflowDocument, WorkflowTextGenerationNode } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { createGenerationV2IpcApi } from '../../preload/generationV2IpcApi'
import { projectCanvasPreflightDiagnostic } from '../../renderer/src/features/canvas/hooks/useCanvasRunPreflightDiagnostics'
import type { NativeContextEnvelopeV2 } from '../../shared/nativeTools/context'
import { NATIVE_TOOL_CONTRACT_VERSION } from '../../shared/nativeTools/contracts'
import { CANVAS_NODE_GENERATION_IPC_CHANNELS } from '../../shared/ipc/canvasNodeGeneration'
import type { CanvasAssetAdoptionService } from '../features/generation/canvas/CanvasAssetAdoptionService'
import { registerCanvasNodeGenerationIpc } from '../features/generation/canvas/registerCanvasNodeGenerationIpc'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { creativeFingerprint } from './CreativeStore'
import type { AgentModelBinding, AgentModelTransport } from './runtime/contracts'
import { createNativeTextVideoAudioChainFixture } from './tools/NativeTextVideoAudioChainFixture'
// @ts-expect-error Reusable official-runtime local model protocol fixture.
import { startCreativeHarnessFixture } from '../../../../../scripts/creative-harness-fixture.mjs'
// @ts-expect-error Reads actual linked results returned by official OpenCode.
import { creativeScenarioReplies } from '../../../../../scripts/creative-harness-e2e-scenario.mjs'

type Json = Record<string, unknown>
type Call = { id: string; function: { name: string; arguments: string } }
type Step = { tool: string; args: Json | (() => Json); inspect?(receipt: Json): void | Promise<void> }
type Linked = { inputId: string; callId: string; tool: string; args: Json; receipt: Json }
type PreloadPreflight = Awaited<ReturnType<ReturnType<typeof createGenerationV2IpcApi>['preflightCanvasNodeGeneration']>>
const object = (value: unknown): Json => value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {}
const clone = <T>(value: T): T => structuredClone(value)
const out = resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/canvas-diagnostics')

function context(body: Json): NativeContextEnvelopeV2 {
  const messages = (Array.isArray(body.messages) ? body.messages : Array.isArray(body.input) ? body.input : []) as Json[]
  for (const message of [...messages].reverse()) {
    if (message.role !== 'user') continue
    const text = typeof message.content === 'string' ? message.content : Array.isArray(message.content) ? message.content.map(part => String(object(part).text ?? '')).join('\n') : ''
    const line = text.split('\n').find(value => value.startsWith('{"fullManifest":'))
    if (line) return (JSON.parse(line) as { context: NativeContextEnvelopeV2 }).context
  }
  throw new Error('canvas_diagnostics_actual_context_missing')
}

describe.skipIf(!process.env.HOODMAGIC_OPENCODE_EXE)('C01 native Canvas diagnostics across runtime and production Preload', () => {
  it('preserves the actual revision diagnostic and original tool operation, rereads and edits the saved graph, then reaches ready preflight without generation', async () => {
    const f = await createNativeTextVideoAudioChainFixture()
    const directory = join(out, basename(f.f.root)); await mkdir(directory, { recursive: true })
    const linked: Linked[] = [], requests: Json[] = [], ipcCalls: Json[] = []
    const handlers = new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>()
    const trustedEvent = { sender: { id: 501 } } as IpcMainInvokeEvent
    registerCanvasNodeGenerationIpc({ application: f.application, assetAdoption: {} as CanvasAssetAdoptionService,
      isTrustedRenderer: event => event === trustedEvent,
      registrar: { handle(channel, listener) { handlers.set(channel, listener) } },
    })
    const preload = createGenerationV2IpcApi({ invoke: async (channel, ...args) => {
      ipcCalls.push({ channel, args: clone(args) })
      const handler = handlers.get(channel)
      if (!handler) throw new Error(`canvas_diagnostics_unregistered_ipc:${channel}`)
      return await handler(trustedEvent, ...args)
    } })
    let model: { origin: string; evidence: unknown[]; diagnostics: unknown; close(): Promise<void> } | undefined
    let service: CreativeHarnessService | undefined
    let failure: unknown, stale: PreloadPreflight | undefined, ready: PreloadPreflight | undefined
    try {
      const initial = await f.getWorkflow(f.canvas.workflowId)
      const made = (await f.execute('canvas_create_nodes', { workflowId: initial.id, expectedGraphRevision: initial.revision,
        nodes: [{ key: 'C01-editable-text', kind: 'text', position: { x: 90, y: 110 }, prompt: 'Read this saved graph before any generation.' }],
      }, 'C01-native-setup-text')).result as CanvasCommandResult
      const nodeId = made.nodeIdentityAssignments.find(item => item.draftNodeId === 'C01-editable-text')!.permanentNodeId
      const beforeHuman = await f.getWorkflow(initial.id), beforeNode = beforeHuman.nodes.find(item => item.id === nodeId) as WorkflowTextGenerationNode
      // A genuine intervening native edit makes the old version stale. Neither
      // the service result nor any diagnostic is fabricated by this fixture.
      await f.f.repository.applyCanvasCommand({ commandId: 'C01-intervening-human-edit', workflowId: initial.id,
        expectedGraphRevision: beforeHuman.revision, operations: [{ type: 'replace_nodes', nodes: [{ ...beforeNode, data: { ...beforeNode.data, label: 'Human saved title must survive', labelMode: 'custom' } }] }],
      })
      const afterHuman = await f.getWorkflow(initial.id)
      expect(afterHuman.revision).toBeGreaterThan(beforeHuman.revision)
      const staleIdentity = { workflowId: initial.id, nodeId, expectedWorkflowRevision: beforeHuman.revision }
      stale = await preload.preflightCanvasNodeGeneration(staleIdentity)
      const staleResult = stale
      expect(stale).toMatchObject({ ok: false, workflowId: initial.id, nodeId, workflowRevision: afterHuman.revision,
        diagnostics: [{ code: 'revision_conflict', path: 'workflow.revision', nodeId, portId: 'graph', retryable: true }],
      })
      const firstDiagnostic = staleResult.diagnostics[0]
      if (!firstDiagnostic) throw new Error('C01_actual_preflight_diagnostic_missing')
      expect(projectCanvasPreflightDiagnostic(staleResult)).toEqual({ workflowRevision: afterHuman.revision, diagnostic: firstDiagnostic.message })
      // A transport shell forwards the real registered handler; this is not an
      // Electron process or a claim about actual rendered controls.
      expect(stale).not.toHaveProperty('operationId')

      const fixedPrompt = 'Preserve the saved human title; this corrected prompt is ready, but do not generate.'
      let modelRead: WorkflowDocument | undefined, fixedRevision = 0
      const steps: Step[] = [
        { tool: 'native_load_modules', args: { modules: ['canvas'] }, inspect: receipt => expect(receipt.state).toBe('read') },
        { tool: 'canvas_preflight', args: staleIdentity, inspect: receipt => {
          expect(receipt.state ?? receipt.phase).toBe('completed')
          expect(receipt.result).toEqual(stale)
          expect(receipt).toMatchObject({ effect: 'none', execution: 'rejected', diagnostics: [{ code: 'revision_conflict', category: 'conflict', path: 'workflow.revision', effect: 'none', recovery: 'after_reread' }] })
          expect(object((receipt.diagnostics as unknown[])[0]).operationId).toBe(receipt.operationId)
        } },
        { tool: 'canvas_read', args: { workflowId: initial.id }, inspect: receipt => {
          expect(receipt.state ?? receipt.phase).toBe('completed'); modelRead = receipt.result as WorkflowDocument
          // The documented graph result omits repository-only identity metadata;
          // all native editable content, coordinates and revision remain exact.
          expect(modelRead).toMatchObject({ id: afterHuman.id, revision: afterHuman.revision, name: afterHuman.name, viewport: afterHuman.viewport })
          expect(modelRead.nodes).toEqual(afterHuman.nodes); expect(modelRead.edges).toEqual(afterHuman.edges)
        } },
        { tool: 'canvas_apply', args: () => {
          if (!modelRead) throw new Error('C01_actual_read_before_edit_missing')
          const currentNode = modelRead.nodes.find(item => item.id === nodeId) as WorkflowTextGenerationNode
          return { workflowId: initial.id, expectedGraphRevision: modelRead.revision, operations: [{ type: 'replace_nodes', nodes: [{ ...currentNode, data: { ...currentNode.data, generationPrompt: fixedPrompt } }] }] }
        }, inspect: receipt => { expect(receipt.state ?? receipt.phase).toBe('completed'); expect(receipt.effect).toBe('committed'); fixedRevision = Number(object(receipt.result).graphRevision); expect(fixedRevision).toBeGreaterThan(afterHuman.revision) } },
        { tool: 'canvas_preflight', args: () => ({ workflowId: initial.id, nodeId, expectedWorkflowRevision: fixedRevision }), inspect: receipt => {
          expect(receipt.state ?? receipt.phase).toBe('completed'); expect(receipt).toMatchObject({ effect: 'none', execution: 'succeeded', diagnostics: [], result: { ok: true, workflowId: initial.id, nodeId, workflowRevision: fixedRevision, diagnostics: [] } })
        } },
      ]
      let next = 0, pending: { call: Call; step: Step; args: Json } | undefined
      model = await startCreativeHarnessFixture({ outputDirectory: join(directory, 'model-protocol-fixture'), delayMs: 15, scenario: {
        steps: [], finalText: 'Preflight is ready. No generation was requested or submitted.',
        selectCalls: async ({ body, call }: { body: Json; call(name: string, args: Json): Call }) => {
          const actual = context(body)
          if (pending) {
            const receipt = (creativeScenarioReplies(body) as Map<string, Json>).get(pending.call.id)
            if (!receipt) throw new Error(`C01_actual_linked_receipt_missing:${pending.step.tool}`)
            linked.push({ inputId: actual.identity.inputId, callId: pending.call.id, tool: pending.step.tool, args: clone(pending.args), receipt: clone(receipt) })
            await pending.step.inspect?.(receipt); pending = undefined
          }
          const step = steps[next++]
          if (!step) return []
          const args = typeof step.args === 'function' ? step.args() : step.args, selected = call(step.tool, args)
          selected.function.arguments = JSON.stringify({ input: args })
          pending = { call: selected, step, args: clone(args) }; return [selected]
        },
      } }) as typeof model
      if (!model) throw new Error('C01_local_model_fixture_missing')
      const binding: AgentModelBinding = { providerId: 'local-protocol-fixture', modelId: 'canvas-diagnostic-fixture', protocol: 'chat_completions', toolCallingVerified: true, contextTokens: 64000, maxOutputTokens: 4096 }
      const transport: AgentModelTransport = async request => {
        requests.push({ body: clone(request.body), runtimeInput: clone(request.runtimeInput) })
        return fetch(`${model!.origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(request.body), signal: request.signal })
      }
      service = new CreativeHarnessService({ projects: f.projects, ports: f.ports, animation: {} as never,
        extensions: new CreativeExtensions({ projects: f.projects, root: join(f.f.root, 'C01-extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }),
        directory: join(f.f.root, 'C01-creative'), resolveModel: async () => ({ binding, configurationFingerprint: creativeFingerprint(binding), transport }),
        runtimeExecutable: async () => process.env.HOODMAGIC_OPENCODE_EXE!, runtimeCheck: async () => ({ installed: true, state: 'ready', version: '1.19.5' }),
      })
      await service.initialize()
      const settings = await service.settings()
      await service.request({ type: 'saveSettings', operationId: 'C01-settings', expectedRevision: settings.revision, settings: { ...settings.settings, modelId: 'C01-fixture', reviewPolicy: 'automatic' } })
      await service.request({ type: 'send', operationId: 'C01-runtime-request', sessionId: f.created.sessionId,
        text: `Check saved Canvas ${initial.id}, node ${nodeId}, from revision ${beforeHuman.revision}. Reread on a version conflict, preserve the human title, set the prompt to ${fixedPrompt}, and check readiness. Do not generate.`,
      })
      const deadline = Date.now() + 90000
      while (true) {
        const row = await f.projects.get('operation', 'C01-runtime-request')
        if (row?.value.phase === 'completed') break
        if (['failed_before_submit', 'reconciliation_required', 'cancelled'].includes(String(row?.value.phase))) throw new Error(`C01_runtime_input_terminal:${JSON.stringify(row?.value)}`)
        if (Date.now() > deadline) throw new Error('C01_runtime_input_timeout')
        await new Promise(done => setTimeout(done, 30))
      }
      expect(linked.map(item => item.tool)).toEqual(steps.map(item => item.tool))
      const rejected = linked.find(item => item.tool === 'canvas_preflight')!, final = linked.at(-1)!
      const originalOperation = await f.projects.get('operation', String(rejected.receipt.operationId))
      expect(originalOperation?.value).toMatchObject({ phase: 'completed', tool: 'canvas_preflight' })
      expect(object(originalOperation!.value.receipt).result).toEqual(stale)
      expect(object((object(originalOperation!.value.receipt).diagnostics as unknown[])[0]).operationId).toBe(rejected.receipt.operationId)
      ready = await preload.preflightCanvasNodeGeneration({ workflowId: initial.id, nodeId, expectedWorkflowRevision: fixedRevision })
      const readyResult = ready
      expect(ready).toEqual(final.receipt.result)
      expect(projectCanvasPreflightDiagnostic(readyResult)).toEqual({ workflowRevision: fixedRevision })
      const saved = await f.getWorkflow(initial.id), savedNode = saved.nodes.find(item => item.id === nodeId) as WorkflowTextGenerationNode
      expect(savedNode.data).toMatchObject({ label: 'Human saved title must survive', generationPrompt: fixedPrompt, modelConfigId: f.model.id })
      expect(await service.gates.list(f.created.projectId)).toEqual([])
      expect(f.submissions).toHaveLength(0); expect(f.audioSubmissions).toHaveLength(0); expect(f.videoRequests.filter(item => item.method === 'POST')).toHaveLength(0)
      expect((await f.f.database.readAtomicProjection(initial.id)).runs).toHaveLength(0)
      expect(f.f.notCalled).not.toHaveBeenCalled()
      expect(ipcCalls.map(item => item.channel)).toEqual([CANVAS_NODE_GENERATION_IPC_CHANNELS.preflight, CANVAS_NODE_GENERATION_IPC_CHANNELS.preflight])
      expect(requests.some(request => { const replies = creativeScenarioReplies(object(request.body)) as Map<string, Json>; return object(replies.get(rejected.callId)).operationId === rejected.receipt.operationId })).toBe(true)
      const source = await readFile(new URL('./CreativeCanvasDiagnostics.runtime.test.ts', import.meta.url), 'utf8')
      await writeFile(join(directory, 'C01-runtime-preload-proof.json'), JSON.stringify({ status: 'Passed', contractVersion: NATIVE_TOOL_CONTRACT_VERSION,
        boundary: 'Actual native SQLite/workflow/Main preflight, production Harness and official OpenCode, local deterministic model choices, actual linked next model requests, actual Main IPC registration with an in-memory transport shell, production Preload DTO and actual renderer diagnostic projector. No Electron IPC process or rendered controls claim. Preload preserves code/path/node/version but its native DTO does not contain operationId; that identity is proven against the tool journal and mapped by workflow/node/revision.',
        realModelAutonomy: 'Unrun', realMediaSupplier: 'Unrun', productionElectronMain: 'Unrun', packagedUi: 'Unrun',
        sourceSha256: createHash('sha256').update(source).digest('hex'), profileDirectory: f.f.root, database: f.f.databasePath,
        ...f.created, ...f.canvas, nodeId, staleIdentity, stale, ready, originalOperation, rejectedOperationId: rejected.receipt.operationId,
        staleUiProjection: projectCanvasPreflightDiagnostic(staleResult), readyUiProjection: projectCanvasPreflightDiagnostic(readyResult),
        saved, linked, ipcCalls, modelRequests: requests, fixtureEvidence: model.evidence, fixtureDiagnostics: model.diagnostics,
      }, null, 2))
    } catch (error) { failure = error; throw error }
    finally {
      await writeFile(join(directory, `raw-attempt-${Date.now()}.json`), JSON.stringify({ kind: 'raw-C01-runtime-attempt', error: failure instanceof Error ? { message: failure.message, stack: failure.stack } : failure,
        profileDirectory: f.f.root, stale, ready, linked, ipcCalls, modelRequests: requests, fixtureEvidence: model?.evidence, fixtureDiagnostics: model?.diagnostics,
        generationSubmissions: { text: f.submissions, audio: f.audioSubmissions, video: f.videoRequests }, operations: await f.projects.list('operation', f.created.projectId),
      }, null, 2))
      await service?.close(); await model?.close(); await f.close()
    }
  }, 120000)
})
