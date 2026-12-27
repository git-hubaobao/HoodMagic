import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { createDefaultVideoToolData } from '@hoodmagic/storage/repository'
import { createPrimaryWorkflow, reduceCanvasOperations, type WorkflowPromptNode } from '@hoodmagic/video-core'
import { registry, pack } from '../../../../../packages/canvas-plugin-sdk/registry.mjs'
import { create } from '../../../../../packages/canvas-plugin-sdk/cli.mjs'
import { resolveNode, serializeNode, pluginChannels, type CanvasPluginPreview, type PluginCatalog } from '../../shared/canvasPlugins'
import { WorkflowRepository } from '../workflows/workflowRepository'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import {
  WorkbenchLibraryService,
  type WorkbenchLibraryDependencies,
} from '../workbench/library/WorkbenchLibraryService'
import {
  invokePluginTool,
  preflightPluginGeneration,
  publishPluginText,
  registerCanvasPlugins,
} from './CanvasPluginHost'
const root = fileURLToPath(new URL('../../../../../output/', import.meta.url))
mkdirSync(root, { recursive: true })
function fixture() {
  const dataDirectory = mkdtempSync(join(root, 'plugin-host-'))
  const dir = create('third.note', join(dataDirectory, 'note'))
  const blob = pack(dir)
  registry(dataDirectory, 'install', blob)
  const catalog = () => registry(dataDirectory).plugins
  const plugin = catalog()[0]!
  const doc = createPrimaryWorkflow('project-plugin')
  const raw = JSON.parse(readFileSync(join(dir, 'fixture.json'), 'utf8'))
  const prompt = doc.nodes[0] as WorkflowPromptNode
  prompt.data.plugin = raw
  prompt.data.text = 'Hello'
  return { doc, plugin, prompt, raw, blob, catalog, dataDirectory }
}
it('C06 and C07 save, verify a managed original and reopen the native graph across lifecycle changes', async () => {
  const { doc, plugin, prompt, blob, catalog, dataDirectory } = fixture()
  const repo = new WorkflowRepository({ dataDirectory })
  await repo.getPrimaryWorkflow(doc.projectId)
  const saved = await repo.saveWorkflow({ workflow: doc, expectedRevision: 0 })
  const db = new SqliteGenerationRepository(join(dataDirectory, 'generation.sqlite'))
  const library = new WorkbenchLibraryService({
    dataDirectory,
    store: {
      async workbench(req) {
        return db.workbench(req)
      },
    },
    readData: async () => createDefaultVideoToolData(),
    listCloudConnections: async () => [],
    listControlledArtifacts: async () => [],
    getTextItem: async () => undefined,
    dialog: {} as WorkbenchLibraryDependencies['dialog'],
    cloud: {
      headObject: async () => ({ exists: false }),
      uploadFile: async () => {
        throw Error('no upload')
      },
    },
    fetchImpl: async () => {
      throw Error('no network')
    },
    reportFailure: vi.fn(),
  })
  try {
    const host = { catalog, read: (id: string) => repo.getWorkflow(id), library: () => library }
    const req = {
      workflowId: saved.id,
      revision: saved.revision,
      nodeId: prompt.id,
      pluginId: 'third.note',
      pluginVersion: '1.0.0',
      actionId: 'save',
    }
    await expect(publishPluginText(host, { ...req, revision: 0 })).rejects.toThrow()
    await expect(publishPluginText(host, { ...req, actionId: 'reset' })).rejects.toThrow()
    const asset = await publishPluginText(host, req)
    expect(await publishPluginText(host, req)).toEqual(asset)
    expect(readFileSync((await library.managed.resolve(asset.contentId)).filePath, 'utf8')).toBe('Hello')
    const node = {
      ...prompt,
      data: {
        ...prompt.data,
        plugin: serializeNode(plugin, 'note', { version: 2, fields: { text: 'Hello' }, assets: [asset] }),
      },
    }
    const next = reduceCanvasOperations(saved, [{ type: 'replace_nodes', nodes: [node] }]).workflow
    let latest = await repo.saveWorkflow({ workflow: next, expectedRevision: saved.revision })
    for (const action of ['disable', 'enable', 'uninstall', 'install']) {
      registry(dataDirectory, action, action === 'install' ? blob : 'third.note')
      const fresh = new WorkflowRepository({ dataDirectory })
      const reopened = await fresh.getWorkflow(doc.id)
      expect(reopened.edges).toEqual(saved.edges)
      const item = reopened.nodes.find((n) => n.type === 'prompt')!
      expect(item.data.plugin).toEqual(node.data.plugin)
      const ready = resolveNode(catalog(), item.data.plugin!, item.data.text)
      expect(ready.kind).toBe(['enable', 'install'].includes(action) ? 'ready' : 'unknown')
      if (ready.kind === 'unknown')
        await expect(publishPluginText(host, { ...req, revision: latest.revision })).rejects.toThrow()
      latest = await fresh.saveWorkflow({ workflow: reopened, expectedRevision: latest.revision })
    }
  } finally {
    await library.dispose()
    await db.close()
  }
})
it('C09 requires a live client, session, canvas, node and revision and only returns declared data', () => {
  const { doc, prompt, catalog, plugin } = fixture()
  const grant = { clientId: 'agent', sessionId: 's1', workflowId: doc.id, nodeId: prompt.id, revision: doc.revision }
  const request = { ...grant, arguments: {}, toolId: 'read' }
  expect(invokePluginTool(catalog(), doc, grant, request)).toEqual({ kind: 'snapshot', text: 'Hello', assets: [] })
  for (const field of Object.keys(grant))
    expect(() => invokePluginTool(catalog(), doc, grant, { ...request, [field]: 'other' })).toThrow()
  expect(() => invokePluginTool(catalog(), doc, grant, { ...request, arguments: { path: 'private' } })).toThrow()
  expect(() => preflightPluginGeneration(plugin, 'note', 'fake', () => true)).toThrow()
})
it('guards all plugin channels and rejects untrusted and malformed requests', async () => {
  const handlers = new Map<string, (event: { sender: { id: number } }, ...args: unknown[]) => Promise<unknown>>()
  const { doc, dataDirectory } = fixture()
  const reg = registerCanvasPlugins(
    {
      handle: (name, fn) => handlers.set(name, fn),
      removeHandler: (name) => {
        handlers.delete(name)
      },
    },
    (e) => e.sender.id === 1,
    dataDirectory,
    {
      read: async () => doc,
      library: () => {
        throw Error()
      },
    },
  )
  expect([...handlers.keys()]).toEqual(Object.values(pluginChannels))
  for (const fn of handlers.values()) await expect(fn({ sender: { id: 2 } })).rejects.toThrow('Untrusted')
  await expect(handlers.get(pluginChannels.publish)!({ sender: { id: 1 } }, { path: 'file' })).rejects.toThrow(
    'unavailable',
  )
  reg.dispose()
  expect(handlers.size).toBe(0)
})

