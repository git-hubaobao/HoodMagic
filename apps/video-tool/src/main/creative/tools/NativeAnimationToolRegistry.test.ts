import { describe, expect, it, vi } from 'vitest'
import type { AnimationApi } from '../../../shared/animation/contracts'
import type { CreativeToolScope } from '../../../shared/creative/tools'
import { executeAnimationNative, validateAnimationNativeInput, type AnimationNativeApi } from './NativeAnimationToolRegistry'

const scope: CreativeToolScope = { projectId: 'project-A', sessionId: 'session-A', operationId: 'main-issued-operation' }
function fixture() {
  const animation = { listCatalog: vi.fn(async input => input), rename: vi.fn(async input => input), setProjects: vi.fn(async input => input), renders: vi.fn(async () => [{ id: 'own-render' }]), cancel: vi.fn(async id => ({ id })), purge: vi.fn(async input => input), create: vi.fn(async input => input) }
  const authorize = vi.fn(async () => {})
  return { animation, authorize, context: { animation: animation as unknown as AnimationApi, scope, authorize } }
}
describe('animation native shared dispatch', () => {
  it('binds catalog reads to the authorized project and never accepts model-supplied project scope', async () => {
    const f = fixture()
    expect(await executeAnimationNative('animation_list_catalog', { search: 'Title' }, f.context)).toEqual({ search: 'Title', projectId: scope.projectId })
    expect(f.authorize).toHaveBeenCalledWith([], 'read')
    await expect(executeAnimationNative('animation_list_catalog', { projectId: 'other' }, f.context)).rejects.toThrow('$.projectId')
  })
  it('authorizes before calling native writes and fixes operation identity in Main', async () => {
    const f = fixture()
    expect(await executeAnimationNative('animation_rename', { animationId: 'animation-A', expectedRevision: 4, title: 'Human-editable' }, f.context)).toMatchObject({ operationId: scope.operationId })
    expect(f.authorize).toHaveBeenCalledWith([{ kind: 'animation', id: 'animation-A' }], 'write')
    f.authorize.mockRejectedValueOnce(new Error('permission denied'))
    await expect(executeAnimationNative('animation_rename', { animationId: 'animation-A', expectedRevision: 5, title: 'Denied' }, f.context)).rejects.toThrow('permission denied')
    expect(f.animation.rename).toHaveBeenCalledTimes(1)
  })
  it('cannot impersonate a human lease, overwrite operation identity or attach another project', async () => {
    const f = fixture()
    for (const extra of [{ editorId: 'human' }, { operationId: 'model-chosen' }]) await expect(executeAnimationNative('animation_rename', { animationId: 'animation-A', expectedRevision: 4, title: 'Name', ...extra }, f.context)).rejects.toThrow('not supported')
    await expect(executeAnimationNative('animation_set_projects', { animationId: 'animation-A', expectedRevision: 4, projectIds: ['project-B'] }, f.context)).rejects.toMatchObject({ code: 'animation_project_scope_invalid' })
    expect(f.animation.rename).not.toHaveBeenCalled(); expect(f.animation.setProjects).not.toHaveBeenCalled()
  })
  it('dispatches exactly one authorized fade edit with the Main operation identity', async () => {
    const f = fixture(), saveFade = vi.fn(async input => input), save = vi.fn()
    const context = { ...f.context, animation: { ...f.animation, save, saveFade } as unknown as AnimationNativeApi }
    const guard = { animationId: 'animation-A', expectedRevision: 4 }
    const args = { ...guard, edit: { type: 'set_title_fade_in', layerId: 'title', durationSeconds: 1 } }
    for (const invalid of [guard, { ...args, content: {} }, { ...args, editorId: 'human' }, { ...args, operationId: 'model-chosen' }]) {
      await expect(executeAnimationNative('animation_save', invalid, context)).rejects.toThrow()
    }
    expect(f.authorize).not.toHaveBeenCalled()
    f.authorize.mockRejectedValueOnce(Error('permission denied'))
    await expect(executeAnimationNative('animation_save', args, context)).rejects.toThrow('permission denied')
    expect(saveFade).not.toHaveBeenCalled()
    expect(await executeAnimationNative('animation_save', args, context)).toEqual({ ...args, operationId: scope.operationId })
    expect(f.authorize).toHaveBeenLastCalledWith([{ kind: 'animation', id: 'animation-A' }], 'write')
    expect(saveFade).toHaveBeenCalledTimes(1)
    expect(save).not.toHaveBeenCalled()
  })
  it('isolates cancellation to a render owned by the authorized animation', async () => {
    const f = fixture()
    await expect(executeAnimationNative('animation_cancel', { animationId: 'animation-A', renderId: 'other-render' }, f.context)).rejects.toMatchObject({ code: 'animation_render_owner_invalid' })
    expect(f.animation.cancel).not.toHaveBeenCalled()
    expect(await executeAnimationNative('animation_cancel', { animationId: 'animation-A', renderId: 'own-render' }, f.context)).toEqual({ id: 'own-render' })
  })
  it('requires Main to confirm the exact scoped impact; model confirmation fields never grant authority', async () => {
    const f = fixture(), args = { animationId: 'animation-A', expectedRevision: 4, impactFingerprint: 'a'.repeat(64) }
    await expect(executeAnimationNative('animation_purge', args, f.context)).rejects.toMatchObject({ code: 'animation_confirmation_required' })
    expect(f.animation.purge).not.toHaveBeenCalled()
    const requirePurgeConfirmation = vi.fn(async () => {})
    for (const injected of [{ confirmationId: 'model-approved' }, { confirmation: 'PERMANENTLY_DELETE_ANIMATION' }, { operationId: 'replacement' }, { editorId: 'manual-editor' }]) {
      await expect(executeAnimationNative('animation_purge', { ...args, ...injected }, { ...f.context, requirePurgeConfirmation })).rejects.toThrow('not supported')
    }
    expect(requirePurgeConfirmation).not.toHaveBeenCalled()
    expect(f.animation.purge).not.toHaveBeenCalled()
    for (const impactFingerprint of ['exact-impact', 'A'.repeat(64), 'a'.repeat(63), 'a'.repeat(65)]) expect(() => validateAnimationNativeInput('animation_purge', { ...args, impactFingerprint })).toThrow('$.impactFingerprint')
  })
  it('confirms the Main scope and original native operation before the single exact purge', async () => {
    const f = fixture(), fixedScope = { ...scope, workItemId: 'work-A' }, args = { animationId: 'animation-A', expectedRevision: 4, impactFingerprint: 'b'.repeat(64) }
    const calls: string[] = []
    f.authorize.mockImplementation(async () => { calls.push('authorize') })
    const requirePurgeConfirmation = vi.fn(async () => { calls.push('confirm') })
    f.animation.purge.mockImplementation(async input => { calls.push('purge'); return input })
    expect(await executeAnimationNative('animation_purge', args, { ...f.context, scope: fixedScope, requirePurgeConfirmation })).toEqual({ ...args, operationId: scope.operationId, confirmation: 'PERMANENTLY_DELETE_ANIMATION' })
    expect(requirePurgeConfirmation).toHaveBeenCalledTimes(1)
    expect(requirePurgeConfirmation).toHaveBeenCalledWith({ scope: fixedScope, ...args })
    expect(f.authorize).toHaveBeenCalledWith([{ kind: 'animation', id: args.animationId }], 'write')
    expect(f.animation.purge).toHaveBeenCalledTimes(1)
    expect(calls).toEqual(['authorize', 'confirm', 'authorize', 'purge'])
  })
  it('cannot purge when the Main confirmation or subsequent permission check refuses', async () => {
    const args = { animationId: 'animation-A', expectedRevision: 4, impactFingerprint: 'c'.repeat(64) }
    const rejected = fixture(), requirePurgeConfirmation = vi.fn(async () => { throw Error('tool_approval_rejected') })
    await expect(executeAnimationNative('animation_purge', args, { ...rejected.context, requirePurgeConfirmation })).rejects.toThrow('tool_approval_rejected')
    expect(rejected.animation.purge).not.toHaveBeenCalled()
    const revoked = fixture()
    revoked.authorize.mockResolvedValueOnce(undefined).mockRejectedValueOnce(Error('grant revoked during confirmation'))
    await expect(executeAnimationNative('animation_purge', args, { ...revoked.context, requirePurgeConfirmation: async () => {} })).rejects.toThrow('grant revoked during confirmation')
    expect(revoked.animation.purge).not.toHaveBeenCalled()
    const denied = fixture(), unusedConfirmation = vi.fn(async () => {})
    denied.authorize.mockRejectedValueOnce(Error('foreign animation'))
    await expect(executeAnimationNative('animation_purge', args, { ...denied.context, requirePurgeConfirmation: unusedConfirmation })).rejects.toThrow('foreign animation')
    expect(unusedConfirmation).not.toHaveBeenCalled(); expect(denied.animation.purge).not.toHaveBeenCalled()
  })
  it('rejects unsupported environment actions and contradictory MP4 frame options', () => {
    expect(() => validateAnimationNativeInput('animation_environment_repair', {})).toThrow('not exposed')
    expect(() => validateAnimationNativeInput('animation_render', { animationId: 'animation-A', expectedRevision: 1, format: 'mp4', frame: 0 })).toThrow('only to a PNG')
  })
})
