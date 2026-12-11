import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { AnimationDocument } from '../../shared/animation/contracts'
import type { NativeMcpClientCreated, NativeMcpStatus } from '../../shared/nativeTools/mcp'
import { AnimationService } from '../animation/AnimationService'
import { createAnimationManagedAssets } from '../animation/AnimationManagedAssets'
import { LocalNativeMcpService } from '../mcp/LocalNativeMcpService'
import { templateServiceTestFixture } from '../workbench/templates/templateServiceTestFixture'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeProjectService } from './CreativeProjectService'
import type { RuntimeToolInvocation, RuntimeToolReceipt } from './runtime/contracts'

type Json = Record<string, unknown>
const cleanup: (() => Promise<unknown>)[] = [], proofs: Json[] = []
const output = resolve('../../output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/validation/native-version-parity')
afterEach(async () => { vi.restoreAllMocks(); for (const close of cleanup.splice(0).reverse()) await close() })
afterAll(async () => {
  await mkdir(output, { recursive: true })
  await writeFile(join(output, `report-${Date.now()}.json`), JSON.stringify({ status: proofs.length === 1 ? 'Passed' : 'Failed', expectedProofs: 1, actualProofs: proofs.length,
    boundary: 'Real native AnimationService, production Main builtin execution, production local MCP server + official SDK HTTP client, and disk SQLite. Human path is the service used by native UI; no Electron controls. No runtime executable, model, supplier, media, OAuth, cloud or paid request.', proofs }, null, 2) + '\n', { flag: 'wx' })
})

