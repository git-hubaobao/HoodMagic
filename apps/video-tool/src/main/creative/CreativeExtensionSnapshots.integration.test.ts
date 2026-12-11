import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeProjectService } from './CreativeProjectService'
import { CREATIVE_SCHEMA_SQL, SqliteCreativeStore } from './CreativeStore'
import type { WorkbenchStorePort } from '../workbench/WorkbenchStoreContracts'
// @ts-expect-error Official SDK fixture lives outside the application TS root.
import { startCreativeMcpFixture } from '../../../../../scripts/creative-harness-mcp-fixture.mjs'

const cleanup: (() => Promise<void> | void)[] = []
afterEach(async () => { for (const dispose of cleanup.splice(0).reverse()) await dispose() })
async function setup(fetchImpl?: typeof fetch) {
  const parent = path.resolve('../../tmp/creative-runtime/extension-snapshots'); await mkdir(parent, { recursive: true })
  const root = await mkdtemp(path.join(parent, 'profile-')), db = new DatabaseSync(path.join(root, 'creative.sqlite')); db.exec(CREATIVE_SCHEMA_SQL); cleanup.push(() => db.close())
  const sqlite = new SqliteCreativeStore(db, () => new Date().toISOString())
  const store = { workbench: async (request: { type: string; input: never }) => {
    if (request.type === 'creativeGet') return sqlite.get(request.input)
    if (request.type === 'creativeList') return sqlite.list(request.input)
    if (request.type === 'creativeReceipt') return sqlite.receipt(request.input)
    if (request.type === 'creativeEvents') return sqlite.events(request.input)
    if (request.type === 'creativeCommit') { db.exec('BEGIN IMMEDIATE'); try { const result = sqlite.commit(request.input); db.exec('COMMIT'); return result } catch (error) { db.exec('ROLLBACK'); throw error } }
    throw new Error('unexpected_store_request')
  } } as WorkbenchStorePort
  const projects = new CreativeProjectService(store, {} as ConstructorParameters<typeof CreativeProjectService>[1])
  const project = await projects.createProject({ operationId: 'create-project', title: 'Frozen extension input', creationMode: 'mixed' }) as { projectId: string }
  const credentials = new Map<string, string>(), dependencies = { projects, root: path.join(root, 'extensions'), credentials: { get: async (id: string) => credentials.get(id), set: async (id: string, value: string) => { credentials.set(id, value) }, delete: async (id: string) => { credentials.delete(id) } }, ...(fetchImpl ? { fetchImpl } : {}) }
  const service = new CreativeExtensions(dependencies); cleanup.push(() => service.close()); await service.initialize()
  const restart = () => { const instance = new CreativeExtensions(dependencies); cleanup.push(() => instance.close()); return instance }
  const control = async (id: string, action: 'enable' | 'disable' | 'test') => service.control({ operationId: `${action}-${Date.now()}-${Math.random()}`, id, expectedRevision: (await projects.get('extension', id))!.revision, action })
  return { root, service, projects, projectId: project.projectId, control, restart }
}
type Fixture = { url: string; state: { calls: { name: string }[]; writes: { value: string }[]; connections: number }; close(): Promise<void> }

