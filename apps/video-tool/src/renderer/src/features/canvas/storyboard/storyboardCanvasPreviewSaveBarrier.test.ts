import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { expect, it, vi } from 'vitest'
import { previewSavedCanvasStoryboardInput } from './storyboardCanvasSaveBarrier'
it('awaits source and graph persistence before Main preview', async () => {
  const workflow = createPrimaryWorkflow('preview-save'), order: string[] = []
  const preview = vi.fn(async () => { order.push('preview'); return 'result' })
  const result = await previewSavedCanvasStoryboardInput({ workflowId: workflow.id, nodeId: 'video', current: () => workflow,
    flushBook: async () => { order.push('book') }, flushGraph: async value => { order.push('graph'); return { ...value, revision: value.revision + 1 } }, preview })
  expect(result).toBe('result'); expect(order).toEqual(['book','graph','preview'])
})
it('does not request a stale graph after rapid connection changes during save', async () => {
  let workflow = createPrimaryWorkflow('preview-race')
  const preview = vi.fn()
  await expect(previewSavedCanvasStoryboardInput({ workflowId: workflow.id, nodeId: 'video', current: () => workflow,
    flushBook: async () => {}, flushGraph: async initial => { workflow = { ...workflow, edges: [{ id: 'new-edge' } as never] }; return initial }, preview })).rejects.toMatchObject({ code: 'storyboard_input_changed' })
  expect(preview).not.toHaveBeenCalled()
})
