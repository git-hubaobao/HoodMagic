import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { AnimationApi } from '../../shared/animation/contracts'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../bootstrap/MainWorkflowRuntime'
import type { NativeContextEnvelopeV2 } from '../../shared/nativeTools/context'
import { ChatTextService } from '../workbench/chatText/ChatTextService'
import { templateServiceTestFixture } from '../workbench/templates/templateServiceTestFixture'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeProjectService } from './CreativeProjectService'
import { OPENCODE_VERSION, OPENCODE_WINDOWS_EXE_SHA256 } from './runtime/contracts'
import type { AgentModelTransport } from './runtime/contracts'
import { AGENT_CONTEXT_POLICY, AGENT_REQUEST_OUTPUT_TOKEN_BUDGET, assertAgentModelInputBudget } from './runtime/AgentModelPolicy'
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv'
import { nativeCanvasInputSchemaData } from './tools/NativeCanvasInputSchemaData'
import { createProductionBusinessPorts } from './tools/createProductionBusinessPorts'
// @ts-expect-error Shared local model fixture is outside the application TS project.
import { startCreativeHarnessFixture } from '../../../../../scripts/creative-harness-fixture.mjs'
// @ts-expect-error Shared parser reads actual official OpenCode tool outputs.
import { creativeScenarioReplies } from '../../../../../scripts/creative-harness-e2e-scenario.mjs'

type Json = Record<string, unknown>
type Tool = { function?: { name: string; parameters: Json }; name?: string; parameters?: Json }
type Call = { id: string; function: { name: string; arguments: string } }
type Input = { body: Json; tools: Tool[]; requestIndex: number; call(name: string, input: Json): Call }
const executable = process.env.HOODMAGIC_OPENCODE_EXE
const sha = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const object = (value: unknown): Json => value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {}

function schemaRefs(schema: Json): { path: string; ref: string; resolved: boolean }[] {
  const refs: { path: string; ref: string; resolved: boolean }[] = []
  const visit = (value: unknown, location: string) => {
    if (Array.isArray(value)) { value.forEach((item, index) => visit(item, `${location}[${index}]`)); return }
    if (!value || typeof value !== 'object') return
    const record = value as Json
    if (typeof record.$ref === 'string') {
      let resolved: unknown = schema
      if (record.$ref.startsWith('#/')) for (const part of record.$ref.slice(2).split('/').map(part => part.replace(/~1/gu, '/').replace(/~0/gu, '~'))) resolved = resolved && typeof resolved === 'object' ? (resolved as Json)[part] : undefined
      else resolved = undefined
      refs.push({ path: location, ref: record.$ref, resolved: !!resolved && typeof resolved === 'object' })
    }
    Object.entries(record).forEach(([key, nested]) => visit(nested, `${location}.${key}`))
  }
  visit(schema, '$')
  return refs
}
async function poll(check: () => Promise<boolean>, label: string) {
  const started = Date.now()
  while (!await check()) { if (Date.now() - started > 90000) throw new Error(`canvas_schema_runtime_timeout:${label}`); await new Promise(resolve => setTimeout(resolve, 40)) }
}

