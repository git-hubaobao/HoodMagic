import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import type { CanvasCommandResult, WorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import type { AnimationApi } from '../../shared/animation/contracts'
import type { CreativeCanvasSelectionReference, CreativeInputReferencePreview } from '../../shared/creative/assistant'
import type { NativeContextEnvelopeV2 } from '../../shared/nativeTools/context'
import type { ProviderRuntimeCatalogPublicDto } from '../../shared/providerConfigurationV5Contracts'
import {
  canvasImageData,
  canvasImageDefaults,
  canvasVideoData,
  canvasVideoDefaults,
} from '../../shared/nativeTools/canvasDefaults'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import { createMainWorkflowRuntime } from '../bootstrap/MainWorkflowRuntime'
import { ChatTextService } from '../workbench/chatText/ChatTextService'
import { templateServiceTestFixture } from '../workbench/templates/templateServiceTestFixture'
import { getWorkflowFilePath } from '../workflows/workflowRepositorySupport'
import { resolveCreativeCanvasResult } from './CreativeCanvasResultScope'
import { resolveCreativeCanvasSelection } from './CreativeCanvasSelectionReference'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeProjectService } from './CreativeProjectService'
import { creativeFingerprint } from './CreativeStore'
import { confirmedSessionToolCandidates, createCreativeSessionTools } from './CreativeSessionTools'
import { AGENT_CONTEXT_POLICY, AGENT_REQUEST_OUTPUT_TOKEN_BUDGET } from './runtime/AgentModelPolicy'
import { RUNTIME_RECOVERY_CONTEXT_BEGIN, RUNTIME_RECOVERY_CONTEXT_END } from './runtime/RuntimeRecoveryContext'
import { OPENCODE_VERSION, OPENCODE_WINDOWS_EXE_SHA256 } from './runtime/contracts'
import { createProductionBusinessPorts } from './tools/createProductionBusinessPorts'
// @ts-expect-error The shared local HTTP model fixture is JavaScript.
import { startCreativeHarnessFixture } from '../../../../../scripts/creative-harness-fixture.mjs'
// @ts-expect-error The shared parser for OpenCode tool outputs is JavaScript.
import { creativeScenarioReplies } from '../../../../../scripts/creative-harness-e2e-scenario.mjs'

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))

type Json = Record<string, unknown>
type Call = { id: string; function: { name: string; arguments: string } }
type ModelRequest = {
  body: Json
  tools: readonly { name?: string; function?: { name: string } }[]
  call(name: string, input: Json): Call
}
type ModelReceipt = {
  operationId?: string
  state?: string
  phase?: string
  result?: unknown
  error?: unknown
  code?: string
  effect?: string
  reconciliation?: unknown
}
type RecoveryEntry = ModelReceipt & {
  toolName: string
  callId: string
  summaryOnly: boolean
  receipt?: ModelReceipt
  canvasChanges?: { workflowId: string; graphRevision: number; createdNodeCount: number; createdNodeIds?: string[] }
}

function recoveryEntries(body: Json): RecoveryEntry[] {
  const messages = body.messages as { role: string; content?: string }[] | undefined
  const text = messages?.find(
    (message) =>
      message.role === 'system' &&
      typeof message.content === 'string' &&
      message.content.includes(RUNTIME_RECOVERY_CONTEXT_BEGIN),
  )?.content
  if (!text) return []
  return (
    JSON.parse(text.split(RUNTIME_RECOVERY_CONTEXT_BEGIN)[1]!.split(RUNTIME_RECOVERY_CONTEXT_END)[0]!) as {
      entries: RecoveryEntry[]
    }
  ).entries
}
const executable = process.env.HOODMAGIC_OPENCODE_EXE
const emptyCatalog: ProviderRuntimeCatalogPublicDto = { schemaVersion: 1, defaults: {}, models: [], retiredModels: [] }
const requestText = '连接已有图片和视频节点，再创建十个空白图片节点。只编辑画布，不生成图片或视频。'
const draftNodes = Array.from({ length: 10 }, (_, index) => ({
  kind: 'image',
  key: `new-image-${index + 1}`,
  position: { x: 96 + (index % 5) * 340, y: 480 + Math.floor(index / 5) * 260 },
}))

