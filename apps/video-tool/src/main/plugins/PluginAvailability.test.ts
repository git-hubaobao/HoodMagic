import { expect, it, vi } from 'vitest'
import { canvasPlugins, type PluginDocument, type PluginId } from '../../shared/plugins/catalog'
import { NativeToolbox } from './NativeToolbox'
import { collectPluginAvailability, pluginAvailability } from './PluginAvailability'

const all = canvasPlugins.map(entry => entry.pluginId)
const original = (pluginId: PluginId): PluginDocument => Object.freeze({
  pluginId, id: 'shared', title: '合成原作', revision: pluginId === 'editing' ? 0 : 2, attachable: true,
})

it('does not dispatch disabled plugins or any unregistered ID even in a forged enabled list', async () => {
  const enabled = ['director', 'future', 'director', '__proto__'] as PluginId[]
  expect(pluginAvailability('director', enabled)).toBe('available')
  expect(pluginAvailability('animation', enabled)).toBe('unavailable')
  for (const id of ['future', '__proto__', 'director_scene', 'animation_source', null, { pluginId: 'director' }]) {
    expect(pluginAvailability(id, enabled)).toBe('unknown')
  }
  const read = vi.fn(async () => [])
  expect(await collectPluginAvailability(enabled, read)).toEqual({
    available: ['director'], unavailable: ['storyboard', 'editing', 'photocraft', 'animation'], documents: [],
  })
  expect(read.mock.calls).toEqual([['director']])
})

it.each(all)('isolates a failed %s listing and reads the same originals again on refresh', async failed => {
  const originals = Object.freeze(all.map(original))
  let offline = true
  const read = vi.fn(async (id: PluginId) => {
    if (offline && id === failed) throw Error('private path')
    return originals.filter(doc => doc.pluginId === id)
  })
  const first = await collectPluginAvailability(all, read)
  expect(first).toEqual({
    available: all.filter(id => id !== failed), unavailable: [failed],
    documents: originals.filter(doc => doc.pluginId !== failed),
  })
  expect(pluginAvailability(failed, first.available)).toBe('unavailable')
  offline = false
  expect(await collectPluginAvailability(all, read)).toEqual({ available: all, unavailable: [], documents: originals })
  expect(read).toHaveBeenCalledTimes(2 * all.length)
})

it('does not expose partial, duplicate or cross-plugin listings, even for the same document ID', async () => {
  const director = original('director')
  for (const bad of [original('animation'), director, { ...director, id: 'second', revision: NaN }]) {
    const result = await collectPluginAvailability(all, async id => id === 'director' ? [director, bad] : [original(id)])
    expect(result.unavailable).toEqual(['director'])
    expect(result.documents).toEqual(all.filter(id => id !== 'director').map(original))
  }
})

it('keeps the native read route scoped to its plugin even when a matching animation is available', async () => {
  const unexpected = vi.fn((): never => { throw Error('unexpected operation') })
  const unavailable = vi.fn((): never => { throw Error('director offline') })
  const listCatalog = vi.fn(async () => ({ total: 1, items: [{
    id: 'shared', title: '合成原作', revision: 2, width: 80, height: 80, fps: 30, frameCount: 30,
    updatedAt: '2026-01-01T00:00:00.000Z', projectIds: [],
  }] }))
  const toolbox = new NativeToolbox({
    projects: { list: async () => [], requireProject: unexpected, canvasWorkflowOwnerId: unexpected },
    core: { getStoryboardRuntime: unexpected, getDirectorRuntime: unavailable, readVideoToolData: unexpected },
    workflows: { getWorkflow: unexpected, applyCanvasCommand: unexpected },
    animation: { listCatalog, create: unexpected }, filePlugins: all,
  })
  const read = (pluginId: PluginId) => toolbox.execute({ type: 'canvasPlugin', action: 'read', id: 'shared', pluginId })
  await expect(read('future' as PluginId)).rejects.toThrow()
  await expect(read('editing')).rejects.toThrow()
  await expect(read('photocraft')).rejects.toThrow()
  await expect(read('director')).rejects.toThrow()
  expect(unavailable).toHaveBeenCalledOnce()
  expect(listCatalog).not.toHaveBeenCalled()
  await expect(read('animation')).resolves.toEqual(original('animation'))
  expect(unexpected).not.toHaveBeenCalled()
})