describe.skipIf(!executable)('complete Canvas schema through official runtime legacy bridge', () => {
  it('loads Canvas explicitly, exposes every native operation definition with root-resolvable references, and edits then reads the actual native graph', async () => {
    expect(createHash('sha256').update(await readFile(executable!)).digest('hex')).toBe(OPENCODE_WINDOWS_EXE_SHA256)
    const f = await templateServiceTestFixture(), projects = new CreativeProjectService(f.store, f.data)
    const out = path.resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/canvas-schema-budget-wire', path.basename(f.root))
    await mkdir(out, { recursive: true })
    const created = await projects.createProject({ operationId: 'schema-wire-project', title: 'Native Canvas schema wire', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
    const chatText = new ChatTextService({ store: f.store, chatExists: async id => (await f.data.read()).workspaceItems.some(item => item.id === id && item.kind === 'chat') })
    const core = { getVideoToolDataDir: () => f.dataDirectory, readVideoToolData: () => f.data.read(), getWorkbenchLibraryService: () => f.library, getWorkbenchTemplateService: () => f.service } as unknown as MainCoreRuntime
    const workflows = { getWorkflowRepository: () => f.repository } as unknown as MainWorkflowRuntime
    const names = new Map<string, string>(), modelErrors: string[] = [], emitted: { requestIndex: number; tool: string }[] = [], schemas: { requestIndex: number; schema: Json; definitionCount: number; refs: ReturnType<typeof schemaRefs>; validation?: { positive: unknown; negative: unknown } | undefined }[] = []
    const observedReplies = new Map<string, { receipt: Json; requestIndex: number; conversationHash: string }>(), contexts = new Map<string, NativeContextEnvelopeV2>(), summaries = new Map<string, string>(), compactions: Json[] = [], wireRequests: Json[] = []
    let original: Json | undefined, workflowId = '', canvasOperationId = ''
    const fixture = await startCreativeHarnessFixture({ delayMs: 10, outputDirectory: path.join(out, 'fixture'), scenario: {
      selectCalls({ body, tools, requestIndex, call }: Input) {
        const replies = creativeScenarioReplies(body) as Map<string, Json>, conversationHash = sha(body)
        const messages = (Array.isArray(body.messages) ? body.messages : Array.isArray(body.input) ? body.input : []) as Json[]
        for (const message of messages) {
          if (message.role !== 'user') continue
          const text = typeof message.content === 'string' ? message.content : Array.isArray(message.content) ? message.content.map(part => String(object(part).text ?? '')).join('\n') : ''
          for (const line of text.split('\n').filter(value => value.startsWith('{"fullManifest":'))) {
            const context = (JSON.parse(line) as { context: NativeContextEnvelopeV2 }).context
            contexts.set(context.identity.inputId, structuredClone(context))
          }
        }
        for (const [id, receipt] of replies) {
          if (!names.has(id)) continue
          const previous = observedReplies.get(id)
          if (previous) expect(sha(receipt)).toBe(sha(previous.receipt))
          else observedReplies.set(id, { receipt: structuredClone(receipt), requestIndex, conversationHash })
        }
        const byName = (name: string) => [...observedReplies].reverse().find(([id]) => names.get(id) === name)?.[1].receipt as { error?: unknown; result?: Json; operationId?: string } | undefined
        const emit = (name: string, args: Json) => { const result = call(name, args); result.function.arguments = JSON.stringify({ input: args }); names.set(result.id, name); emitted.push({ requestIndex, tool: name }); return [result] }
        try {
          if (tools.length === 0) {
            const before = structuredClone(emitted)
            const summary = JSON.stringify({ purpose: 'actual-conversation-compaction', inputs: [...contexts.values()].map(context => ({ identity: context.identity, source: context.admission.source, goalHash: context.admission.goal.hash, goalText: context.admission.goal.text.slice(0, 320) })), receipts: [...observedReplies].map(([id, item]) => ({ callId: id, tool: names.get(id), operationId: item.receipt.operationId, state: item.receipt.state ?? item.receipt.phase, resultId: object(item.receipt.result).id, workflowId: object(item.receipt.result).workflowId, receiptHash: sha(item.receipt), observedRequestIndex: item.requestIndex, observedConversationHash: item.conversationHash })), sourceConversationHash: conversationHash, instruction: 'Continue the same Main input and actual native graph. Exact linked tool outputs remain authoritative; this summary is not a new tool receipt or a completed native action.' })
            const bytes = Buffer.byteLength(summary, 'utf8'); expect(bytes).toBeLessThanOrEqual(12_288); expect(emitted).toEqual(before)
            summaries.set(conversationHash, summary); compactions.push({ requestIndex, conversationHash, bytes, summary, before, after: structuredClone(emitted), actualToolCount: 0 })
            return []
          }
          for (const reply of replies.values()) if (reply.error) throw new Error(`canvas_schema_native_tool_failed:${JSON.stringify(reply)}`)
          if (!byName('native_load_modules')) {
            expect(tools.some(tool => (tool.function?.name ?? tool.name) === 'canvas_apply')).toBe(false)
            return emit('native_load_modules', { modules: ['canvas'], toolNames: ['project_create_task', 'canvas_apply', 'canvas_read'] })
          }
          const tool = tools.find(tool => (tool.function?.name ?? tool.name) === 'canvas_apply')
          expect(tool).toBeDefined()
          const schema = (tool!.function?.parameters ?? tool!.parameters)!, input = (schema.properties as Json).input as Json
          const defs = (schema.$defs ?? input.$defs) as Json | undefined, refs = schemaRefs(schema)
          const record = { requestIndex, schema, definitionCount: Object.keys(defs ?? {}).length, refs, validation: undefined as { positive: unknown; negative: unknown } | undefined }
          schemas.push(record)
          expect(Object.keys(nativeCanvasInputSchemaData.definitions)).toHaveLength(275)
          expect((input.properties as Json).operations).toMatchObject({ type: 'array', items: expect.any(Object) })
          expect(refs.length).toBeGreaterThan(0)
          expect(refs.filter(ref => !ref.resolved)).toEqual([])
          const accepts = new AjvJsonSchemaValidator().getValidator(schema)
          const positive = accepts({ input: { workflowId: 'real-workflow', expectedGraphRevision: 0, operations: [{ type: 'add_nodes', nodes: [{ id: 'temporary-prompt', type: 'prompt', position: { x: 0, y: 0 }, data: { label: 'Prompt', text: 'Editable prompt' } }] }] } })
          const negative = accepts({ input: { workflowId: 'real-workflow', expectedGraphRevision: 0, operations: [{ type: 'invented_operation' }] } })
          record.validation = { positive, negative }
          expect(positive.valid).toBe(true)
          expect(negative.valid).toBe(false)
          if (!byName('project_create_task')) return emit('project_create_task', { kind: 'canvas', title: 'Native schema validated graph' })
          workflowId = String(byName('project_create_task')!.result!.workflowId)
          if (!byName('canvas_apply')) return emit('canvas_apply', { workflowId, expectedGraphRevision: 0, operations: [{ type: 'add_nodes', nodes: [{ id: 'model-temporary-prompt', type: 'prompt', position: { x: 64, y: 96 }, data: { label: 'Official runtime semantic input', text: 'Persisted through a complete root-resolvable native Canvas schema.' } }] }] })
          canvasOperationId = byName('canvas_apply')!.operationId!
          if (!byName('canvas_read')) return emit('canvas_read', { workflowId })
          original = byName('canvas_read')!.result
          return []
        } catch (error) { modelErrors.push(String(error)); throw error }
      },
      finalText: ({ body }: { body: Json }) => summaries.get(sha(body)) ?? 'The actual native Canvas prompt is persisted and has been read back through the native tool.',
    } }) as { origin: string; evidence: unknown[]; close(): Promise<void> }
    const credentials = new Map<string, string>(), extensions = new CreativeExtensions({ projects, root: path.join(f.root, 'extensions'), credentials: { get: async id => credentials.get(id), set: async (id, value) => { credentials.set(id, value) }, delete: async id => { credentials.delete(id) } } })
    const binding = { providerId: 'local-schema-fixture', modelId: 'fixture-agent', protocol: 'chat_completions' as const, toolCallingVerified: true, supportsImages: false, maxOutputTokens: AGENT_REQUEST_OUTPUT_TOKEN_BUDGET, contextTokens: AGENT_CONTEXT_POLICY.contextTokens, contextPolicy: AGENT_CONTEXT_POLICY }
    const transport: AgentModelTransport = request => {
      assertAgentModelInputBudget(request.body, binding, binding.maxOutputTokens)
      const body = request.body, wire = JSON.stringify(body), budgetBytes = Buffer.byteLength(JSON.stringify({ messages: body.messages, input: body.input, instructions: body.instructions, tools: body.tools }), 'utf8')
      wireRequests.push({ body: structuredClone(body), runtimeInput: structuredClone(request.runtimeInput), wireBytes: Buffer.byteLength(wire, 'utf8'), estimatedInputTokens: Math.ceil(budgetBytes / 2), outputTokens: binding.maxOutputTokens, reservedTokens: binding.contextPolicy.reservedTokens, toolNames: (Array.isArray(body.tools) ? body.tools : []).map(tool => object(object(tool).function).name ?? object(tool).name) })
      return fetch(`${fixture.origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: wire, signal: request.signal })
    }
    const service = new CreativeHarnessService({ projects, directory: path.join(f.root, 'creative'), extensions, animation: {} as AnimationApi, ports: createProductionBusinessPorts({ core, workflows, projects, chatText }), resolveModel: async () => ({ binding, transport }), runtimeExecutable: async () => executable!, runtimeCheck: async () => ({ installed: true, state: 'ready', version: OPENCODE_VERSION }) })
    let failure: unknown
    try {
      await service.initialize()
      const settings = await service.settings()
      await service.request({ type: 'saveSettings', operationId: 'schema-wire-settings', expectedRevision: settings.revision, settings: { ...settings.settings, modelId: 'fixture-agent', reviewPolicy: 'automatic' } })
      await service.request({ type: 'send', operationId: 'schema-wire-input', sessionId: created.sessionId, text: 'Load the Canvas module, create a real native Canvas, add one editable prompt by semantic canvas_apply using the published complete schema, and read its exact saved graph.' })
      await poll(async () => { if (modelErrors.length) throw new Error(modelErrors.join('\n')); return (await projects.get('operation', 'schema-wire-input'))?.value.phase === 'completed' }, 'model_loop_completed')
      expect(emitted.map(item => item.tool)).toEqual(['native_load_modules', 'project_create_task', 'canvas_apply', 'canvas_read'])
      const saved = await f.repository.getWorkflow(workflowId)
      expect(saved.revision).toBe(1); expect(saved.nodes).toHaveLength(1)
      expect(saved.nodes[0]).toMatchObject({ type: 'prompt', position: { x: 64, y: 96 }, data: { text: 'Persisted through a complete root-resolvable native Canvas schema.' } })
      expect(saved.nodes[0]!.id).not.toBe('model-temporary-prompt')
      expect(original).toMatchObject({ id: workflowId, revision: 1, nodes: [expect.objectContaining({ id: saved.nodes[0]!.id })] })
      expect((await projects.get('operation', canvasOperationId))?.value.phase).toBe('completed')
      expect(await service.gates.list(created.projectId)).toEqual([])
      expect(f.notCalled).not.toHaveBeenCalled()
      await writeFile(path.join(out, 'native-canvas-schema-wire-proof.json'), JSON.stringify({ status: 'Passed', boundary: 'Official OpenCode runtime/SDK/plugin legacy JSON-schema bridge + production Harness/Main native ports + actual disk SQLite and workflow original. Production default context/output policy is active. Deterministic local planning model. No paid provider, autonomous real model or packaged UI. This is a native editable prompt delivery, not image generation.', modelBinding: binding, runtimeVersion: OPENCODE_VERSION, profileDirectory: f.root, ...created, workflowId, canvasOperationId, emitted, definitions: schemas[0]?.definitionCount, allRefsRootResolvable: schemas.every(item => item.refs.every(ref => ref.resolved)), schemas, saved, nativeRead: original, wireRequests, compactions, observedReplies: [...observedReplies], modelRequests: fixture.evidence, autonomousRealModel: 'Unrun', realMediaSupplier: 'Unrun', packagedUi: 'Unrun' }, null, 2))
    } catch (error) { failure = error; throw error }
    finally {
      if (failure) await writeFile(path.join(out, `failure-${Date.now()}.json`), JSON.stringify({ status: 'Failed', profileDirectory: f.root, error: String(failure), stack: failure instanceof Error ? failure.stack : undefined, modelErrors, emitted, schemas, wireRequests, compactions, observedReplies: [...observedReplies], modelRequests: fixture.evidence, operations: await projects.list('operation', created.projectId) }, null, 2))
      await service.close(); await fixture.close(); await f.close({ preserveFiles: true })
    }
  }, 180000)
})