function managementFixture() {
  const { doc, dataDirectory, blob } = fixture()
  const handlers = new Map<string, (event: { sender: { id: number } }, ...args: unknown[]) => Promise<unknown>>()
  const file = join(dataDirectory, 'note.hmcanvas')
  writeFileSync(file, blob)
  const choosePlugin = vi.fn(async (): Promise<string | undefined> => file)
  const directory = join(dataDirectory, 'isolated-registry')
  vi.stubEnv('HOODMAGIC_CANVAS_PLUGIN_HOME', directory)
  try {
    registerCanvasPlugins({ handle: (name, fn) => handlers.set(name, fn) }, event => event.sender.id > 0,
      dataDirectory, { choosePlugin, read: async () => doc, library: () => { throw Error() } })
  } finally {
    vi.unstubAllEnvs()
  }
  const sender = { id: 1 }
  const inspect = (...args: unknown[]) => handlers.get(pluginChannels.inspect)!({sender}, ...args) as Promise<CanvasPluginPreview>
  const manage = (input: unknown, from = sender) => handlers.get(pluginChannels.manage)!({ sender: from }, input)
  const list = () => handlers.get(pluginChannels.catalog)!({sender}) as Promise<PluginCatalog>
  return { list, inspect, manage, directory, file, blob, choosePlugin, manifest: join(dataDirectory, 'note', 'plugin.json') }
}

