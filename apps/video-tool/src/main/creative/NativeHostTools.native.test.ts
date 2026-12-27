import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { AnimationApi } from '../../shared/animation/contracts'
import { NATIVE_TOOL_CONTRACT_VERSION } from '../../shared/nativeTools/contracts'
import { templateServiceTestFixture } from '../workbench/templates/templateServiceTestFixture'
import { CreativeDirectoryGrants } from './CreativeDirectoryGrants'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeProjectService } from './CreativeProjectService'
import { creativeFingerprint } from './CreativeStore'
import { NATIVE_AGENT_VERSION } from './runtime/contracts'
import { nativeHostToolDescriptor } from './tools/NativeHostToolContract'
// @ts-expect-error Reusable local deterministic fixture is outside the application TS project.
import { startCreativeHarnessFixture } from '../../../../../scripts/creative-harness-fixture.mjs'
// @ts-expect-error Parse real official runtime responses; do not mock host receipts.
import { creativeScenarioReplies } from '../../../../../scripts/creative-harness-e2e-scenario.mjs'

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))
type Json = Record<string, unknown>
type Call = { id: string; function: { name: string; arguments: string } }
type Input = { body: unknown; userText: string; requestIndex: number; tools: { function?: { name: string; description?: string }; name?: string; description?: string }[]; call(name: string, input: Json): Call }
type Reply = { operationId?: string; state?: string; error?: unknown; result?: Json; workItemId?: string; snapshot?: Json; reconciliation?: Json }
const MODEL_CONFIG_ID = 'local-host-contract-model-config'
async function poll(check: () => Promise<boolean>, label: string) {
  const started = Date.now()
  while (!await check()) { if (Date.now() - started > 90000) throw new Error(`native_host_runtime_timeout:${label}`); await new Promise(resolve => setTimeout(resolve, 40)) }
}

