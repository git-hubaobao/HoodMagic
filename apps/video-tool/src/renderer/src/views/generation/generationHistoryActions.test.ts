import { afterEach, describe, expect, it, vi } from 'vitest'
import { reeditVideoHistory } from './generationHistoryActions'
import { createImageGenerationActions } from './imageGenerationActions'
const recipe = {
  modelConfigId: 'old-model',
  model: 'Original model',
  prompt: 'Historic text',
  mode: 'text_only',
  content: [],
  resolution: '720p',
  ratio: '9:16',
  duration: 7,
  generateAudio: false,
}
afterEach(() => vi.unstubAllGlobals())
describe('historical re-edit protects the current composer', () => {
  it('does not load or overwrite an existing video draft after declining replacement', async () => {
    vi.stubGlobal('window', { confirm: vi.fn(() => false) })
    const getVideoTaskRecipe = vi.fn(),
      setPrompt = vi.fn()
    await reeditVideoHistory(
      { language: 'en', prompt: 'Unsaved draft', selectedMedia: [], api: { getVideoTaskRecipe }, setPrompt } as never,
      { id: 'source' } as never,
    )
    expect(getVideoTaskRecipe).not.toHaveBeenCalled()
    expect(setPrompt).not.toHaveBeenCalled()
  })
  it('restores exact video parameters and current asset identities without submitting', async () => {
    const calls: Record<string, ReturnType<typeof vi.fn>> = {}
    for (const name of [
      'setMediaKind',
      'setVideoGenerationMode',
      'setPrompt',
      'setVideoModelConfigId',
      'setModel',
      'setResolution',
      'setRatio',
      'setDuration',
      'setGenerateAudio',
      'setUseWebSearch',
      'setSeed',
      'setWatermark',
      'setReturnLastFrame',
      'setVideoOutputFormat',
      'setVideoAttachments',
      'setSelectedMedia',
      'setSpecializedVideoParameters',
      'onError',
    ])
      calls[name] = vi.fn()
    const createVideoTask = vi.fn()
    await reeditVideoHistory(
      {
        ...calls,
        language: 'en',
        prompt: '',
        selectedMedia: [],
        assets: [{ id: 'asset', status: 'Active', assetUrl: 'asset://asset', assetType: 'Image', name: 'Original' }],
        workspaceItemId: 'chat',
        videoDraftRevisionRef: { current: 0 },
        videoPromptRevisionRef: { current: 0 },
        api: {
          getVideoTaskRecipe: async () => ({
            request: recipe,
            references: [{ assetId: 'asset', role: 'first_frame' }],
            unavailableReferenceCount: 0,
          }),
          createVideoTask,
        },
      } as never,
      { id: 'source' } as never,
    )
    expect(calls.setSpecializedVideoParameters).toHaveBeenCalledExactlyOnceWith({})
    expect(calls.setVideoModelConfigId).toHaveBeenCalledWith('old-model')
    expect(calls.setRatio).toHaveBeenCalledWith('9:16')
    expect(calls.setDuration).toHaveBeenCalledWith('7')
    expect(calls.setSelectedMedia).toHaveBeenCalledWith([
      expect.objectContaining({ assetId: 'asset', role: 'first_frame' }),
    ])
    expect(createVideoTask).not.toHaveBeenCalled()
  })

  it.each([
    { minimax: { promptExpansionMode: 'disabled' } },
    { minimax: { promptExpansionMode: 'quality', videoAgent: { templateId: 'historical-template' } } },
    { kling: { multiShot: false, audio: 'off', elements: [{ receiptId: 'local-element', alias: 'hero' }] } },
  ])('restores exact provider options without silently dropping incompatible saved intent: %j', async (options) => {
    const calls: Record<string, ReturnType<typeof vi.fn>> = {}
    for (const name of [
      'setMediaKind',
      'setVideoGenerationMode',
      'setPrompt',
      'setVideoModelConfigId',
      'setModel',
      'setResolution',
      'setRatio',
      'setDuration',
      'setGenerateAudio',
      'setUseWebSearch',
      'setSeed',
      'setWatermark',
      'setReturnLastFrame',
      'setVideoOutputFormat',
      'setVideoAttachments',
      'setSelectedMedia',
      'setSpecializedVideoParameters',
      'onError',
    ])
      calls[name] = vi.fn()
    const createVideoTask = vi.fn()
    const request = { ...recipe, ...options }
    await reeditVideoHistory(
      {
        ...calls,
        language: 'en',
        prompt: '',
        selectedMedia: [],
        assets: [],
        workspaceItemId: 'chat',
        videoDraftRevisionRef: { current: 0 },
        videoPromptRevisionRef: { current: 0 },
        api: {
          getVideoTaskRecipe: async () => ({ request, references: [], unavailableReferenceCount: 0 }),
          createVideoTask,
        },
      } as never,
      { id: 'source' } as never,
    )
    expect(calls.setSpecializedVideoParameters).toHaveBeenCalledExactlyOnceWith(options)
    const setter = calls.setSpecializedVideoParameters
    if (!setter?.mock.calls[0]) throw new Error('Expected restored provider options')
    const restored = setter.mock.calls[0][0]
    for (const key of Object.keys(options)) expect(restored[key]).not.toBe(options[key as keyof typeof options])
    expect(request).toEqual({ ...recipe, ...options })
    expect(createVideoTask).not.toHaveBeenCalled()
  })
  it('restores the local Kling edit receipt into only the selected operation draft without submitting', async () => {
    const values = new Map<string, string>()
    const dispatchEvent = vi.fn(),
      createVideoTask = vi.fn()
    vi.stubGlobal('window', { dispatchEvent })
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    })
    const kling = {
      editSession: {
        receiptId: 'local-edit-receipt',
        selectionRevision: 3,
        editMode: 'removal',
        quality: 'pro',
        negativePrompt: 'retain exact',
      },
    }
    await reeditVideoHistory(
      {
        language: 'en',
        prompt: '',
        selectedMedia: [],
        workspaceItemId: 'history-edit-chat',
        videoDraftRevisionRef: { current: 0 },
        videoPromptRevisionRef: { current: 0 },
        api: {
          getVideoTaskRecipe: async () => ({
            request: { ...recipe, mode: 'edit', kling },
            references: [],
            unavailableReferenceCount: 0,
          }),
          createVideoTask,
        },
      } as never,
      { id: 'source' } as never,
    )
    expect(JSON.parse(values.get('hoodmagic-chat-video-operation:history-edit-chat:edit')!)).toEqual(
      expect.objectContaining({ kling, prompt: recipe.prompt, modelConfigId: recipe.modelConfigId }),
    )
    expect(values.size).toBe(1)
    expect(dispatchEvent).toHaveBeenCalledOnce()
    expect(createVideoTask).not.toHaveBeenCalled()
  })

  it('does not overwrite text changed while a historical recipe is being loaded', async () => {
    const revision = { current: 0 },
      setPrompt = vi.fn(),
      onError = vi.fn()
    await reeditVideoHistory(
      {
        language: 'en',
        prompt: '',
        selectedMedia: [],
        videoDraftRevisionRef: revision,
        videoPromptRevisionRef: { current: 0 },
        setPrompt,
        onError,
        api: {
          getVideoTaskRecipe: async () => {
            revision.current++
            return { request: recipe, references: [], unavailableReferenceCount: 0 }
          },
        },
      } as never,
      { id: 'source' } as never,
    )
    expect(setPrompt).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledOnce()
  })
  it('does not restore image history over a declined existing draft', async () => {
    vi.stubGlobal('window', { confirm: vi.fn(() => false) })
    const getImageTaskRecipe = vi.fn(),
      setImagePrompt = vi.fn()
    const actions = createImageGenerationActions({
      imagePrompt: 'Unsaved image',
      imageReferences: [],
      language: 'en',
      api: { getImageTaskRecipe },
      setImagePrompt,
    } as never)
    await actions.editImageTask({ id: 'source' } as never)
    expect(getImageTaskRecipe).not.toHaveBeenCalled()
    expect(setImagePrompt).not.toHaveBeenCalled()
  })
})