describe('frozen Skill/MCP input catalogs and managed outbound generations', () => {
  it('retains complete output schemas/metadata, pins names to schema, and rejects old catalogs before any MCP call', async () => {
    const fetchImpl: typeof fetch = async (input, init) => {
      const response = await fetch(input, init)
      if (typeof init?.body !== 'string' || JSON.parse(init.body).method !== 'tools/list') return response
      const value = await response.json() as { result: { tools: Record<string, unknown>[] } }
      for (const tool of value.result.tools) { tool.outputSchema = { type: 'object', properties: { fixtureVersion: { const: 'one' } }, additionalProperties: true }; tool.title = 'Frozen local fixture'; tool._meta = { 'hoodmagic.test/version': 1 } }
      return new Response(JSON.stringify(value), { status: response.status, headers: response.headers })
    }
    const { service, projects, projectId, control, restart } = await setup(fetchImpl)
    const fixture = await startCreativeMcpFixture({ token: 'catalog-token' }) as Fixture; cleanup.push(() => fixture.close())
    const configured = await service.configure({ operationId: 'configure', name: 'Complete catalog', transport: 'http', url: fixture.url, token: 'catalog-token', projectIds: [projectId] }) as { id: string }
    await control(configured.id, 'test'); await control(configured.id, 'enable')
    const frozen = (await service.definitions(projectId)).filter(tool => tool.capability?.installationId === configured.id), echo = frozen.find(tool => tool.name.endsWith('_fixture_echo'))!
    expect(echo.outputSchema).toMatchObject({ properties: { fixtureVersion: { const: 'one' } } }); expect(echo.capability).toMatchObject({ kind: 'mcp', installationId: configured.id, version: '1', schemaHash: echo.schemaHash })
    expect(await restart().restoreDefinitions(projectId, frozen)).toEqual(frozen)
    const old = (await projects.get('extension', configured.id))!, tools = old.value.tools as Record<string, unknown>[]
    expect(tools[0]).toMatchObject({ title: 'Frozen local fixture', _meta: { 'hoodmagic.test/version': 1 } })
    await projects.commit('change-output-only', { id: configured.id }, [{ kind: 'extension', id: old.id, expectedRevision: old.revision, value: { ...old.value, tools: tools.map(tool => ({ ...tool, outputSchema: { type: 'object', properties: { fixtureVersion: { const: 'two' } } } })) } }], {})
    const current = (await service.definitions(projectId)).find(tool => tool.name.endsWith('_fixture_echo'))!
    expect(current.name).not.toBe(echo.name); expect(current.schemaHash).not.toBe(echo.schemaHash)
    await expect(service.call(projectId, echo.name, { value: 'must not execute old schema' })).rejects.toMatchObject({ code: 'mcp_catalog_changed', outcome: 'not_executed' })
    await expect(restart().restoreDefinitions(projectId, frozen)).rejects.toMatchObject({ code: 'mcp_catalog_changed', outcome: 'not_executed' })
    expect(fixture.state.calls).toHaveLength(0)
  })

  it('restores an exact old builtin read after migration while preserving current project revocation', async () => {
    const { root, service, projects, projectId, restart, control } = await setup()
    const id = 'builtin-project-planning', old = (await projects.get('extension', id))!, frozen = (await service.definitions(projectId)).filter(tool => tool.capability?.installationId === id)
    const text = '---\nname: project-planning\n---\nNew application-owned guidance.\n', hash = createHash('sha256').update(text).digest('hex'), directory = path.join(root, 'extensions', 'builtin', 'project-planning', hash)
    await mkdir(directory, { recursive: true }); await writeFile(path.join(directory, 'SKILL.md'), text)
    await projects.commit('builtin-migration', { id }, [{ kind: 'extension', id, expectedRevision: old.revision, value: { ...old.value, version: 'future-local-version', hash, directory } }], {})
    const recovered = restart(); expect(await recovered.restoreDefinitions(projectId, frozen)).toEqual(frozen)
    expect(await recovered.call(projectId, frozen[0]!.name, {})).toMatchObject({ version: frozen[0]!.capability!.version, hash: frozen[0]!.capability!.contentHash })
    await control(id, 'disable')
    await expect(recovered.call(projectId, frozen[0]!.name, {})).rejects.toMatchObject({ code: 'extension_permission_revoked' })
    await expect(restart().restoreDefinitions(projectId, frozen)).rejects.toMatchObject({ code: 'extension_permission_revoked' })
  })

  it('does not let a late retired HTTP handshake replace the new managed connection generation', async () => {
    let holdNext = false, entered!: () => void, release!: () => void
    const enteredPromise = new Promise<void>(resolve => { entered = resolve }), gate = new Promise<void>(resolve => { release = resolve })
    const fetchImpl: typeof fetch = async (input, init) => {
      const response = await fetch(input, init)
      if (holdNext && typeof init?.body === 'string' && JSON.parse(init.body).method === 'initialize') { holdNext = false; entered(); await gate }
      return response
    }
    const { service, projectId, control } = await setup(fetchImpl), fixture = await startCreativeMcpFixture({ token: 'generation-token' }) as Fixture; cleanup.push(() => fixture.close())
    const configured = await service.configure({ operationId: 'configure-generations', name: 'Generation fixture', transport: 'http', url: fixture.url, token: 'generation-token', projectIds: [projectId] }) as { id: string }
    await control(configured.id, 'test'); await control(configured.id, 'enable')
    const definition = (await service.definitions(projectId)).find(tool => tool.name.endsWith('_fixture_write'))!
    holdNext = true
    const late = service.call(projectId, definition.name, { value: 'retired-must-not-run' }), rejected = expect(late).rejects.toMatchObject({ code: 'mcp_connection_rejected_before_tool', outcome: 'not_executed' })
    await enteredPromise; await service.close()
    await service.call(projectId, definition.name, { value: 'new-generation-only' })
    release(); await rejected
    const state = (await service.list() as { id: string; value: { connectionState?: string } }[]).find(item => item.id === configured.id)
    expect(state?.value.connectionState).toBe('connected'); expect(fixture.state.writes).toEqual([expect.objectContaining({ value: 'new-generation-only' })]); expect(fixture.state.calls).toHaveLength(1)
  }, 20_000)
})
