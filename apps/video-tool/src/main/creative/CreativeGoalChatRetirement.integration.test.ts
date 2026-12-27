import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createNativeTextVideoAudioChainFixture, type NativeTextVideoAudioChainFixture } from './tools/NativeTextVideoAudioChainFixture'

describe('retired native Chat commands through the production business registry', () => {
  let f: NativeTextVideoAudioChainFixture
  beforeAll(async () => { f = await createNativeTextVideoAudioChainFixture() }, 30000)
  afterAll(async () => { await f?.close() })

  async function snapshot() {
    const { workspaceItems, tasks, imageTasks, imageArtifacts } = await f.f.data.readStrict()
    const graph = await f.getWorkflow(f.canvas.workflowId)
    return structuredClone({ workspaceItems, tasks, imageTasks, imageArtifacts, graph,
      submitted: [f.submissions.length, f.audioSubmissions.length, f.videoRequests.length] })
  }

  it('keeps Canvas available while refusing Chat owner creation and replay', async () => {
    const before = await snapshot()
    expect(before.workspaceItems.some(i => i.id === f.canvas.workspaceItemId && i.kind === 'canvas')).toBe(true)
    expect(f.harness.business.catalog().map(t => t.name)).toContain('canvas_generate')
    for (const kind of ['chat', 'mixed']) {
      const command = () => f.execute('project_create_task', { kind, title: 'Archived' }, 'retired-owner-' + kind)
      await expect(command()).rejects.toThrow(/Invalid field: kind/)
      await expect(command()).rejects.toThrow(/Invalid field: kind/)
    }
    expect(await snapshot()).toEqual(before)
  })

  it.each(['chat_text_generate', 'chat_image_generate', 'chat_audio_save_draft', 'chat_audio_generate',
    'chat_video_generate', 'chat_result_to_canvas', 'chat_text_save_draft'])(
    'rejects %s before creating a task, run, candidate or transfer', async name => {
      const before = await snapshot()
      expect(f.harness.business.catalog().map(t => t.name)).not.toContain(name)
      const owner = { workspaceItemId: 'legacy-chat' }
      const input = name === 'chat_result_to_canvas'
        ? { source: { kind: 'video_task', ...owner, taskId: 'old-result' },
          target: { kind: 'existing', workspaceItemId: f.canvas.workspaceItemId, expectedGraphRevision: before.graph.revision } }
        : { ...owner, request: { prompt: 'Do not submit' } }
      const id = 'retired-' + name
      for (let n = 0; n < 2; n++) {
        await expect(f.execute(name, input, id)).rejects.toMatchObject({ code: 'creative_tool_unavailable' })
      }
      expect(await f.projects.get('operation', id)).toBeUndefined()
      expect(await snapshot()).toEqual(before)
    })
})
