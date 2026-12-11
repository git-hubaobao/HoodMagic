import type { AssetItem } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import { createVideoGenerationActions } from './videoGenerationActions'

const image = {
  id: 'asset-A',
  assetType: 'Image',
  status: 'Active',
  assetUrl: 'https://fixture.invalid/A',
  url: 'https://fixture.invalid/preview',
  name: 'A',
} as AssetItem
const fixture = (mode = 'first_last_frame') => {
  let media: unknown[] = []
  const frameSelectionRef = {
    current: {
      context: `chat:video:${mode}:model`,
      epoch: 1,
      alive: true,
      role: 'first_frame' as 'first_frame' | 'last_frame',
    },
  }
  const dependencies = {
    videoGenerationMode: mode,
    frameSelectionRef,
    language: 'en',
    selectedMedia: [],
    prompt: '',
    setFrameTargetRole: vi.fn(),
    setUploadingLocal: vi.fn(),
    setPrompt: vi.fn(),
    setMentionTab: vi.fn(),
    setAssetSearch: vi.fn(),
    setMentionOpen: vi.fn(),
    onError: vi.fn(),
    onToast: vi.fn(),
    onRefreshAssets: vi.fn(async () => {}),
    text: {},
    api: { uploadLocalAssetFile: vi.fn(async () => ({ asset: image })) },
    setSelectedMedia: vi.fn((change: (value: unknown[]) => unknown[]) => {
      media = change(media)
    }),
  }
  const actions = createVideoGenerationActions(
    dependencies as unknown as Parameters<typeof createVideoGenerationActions>[0],
  )
  return { actions, dependencies, frameSelectionRef, media: () => media }
}

describe('Chat frame target generations', () => {
  it('does not invalidate a pending upload merely because focus returns to the same slot', () => {
    const f = fixture()
    f.actions.selectFrameTarget('first_frame')
    expect(f.frameSelectionRef.current.epoch).toBe(1)
  })
  it('rejects a hidden tail-frame target in first-frame-only mode', () => {
    const f = fixture('first_frame')
    f.actions.addAssets([image], 'last_frame')
    expect(f.media()).toEqual([])
    expect(f.dependencies.onError).toHaveBeenCalledOnce()
  })
  it('rejects file-dialog completion captured before another target became active', async () => {
    const f = fixture()
    const captured = f.actions.captureVideoReferenceSelection()
    f.actions.selectFrameTarget('last_frame')
    await f.actions.uploadFilesToAssetLibrary(
      [{ name: 'A.png', type: 'image/png', arrayBuffer: async () => new ArrayBuffer(1) } as File],
      captured,
    )
    expect(f.dependencies.api.uploadLocalAssetFile).not.toHaveBeenCalled()
    expect(f.media()).toEqual([])
  })
  it('discards a late file read after switching project, mode or target generation', async () => {
    for (const transition of ['project', 'mode', 'target'] as const) {
      const f = fixture()
      let resolve!: (bytes: ArrayBuffer) => void
      const pending = new Promise<ArrayBuffer>((done) => {
        resolve = done
      })
      const upload = f.actions.uploadFilesToAssetLibrary([
        { name: 'A.png', type: 'image/png', arrayBuffer: () => pending } as File,
      ])
      if (transition === 'target') f.actions.selectFrameTarget('last_frame')
      else
        f.frameSelectionRef.current.context =
          transition === 'project' ? 'another:video:first_last_frame:model' : 'chat:video:last_frame:model'
      resolve(new ArrayBuffer(1))
      await upload
      expect(f.media()).toEqual([])
      expect(f.dependencies.api.uploadLocalAssetFile).not.toHaveBeenCalled()
    }
  })
  it.each(['success', 'rejection'] as const)(
    'ignores a superseded same-slot file read %s before Main upload or cleanup',
    async (completion) => {
      const f = fixture()
      let resolve!: (bytes: ArrayBuffer) => void
      let reject!: (error: Error) => void
      const reading = new Promise<ArrayBuffer>((done, fail) => {
        resolve = done
        reject = fail
      })
      const upload = f.actions.uploadFilesToAssetLibrary([
        { name: 'A.png', type: 'image/png', arrayBuffer: () => reading } as File,
      ])
      f.actions.addAsset({ ...image, id: 'asset-B', name: 'B', assetUrl: 'https://fixture.invalid/B' })
      const selectedB = f.media()
      const cleanupCalls = f.dependencies.setUploadingLocal.mock.calls.length
      if (completion === 'success') resolve(new ArrayBuffer(1))
      else reject(new Error('old file read failed'))
      await upload
      expect(f.media()).toEqual(selectedB)
      expect(f.media()[0]).toMatchObject({ assetId: 'asset-B', role: 'first_frame' })
      expect(f.dependencies.api.uploadLocalAssetFile).not.toHaveBeenCalled()
      expect(f.dependencies.setUploadingLocal).toHaveBeenCalledTimes(cleanupCalls)
      expect(f.dependencies.onError).not.toHaveBeenCalled()
      expect(f.dependencies.onToast).toHaveBeenCalledOnce()
    },
  )
})
