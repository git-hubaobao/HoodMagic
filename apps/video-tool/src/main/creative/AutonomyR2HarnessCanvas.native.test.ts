import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { AnimationApi } from '../../shared/animation/contracts'
import type { GoalProposal } from '../../shared/creative/goals'
import type { CreativeRecord } from '../../shared/creative/contracts'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import { createMainWorkflowRuntime } from '../bootstrap/MainWorkflowRuntime'
import { ChatTextService } from '../workbench/chatText/ChatTextService'
import { templateServiceTestFixture } from '../workbench/templates/templateServiceTestFixture'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeExtensions } from './CreativeExtensions'
import { createProductionBusinessPorts } from './tools/createProductionBusinessPorts'
import { createProductionCreativeDeliveryVerifier } from './tools/createProductionCreativeDeliveryVerifier'
// @ts-expect-error Reuse the existing local protocol fixture, not a model or business-service replacement.
import { startCreativeHarnessFixture } from '../../../../../scripts/creative-harness-fixture.mjs'
// @ts-expect-error Shared deterministic model scenario is JavaScript and has no TS declaration.
import { createAutonomyCanvasScenario, AUTONOMY_CANVAS_ROOT_TURN_ID, AUTONOMY_CANVAS_GOAL_TEXT, AUTONOMY_CANVAS_GOAL_PROPOSAL } from '../../../../../scripts/creative-assistant-autonomy-canvas-scenario.mjs'

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))
type Json = Record<string, unknown>
type FixtureModel = { origin: string; evidence: Json[]; diagnostics: unknown; close(): Promise<void> }
const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })
const rootTurnId = AUTONOMY_CANVAS_ROOT_TURN_ID as string
const originalText = AUTONOMY_CANVAS_GOAL_TEXT as string
const goalProposal = AUTONOMY_CANVAS_GOAL_PROPOSAL as GoalProposal
type CanvasScenarioState = { workflowId: string; taskId: string; firstGraph?: WorkflowDocument; finalGraph?: WorkflowDocument; repairRequestSeen: boolean; rootReplyEnded: boolean; completedRepair: boolean; schemaReads: Json[]; calls: Json[]; toolReceipts: Json[] }
const object = (value: unknown): Json => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Json : {}
async function hashFile(file: string) { const hash = createHash('sha256'); for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer); return hash.digest('hex') }
async function poll(read: () => Promise<boolean>, timeout = 120000) { const start = Date.now(); while (!await read()) { if (Date.now() - start > timeout) throw Error('r2_production_harness_native_timeout'); await new Promise(done => setTimeout(done, 35)) } }

