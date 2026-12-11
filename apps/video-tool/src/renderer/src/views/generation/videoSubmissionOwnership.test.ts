import { describe, expect, it, vi } from 'vitest'
import { getCopy } from '../../i18n'
import { createVideoGenerationActions } from './videoGenerationActions'

function harness() {
  let resolve!: (value: unknown) => void
  let reject!: (reason: Error) => void
  const task = new Promise((yes, no) => { resolve = yes; reject = no })
  const createVideoTask = vi.fn(() => task)
  const videoPromptRevisionRef = { current: 0 }
  const videoDraftRevisionRef = { current: 0 }
  const frameSelectionRef = { current: { context: 'chat-A:video', epoch: 0, alive: true } }
  const setPrompt = vi.fn()
  const setSelectedMedia = vi.fn()
  const onRefreshTasks = vi.fn(async () => {})
  const onToast = vi.fn()
  const onError = vi.fn()
  const dependencies = {
    api: { createVideoTask }, language: 'zh', text: getCopy('zh').generate,
    workspaceItemId: 'chat-A', prompt: 'Submitted A', selectedMedia: [],
    videoGenerationMode: 'text_only', videoModelConfigId: 'configured-model', model: 'Model',
    resolution: '720p', ratio: '16:9', duration: '5', generateAudio: false, useWebSearch: false,
    seed: '', watermark: false, returnLastFrame: false, selectedRuntimeVideoModel: {}, selectedVideoCapabilities: {},
    videoSubmittingRef: { current: false }, videoPromptRevisionRef, videoDraftRevisionRef, frameSelectionRef,
    setSubmitting: vi.fn(), setPrompt, setSelectedMedia, onRefreshTasks, onToast, onError,
  } as unknown as Parameters<typeof createVideoGenerationActions>[0]
  return { actions: createVideoGenerationActions(dependencies), dependencies, resolve, reject, createVideoTask, videoPromptRevisionRef, videoDraftRevisionRef, frameSelectionRef, setPrompt, setSelectedMedia, onRefreshTasks, onToast, onError }
}

describe('video submission ownership (F07/F10)', () => {
  it.each(['prompt', 'parameters', 'context', 'unmounted'])('preserves the newer draft after %s changes', async (change) => {
    const h = harness()
    const pending = h.actions.submitVideo()
    if (change === 'prompt') h.videoPromptRevisionRef.current += 2 // A → B → A is still a new edit.
    if (change === 'parameters') h.videoDraftRevisionRef.current += 1
    if (change === 'context') h.frameSelectionRef.current.epoch += 1
    if (change === 'unmounted') h.frameSelectionRef.current.alive = false
    h.resolve({ id: 'accepted-A' })
    await pending
    expect(h.createVideoTask).toHaveBeenCalledWith(expect.objectContaining({ conversationId: 'chat-A', prompt: 'Submitted A' }))
    expect(h.setPrompt).not.toHaveBeenCalled()
    expect(h.setSelectedMedia).not.toHaveBeenCalled()
  })

  it('clears only an unchanged accepted draft and never creates twice on repeated clicks', async () => {
    const h = harness()
    const pending = h.actions.submitVideo()
    await h.actions.submitVideo()
    h.resolve({ id: 'accepted' })
    await pending
    expect(h.createVideoTask).toHaveBeenCalledTimes(1)
    expect(h.setPrompt).toHaveBeenCalledWith('')
    expect(h.setSelectedMedia).toHaveBeenCalledWith([])
  })

  it('reports a refresh failure separately without replacing successful acceptance', async () => {
    const h = harness()
    h.onRefreshTasks.mockRejectedValueOnce(new Error('projection temporarily unavailable'))
    const pending = h.actions.submitVideo()
    h.resolve({ id: 'accepted' })
    await pending
    expect(h.createVideoTask).toHaveBeenCalledTimes(1)
    expect(h.onToast).toHaveBeenCalledWith(getCopy('zh').generate.submitted, undefined, 'success')
    expect(h.onError).toHaveBeenCalledWith(expect.stringContaining('任务已提交'))
  })

  it('keeps a rejected draft and does not refresh as if acceptance succeeded', async () => {
    const h = harness()
    const pending = h.actions.submitVideo()
    h.reject(new Error('not accepted'))
    await pending
    expect(h.setPrompt).not.toHaveBeenCalled()
    expect(h.setSelectedMedia).not.toHaveBeenCalled()
    expect(h.onRefreshTasks).not.toHaveBeenCalled()
    expect(h.onError).toHaveBeenCalledOnce()
  })
})