it('previews a picked package without installing, consumes only the approved bytes and protects the grant', async () => {
  const { inspect, manage, list, choosePlugin, blob, file, directory } = managementFixture()
  await expect(inspect({ path: file })).rejects.toThrow('unavailable')
  expect(choosePlugin).not.toHaveBeenCalled()
  choosePlugin.mockResolvedValueOnce(undefined)
  await expect(inspect()).resolves.toBeUndefined()
  const preview = await inspect()
  expect(preview).toMatchObject({ id: 'third.note', action: 'install', version: '1.0.0', name: 'Canvas Note' })
  expect(JSON.stringify(preview)).not.toContain(file)
  expect((await list()).statuses).toEqual([])
  const install = { action: preview.action, token: preview.token }
  await expect(manage(install, {id:2})).rejects.toThrow('canvas_plugin_expired')
  await expect(manage({ ...install, path: file })).rejects.toThrow()
  await expect(manage({ ...install, action: 'update' })).rejects.toThrow()
  writeFileSync(file, blob.replaceAll('Canvas Note', 'Replacement'))
  await manage(install)
  await expect(manage(install)).rejects.toThrow('canvas_plugin_expired')
  expect((await list()).statuses).toMatchObject([{ id: 'third.note', name: 'Canvas Note', canRollback: false, status:'enabled' }])
  expect(registry(directory).audit).toHaveLength(1)
  await expect(inspect()).rejects.toThrow('canvas_plugin_not_newer')
  writeFileSync(file, blob.replace('export default ', 'execute(); export default '))
  await expect(inspect()).rejects.toThrow('canvas_plugin_invalid')
  expect(registry(directory).audit).toHaveLength(1)
})

it('imports a developer manifest, retains disabled metadata and validates updates, rollback and uninstall', async () => {
  const { list, inspect, manage, choosePlugin, manifest, file, blob } = managementFixture()
  choosePlugin.mockResolvedValueOnce(manifest)
  const {token, action, id, permissions, nodes} = await inspect()
  await manage({token, action})
  await manage({action:'disable', id})
  expect(await list()).toMatchObject({ plugins: [], statuses: [{id, permissions, nodes, status:'disabled'}] })
  const next = JSON.parse(blob)
  next.files['plugin.json'] = JSON.stringify({...JSON.parse(next.files['plugin.json']), version: '1.1.0'})
  writeFileSync(file, JSON.stringify(next))
  const update = await inspect()
  expect(update.action).toBe('update')
  await manage({action:'update', token:update.token})
  expect((await list()).statuses).toMatchObject([{id, status:'disabled', version:'1.1.0', canRollback:true}])
  await manage({action:'rollback', id})
  await manage({action:'enable', id})
  expect((await list()).plugins[0]?.manifest.version).toBe('1.0.0')
  await expect(manage({action:'uninstall', id, extra:1})).rejects.toThrow('canvas_plugin_invalid')
  await expect(manage({action:'arbitrary', id})).rejects.toThrow('canvas_plugin_invalid')
  await manage({action:'uninstall', id})
  expect(await list()).toEqual({plugins:[], statuses:[]})
})

it('expires stale approvals and leaves the active version intact when a migration would truncate content', async () => {
  const { inspect, manage, file, blob, directory } = managementFixture()
  const first = await inspect()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 11 * 60 * 1000)
  try {
    await expect(manage({action:first.action, token:first.token})).rejects.toThrow('canvas_plugin_expired')
  } finally {
    clock.mockRestore()
  }
  const {action, token} = await inspect()
  await manage({action, token})
  const next = JSON.parse(blob)
  next.files['plugin.json'] = JSON.stringify({...JSON.parse(next.files['plugin.json']), version: '1.1.0'})
  const client = JSON.parse(next.files['dist/client.js'].slice('export default '.length))
  client.nodes[0].schema.properties.text.maxLength = 100
  next.files['dist/client.js'] = 'export default ' + JSON.stringify(client)
  writeFileSync(file, JSON.stringify(next))
  const update = await inspect()
  await expect(manage({action:update.action, token:update.token})).rejects.toThrow('canvas_plugin_incompatible')
  expect(registry(directory).statuses).toMatchObject([{version:'1.0.0', status:'enabled', canRollback:false}])
  expect(registry(directory).audit).toHaveLength(1)
})