describe.skipIf(!process.env.HOODMAGIC_OPENCODE_EXE)('Autonomy R2 production Main + official OpenCode + deterministic model', () => {
  it('discovers and loads exact schemas, automatically admits/binds a full goal, creates native Canvas, dispatches one durable missing-work input and verifies completion', async () => {
    const output = resolve('../../output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/validation/harness-canvas-native', `attempt-${Date.now()}`); await mkdir(output, { recursive: true })
    const f = await templateServiceTestFixture(); cleanup.push(() => f.close({ preserveFiles: true }))
    const projects = new CreativeProjectService(f.store, f.data), created = await projects.createProject({ operationId: 'r2-production-project', title: 'R2 automatic native Canvas repair', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
    const core = { readVideoToolData: () => f.data.read(), getVideoToolDataDir: () => f.dataDirectory, getVideoToolDataStore: () => f.data,
      getGenerationStorageRuntime: () => ({ mode: 'sqlite', store: f.database, readModel: f.database }), getWorkbenchProjectRuntime: () => ({ publishedReferences: async () => [] }),
      getMediaConfigurationV5Service: () => ({ listRuntimeCatalog: async () => ({ mediaModelConfigs: [] }) }), getWorkbenchLibraryService: () => f.library, getWorkbenchTemplateService: () => f.service, cleanupAudioWorkflowReceipts: async () => {},
    } as unknown as MainCoreRuntime
    const workflows = createMainWorkflowRuntime(() => core); f.repository = workflows.getWorkflowRepository()
    const chatText = new ChatTextService({ store: f.store, chatExists: async id => (await f.data.read()).workspaceItems.some(item => item.kind === 'chat' && item.id === id) })
    const animation = {} as AnimationApi, verifier = createProductionCreativeDeliveryVerifier({ core, workflows, projects, chatText, animation }), ports = createProductionBusinessPorts({ core, workflows, projects, chatText, deliveryVerifier: verifier })
    const { state: rawState, scenario } = createAutonomyCanvasScenario({ rootTurnId, originalText })
    const state = rawState as CanvasScenarioState, requests: Json[] = []
    const fixture = await startCreativeHarnessFixture({ delayMs: 15, outputDirectory: join(output, 'model-fixture'), scenario }) as FixtureModel; cleanup.push(() => fixture.close())
    const make = () => new CreativeHarnessService({ projects, directory: join(f.root, 'creative'), ports, animation, deliveryVerifier: verifier,
      extensions: new CreativeExtensions({ projects, root: join(f.root, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }),
      runtimeExecutable: async () => process.env.HOODMAGIC_OPENCODE_EXE!, runtimeCheck: async () => ({ installed: true, state: 'ready', version: '1.19.5' }),
      listModels: async () => [{ modelConfigId: 'r2-deterministic-model', label: 'R2 authorized deterministic model', providerLabel: 'local fixture', state: 'ready' }],
      resolveModel: async settings => { if (settings.modelId !== 'r2-deterministic-model') throw Error('R2 requires the explicitly selected local fixture model'); return { configurationFingerprint: 'r2-exact-local-model-configuration', binding: { providerId: 'r2-local-fixture', modelId: 'fixture-agent', protocol: 'chat_completions' as const, toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 128000 }, transport: async ({ body, signal }) => { requests.push({ index: requests.length + 1, body: structuredClone(body) }); await writeFile(join(output, `request-${String(requests.length).padStart(3, '0')}.json`), JSON.stringify(body, null, 2)); return fetch(`${fixture.origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal }) } } },
    })
    let service = make(); cleanup.push(() => service.close())
    let status = 'Failed', error: unknown
    try {
      const settings = await service.settings(); await service.request({ type: 'saveSettings', operationId: 'r2-select-authorized-local-model', expectedRevision: settings.revision, settings: { ...settings.settings, modelId: 'r2-deterministic-model', reviewPolicy: 'automatic' } }); await service.initialize()
      expect((await service.request({ type: 'send', operationId: rootTurnId, sessionId: created.sessionId, text: originalText })).result).toMatchObject({ accepted: true, queued: false })
      await poll(async () => {
        const input = await projects.get('operation', rootTurnId), repairs = (await projects.list('operation', created.projectId)).filter(row => row.value.repairOf === rootTurnId)
        for (const row of [input, ...repairs]) if (row && ['failed', 'failed_before_submit', 'reconciliation_required', 'cancelled'].includes(String(row.value.phase))) throw Error(`r2_harness_terminal:${row.id}:${row.value.phase}:${JSON.stringify(row.value.error)}`)
        return repairs.length === 1 && repairs[0]!.value.phase === 'completed' && object(repairs[0]!.value.goalAssessment).complete === true
      })
      const { workflowId, taskId, firstGraph, finalGraph, rootReplyEnded, repairRequestSeen, completedRepair, calls } = state
      const root = (await projects.get('operation', rootTurnId))!, repairs = (await projects.list('operation', created.projectId)).filter(row => row.value.repairOf === rootTurnId), repairInput = repairs[0]!, goal = (await service.goals.read(created.projectId, rootTurnId))!
      expect(rootReplyEnded && repairRequestSeen && completedRepair).toBe(true)
      expect(root.value.goalAssessment).toMatchObject({ complete: false, conditions: [{ id: 'preserve-product-instruction', status: 'Passed' }, { id: 'complete-connected-editable-workflow', status: 'Failed' }] })
      expect(goal).toMatchObject({ version: 2, status: 'confirmed', admission: { kind: 'policy_admitted' }, proposal: goalProposal, bindings: { 'editable-workflow': { ref: { kind: 'workflow', id: workflowId }, sourceOperationId: expect.any(String) } } })
      expect((await projects.list('document', created.projectId)).filter(row => row.value.kind === 'decision')).toEqual([])
      expect(repairInput.value).toMatchObject({ phase: 'completed', repairOf: rootTurnId, frozenInput: { nativeGoalText: originalText, nativeGoalTurnId: rootTurnId, configurationFingerprint: 'r2-exact-local-model-configuration' }, goalAssessment: { status: 'Passed', complete: true }, contextEnvelope: { admission: { source: { kind: 'goal_repair' } } } })
      expect((JSON.parse(String(repairInput.value.text)) as Json).missing).toMatchObject([{ id: 'complete-connected-editable-workflow' }])
      expect(await service.gates.list(created.projectId)).toEqual([]); expect((await projects.list('task', created.projectId))).toHaveLength(1)
      const saved = await f.repository.getWorkflow(workflowId); expect(saved.nodes).toHaveLength(2); expect(saved.edges).toHaveLength(1); expect(saved).toMatchObject({ id: finalGraph!.id, revision: finalGraph!.revision })
      expect(calls.filter(call => call.name === 'project_create_task')).toHaveLength(1); expect(calls.filter(call => call.name === 'canvas_apply')).toHaveLength(2); expect(calls.filter(call => /generate|submit/u.test(String(call.name)))).toHaveLength(0)
      expect((await projects.get('operation', `goal-progress:${rootTurnId}`))!.value.attempts).toHaveLength(1)
      const before = requests.length; await service.close(); service = make(); await service.initialize(); await new Promise(done => setTimeout(done, 100)); expect(requests).toHaveLength(before)
      expect((await service.goals.evaluateRoot(created.projectId, rootTurnId, true)).complete).toBe(true)
      expect(await f.repository.getWorkflow(workflowId)).toEqual(saved)
      const data = JSON.parse(await readFile(join(f.dataDirectory, 'data.json'), 'utf8')) as { workspaceItems: { id: string; kind: string }[] }; expect(data.workspaceItems).toContainEqual(expect.objectContaining({ id: taskId, kind: 'canvas' }))
      status = 'Passed'
    } catch (caught) { error = { message: caught instanceof Error ? caught.message : String(caught), stack: caught instanceof Error ? caught.stack : undefined }; throw caught }
    finally {
      const operations: readonly CreativeRecord[] = await projects.list('operation', created.projectId)
      await writeFile(join(output, 'report.json'), JSON.stringify({ status, error, scope: 'Actual production CreativeHarnessService/Main workflow factory/business ports/delivery verifier/production native goal reader/SQLite + official managed OpenCode EXE/SDK and real loopback protocol requests. Scripted local model deliberately ends its first reply with a missing edge; persistent goal_repair must dispatch another exact input and repair the saved graph. Native objects, tool calls, schema requests and progress budgets are actual production behavior. No Electron UI, real autonomous model, media supplier, generation, OAuth or upload.', actualRuntime: { path: process.env.HOODMAGIC_OPENCODE_EXE, sha256: await hashFile(process.env.HOODMAGIC_OPENCODE_EXE!) }, profile: f.root, database: f.databasePath, originalText, rootTurnId, created, ...state, operations, requestCount: requests.length, fixtureEvidence: fixture.evidence, fixtureDiagnostics: fixture.diagnostics, realAutonomousModel: 'Unrun', actualPackage: 'Unrun', realMediaSupplier: 'Unrun', physicalIme: 'Unrun', databaseReopenRecovery: 'Unrun', harnessAndOfficialRuntimeReconstruction: status }, null, 2) + '\n', { flag: 'wx' })
    }
  }, 180000)
})
