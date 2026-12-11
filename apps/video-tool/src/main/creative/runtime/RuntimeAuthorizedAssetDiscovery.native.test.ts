/** Native library discovery through real Main/SQLite and fixed official runtime.
 * Only model decisions use the existing deterministic loopback fixture. */
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import type { AnimationApi } from '../../../shared/animation/contracts'
import type { LibraryPage } from '../../../shared/workbench/libraryContracts'
import type { AssetItem } from '@hoodmagic/video-core'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import { ChatTextService } from '../../workbench/chatText/ChatTextService'
import { WorkbenchLibraryService } from '../../workbench/library/WorkbenchLibraryService'
import { templateServiceTestFixture } from '../../workbench/templates/templateServiceTestFixture'
import { CreativeDirectoryGrants } from '../CreativeDirectoryGrants'
import { CreativeProjectService } from '../CreativeProjectService'
import { CreativeExtensions } from '../CreativeExtensions'
import { CreativeHarnessService } from '../CreativeHarnessService'
import { createProductionBusinessPorts } from '../tools/createProductionBusinessPorts'
import { OPENCODE_WINDOWS_EXE_SHA256 } from './contracts'
// @ts-expect-error Existing authorized local model protocol fixture.
import { startCreativeHarnessFixture } from '../../../../../../scripts/creative-harness-fixture.mjs'
// @ts-expect-error Actual linked official runtime tool receipts.
import { creativeScenarioReplies } from '../../../../../../scripts/creative-harness-e2e-scenario.mjs'
// @ts-expect-error Test model choices use real Main directory/load receipts.
import { createRuntimeDiscoveryFixture } from '../../../../../../scripts/creative-runtime-discovery-fixture.mjs'

type Json = Record<string, unknown>
type Call = { id: string; function: { name: string; arguments: string } }
type Model = { origin: string; evidence: unknown[]; diagnostics: { firstError: unknown }; close(): Promise<void> }
const executable = process.env.HOODMAGIC_OPENCODE_EXE
const outputRoot = resolve('../../output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/runtime/authorized-asset-discovery-official')
const pause = (ms: number) => new Promise(done => setTimeout(done, ms))