describe('versioned host contracts through the official parent and worker runtime', () => {
  it('reads real native context/schema/files, saves parent and worker documents, and retains distinct scoped operation identities', async () => {
    const f = await templateServiceTestFixture(), projects = new CreativeProjectService(f.store, f.data)
    const out = path.resolve(process.env.HOODMAGIC_CREATIVE_TEST_OUTPUT ?? '../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native', 'host-schema-wire')
    await mkdir(out, { recursive: true })
    const created = await projects.createProject({ operationId: 'host-wire-project', title: 'Real host parent worker contracts', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
    const grants = new CreativeDirectoryGrants(projects), directory = path.join(f.root, 'explicit-human-grant')
    await mkdir(directory, { recursive: true }); await writeFile(path.join(directory, 'authorized-original.txt'), 'Host contract local original')
    const grant = await grants.grant({ operationId: 'host-wire-grant', projectId: created.projectId, directory }) as { grantId: string }
    const names = new Map<string, { name: string; worker: boolean }>(), modelErrors: string[] = [], emitted: Json[] = [], observed: Json[] = []
    const fixture = await startCreativeHarnessFixture({ delayMs: 10, outputDirectory: path.join(out, 'fixture'), scenario: {
      selectCalls({ body, userText, tools, requestIndex, call }: Input) {
        const worker = userText.includes('Role: host-contract-worker'), all = creativeScenarioReplies(body) as Map<string, Reply>
        const replies = [...all].filter(([id]) => names.get(id)?.worker === worker)
        const byName = (name: string) => [...replies].reverse().find(([id]) => names.get(id)?.name === name)?.[1]
        const emit = (name: string, args: Json) => { const next = call(name, args); names.set(next.id, { name, worker }); emitted.push({ requestIndex, worker, tool: name, args }); return [next] }
        try {
          for (const [id, reply] of replies) {
            if (reply.error) throw new Error(`native_host_tool_failed:${names.get(id)?.name}:${JSON.stringify(reply)}`)
            if (!observed.some(item => item.callId === id)) observed.push({ callId: id, worker, tool: names.get(id)?.name, receipt: reply })
          }
          const definition = tools.find(tool => (tool.function?.name ?? tool.name) === 'project_context')
          const description = definition?.function?.description ?? definition?.description ?? ''
          expect(description).toContain(NATIVE_TOOL_CONTRACT_VERSION)
          expect(description).toContain(nativeHostToolDescriptor('project_context')!.schemaHash)
          if (!byName('native_modules')) return emit('native_modules', {})
          if (!byName('native_schema_read')) return emit('native_schema_read', { toolName: 'project_context', schemaType: 'output', expectedSchemaHash: nativeHostToolDescriptor('project_context')!.schemaHash, offset: 0, limit: 80 })
          const schema = byName('native_schema_read')!.result!
          expect(schema).toMatchObject({ toolName: 'project_context', schemaType: 'output', contractVersion: NATIVE_TOOL_CONTRACT_VERSION, schemaHash: nativeHostToolDescriptor('project_context')!.schemaHash, offset: 0, hasMore: true, nextOffset: 80 })
          expect(schema.text).toBe(JSON.stringify(nativeHostToolDescriptor('project_context')!.outputSchema).slice(0, 80))
          const hostTools = ['project_document', 'project_context_page', 'project_context_read', 'project_session_messages', 'project_files', 'harness_work']
          if (!worker) hostTools.push('harness_delegate')
          if (!byName('native_load_modules')) return emit('native_load_modules', { modules: [], toolNames: hostTools })
          expect(byName('native_load_modules')!.result!.selectedToolNames).toEqual(expect.arrayContaining(hostTools))
          if (!byName('project_context')) return emit('project_context', {})
          expect(byName('project_context')!.reconciliation).toMatchObject({ automaticWritesBlocked: false })
          if (!byName('project_document')) return emit('project_document', { expectedRevision: 0, title: worker ? 'Worker exact native document' : 'Parent exact native document', text: worker ? 'Worker inherited the actual parent project and saved this native original.' : 'Parent formal native original from the official runtime.' })
          const documentId = String(byName('project_document')!.result!.documentId)
          if (!byName('project_context_page')) return emit('project_context_page', { collection: 'documents', limit: 25 })
          if (!byName('project_context_read')) return emit('project_context_read', { collection: 'documents', objectId: documentId, field: 'text', expectedRevision: 1, offset: 0, limit: 8000 })
          expect(byName('project_context_read')!.result).toMatchObject({ objectId: documentId, revision: 1, text: worker ? 'Worker inherited the actual parent project and saved this native original.' : 'Parent formal native original from the official runtime.' })
          if (!byName('project_session_messages')) return emit('project_session_messages', { targetSessionId: created.sessionId, limit: 2 })
          if (!byName('project_files')) return emit('project_files', { grantId: grant.grantId, limit: 10 })
          expect(byName('project_files')!.result).toMatchObject({ entries: [{ name: 'authorized-original.txt', relativePath: 'authorized-original.txt', kind: 'file' }] })
          if (!worker && !byName('harness_delegate')) return emit('harness_delegate', { role: 'host-contract-worker', objective: 'Read the real shared native context and versioned host schema, then create and read one new formal native document through Main. Do not invent references or delegate.', dependsOn: [], targetRefs: [] })
          if (!byName('harness_work')) return emit('harness_work', {})
          return []
        } catch (error) { modelErrors.push(String(error)); throw error }
      },
      finalText: 'The exact Main native document was saved and read through the versioned internal host tools.',
    } }) as { origin: string; evidence: unknown[]; close(): Promise<void> }
    const extensions = new CreativeExtensions({ projects, root: path.join(f.root, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } })
    const binding = { providerId: 'local-host-contract-fixture', modelId: 'fixture-agent', protocol: 'chat_completions' as const, toolCallingVerified: true, supportsImages: false, maxOutputTokens: 4096, contextTokens: 65536 }
    const configurationFingerprint = creativeFingerprint({ modelConfigId: MODEL_CONFIG_ID, binding })
    const service = new CreativeHarnessService({ projects, directory: path.join(f.root, 'creative'), grants, extensions, animation: {} as AnimationApi, ports: {},
      listModels: async () => [{ modelConfigId: MODEL_CONFIG_ID, label: 'Local host contract model', providerLabel: 'Local deterministic fixture', state: 'ready' }],
      resolveModel: async settings => {
        if (settings.modelId !== MODEL_CONFIG_ID) throw new Error('host_fixture_model_config_not_selected')
        return { binding, configurationFingerprint, transport: ({ body, signal }) => fetch(`${fixture.origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal }) }
      },
      runtimeCheck: async () => ({ installed: true, state: 'ready', version: NATIVE_AGENT_VERSION }),
    })
    let failure: unknown
    try {
      await service.initialize()
      const initial = await service.settings()
      await service.request({ type: 'saveSettings', operationId: 'host-wire-model-settings', expectedRevision: initial.revision, settings: { ...initial.settings, modelId: MODEL_CONFIG_ID } })
      expect((await service.settings()).settings.modelId).toBe(MODEL_CONFIG_ID)
      await service.request({ type: 'send', operationId: 'host-wire-parent-input', sessionId: created.sessionId, text: 'Use the versioned host tools to save and re-read a formal native project document, then delegate the same host contract audit to a host-contract-worker in this project.' })
      await poll(async () => { if (modelErrors.length) throw new Error(modelErrors.join('\n')); return (await projects.get('operation', 'host-wire-parent-input'))?.value.phase === 'completed' && (await projects.list('work', created.projectId)).some(work => work.value.state === 'succeeded') }, 'parent_and_worker_completed')
      const documents = await projects.list('document', created.projectId), works = await projects.list('work', created.projectId), operations = await projects.list('operation', created.projectId)
      expect(documents).toHaveLength(2); expect(works).toHaveLength(1)
      const admittedInputs = await Promise.all(['host-wire-parent-input', `delegate-turn:${works[0]!.id}`].map(id => projects.get('operation', id)))
      for (const input of admittedInputs) {
        expect(input).toBeDefined()
        expect(input!.value).toMatchObject({
          frozenInput: { modelConfigId: MODEL_CONFIG_ID, configurationFingerprint, nativeModelBinding: binding, settings: { modelId: MODEL_CONFIG_ID } },
          contextEnvelope: { admission: { model: { modelConfigId: MODEL_CONFIG_ID, configurationFingerprint, providerId: binding.providerId, modelId: binding.modelId, protocol: binding.protocol } } },
        })
      }
      expect(documents.map(document => document.value.sourceSessionId)).toEqual([created.sessionId, created.sessionId])
      expect(documents.filter(document => document.value.sourceWorkItemId === works[0]!.id)).toHaveLength(1)
      expect(observed.filter(item => item.tool === 'project_document')).toHaveLength(2)
      const documentOperations = operations.filter(operation => operation.value.tool === 'project_document')
      expect(documentOperations).toHaveLength(2)
      expect(documentOperations.map(operation => operation.value.phase)).toEqual(['completed', 'completed'])
      expect(new Set(documentOperations.map(operation => operation.id)).size).toBe(2)
      expect(documentOperations.filter(operation => (operation.value.scope as Json).workItemId === works[0]!.id)).toHaveLength(1)
      expect(await service.gates.list(created.projectId)).toEqual([])
      expect(f.notCalled).not.toHaveBeenCalled()
      await writeFile(path.join(out, 'native-host-schema-wire-proof.json'), JSON.stringify({ status: 'Passed', boundary: 'embedded agent, production Harness/adapter/scheduler/strict host receipt projector, Main-only directory grants and actual disk SQLite. Local deterministic planning fixture, not autonomous real-model planning or media generation. Eleven host controls execute in the actual parent and/or worker; native_continue_after is covered separately by CreativeContinuationWorker.native.test.ts.', runtimeVersion: NATIVE_AGENT_VERSION, source: 'embedded', contractVersion: NATIVE_TOOL_CONTRACT_VERSION, profileDirectory: f.root, ...created, modelConfiguration: { modelConfigId: MODEL_CONFIG_ID, configurationFingerprint, binding }, admittedInputs, documents, works, documentOperations, observed, emitted, modelRequests: fixture.evidence, autonomousRealModel: 'Unrun', realMediaSupplier: 'Unrun', packagedUi: 'Unrun' }, null, 2))
    } catch (error) { failure = error; throw error }
    finally {
      if (failure) await writeFile(path.join(out, `failure-${Date.now()}.json`), JSON.stringify({ status: 'Failed', profileDirectory: f.root, error: String(failure), stack: failure instanceof Error ? failure.stack : undefined, modelErrors, emitted, observed, modelRequests: fixture.evidence, documents: await projects.list('document', created.projectId), works: await projects.list('work', created.projectId), operations: await projects.list('operation', created.projectId) }, null, 2))
      await service.close(); await fixture.close(); await f.close({ preserveFiles: true })
    }
  }, 180000)
})
