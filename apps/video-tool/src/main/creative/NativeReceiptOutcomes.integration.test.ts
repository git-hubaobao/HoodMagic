import { afterEach, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv'
import type { JsonSchemaType } from '@modelcontextprotocol/sdk/validation'
import type { AnimationDocument } from '../../shared/animation/contracts'
import type { CreativeToolReceipt } from '../../shared/creative/tools'
import type { NativeMcpClientCreated, NativeMcpStatus } from '../../shared/nativeTools/mcp'
import { AnimationService } from '../animation/AnimationService'
import { createAnimationManagedAssets } from '../animation/AnimationManagedAssets'
import { LocalNativeMcpService } from '../mcp/LocalNativeMcpService'
import { templateServiceTestFixture } from '../workbench/templates/templateServiceTestFixture'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeProjectService } from './CreativeProjectService'
import { createCreativeProjectAdmissionBarrier } from './CreativeProjectAdmissionBarrier'

type ExternalInput = Parameters<CreativeHarnessService['executeExternalTool']>[1]
function proofError(error: unknown, seen = new Set<Error>()): Record<string, unknown> {
  if (!(error instanceof Error)) {
    const value = error && typeof error === 'object' ? error as Record<string, unknown> : undefined
    return { message: typeof value?.message === 'string' ? value.message : String(error), stack: typeof value?.stack === 'string' ? value.stack : null }
  }
  if (seen.has(error)) return { name: error.name, message: error.message, stack: error.stack ?? null, circularCause: true }
  seen.add(error)
  return { name: error.name, message: error.message, stack: error.stack ?? null,
    ...('cause' in error ? { cause: proofError(error.cause, seen) } : {}),
    ...(error instanceof AggregateError ? { errors: [...error.errors].map(item => proofError(item, seen)) } : {}),
  }
}
const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  for (const close of cleanup.splice(0).reverse()) await close()
})

/** Real Main Harness/native animation/SQLite and the official MCP HTTP server
 * and client. No model, media provider, renderer or packaged process is used. */