describe.skipIf(!executable)('official runtime no-attachment authorized native original discovery', () => {
  it.each(['existing-original', 'missing-only-asks'] as const)('%s discovers real managed library facts before deciding', async mode => {
    await mkdir(outputRoot, { recursive: true }); const output = await mkdtemp(join(outputRoot, `${mode}-`)), f = await templateServiceTestFixture()
    const projects = new CreativeProjectService(f.store, f.data), grants = new CreativeDirectoryGrants(projects), created = await projects.createProject({ operationId: 'asset-discovery-project', title: 'Goal-only original discovery', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
    const library = new WorkbenchLibraryService({ ...f.library.dependencies, transactData: update => f.data.transact(update) })
    const chatText = new ChatTextService({ store: f.store, chatExists: async id => (await f.data.read()).workspaceItems.some(item => item.kind === 'chat' && item.id === id) })
    const core = { readVideoToolData: () => f.data.read(), getVideoToolDataStore: () => f.data, getVideoToolDataDir: () => f.dataDirectory, getWorkbenchLibraryService: () => library, getWorkbenchTemplateService: () => f.service, getWorkbenchProjectRuntime: () => f.projects } as unknown as MainCoreRuntime
    const workflows = { getWorkflowRepository: () => f.repository } as unknown as MainWorkflowRuntime
    const ports = createProductionBusinessPorts({ core, workflows, projects, chatText, importGrantedFiles: async request => library.importGranted({ operationId: request.operationId, target: { scope: { kind: 'local' }, folderId: null } }, await Promise.all(request.relativePaths.map(async path => ({ kind: 'path' as const, path: await grants.resolve(request.scope.projectId, request.grantId, path) })))) })
    let selected: LibraryPage['items'][number] | undefined, prepared: AssetItem | undefined, pending: { tool: string; callId: string } | undefined, step = 0
    const discover = createRuntimeDiscoveryFixture(), linked: Json[] = [], wires: Json[] = []
    const fixture = await startCreativeHarnessFixture({ delayMs: 0, outputDirectory: join(output, 'actual-model-protocol'), scenario: { steps: [], selectCalls: ({ body, call }: { body: Json; call(name: string, args: Json): Call }) => {
      if (pending) {
        const receipt = (creativeScenarioReplies(body) as Map<string, Json>).get(pending.callId); if (!receipt || receipt.error) throw Error(`asset_discovery_actual_receipt_invalid:${JSON.stringify({ pending, receipt })}`)
        linked.push({ ...pending, receipt: structuredClone(receipt) })
        if (pending.tool === 'library_search') {
          const page = receipt.result as LibraryPage
          if (mode === 'existing-original') { expect(page.items).toHaveLength(1); selected = page.items[0] }
          else expect(page.items).toEqual([])
        }
        if (pending.tool === 'library_prepare_asset') { prepared = receipt.result as AssetItem; expect(prepared.id).toBeTruthy(); expect(prepared.contentHash).toBeTruthy() }
        if (pending.tool === 'request_decision') expect(receipt.state).toBe('waiting_user')
        pending = undefined
      }
      const tool = step === 0 ? 'library_search' : step === 1 ? mode === 'existing-original' ? 'library_prepare_asset' : 'request_decision' : undefined
      if (!tool) return []
      const discovery = discover(body, call, tool); if (discovery) return [discovery]
      const args: Json = tool === 'library_search' ? { scope: { kind: 'local' }, category: 'image', search: mode === 'existing-original' ? 'AUTHORIZED_PRODUCT_ORIGINAL' : 'MISSING_REQUIRED_PRODUCT_ORIGINAL', limit: 10 } : tool === 'request_decision' ? { question: 'The required product original was not found in the already authorized local project materials. Please provide that product original.', choices: [], answerType: 'text', maxLength: 8000 } : { entryId: selected!.entry.id, placementId: selected!.placement.id, expectedEntryRevision: selected!.entry.revision, expectedPlacementRevision: selected!.placement.revision }
      const chosen = call(tool, args); chosen.function.arguments = JSON.stringify({ input: args }); pending = { tool, callId: chosen.id }; step++; return [chosen]
    }, finalText: () => mode === 'existing-original' ? 'I discovered and prepared the exact already authorized original without asking the user to attach it again.' : 'The authorized search found no required original. Only that missing original was requested; no generation was submitted.' } }) as Model
    const service = new CreativeHarnessService({ projects, directory: join(f.root, 'creative'), grants, extensions: new CreativeExtensions({ projects, root: join(f.root, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }), ports, animation: {} as AnimationApi, runtimeExecutable: async () => executable!, runtimeCheck: async () => ({ installed: true, state: 'ready', version: '1.19.5' }), resolveModel: async () => ({ configurationFingerprint: 'official-native-local-original-discovery-binding', binding: { providerId: 'existing-local-protocol', modelId: 'fixture-agent', protocol: 'chat_completions', toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 128000 }, transport: async ({ body, signal }) => { wires.push(structuredClone(body)); return fetch(`${fixture.origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal }) } }) })
    let status: 'Passed' | 'Failed' = 'Failed', failure: unknown, imported: unknown, originalHash = ''
    try {
      expect(createHash('sha256').update(await readFile(executable!)).digest('hex')).toBe(OPENCODE_WINDOWS_EXE_SHA256)
      if (mode === 'existing-original') {
        const directory = join(f.root, 'already-granted-originals'); await mkdir(directory)
        const bytes = await sharp({ create: { width: 13, height: 17, channels: 3, background: '#284c72' } }).png().toBuffer(); originalHash = createHash('sha256').update(bytes).digest('hex'); await writeFile(join(directory, 'AUTHORIZED_PRODUCT_ORIGINAL.png'), bytes)
        const grant = await grants.grant({ operationId: 'existing-local-explicit-project-grant', projectId: created.projectId, directory }) as { grantId: string }
        imported = await service.business.execute('library_import', { grantId: grant.grantId, relativePaths: ['AUTHORIZED_PRODUCT_ORIGINAL.png'] }, { ...created, operationId: 'already-authorized-project-import' })
        const began = Date.now(); while ((await library.batches.get('already-authorized-project-import')).state !== 'completed') { if (Date.now() - began > 20000) throw Error('actual_local_import_timeout'); await pause(20) }
      }
      const before = await projects.list('task', created.projectId)
      const settings = await service.settings(); await service.request({ type: 'saveSettings', operationId: 'asset-discovery-local-settings', expectedRevision: settings.revision, settings: { ...settings.settings, modelId: 'fixture-agent', reviewPolicy: 'automatic' } }); await service.initialize()
      await service.request({ type: 'send', operationId: 'asset-discovery-original-target', sessionId: created.sessionId, text: 'Use the existing authorized product original if available. Discover the material yourself; ask only for a necessary missing original. Do not generate, upload or fetch remote media.' })
      const began = Date.now(); while (true) { if (fixture.diagnostics.firstError) throw Error(JSON.stringify(fixture.diagnostics.firstError)); const row = await projects.get('operation', 'asset-discovery-original-target'); if (row && ['completed', 'failed', 'failed_before_submit', 'reconciliation_required'].includes(String(row.value.phase))) { expect(row.value.phase).toBe('completed'); break } if (Date.now() - began > 80000) throw Error('official_asset_discovery_timeout'); await pause(25) }
      expect(step).toBe(2); expect(linked).toHaveLength(2); expect((await projects.get('operation', 'asset-discovery-original-target'))!.value.context).toEqual([])
      expect((await projects.session(created.sessionId)).value.messages.find(message => message.turnId === 'asset-discovery-original-target' && message.role === 'user')!.inputReferences).toEqual([])
      expect(await projects.list('task', created.projectId)).toEqual(before); expect(await service.gates.list(created.projectId)).toEqual([]); expect(f.notCalled).not.toHaveBeenCalled()
      const decisions = (await projects.list('document', created.projectId)).filter(row => row.value.kind === 'decision')
      if (mode === 'existing-original') {
        expect(decisions).toEqual([]); expect(prepared!.contentHash).toBe(originalHash)
        const cached = (await f.data.read()).assetCache.items.find(item => item.id === prepared!.id)!; expect(createHash('sha256').update(await readFile(cached.localFilePath!)).digest('hex')).toBe(originalHash)
        expect((await projects.list('link', created.projectId)).some(link => link.value.objectId === prepared!.id)).toBe(true)
        expect((linked[1]!.receipt as Json).readVersions).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'library_entry', id: selected!.entry.id, revision: selected!.entry.revision })]))
      } else { expect(decisions).toHaveLength(1); expect(decisions[0]!.value).toMatchObject({ status: 'pending', question: expect.stringContaining('required product original') }); expect((await projects.list('operation', created.projectId)).some(row => /generate|submit/u.test(String(row.value.tool ?? '')))).toBe(false) }
      status = 'Passed'
    } catch (error) { failure = { message: String(error), stack: error instanceof Error ? error.stack : undefined }; throw error }
    finally {
      await service.close(); await fixture.close()
      const sources = ['apps/video-tool/src/main/creative/runtime/RuntimeAuthorizedAssetDiscovery.native.test.ts', 'apps/video-tool/src/main/creative/CreativeHarnessService.ts', 'apps/video-tool/src/main/creative/tools/createProductionBusinessPorts.ts', 'apps/video-tool/src/main/creative/tools/CreativeBusinessTools.ts']
      await writeFile(join(output, 'actual-official-authorized-asset-proof.json'), JSON.stringify({ status, mode, failure, boundary: 'Actual production native library grant/import/search/prepare/original bytes and Main/Harness/SQLite + fixed official OpenCode + deterministic local model protocol. No manual attachment on the original input, no synthetic business result. This tests authorized discovery and a necessary missing-original question; no image supplier, autonomous real model or packaged UI.', profile: f.root, database: f.databasePath, runtimeSha256: OPENCODE_WINDOWS_EXE_SHA256, created, imported, selected, prepared, originalHash, linked, wires, sources: await Promise.all(sources.map(async file => ({ file, sha256: createHash('sha256').update(await readFile(resolve('../..', file))).digest('hex') }))), operations: await projects.list('operation', created.projectId), decisions: await projects.list('document', created.projectId), fixtureEvidence: fixture.evidence, fixtureDiagnostics: fixture.diagnostics, realAutonomousModel: 'Unrun', realMediaSupplier: 'Unrun', packagedUi: 'Unrun' }, null, 2), { flag: 'wx' }); await library.dispose(); await f.close({ preserveFiles: true })
    }
  }, 150000)
})
