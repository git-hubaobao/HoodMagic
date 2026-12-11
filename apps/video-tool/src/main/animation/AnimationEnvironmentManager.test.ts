import { mkdtemp, mkdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { AnimationEnvironment } from '../../shared/animation/contracts'
import { AnimationEnvironmentManager } from './AnimationEnvironmentManager'

const repository = resolve(import.meta.dirname, '../../../../..')
async function directory() { const parent = join(repository, 'tmp/creative-harness/animation-environment'); await mkdir(parent, { recursive: true }); return mkdtemp(join(parent, 'run-')) }
const environment = (available = true): AnimationEnvironment => ({ compiler: 'TypeScript 5.8.3', renderer: 'Chromium fixture/Canvas2D', encoder: 'bundled FFmpeg', fonts: ['Arial'], libraries: ['Canvas2D'], components: [{ id: 'compiler', status: available ? 'available' : 'missing', message: 'Fixture probe result' }], cache: { compiles: 0, previews: 0 }, maxDimension: 1920, maxSeconds: 60, available, ...(available ? {} : { error: 'animation_environment_reinstall_required' }) })
describe('restricted animation environment maintenance', () => {
  it('refuses maintenance during an active render without clearing source or frame caches', async () => {
    const clear = vi.fn(() => ({ compiles: 3, previews: 4 })), location = await directory()
    const manager = new AnimationEnvironmentManager({ directory: location, cache: () => ({ compiles: 3, previews: 4 }), clear, activeRenders: () => 1, inspect: async () => environment() })
    const result = await manager.manage({ operationId: 'clear-active', action: 'clear_cache' })
    expect(result.status).toBe('blocked'); expect(result.code).toBe('animation_environment_render_active'); expect(clear).not.toHaveBeenCalled()
    expect(result.removed).toEqual({ compiles: 0, previews: 0 })
    expect((await manager.logs())[0]).toMatchObject({ runId: manager.runId, action: 'clear_cache', status: 'blocked', details: { activeRenders: 1 } })
  })
  it('clears disposable cache once per receipt, verifies the fixed environment and preserves durable safe logs across restart', async () => {
    const location = await directory(), clear = vi.fn(() => ({ compiles: 3, previews: 4 }))
    const options = { directory: location, cache: () => ({ compiles: 0, previews: 0 }), clear, activeRenders: () => 0, inspect: async () => environment() }
    const manager = new AnimationEnvironmentManager(options), request = { operationId: 'repair-good', action: 'repair' as const }
    const first = await manager.manage(request)
    expect(first).toMatchObject({ status: 'passed', code: 'animation_environment_cache_rebuilt_and_verified', removed: { compiles: 3, previews: 4 } })
    expect(await manager.manage(request)).toEqual(first); expect(clear).toHaveBeenCalledOnce()
    await expect(manager.manage({ ...request, action: 'clear_cache' })).rejects.toThrow('operation identity')
    const resumed = new AnimationEnvironmentManager(options), logs = await resumed.logs()
    expect(logs).toHaveLength(1); expect(logs[0]!.runId).toBe(manager.runId); expect(resumed.runId).not.toBe(manager.runId)
    const serialized = await readFile(join(location, 'environment-log.json'), 'utf8')
    expect(serialized).not.toContain(location); expect(serialized).not.toContain('source'); expect(serialized).not.toContain('credential')
  })
  it('reports damaged bundled dependencies as reinstall-required instead of claiming that cache removal repaired them', async () => {
    const clear = vi.fn(() => ({ compiles: 1, previews: 1 })), manager = new AnimationEnvironmentManager({ directory: await directory(), cache: () => ({ compiles: 1, previews: 1 }), clear, activeRenders: () => 0, inspect: async () => environment(false) })
    expect((await manager.check()).available).toBe(false)
    expect(await manager.manage({ operationId: 'repair-missing', action: 'repair' })).toMatchObject({ status: 'blocked', code: 'animation_environment_reinstall_required', environment: { available: false } })
    expect((await manager.logs()).map((entry) => entry.status)).toEqual(['failed', 'blocked'])
    await expect(manager.manage({ operationId: 'invalid', action: 'install-anything' as never })).rejects.toThrow('supported environment maintenance')
    expect(clear).toHaveBeenCalledOnce()
  })
})