async function fixture() {
  const f = await templateServiceTestFixture()
  cleanup.push(() => f.close({ preserveFiles: true }))
  const projects = new CreativeProjectService(f.store, f.data)
  const created = await projects.createProject({ operationId: 'receipt-outcomes-project', title: 'Native receipt outcomes', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const forbidden = vi.fn(async (): Promise<never> => { throw new Error('Receipt schema fixtures cannot call a model, supplier or runtime.') })
  const animation = new AnimationService({
    persistence: { execute: input => f.store.workbench({ type: 'animationCall', input }) },
    assets: createAnimationManagedAssets({ library: f.library, store: f.store, dialog: f.dialog as never, dataDirectory: f.dataDirectory }),
    directory: path.join(f.root, 'animation'), createFrames: forbidden,
  })
  cleanup.push(() => animation.dispose())
  const harnesses: CreativeHarnessService[] = [], closed = new Set<CreativeHarnessService>()
  const makeHarness = () => {
    const harness = new CreativeHarnessService({
      projects, animation, directory: path.join(f.root, 'creative'),
      // This lazy port exposes the real nullable Storyboard descriptor for the
      // schema-only test; no Storyboard execution is claimed by this fixture.
      ports: { getStoryboardGeneration: forbidden },
      admission: createCreativeProjectAdmissionBarrier({ resolveGenerationProjects: async () => [] }),
      extensions: new CreativeExtensions({ projects, root: path.join(f.root, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }),
      resolveModel: forbidden, runtimeExecutable: forbidden, runtimeCheck: forbidden,
    })
    harnesses.push(harness)
    return harness
  }
  const closeHarness = async (harness: CreativeHarnessService) => {
    if (closed.has(harness)) return
    await harness.close(); closed.add(harness)
  }
  cleanup.push(async () => { for (const harness of [...harnesses].reverse()) await closeHarness(harness) })
  let current = makeHarness()
  await current.initialize()
  const settings = await current.settings()
  await current.request({ type: 'saveSettings', operationId: 'receipt-outcomes-auto-review', expectedRevision: settings.revision, settings: { ...settings.settings, reviewPolicy: 'automatic' } })
  const secrets = new Map<string, string>(), executions: ExternalInput[] = []
  let beforeExecute: ((input: ExternalInput) => void) | undefined
  const mcp = new LocalNativeMcpService({ projects, credentials: {
    get: async id => secrets.get(id), set: async (id, value) => { secrets.set(id, value) }, delete: async id => { secrets.delete(id) },
  }, port: {
    catalog: () => current.nativeCatalog(),
    execute: (binding, input) => { executions.push(input); beforeExecute?.(input); return current.executeExternalTool(binding, input) },
    inspect: (binding, operationId) => current.inspectExternalOperation(binding, operationId),
    context: binding => current.externalContext(binding),
  } })
  cleanup.push(() => mcp.close())
  await mcp.initialize()
  expect((await mcp.status()).enabled).toBe(false)
  const enabled = await mcp.request({ type: 'localMcpConfigure', operationId: 'receipt-outcomes-enable', enabled: true, expectedRevision: 0, port: 0 }) as NativeMcpStatus
  const grant = await mcp.request({ type: 'localMcpCreateClient', operationId: 'receipt-outcomes-client', name: 'Official SDK receipt regression', projectId: created.projectId }) as NativeMcpClientCreated
  const clients = new Set<Client>()
  const toolPages = new WeakMap<Client, Map<string, string | undefined>>()
  cleanup.push(async () => { for (const client of [...clients]) { await client.close(); clients.delete(client) } })
  const connect = async () => {
    const client = new Client({ name: 'Native receipt regression', version: '1' }, { capabilities: {} })
    clients.add(client)
    await client.connect(new StreamableHTTPClientTransport(new URL(enabled.endpoint!), { requestInit: { headers: { Authorization: `Bearer ${grant.token}` } } }))
    // Enumerate the complete catalog and retain each tool's page. SDK 1.32.2
    // replaces its validator cache on each listTools page; enumeration alone
    // does not retain validators from earlier pages for subsequent callTool.
    let cursor: string | undefined
    const names: string[] = []
    const pages = new Map<string, string | undefined>()
    do {
      const page = await client.listTools(cursor ? { cursor } : {})
      for (const tool of page.tools) pages.set(tool.name, cursor)
      names.push(...page.tools.map(tool => tool.name)); cursor = page.nextCursor
    } while (cursor)
    toolPages.set(client, pages)
    expect(names).toContain('mcp_operation_read'); expect(names).toContain('animation_save')
    return client
  }
  const closeClient = async (client: Client) => { if (clients.has(client)) { await client.close(); clients.delete(client) } }
  const restartHarness = async () => { await closeHarness(current); current = makeHarness(); await current.initialize(); return current }
  const ensureOutputValidator = async (client: Client, name: string) => {
    // Test-only introspection of the pinned official SDK's private cache. The
    // actual call still uses Client.callTool and its own advertised validator.
    const probe = client as unknown as { getToolOutputValidator(toolName: string): unknown }
    const pages = toolPages.get(client)
    expect(pages?.has(name), `Official SDK catalog contains ${name}`).toBe(true)
    if (typeof probe.getToolOutputValidator(name) !== 'function') {
      const cursor = pages!.get(name)
      const page = await client.listTools(cursor ? { cursor } : {})
      const descriptor = page.tools.find(tool => tool.name === name)
      expect(descriptor?.outputSchema, `${name} advertises an output schema on its cached catalog page`).toBeDefined()
    }
    expect(probe.getToolOutputValidator(name), `Official SDK output validator exists before ${name}`).toBeTypeOf('function')
  }
  const call = async (client: Client, name: string, args: Record<string, unknown>, token: string) => {
    await ensureOutputValidator(client, name)
    const output = await client.callTool({ name, arguments: args, _meta: { 'hoodmagic/operationToken': token } })
    expect(output.structuredContent).toBeDefined()
    return { output, receipt: output.structuredContent as unknown as CreativeToolReceipt }
  }
  const inspect = async (client: Client, operationToken: string) => {
    await ensureOutputValidator(client, 'mcp_operation_read')
    const output = await client.callTool({ name: 'mcp_operation_read', arguments: { operationToken } })
    expect(output.isError).not.toBe(true)
    return output.structuredContent
  }
  const raw = (animationId: string) => f.store.workbench({ type: 'animationCall', input: { type: 'get', input: { animationId } } })
  const proof = async (name: string, execute: () => Promise<Record<string, unknown>>) => {
    const root = path.resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native')
    const prefix = process.env.HOODMAGIC_NATIVE_TARGET_EVIDENCE_PREFIX
    if (prefix !== undefined && !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,179}$/u.test(prefix)) throw new Error('The native evidence prefix must be one safe directory name.')
    const evidenceRunId = randomUUID()
    // Every proof attempt has its own directory, including repeated runs or
    // retries under the same runner prefix. Success cannot replace a failure.
    const directory = prefix === undefined ? path.join(root, `receipt-outcomes-unscoped-${evidenceRunId}`) : path.join(root, prefix, `receipt-outcomes-${evidenceRunId}`)
    let report: Record<string, unknown> = { status: 'Unrun' }
    let failed = false, originalError: unknown
    try {
      const detail = await execute()
      expect(forbidden).not.toHaveBeenCalled(); expect(f.notCalled).not.toHaveBeenCalled()
      report = { ...detail, status: 'Passed' }
    } catch (error) { failed = true; originalError = error; report = { status: 'Failed', error: proofError(error) } }
    try {
      await mkdir(directory, { recursive: true })
      await writeFile(path.join(directory, `receipt-outcomes-${name}.json`), JSON.stringify({ ...report, evidenceRunId, evidencePrefix: prefix ?? null, evidenceClass: 'Production Main Harness and native AnimationService / isolated SQLite / official MCP SDK over loopback HTTP', boundary: 'No model autonomy, media supplier, packaged UI or full Electron process restart claim.', contractVersion: current.nativeCatalog().find(tool => tool.name === 'animation_create')!.contractVersion, profile: f.root, projectId: created.projectId, sessionId: grant.client.sessionId, modelRequests: 0, supplierRequests: 0 }, null, 2), { flag: 'wx' })
    } catch (evidenceError) {
      if (failed) throw new AggregateError([originalError, evidenceError], 'The receipt check failed and its evidence could not be saved; the original error is retained.')
      throw evidenceError
    }
    if (failed) throw originalError
  }
  return { f, projects, created, animation, current: () => current, grant, connect, closeClient, restartHarness, call, inspect, raw, proof, executions, beforeExecute: (hook: (input: ExternalInput) => void) => { beforeExecute = hook } }
}

describe('native output schemas preserve known and unknown Main receipt outcomes', () => {
  it('lets the official SDK parse exact ungranted get/save refusals and inspect their persisted original tokens after reconnect and Harness reconstruction', async () => {
    const f = await fixture()
    await f.proof('known-rejection-sdk', async () => {
      let client = await f.connect()
      const created = (await f.call(client, 'animation_create', { title: 'Detached native source', template: 'title' }, 'receipt_schema_create_0001')).receipt.result as AnimationDocument
      const trashed = (await f.call(client, 'animation_trash', { animationId: created.id, expectedRevision: created.revision }, 'receipt_schema_trash_0001')).receipt.result as AnimationDocument
      const detached = (await f.call(client, 'animation_set_projects', { animationId: created.id, expectedRevision: trashed.revision, projectIds: [] }, 'receipt_schema_detach_0001')).receipt.result as AnimationDocument
      const nativeBefore = await f.raw(detached.id), versionsBefore = await f.animation.versions(detached.id)
      const linksBefore = await f.projects.list('link', f.created.projectId), impactBefore = await f.animation.deletionImpact(detached.id)
      const nativeGet = vi.spyOn(f.animation, 'get'), nativeSave = vi.spyOn(f.animation, 'save')
      const refusals = []
      for (const [name, token, args] of [
        ['animation_get', 'receipt_schema_refused_get_0001', { animationId: detached.id }],
        ['animation_save', 'receipt_schema_refused_save_0001', { animationId: detached.id, expectedRevision: detached.revision, content: { ...detached.content, title: 'Must never be saved' } }],
      ] as const) {
        const { output, receipt } = await f.call(client, name, args, token)
        expect(output.isError).toBe(true)
        expect(receipt).toMatchObject({ tool: name, projectId: f.created.projectId, sessionId: f.grant.client.sessionId, phase: 'completed', execution: 'rejected', effect: 'none', delivery: 'blocked', result: null })
        expect(receipt.diagnostics).toEqual([{ code: 'creative_object_not_granted', category: 'permission', targetRef: { kind: 'animation', id: detached.id }, operationId: receipt.operationId, messageZh: '该原生对象未获本次操作授权，尚未执行。请在所属会话明确选择原件或目标。', messageEn: 'Object is outside the granted project: animation', effect: 'none', recovery: 'after_user_decision' }])
        const original = await f.projects.get('operation', receipt.operationId)
        expect(original).toMatchObject({ projectId: f.created.projectId, value: { scope: { projectId: f.created.projectId, sessionId: f.grant.client.sessionId, operationId: receipt.operationId }, tool: name, phase: 'rejected', rejectionCode: 'creative_object_not_granted', outcome: 'not_executed', diagnostics: receipt.diagnostics } })
        expect(original!.revision).toBeGreaterThan(0)
        const inspection = await f.inspect(client, token)
        expect(inspection).toEqual({ operationId: receipt.operationId, state: 'rejected', receipt: null, rejectionCode: 'creative_object_not_granted', diagnostics: receipt.diagnostics })
        refusals.push({ token, receipt, original, inspection })
      }
      expect(nativeGet).not.toHaveBeenCalled(); expect(nativeSave).not.toHaveBeenCalled()
      const submissions = f.executions.length
      await f.closeClient(client); await f.restartHarness(); client = await f.connect()
      // Only inspect the original tokens. Do not issue either refused write a
      // second time or manufacture a new identity to get past its saved state.
      for (const refusal of refusals) {
        expect(await f.inspect(client, refusal.token)).toEqual(refusal.inspection)
        expect(await f.projects.get('operation', refusal.receipt.operationId)).toEqual(refusal.original)
      }
      expect(f.executions).toHaveLength(submissions)
      expect(await f.raw(detached.id)).toEqual(nativeBefore)
      expect(await f.animation.versions(detached.id)).toEqual(versionsBefore)
      expect(await f.projects.list('link', f.created.projectId)).toEqual(linksBefore)
      expect(await f.animation.deletionImpact(detached.id)).toEqual(impactBefore)
      expect(await f.current().gates.list(f.created.projectId)).toEqual([])
      expect(nativeGet).not.toHaveBeenCalled(); expect(nativeSave).not.toHaveBeenCalled()
      return { nativeSourceId: detached.id, detachedRevision: detached.revision, rejected: refusals.map(item => ({ tool: item.receipt.tool, operationId: item.receipt.operationId, execution: item.receipt.execution, diagnostics: item.receipt.diagnostics, persistedRevision: item.original!.revision })), originalTokenInspectionsOnly: true, nativeGetInvocations: 0, nativeSaveInvocations: 0, unknownGates: 0, nativeDocumentVersionsAndLinksUnchanged: true }
    })
  }, 20000)

  it('parses a real native create with lost Harness receipt acknowledgement as unknown and inspects only its original token across reconstruction without replay', async () => {
    const f = await fixture()
    await f.proof('unknown-create-sdk', async () => {
      let client = await f.connect(), actualOperationId: string | undefined, committed: AnimationDocument | undefined
      f.beforeExecute(input => { if (input.name === 'animation_create') actualOperationId = input.operationId })
      const nativeCreate = f.animation.create.bind(f.animation)
      const createSpy = vi.spyOn(f.animation, 'create').mockImplementation(async input => { committed = await nativeCreate(input); return committed })
      const commit = f.projects.commit.bind(f.projects)
      const receiptLoss = vi.spyOn(f.projects, 'commit').mockImplementation(async (...args) => {
        if (actualOperationId && args[0] === `${actualOperationId}:receipt`) throw new Error('Fixture lost Harness receipt after native create publication')
        return commit(...args)
      })
      const token = 'receipt_schema_unknown_create_0001'
      const { output, receipt } = await f.call(client, 'animation_create', { title: 'Published native source, lost Harness ack', template: 'title' }, token)
      receiptLoss.mockRestore()
      expect(output.isError).toBe(true)
      expect(receipt).toMatchObject({ operationId: actualOperationId, tool: 'animation_create', phase: 'outcome_unknown', execution: 'outcome_unknown', effect: 'unknown', delivery: 'blocked', result: null })
      expect(receipt.diagnostics).toEqual([{ code: 'native_mcp_outcome_unknown', category: 'unknown', messageZh: '原始操作的结果尚未确认，请使用原 operationToken 核对，不要换身份重发。', messageEn: 'The original operation outcome is unconfirmed. Inspect with the original operationToken; do not resend under a new identity.', effect: 'unknown', operationId: actualOperationId, recovery: 'inspect_original' }])
      expect(committed).toBeDefined(); expect(await f.raw(committed!.id)).toEqual(committed)
      expect(createSpy).toHaveBeenCalledTimes(1)
      const original = await f.projects.get('operation', actualOperationId!)
      expect(original).toMatchObject({ value: { phase: 'reconciliation_required', tool: 'animation_create', scope: { operationId: actualOperationId, projectId: f.created.projectId, sessionId: f.grant.client.sessionId } } })
      const gates = await f.current().gates.list(f.created.projectId)
      expect(gates).toHaveLength(1)
      expect(gates[0]!.value.unknownEffects).toMatchObject([{ operationId: actualOperationId, tool: 'animation_create', reason: 'response_lost' }])
      const inspection = await f.inspect(client, token)
      expect(inspection).toEqual({ operationId: actualOperationId, state: 'reconciliation_required', receipt: null, rejectionCode: null, diagnostics: [] })
      await f.closeClient(client); await f.restartHarness(); client = await f.connect()
      expect(await f.inspect(client, token)).toEqual(inspection)
      expect(await f.projects.get('operation', actualOperationId!)).toEqual(original)
      expect(await f.current().gates.list(f.created.projectId)).toEqual(gates)
      expect(await f.raw(committed!.id)).toEqual(committed)
      expect(createSpy).toHaveBeenCalledTimes(1)
      expect(f.executions).toHaveLength(1)
      return { operationId: actualOperationId, nativeSourceId: committed!.id, initialExecution: receipt.execution, persistedState: original!.value.phase, sdkResultNull: true, originalTokenInspectionsOnly: true, nativeCreateInvocations: 1, nativeOperationSubmissions: 1, unknownGates: gates.length, unknownOperationAndGateUnchangedAfterHarnessReconstruction: true }
    })
  }, 20000)

  it('uses the SDK validator to keep exact domain payloads mandatory for success/acceptance/running while permitting null for non-success outcomes', async () => {
    const f = await fixture()
    await f.proof('schema-outcomes', async () => {
      const client = await f.connect()
      const actual = (await f.call(client, 'animation_create', { title: 'Actual typed schema source', template: 'title' }, 'receipt_schema_validator_create_0001')).receipt
      const descriptor = f.current().nativeCatalog().find(tool => tool.name === 'animation_create')!
      const validator = new AjvJsonSchemaValidator().getValidator(descriptor.outputSchema as JsonSchemaType)
      expect(validator(actual).valid).toBe(true)
      for (const execution of ['succeeded', 'accepted', 'running'] as const) {
        const candidate = { ...actual, execution }
        expect(validator(candidate).valid, execution).toBe(true)
        const { result: _result, ...missing } = candidate
        expect(validator(missing).valid, `${execution}:missing`).toBe(false)
        for (const result of [null, {}, [], 'incorrect', { ...(actual.result as AnimationDocument), revision: 'wrong' }, { ...(actual.result as AnimationDocument), extra: true }]) expect(validator({ ...candidate, result }).valid, `${execution}:${JSON.stringify(result)}`).toBe(false)
      }
      for (const execution of ['rejected', 'failed', 'cancelled', 'outcome_unknown'] as const) {
        expect(validator({ ...actual, execution, result: null }).valid, execution).toBe(true)
        expect(validator({ ...actual, execution, result: actual.result }).valid, `${execution}:typed-domain`).toBe(true)
        for (const result of [{}, { ...(actual.result as AnimationDocument), extra: true }, 'incorrect']) expect(validator({ ...actual, execution, result }).valid, `${execution}:malformed-domain`).toBe(false)
        expect(validator({ ...actual, execution, result: null, extra: true }).valid, `${execution}:unknown-envelope-field`).toBe(false)
      }
      expect(validator({ ...actual, execution: 'invented', result: null }).valid).toBe(false)
      expect(validator({ ...actual, execution: 'rejected', diagnostics: [{ code: 'malformed' }], result: null }).valid).toBe(false)
      // Null is a valid successful domain result for an absent existing
      // Storyboard generation. The conditional enforces its original oneOf;
      // it must not impose a global non-null policy on every native domain.
      const nullable = f.current().nativeCatalog().find(tool => tool.name === 'storyboard_generation_read')!
      expect(nullable).toBeDefined()
      const nullableValidator = new AjvJsonSchemaValidator().getValidator(nullable.outputSchema as JsonSchemaType)
      for (const execution of ['succeeded', 'accepted', 'running'] as const) {
        const candidate = { ...actual, tool: nullable.name, execution, result: null }
        expect(nullableValidator(candidate).valid, `${execution}:domain-allows-null`).toBe(true)
        expect(nullableValidator({ ...candidate, result: {} }).valid, `${execution}:domain-stays-typed`).toBe(false)
        const { result: _result, ...missing } = candidate
        expect(nullableValidator(missing).valid, `${execution}:result-is-still-required`).toBe(false)
      }
      return { animationSchemaHash: descriptor.schemaHash, nullableStoryboardSchemaHash: nullable.schemaHash, sdkValidator: 'AjvJsonSchemaValidator from installed official SDK', successfulExecutions: ['succeeded', 'accepted', 'running'], nullNonSuccessExecutions: ['rejected', 'failed', 'cancelled', 'outcome_unknown'], exactDomainAndEnvelopeNegativeCases: true, preexistingNullableSuccessfulDomainPreserved: true, storyboardPortInvocations: 0 }
    })
  }, 20000)
})
