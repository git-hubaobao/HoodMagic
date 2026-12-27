import { expect, it, vi } from 'vitest'
import type { CanvasPluginApi } from '../shared/canvasPlugins'
const electron = vi.hoisted(() => ({ exposed: new Map<string, unknown>(), invoke: vi.fn() }))
vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: (key: string, value: unknown) => electron.exposed.set(key, value) },
  ipcRenderer: { invoke: electron.invoke, on: vi.fn(), removeListener: vi.fn() },
  webUtils: { getPathForFile: vi.fn() },
}))
it('exposes only fixed canvas plugin channels in the desktop bridge', async () => {
  await import('./index')
  const api = electron.exposed.get('videoTool') as Required<CanvasPluginApi>
  expect(
    Object.keys(api)
      .filter((k) => k.includes('CanvasPlugin'))
      .sort(),
  ).toEqual(['inspectCanvasPlugin', 'listCanvasPlugins', 'manageCanvasPlugin', 'publishCanvasPluginText'])
  const input = {
    workflowId: 'a',
    nodeId: 'b',
    pluginId: 'third.note',
    pluginVersion: '1.0.0',
    revision: 1,
    actionId: 'save',
  }
  await api.listCanvasPlugins()
  await api.inspectCanvasPlugin()
  await api.manageCanvasPlugin({ action: 'install', token: 'preview' })
  await api.publishCanvasPluginText(input)
  expect(electron.invoke.mock.calls).toEqual([
    ['hoodmagic:canvas-plugin:catalog'],
    ['hoodmagic:canvas-plugin:inspect'],
    ['hoodmagic:canvas-plugin:manage', { action: 'install', token: 'preview' }],
    ['hoodmagic:canvas-plugin:publish', input],
  ])
})
