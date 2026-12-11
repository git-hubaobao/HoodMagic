import type { VideoTask } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { markVideoLocalSaveSucceeded, repairVideoTaskMediaUrls, toRendererVideoTask } from './videoTaskMediaProjection'

const original = (id: string): VideoTask => ({
  id,
  provider: 'volcengine',
  model: 'original-model',
  status: 'succeeded',
  conversationId: 'original-chat',
  createdAt: '2026-10-04T00:00:00.000Z',
  updatedAt: '2026-10-04T00:00:00.000Z',
  localFilePath: 'C:\\owned\\original.mp4',
  localFileUrl: 'file:///C:/owned/original.mp4',
  localSaveStatus: 'saved',
})

describe('Main video preview resource recovery projection', () => {
  it('keeps ordinary reads stable without persisting a resource cache key or exposing the original path', () => {
    const task = original('preview-stable-original')
    const first = toRendererVideoTask(task)
    expect(toRendererVideoTask({ ...task })).toEqual(first)
    expect(first.localFileUrl).toBe('hoodmagic-media://artifact/preview-stable-original')
    expect(first).not.toHaveProperty('localFilePath')
    expect(JSON.stringify(first)).not.toContain('C:')
    expect(task.localFileUrl).toBe('file:///C:/owned/original.mp4')
  })

  it('projects a new Main-issued resource key after local recovery, without changing Chat or task identity', () => {
    const task = original('preview-recovered-original')
    const failedResource = toRendererVideoTask(task).localFileUrl
    if (!failedResource || !task.localFilePath) throw Error('The fixture must contain its owned original.')
    const recovered = markVideoLocalSaveSucceeded(task, task.localFilePath, failedResource, 8)
    const view = toRendererVideoTask(recovered)
    expect(view.localFileUrl).not.toBe(failedResource)
    expect(view.localFileUrl).toMatch(
      /^hoodmagic-media:\/\/artifact\/preview-recovered-original\?recovery=[0-9a-f-]{36}$/u,
    )
    expect(view).toMatchObject({
      id: task.id,
      conversationId: task.conversationId,
      localSaveStatus: 'saved',
      outputDurationSeconds: 8,
    })
    expect(toRendererVideoTask({ ...recovered }).localFileUrl).toBe(view.localFileUrl)
    expect(repairVideoTaskMediaUrls(recovered).localFileUrl).toBe(failedResource)
    expect(recovered.localFileUrl).toBe(failedResource)
  })

  it('cannot transfer another result cache key to the original task', () => {
    const task = original('preview-independent-original')
    const before = toRendererVideoTask(task).localFileUrl
    const other = original('preview-other-result')
    toRendererVideoTask(other)
    toRendererVideoTask({ ...other, updatedAt: '2026-10-04T00:00:01.000Z' })
    expect(toRendererVideoTask(task).localFileUrl).toBe(before)
  })

  it('retains the existing Canvas task locator across workflow updates', () => {
    const task: VideoTask = {
      ...original('preview-canvas-original'),
      origin: { kind: 'workflow', projectId: 'canvas-project', workflowId: 'workflow', nodeId: 'node', runId: 'run' },
    }
    const before = toRendererVideoTask(task).localFileUrl
    expect(toRendererVideoTask({ ...task, updatedAt: '2026-10-04T00:00:01.000Z' }).localFileUrl).toBe(before)
    expect(before).toBe('hoodmagic-media://artifact/preview-canvas-original')
  })
})