describe('R2 same stale native revision across native service, builtin Main and actual MCP SDK', () => {
  it('refuses the same stale animation save after a real human save, preserving exact document/version history and no unknown gate in all three entry paths', async () => {
    const f = await templateServiceTestFixture(); cleanup.push(() => f.close({ preserveFiles: true }))
    const projects = new CreativeProjectService(f.store, f.data)
    const created = await projects.createProject({ operationId: 'r2-version-parent', title: 'Exact native stale revision', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
    const forbidden = vi.fn(async (): Promise<never> => { throw Error('No external execution in native version parity.') })
    const animation = new AnimationService({ persistence: { execute: input => f.store.workbench({ type: 'animationCall', input }) }, assets: createAnimationManagedAssets({ library: f.library, store: f.store, dialog: f.dialog as never, dataDirectory: f.dataDirectory }), directory: join(f.root, 'animation'), createFrames: forbidden })
    cleanup.push(() => animation.dispose())
    const harness = new CreativeHarnessService({ projects, animation, ports: {}, directory: join(f.root, 'creative'), extensions: new CreativeExtensions({ projects, root: join(f.root, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }), resolveModel: forbidden, runtimeExecutable: forbidden, runtimeCheck: forbidden })
    cleanup.push(() => harness.close()); await harness.initialize()
    const settings = await harness.settings()
    await harness.request({ type: 'saveSettings', operationId: 'r2-version-policy', expectedRevision: settings.revision, settings: { ...settings.settings, reviewPolicy: 'automatic' } })
    const runtimeSessionId = 'r2-version-unstarted-runtime', owner = await projects.session(created.sessionId)
    await projects.commit('r2-version-runtime-shell', {}, [{ kind: 'session', id: owner.id, projectId: owner.projectId, expectedRevision: owner.revision, value: { ...owner.value, runtimeSessionId } }], null)
    const context = { projectId: created.projectId, ownerSessionId: created.sessionId, runtimeKey: 'r2-version-unstarted', storeId: 'r2-version-unstarted', extensionFingerprint: '', nativeLimits: {}, runtime: {}, scheduler: { snapshot: () => ({ works: [] }) } }
    const builtin = harness as unknown as { execute(projectId: string, context: unknown, invocation: RuntimeToolInvocation, signal: AbortSignal): Promise<RuntimeToolReceipt> }
    const invokeBuiltin = (name: string, args: Json, callId: string) => builtin.execute(created.projectId, context, { sessionId: runtimeSessionId, inputId: 'r2-version-unsubmitted', messageId: 'r2-version-message', callId, toolName: name, args }, new AbortController().signal)
    const made = await invokeBuiltin('animation_create', { title: 'Original editable animation', template: 'title' }, 'r2-version-create')
    const original = made.result as AnimationDocument
    const human = await animation.save({ operationId: 'r2-version-actual-human-save', animationId: original.id, expectedRevision: original.revision, content: { ...original.content, title: 'Human current version retained' } })
    const before = await animation.versions(original.id)
    const stale = { animationId: original.id, expectedRevision: original.revision, content: { ...original.content, title: 'Stale write must never publish' } }
    await expect(animation.save({ ...stale, operationId: 'r2-version-native-stale' })).rejects.toMatchObject({ code: 'animation_revision_conflict' })
    await expect(invokeBuiltin('animation_save', stale, 'r2-version-builtin-stale')).rejects.toMatchObject({ code: 'animation_revision_conflict', outcome: 'not_executed' })

    const secrets = new Map<string, string>(), endpoint = new LocalNativeMcpService({ projects, credentials: { get: async id => secrets.get(id), set: async (id, value) => { secrets.set(id, value) }, delete: async id => { secrets.delete(id) } }, port: { catalog: () => harness.nativeCatalog(), execute: (binding, input) => harness.executeExternalTool(binding, input), inspect: (binding, id) => harness.inspectExternalOperation(binding, id), context: binding => harness.externalContext(binding) } })
    cleanup.push(() => endpoint.close()); await endpoint.initialize()
    const enabled = await endpoint.request({ type: 'localMcpConfigure', operationId: 'r2-version-explicit-enable', enabled: true, expectedRevision: 0, port: 0 }) as NativeMcpStatus
    const grant = await endpoint.request({ type: 'localMcpCreateClient', operationId: 'r2-version-explicit-client', name: 'Version parity SDK fixture', projectId: created.projectId }) as NativeMcpClientCreated
    const client = new Client({ name: 'R2 stale native revision', version: '1' }, { capabilities: {} }); cleanup.push(() => client.close())
    await client.connect(new StreamableHTTPClientTransport(new URL(enabled.endpoint!), { requestInit: { headers: { Authorization: `Bearer ${grant.token}` } } }))
    let cursor: string | undefined, found = false
    do {
      const page = await client.listTools(cursor ? { cursor } : {})
      if (page.tools.some(tool => tool.name === 'animation_save')) { found = true; break }
      cursor = page.nextCursor
    } while (cursor)
    expect(found).toBe(true)
    const token = 'r2-version-sdk-stale-original', result = await client.callTool({ name: 'animation_save', arguments: stale, _meta: { 'hoodmagic/operationToken': token } })
    expect(result.isError).toBe(true)
    expect(result.structuredContent).toMatchObject({ tool: 'animation_save', execution: 'rejected', effect: 'none', result: null, diagnostics: [{ code: 'animation_revision_conflict', effect: 'none' }] })
    const receipt = result.structuredContent as Json
    const inspection = await client.callTool({ name: 'mcp_operation_read', arguments: { operationToken: token } })
    expect(inspection.structuredContent).toMatchObject({ operationId: receipt.operationId, state: 'rejected', rejectionCode: 'animation_revision_conflict', receipt: null })
    expect(await animation.get(original.id)).toEqual(human)
    expect(await animation.versions(original.id)).toEqual(before)
    expect(await harness.gates.list(created.projectId)).toEqual([])
    expect(forbidden).not.toHaveBeenCalled()
    proofs.push({ id: 'native-builtin-sdk-same-stale-version-refused-with-current-human-document-and-immutable-history-preserved', database: f.databasePath, original, human, versions: before, sdkResult: result, sdkOriginalInspection: inspection, allThreeCode: 'animation_revision_conflict', noNativeNewVersion: true, noUnknownGate: true })
  }, 20000)
})