async function waitForTurn(projects: CreativeProjectService, id: string, modelErrors: string[]) {
  const started = Date.now()
  while (Date.now() - started < 60_000) {
    if (modelErrors.length) throw new Error(modelErrors.join('\n'))
    const operation = await projects.get('operation', id)
    if (operation && !['queued', 'running'].includes(String(operation.value.phase))) return operation.value
    await new Promise((done) => setTimeout(done, 40))
  }
  throw new Error(`Canvas regression timed out: ${id}`)
}

describe.skipIf(!executable)('existing Canvas editing with official OpenCode and a simulated model', () => {
  it.each(['complete', 'incompatible', 'lost-ack'] as const)(
    '%s: edits the existing Canvas with ten blank drafts and no generation',
    async (mode) => {
      expect(
        createHash('sha256')
          .update(await readFile(executable!))
          .digest('hex'),
      ).toBe(OPENCODE_WINDOWS_EXE_SHA256)
      const f = await templateServiceTestFixture()
      const out = resolve('../../output/creative-agent-canvas-regression', basename(f.root))
      let service: CreativeHarnessService | undefined
      let model: { origin: string; close(): Promise<void> } | undefined
      const emitted: string[] = [],
        modelErrors: string[] = []
      let partialReason = '',
        createdReceipt: ModelReceipt | undefined,
        recoveredCreation: RecoveryEntry | undefined,
        lostOperationId: string | undefined,
        compactions = 0
      const names = new Map<string, string>(),
        receipts = new Map<string, ModelReceipt>()
      try {
        const projects = new CreativeProjectService(f.store, f.data)
        const { projectId, sessionId } = (await projects.createProject({
          operationId: 'canvas-b-project',
          title: 'Existing Canvas',
          creationMode: 'mixed',
        })) as { projectId: string; sessionId: string }
        const core = {
          getVideoToolDataDir: () => f.dataDirectory,
          readVideoToolData: () => f.data.read(),
          getWorkbenchLibraryService: () => f.library,
          getWorkbenchTemplateService: () => f.service,
          getVideoToolDataStore: () => f.data,
          getGenerationStorageRuntime: () => ({ mode: 'sqlite', store: f.database, readModel: f.database }),
          getWorkbenchProjectRuntime: () => f.projects,
          getMediaConfigurationV5Service: () => ({
            listRendererGenerationRuntimeCatalog: async () => emptyCatalog,
            listRuntimeCatalog: async () => ({ mediaModelConfigs: [], providerConnections: [] }),
          }),
          cleanupAudioWorkflowReceipts: async () => {},
        } as unknown as MainCoreRuntime
        const workflows = createMainWorkflowRuntime(() => core)
        f.repository = workflows.getWorkflowRepository()
        const chatText = new ChatTextService({ store: f.store, chatExists: async () => false })
        const ports = createProductionBusinessPorts({ core, workflows, projects, chatText })
        if (mode === 'lost-ack') {
          const create = ports.createCanvasNodes!
          ports.createCanvasNodes = async (input) => {
            await create(input)
            // The real native command and history are saved; only its reply to
            // the outer assistant journal is lost.
            lostOperationId = input.commandId
            throw new Error('Injected acknowledgement loss after Canvas save')
          }
        }
        const { workspaceItemId, workflowId } = (await ports.createTask!({
          operationId: 'canvas-b-create-fixture',
          kind: 'canvas',
          title: 'Existing picture and video',
          scope: { projectId, sessionId, operationId: 'canvas-b-create-fixture' },
        })) as { workspaceItemId: string; workflowId: string }
        const initial = await f.repository.getWorkflow(workflowId)
        const { workflow: baseline, nodeIdentityAssignments } = await f.repository.applyCanvasCommand({
          commandId: 'canvas-b-seed-fixture',
          workflowId,
          expectedGraphRevision: initial.revision,
          operations: [
            {
              type: 'add_nodes',
              nodes: [
                {
                  id: 'existing-picture',
                  type: 'image_generation',
                  position: { x: 80, y: 80 },
                  data: canvasImageData(
                    canvasImageDefaults(emptyCatalog),
                    mode === 'complete'
                      ? 'Existing image creative direction: cool twilight, edge light, and atmospheric depth. '.repeat(
                          22,
                        )
                      : '',
                  ),
                },
                {
                  id: 'existing-video',
                  type: 'video_generation',
                  position: { x: 460, y: 80 },
                  data: canvasVideoData({ ...canvasVideoDefaults(emptyCatalog), generationMode: 'first_frame' }),
                },
              ],
            },
          ],
        })
        const imageId = nodeIdentityAssignments.find((item) => item.draftNodeId === 'existing-picture')!.permanentNodeId
        const videoId = nodeIdentityAssignments.find((item) => item.draftNodeId === 'existing-video')!.permanentNodeId
        const edge = {
          id: 'picture-to-video',
          sourceNodeId: imageId,
          sourceHandle: 'image',
          targetNodeId: videoId,
          targetHandle: 'referenceImages',
          order: 0,
        }
        const binding = {
          providerId: 'local-canvas-b',
          modelId: 'fixture-agent',
          protocol: 'chat_completions' as const,
          toolCallingVerified: true,
          supportsImages: false,
          maxOutputTokens: AGENT_REQUEST_OUTPUT_TOKEN_BUDGET,
          contextTokens: AGENT_CONTEXT_POLICY.contextTokens,
          contextPolicy: AGENT_CONTEXT_POLICY,
        }
        const events = (projectId: string, sessionId: string) =>
          projects.store.workbench({
            type: 'creativeEvents',
            input: { projectId, sessionId, eventType: 'tool_completed', afterSequence: 0, limit: 1000 },
          })
        const tasks = createCreativeSessionTools({
          projects,
          events,
          resolve: async (projectId, kind, id) => {
            if (kind !== 'canvas') return undefined
            const resolved = await resolveCreativeCanvasResult(
              { projects, repository: f.repository },
              { projectId, id, kind: 'workflow' },
            )
            const workspace = (await f.data.read()).workspaceItems.find(
              (item) => item.kind === 'canvas' && item.id === resolved.workspaceItemId,
            )
            return workspace ? { title: workspace.title, target: { kind: 'workflow', id } } : undefined
          },
        })
        let selections: readonly CreativeCanvasSelectionReference[] = []
        model = (await startCreativeHarnessFixture({
          delayMs: 10,
          outputDirectory: join(out, 'fixture'),
          scenario: {
            selectCalls({ body, tools, call }: ModelRequest) {
              try {
                const current = new Map<string, ModelReceipt>()
                for (const message of (body.messages as { role: string; content?: unknown }[]) ?? []) {
                  if (message.role !== 'user' || typeof message.content !== 'string') continue
                  const manifest = message.content.split('\n').find((line) => line.startsWith('{"fullManifest":'))
                  if (manifest)
                    selections = (
                      JSON.parse(manifest) as { context: NativeContextEnvelopeV2 }
                    ).context.admission.references.filter((reference) => reference.kind === 'canvas_selection')
                }
                for (const entry of recoveryEntries(body)) {
                  if (names.get(entry.callId) !== entry.toolName) continue
                  if (entry.toolName === 'canvas_create_nodes') recoveredCreation = entry
                  if (entry.operationId) receipts.set(entry.toolName, entry.receipt ?? entry)
                  if (entry.receipt && entry.operationId) current.set(entry.toolName, entry.receipt)
                }
                for (const [callId, receipt] of creativeScenarioReplies(body) as Map<string, ModelReceipt>) {
                  const name = names.get(callId)
                  if (!name) continue
                  current.set(name, receipt)
                  receipts.set(name, receipt)
                }
                if (!tools.length) {
                  compactions++
                  return []
                }
                const emit = (name: string, args: Json) => {
                  expect(tools.some((tool) => (tool.function?.name ?? tool.name) === name)).toBe(true)
                  const result = call(name, args)
                  result.function.arguments = JSON.stringify({ input: args })
                  names.set(result.id, name)
                  emitted.push(name)
                  return [result]
                }
                if (!emitted.includes('native_modules')) return emit('native_modules', {})
                if (!tools.some((tool) => (tool.function?.name ?? tool.name) === 'canvas_apply'))
                  return emit('native_load_modules', {
                    modules: ['canvas'],
                    toolNames: ['canvas_read', 'canvas_apply', 'canvas_create_nodes'],
                  })
                if (!emitted.includes('canvas_read')) {
                  expect(selections).toMatchObject([
                    { workflowId, nodeId: imageId, sourceGraphRevision: baseline.revision },
                    { workflowId, nodeId: videoId, sourceGraphRevision: baseline.revision },
                  ])
                  return emit('canvas_read', { workflowId: selections[0]!.workflowId })
                }
                if (!emitted.includes('canvas_apply')) {
                  const graph = current.get('canvas_read')?.result as WorkflowDocument
                  expect(graph).toMatchObject({ id: workflowId, revision: baseline.revision, nodes: baseline.nodes })
                  const picture = graph.nodes.find(
                    (node) => node.id === selections[0]!.nodeId && node.type === 'image_generation',
                  )!
                  const video = graph.nodes.find(
                    (node) => node.id === selections[1]!.nodeId && node.type === 'video_generation',
                  )!
                  return emit('canvas_apply', {
                    workflowId,
                    expectedGraphRevision: graph.revision,
                    operations: [
                      {
                        type: 'connect_edges',
                        edges: [
                          {
                            ...edge,
                            sourceNodeId: picture.id,
                            targetNodeId: video.id,
                            targetHandle: mode === 'incompatible' ? 'prompt' : edge.targetHandle,
                          },
                        ],
                      },
                    ],
                  })
                }
                if (!emitted.includes('canvas_create_nodes')) {
                  const attempt = current.get('canvas_apply')
                  if (mode === 'incompatible') {
                    expect(attempt).toMatchObject({ effect: 'none', code: expect.any(String) })
                    partialReason = attempt!.code!
                    return emit('canvas_create_nodes', {
                      workflowId,
                      expectedGraphRevision: baseline.revision,
                      nodes: draftNodes,
                    })
                  }
                  const connected = attempt?.result as CanvasCommandResult
                  expect(connected).toMatchObject({ graphRevision: baseline.revision + 1, changedEdgeIds: [edge.id] })
                  return emit('canvas_create_nodes', {
                    workflowId,
                    expectedGraphRevision: connected.graphRevision,
                    nodes: draftNodes,
                  })
                }
                if (mode === 'lost-ack') {
                  const unknown = current.get('canvas_create_nodes') ?? recoveredCreation
                  if (!emitted.includes('project_context')) {
                    expect(unknown).toMatchObject({ effect: 'unknown' })
                    return emit('project_context', {})
                  }
                  expect(current.get('project_context')?.reconciliation).toMatchObject({
                    automaticWritesBlocked: true,
                    activeGates: [{ effectOperationIds: [lostOperationId] }],
                  })
                  return []
                }
                createdReceipt = current.get('canvas_create_nodes')
                if (createdReceipt) {
                  expect(createdReceipt).toMatchObject({
                    phase: 'completed',
                    effect: 'committed',
                    result: { changedNodeIds: expect.any(Array) },
                  })
                  expect((createdReceipt.result as CanvasCommandResult).nodeIdentityAssignments).toHaveLength(10)
                } else {
                  // Never resubmit a write that vanished from compacted messages.
                  // The test requires enough Main facts for a truthful answer.
                  expect(recoveredCreation).toMatchObject({
                    phase: 'completed',
                    effect: 'committed',
                    canvasChanges: {
                      workflowId,
                      graphRevision: baseline.revision + (mode === 'incompatible' ? 1 : 2),
                      createdNodeCount: 10,
                    },
                  })
                }
                return []
              } catch (error) {
                modelErrors.push(String(error))
                throw error
              }
            },
            finalText: ({ body }: { body: Json }) =>
              !Array.isArray(body.tools) || body.tools.length === 0
                ? '保留已确认的画布步骤，不重复写入。'
                : mode === 'incompatible'
                  ? '已创建十个空白图片节点。端口不兼容，未连接图片与视频。'
                  : mode === 'lost-ack'
                    ? '连线已保存；十个节点的操作结果待按原操作核对，不要重复创建。'
                    : '已连接图片与视频节点，并创建十个空白图片节点。未运行生成。',
          },
        })) as NonNullable<typeof model>
        const origin = model.origin
        const credentials = new Map<string, string>()
        const extensions = new CreativeExtensions({
          projects,
          root: join(f.root, 'extensions'),
          credentials: {
            get: async (id) => credentials.get(id),
            set: async (id, value) => {
              credentials.set(id, value)
            },
            delete: async (id) => {
              credentials.delete(id)
            },
          },
        })
        service = new CreativeHarnessService({
          projects,
          directory: join(f.root, 'creative'),
          extensions,
          animation: {} as AnimationApi,
          ports,
          resolveCanvasSelection: (projectId, sessionId, reference, allowUnissued) =>
            resolveCreativeCanvasSelection(
              { projects, workflows: f.repository },
              projectId,
              sessionId,
              reference,
              allowUnissued,
            ),
          resolveModel: async () => ({
            binding,
            transport: ({ body, signal }) =>
              fetch(`${origin}/v1/chat/completions`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(body),
                signal,
              }),
          }),
          runtimeExecutable: async () => executable!,
          runtimeCheck: async () => ({ installed: true, state: 'ready', version: OPENCODE_VERSION }),
        })
        await service.initialize()
        const settings = await service.settings()
        await service.request({
          type: 'saveSettings',
          operationId: 'canvas-b-settings',
          expectedRevision: settings.revision,
          settings: { ...settings.settings, modelId: 'fixture-agent', reviewPolicy: 'automatic' },
        })
        const context = []
        for (const nodeId of [imageId, videoId]) {
          const preview = (await service.request({
            type: 'inputReferencePreview',
            projectId,
            sessionId,
            reference: {
              kind: 'canvas_selection',
              schemaVersion: 1,
              id: '',
              projectId,
              sessionId,
              workItemId: workspaceItemId,
              workflowId,
              nodeId,
              sourceGraphRevision: baseline.revision,
              target: { type: 'node' },
            },
          })) as { result: CreativeInputReferencePreview }
          context.push(preview.result.reference)
        }
        const input = { type: 'send' as const, operationId: 'canvas-b-turn', sessionId, text: requestText, context }
        const admission = await service.request(input)
        const turn = await waitForTurn(projects, 'canvas-b-turn', modelErrors)
        expect(turn.phase).toBe('completed') // The model can finish its reply even with unresolved native effects.
        expect(emitted).toEqual([
          'native_modules',
          'native_load_modules',
          'canvas_read',
          'canvas_apply',
          'canvas_create_nodes',
          ...(mode === 'lost-ack' ? ['project_context'] : []),
        ])
        const saved = JSON.parse(
          await readFile(getWorkflowFilePath(f.repository.workflowsDirectory, workflowId), 'utf8'),
        ) as WorkflowDocument
        expect(saved.revision).toBe(baseline.revision + (mode === 'incompatible' ? 1 : 2))
        expect(saved.edges).toEqual(
          mode === 'incompatible' ? [] : [{ ...edge, binding: { mode: 'follow_active', sourceNodeId: imageId } }],
        )
        expect(saved.nodes.slice(0, 2)).toEqual(baseline.nodes)
        const drafts = saved.nodes.slice(2)
        expect(drafts).toHaveLength(10)
        expect(new Set(drafts.map((node) => node.id)).size).toBe(10)
        for (const [index, node] of drafts.entries()) {
          expect(node).toMatchObject({
            type: 'image_generation',
            position: draftNodes[index]!.position,
            data: { prompt: '', modelConfigId: '', functionMode: 'generate' },
          })
          expect(node.id).not.toBe(draftNodes[index]!.key)
        }
        const records = await projects.list('operation', projectId)
        const successfulTools =
          mode === 'complete'
            ? ['canvas_apply', 'canvas_create_nodes']
            : mode === 'incompatible'
              ? ['canvas_create_nodes']
              : ['canvas_apply']
        for (const tool of successfulTools) {
          const operationId = receipts.get(tool)?.operationId
          expect(operationId).toBeTruthy()
          expect(records.find((record) => record.id === operationId)?.value).toMatchObject({
            phase: 'completed',
            tool,
            scope: { projectId, sessionId, operationId },
          })
        }
        if (mode === 'complete') {
          expect(compactions).toBeGreaterThan(0)
          expect(recoveredCreation).toMatchObject({
            summaryOnly: true,
            canvasChanges: {
              workflowId,
              graphRevision: saved.revision,
              createdNodeCount: 10,
              createdNodeIds: drafts.map((node) => node.id),
            },
          })
        }
        if (mode === 'incompatible') {
          expect(partialReason).toBe('creative_canvas_connection_invalid')
          expect(records.find((record) => record.value.tool === 'canvas_apply')?.value).toMatchObject({
            phase: 'rejected',
            outcome: 'not_executed',
          })
          expect(await service.gates.list(projectId)).toEqual([])
        }
        if (mode === 'lost-ack') {
          // Inspect the original operation through the same Main journal and its
          // graph history; do not issue the business write again to check it.
          expect(lostOperationId).toBeTruthy()
          expect(records.find((record) => record.id === lostOperationId)?.value).toMatchObject({
            phase: 'reconciliation_required',
            tool: 'canvas_create_nodes',
          })
          expect(await service.readiness({ sessionId })).toMatchObject({
            canSubmit: false,
            run: { state: 'reconciliation_required', unresolvedOperationIds: [lostOperationId] },
          })
          const history = await projects.get('operation', `canvas-history-${creativeFingerprint(lostOperationId!)}`)
          expect(history?.value).toMatchObject({
            phase: 'canvas_applied',
            scope: { operationId: lostOperationId, projectId, sessionId },
            result: {
              commandId: lostOperationId,
              graphRevision: saved.revision,
              changedNodeIds: drafts.map((node) => node.id),
            },
          })
          expect(saved.appliedCanvasCommands?.filter((record) => record.commandId === lostOperationId)).toHaveLength(1)
          expect(records.filter((record) => record.value.tool === 'canvas_create_nodes')).toHaveLength(1)
        }
        const candidates = confirmedSessionToolCandidates(
          records,
          projectId,
          sessionId,
          await events(projectId, sessionId),
        )
        const sourceOperations = successfulTools.map((tool) => receipts.get(tool)!.operationId)
        expect(new Set(candidates.map((candidate) => candidate.operationId))).toEqual(new Set(sourceOperations))
        expect(new Set(candidates.map((candidate) => candidate.id))).toEqual(new Set([workflowId]))
        const [item, ...others] = await tasks(projectId, sessionId)
        expect(others).toEqual([])
        expect(item).toMatchObject({
          kind: 'canvas',
          id: workflowId,
          title: 'Existing picture and video',
          target: { kind: 'workflow', id: workflowId },
          turnId: input.operationId,
        })
        expect(sourceOperations).toContain(item?.operationId)
        const { sessionId: siblingId } = (await projects.createSession({
          operationId: 'canvas-b-other-session',
          projectId,
          title: 'Unrelated conversation',
        })) as { sessionId: string }
        expect(await tasks(projectId, siblingId)).toEqual([])
        // Replaying the admitted input's identity reads that receipt. Its frozen
        // selection is now stale and must not dispatch a new turn or write.
        expect(await service.request(input)).toEqual(admission)
        expect(await f.repository.getWorkflow(workflowId)).toEqual(saved)
        expect(f.notCalled).not.toHaveBeenCalled()
        expect((await f.database.readAtomicProjection(workflowId)).runs).toEqual([])
        await mkdir(out, { recursive: true })
        await writeFile(
          join(out, 'graph-proof.json'),
          JSON.stringify(
            {
              mode,
              projectId,
              sessionId,
              baseline,
              saved,
              tools: emitted,
              receipts: Object.fromEntries(receipts),
              recoveredCreation,
              partialReason,
              lostOperationId,
            },
            null,
            2,
          ),
        )
      } catch (error) {
        await mkdir(out, { recursive: true })
        await writeFile(
          join(out, 'failure.json'),
          JSON.stringify(
            {
              mode,
              emitted,
              modelErrors,
              receipts: [...receipts],
              recoveredCreation,
              lostOperationId,
              error: String(error),
            },
            null,
            2,
          ),
        )
        throw error
      } finally {
        await service?.close()
        await model?.close()
        await f.close({ preserveFiles: true })
      }
    },
    90_000,
  )
})
