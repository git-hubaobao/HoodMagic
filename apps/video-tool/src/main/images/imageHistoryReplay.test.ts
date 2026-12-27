import { describe, expect, it, vi } from 'vitest'
import { IMAGE_IPC_CHANNELS } from '../../shared/video'
import { registerImageDomainIpcHandlers } from './registerImageIpcImageHandlers'

describe('retired image production IPC',()=>{
  it('keeps historical originals accessible without registering a creation or replay method',()=>{
    const channels=new Set<string>(), create=vi.fn()
    registerImageDomainIpcHandlers({handle:channel=>{channels.add(channel)}},{taskCoordinator:{create}} as never)
    for(const retired of [IMAGE_IPC_CHANNELS.createTask, IMAGE_IPC_CHANNELS.taskRecipe, IMAGE_IPC_CHANNELS.regenerateTask]) expect(channels.has(retired)).toBe(false)
    expect(channels.has(IMAGE_IPC_CHANNELS.listArtifacts)).toBe(true)
    expect(create).not.toHaveBeenCalled()
  })
})
