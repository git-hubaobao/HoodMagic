import { describe, expect, it, vi } from 'vitest'
import { NativeChatVideoRecovery } from './NativeChatVideoRecovery'
import { createNativeTextVideoAudioChainFixture } from './NativeTextVideoAudioChainFixture'

describe('historical video receipt checks after retirement', () => {
  it('rejects a retired tool, reads the original identity without dispatch, and refuses cross-project or stale recovery', async () => {
    const f = await createNativeTextVideoAudioChainFixture()
    try {
      const chat = await f.projects.createTask({ ...f.created, operationId: 'legacy-owner', kind: 'chat', title: 'Archived fixture' }) as { workspaceItemId: string }
      const scope = { ...f.created, operationId: 'legacy-inspect' }, taskId = 'legacy-task'
      const now = '2026-11-10T00:00:00Z', expectedProviderTaskId = 'provider-accepted'
      const input = { workspaceItemId: chat.workspaceItemId, taskId, scope, expectedUpdatedAt: now, expectedProviderTaskId }
      await f.f.data.transact(data => ({ ...data, tasks: [...data.tasks, {
        id: taskId, provider: 'volcengine', providerTaskId: expectedProviderTaskId, conversationId: chat.workspaceItemId,
        model: 'archived-model', origin: { kind: 'quick_generate', conversationId: chat.workspaceItemId }, status: 'unknown',
        videoUrl: 'https://fixture.invalid/never-download', createdAt: now, updatedAt: now,
      }] }))
      const read = f.ports.getChatVideoTask!, before = await f.f.data.readStrict()
      expect(await read(input)).toEqual({ workspaceItemId: chat.workspaceItemId, taskId, state: 'unknown', task: { id: taskId } })
      await expect(read({ ...input, scope: { ...scope, projectId: 'different-project' } })).rejects.toThrow()
      await expect(read({ ...input, workspaceItemId: f.canvas.workspaceItemId })).rejects.toThrow()
      const archive = new NativeChatVideoRecovery({ core: f.core, projects: f.projects }), authorize = vi.fn()
      await expect(archive.recover(input, authorize)).rejects.toMatchObject({ code: 'chat_video_recovery_not_terminal' })
      await expect(archive.recover({ ...input, expectedProviderTaskId: 'different' }, authorize)).rejects.toMatchObject({ code: 'chat_video_recovery_provider_changed' })
      await expect(f.execute('chat_video_recover', input, 'retired-tool')).rejects.toMatchObject({ code: 'creative_tool_unavailable' })
      expect(authorize).not.toHaveBeenCalled()
      expect(await f.f.data.readStrict()).toEqual(before)
      await f.f.data.transact(data => ({ ...data, tasks: data.tasks.map(task => task.id !== taskId ? task : { ...task, status: 'succeeded' }) }))
      await expect(archive.recover({ ...input, expectedUpdatedAt: 'stale' }, authorize)).rejects.toMatchObject({ code: 'chat_video_recovery_version_changed' })
      await expect(archive.recover(input, async () => { throw Error('permission changed') })).rejects.toMatchObject({ code: 'chat_video_recovery_authority_changed' })
      expect(f.videoRequests).toEqual([])
      expect(f.videoDownloads).toEqual([])
    } finally { await f.close() }
  })
})
