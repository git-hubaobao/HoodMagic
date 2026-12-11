import type { AssetItem, VideoGenerationMode, WorkflowFrameRole } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import { createVideoGenerationActions } from './videoGenerationActions'
import { type SelectedMedia, videoMaterialIssue } from './videoGenerationModel'

const asset = (id: string): AssetItem =>
  ({
    id,
    name: id,
    assetType: 'Image',
    status: 'Active',
    assetUrl: `https://fixture.invalid/${id}.png`,
    url: `preview:${id}`,
  }) as AssetItem
type UploadResult = { asset?: AssetItem; errorMessage?: string }

function harness(mode: VideoGenerationMode = 'first_last_frame') {
  let media: SelectedMedia[] = []
  let uploading = false
  const ref = {
    current: {
      context: `A:${mode}`,
      epoch: 0,
      alive: true,
      role: undefined as 'first_frame' | 'last_frame' | undefined,
    },
  }
  const errors = vi.fn()
  const toast = vi.fn()
  const mentionOpen = vi.fn()
  const uploadingLocal = vi.fn((value: boolean) => {
    uploading = value
  })
  const refreshAssets = vi.fn(async () => {})
  const createVideoTask = vi.fn(async (_request: unknown) => ({}))
  const upload = vi.fn(async (): Promise<UploadResult> => ({ asset: asset('uploaded') }))
  const actions = () =>
    createVideoGenerationActions({
      videoGenerationMode: mode,
      frameSelectionRef: ref,
      setFrameTargetRole: vi.fn(),
      setPrompt: vi.fn(),
      setSelectedMedia: (next: SelectedMedia[] | ((items: SelectedMedia[]) => SelectedMedia[])) => {
        media = typeof next === 'function' ? next(media) : next
      },
      selectedMedia: media,
      setMentionOpen: mentionOpen,
      setMentionTab: vi.fn(),
      setAssetSearch: vi.fn(),
      setUploadingLocal: uploadingLocal,
      onRefreshAssets: refreshAssets,
      onRefreshTasks: vi.fn(async () => {}),
      onError: errors,
      onToast: toast,
      text: { errors: {}, pasteUpload: 'Uploading', uploadDone: 'Uploaded', uploading: 'Still uploading' },
      language: 'zh',
      api: { uploadLocalAssetFile: upload, createVideoTask },
      workspaceItemId: 'A',
      videoModelConfigId: 'model',
      model: 'Model',
      resolution: '720p',
      ratio: '16:9',
      duration: '5',
      generateAudio: false,
      watermark: false,
      returnLastFrame: false,
      useWebSearch: false,
      seed: '',
      prompt: 'A to B',
      videoSubmittingRef: { current: false },
      setSubmitting: vi.fn(),
      selectedRuntimeVideoModel: {},
      selectedVideoCapabilities: {},
      videoReadinessIssue: videoMaterialIssue(mode, media, 'A to B', uploading),
    } as unknown as Parameters<typeof createVideoGenerationActions>[0])
  return {
    actions,
    ref,
    errors,
    toast,
    mentionOpen,
    uploadingLocal,
    refreshAssets,
    upload,
    createVideoTask,
    get uploading() {
      return uploading
    },
    get media() {
      return media
    },
  }
}

async function beginPendingUpload(h: ReturnType<typeof harness>, name = 'B', role: WorkflowFrameRole = 'last_frame') {
  const before = h.upload.mock.calls.length
  let resolve!: (value: UploadResult) => void
  let reject!: (error: Error) => void
  let signalStarted!: () => void
  const started = new Promise<void>((done) => {
    signalStarted = done
  })
  h.upload.mockImplementationOnce(
    () =>
      new Promise((done, fail) => {
        resolve = done
        reject = fail
        signalStarted()
      }),
  )
  h.actions().selectFrameTarget(role)
  const pending = h.actions().uploadFilesToAssetLibrary([new File([name], `${name}.png`, { type: 'image/png' })])
  await started
  expect(h.upload).toHaveBeenCalledTimes(before + 1)
  return { pending, resolve, reject }
}

describe('Chat frame role selection and request identity', () => {
  it('assigns tail before head, replaces one role, removes/replenishes and swaps actual request identities', async () => {
    const h = harness()
    h.actions().selectFrameTarget('last_frame')
    h.actions().addAsset(asset('B'))
    h.actions().selectFrameTarget('first_frame')
    h.actions().addAsset(asset('A'))
    expect(h.media.map((item) => [item.name, item.role])).toEqual([
      ['B', 'last_frame'],
      ['A', 'first_frame'],
    ])
    const first = h.media.find((item) => item.role === 'first_frame')
    if (!first) throw new Error('Expected the chosen first-frame selection')
    h.actions().removeMedia(first.id)
    h.actions().selectFrameTarget('first_frame')
    h.actions().addAsset(asset('C'))
    h.actions().swapVideoFrames()
    await h.actions().submitVideo()
    expect(h.createVideoTask).toHaveBeenCalledOnce()
    const request = h.createVideoTask.mock.calls[0]?.[0] as unknown as {
      content: { role?: string; image_url?: { url: string } }[]
    }
    expect(request.content.filter((item) => item.image_url).map((item) => [item.role, item.image_url?.url])).toEqual([
      ['first_frame', 'https://fixture.invalid/B.png'],
      ['last_frame', 'https://fixture.invalid/C.png'],
    ])
  })
  it('does not deduplicate one image used for two roles and keeps selection IDs distinct after swap/replace', () => {
    const h = harness()
    for (const role of ['first_frame', 'last_frame'] as const) {
      h.actions().selectFrameTarget(role)
      h.actions().addAsset(asset('same'))
    }
    h.actions().swapVideoFrames()
    h.actions().selectFrameTarget('first_frame')
    h.actions().addAsset(asset('same'))
    expect(h.media).toHaveLength(2)
    expect(new Set(h.media.map((item) => item.id)).size).toBe(2)
    expect(new Set(h.media.map((item) => item.url)).size).toBe(1)
    expect(videoMaterialIssue('first_last_frame', h.media, 'prompt', false)).toBeUndefined()
  })
  it.each(['project', 'mode', 'model', 'slot', 'slot-roundtrip', 'new-picker', 'closed'])(
    'drops an old upload after %s changes',
    async (kind) => {
      const h = harness()
      const { pending, resolve } = await beginPendingUpload(h)
      if (kind === 'project') h.ref.current.context = 'B:first_last_frame'
      else if (kind === 'mode') h.ref.current.context = 'A:reference'
      else if (kind === 'model') h.ref.current.context = 'A:first_last_frame:another-model'
      else if (kind === 'slot' || kind === 'slot-roundtrip') {
        h.actions().selectFrameTarget('first_frame')
        if (kind === 'slot-roundtrip') h.actions().selectFrameTarget('last_frame')
      } else if (kind === 'new-picker') await h.actions().openFrameSlot('last_frame')
      else h.ref.current.alive = false
      resolve({ asset: asset('old') })
      await pending
      expect(h.media).toEqual([])
    },
  )
  it('keeps a pending upload when focus returns to its same slot without opening a new picker', async () => {
    const h = harness()
    const { pending, resolve } = await beginPendingUpload(h)
    const epoch = h.ref.current.epoch
    h.actions().selectFrameTarget('last_frame')
    expect(h.ref.current.epoch).toBe(epoch)
    resolve({ asset: asset('old') })
    await pending
    expect(h.media).toHaveLength(1)
    expect(h.media[0]).toMatchObject({ assetId: 'old', role: 'last_frame' })
  })
  it.each(['first_frame', 'last_frame'] as const)(
    'keeps newer B when same-slot A/B uploads complete in reverse order for %s',
    async (role) => {
      const h = harness()
      const a = await beginPendingUpload(h, 'A', role)
      const b = await beginPendingUpload(h, 'B', role)
      b.resolve({ asset: asset('B') })
      await b.pending
      const selectedB = h.media[0]
      expect(selectedB).toMatchObject({ assetId: 'B', role })
      const refreshes = h.refreshAssets.mock.calls.length
      const notifications = h.toast.mock.calls.length
      a.resolve({ asset: asset('A') })
      await a.pending
      expect(h.media).toEqual([selectedB])
      expect(h.refreshAssets).toHaveBeenCalledTimes(refreshes)
      expect(h.toast).toHaveBeenCalledTimes(notifications)
      expect(h.errors).not.toHaveBeenCalled()
      expect(h.uploading).toBe(false)
    },
  )
  it.each(['addAsset', 'addAssets'] as const)(
    'keeps same-slot library B after local A finishes through %s',
    async (action) => {
      const h = harness()
      const a = await beginPendingUpload(h, 'A')
      if (action === 'addAsset') h.actions().addAsset(asset('B'))
      else h.actions().addAssets([asset('B')])
      const selectedB = h.media[0]
      expect(selectedB).toMatchObject({ assetId: 'B', role: 'last_frame' })
      const cleanupCalls = h.uploadingLocal.mock.calls.length
      const notifications = h.toast.mock.calls.length
      a.resolve({ asset: asset('A') })
      await a.pending
      expect(h.media).toEqual([selectedB])
      expect(h.uploading).toBe(false)
      expect(h.uploadingLocal).toHaveBeenCalledTimes(cleanupCalls)
      expect(h.refreshAssets).not.toHaveBeenCalled()
      expect(h.toast).toHaveBeenCalledTimes(notifications)
      expect(h.errors).not.toHaveBeenCalled()
    },
  )
  it.each(['success', 'error-reply', 'rejection'] as const)(
    'ignores superseded A %s and its finally while newer B is still uploading',
    async (completion) => {
      const h = harness()
      const a = await beginPendingUpload(h, 'A')
      const b = await beginPendingUpload(h, 'B')
      const cleanupCalls = h.uploadingLocal.mock.calls.length
      const notifications = h.toast.mock.calls.length
      if (completion === 'rejection') a.reject(new Error('old upload failed'))
      else a.resolve(completion === 'success' ? { asset: asset('A') } : { errorMessage: 'old upload failed' })
      await a.pending
      expect(h.uploading).toBe(true)
      expect(h.uploadingLocal).toHaveBeenCalledTimes(cleanupCalls)
      expect(h.errors).not.toHaveBeenCalled()
      expect(h.toast).toHaveBeenCalledTimes(notifications)
      expect(h.refreshAssets).not.toHaveBeenCalled()
      expect(h.mentionOpen).not.toHaveBeenCalled()
      expect(h.media).toEqual([])
      b.resolve({ asset: asset('B') })
      await b.pending
      expect(h.media).toHaveLength(1)
      expect(h.media[0]).toMatchObject({ assetId: 'B', role: 'last_frame' })
      expect(h.uploading).toBe(false)
    },
  )
  it('ignores an old refresh rejection without clearing newer same-slot upload state', async () => {
    const h = harness()
    const a = await beginPendingUpload(h, 'A')
    let rejectRefresh!: (error: Error) => void
    let signalRefresh!: () => void
    const refreshing = new Promise<void>((resolve) => {
      signalRefresh = resolve
    })
    h.refreshAssets.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectRefresh = reject
          signalRefresh()
        }),
    )
    a.resolve({ asset: asset('A') })
    await refreshing
    const b = await beginPendingUpload(h, 'B')
    const cleanupCalls = h.uploadingLocal.mock.calls.length
    rejectRefresh(new Error('old refresh failed'))
    await a.pending
    expect(h.errors).not.toHaveBeenCalled()
    expect(h.uploading).toBe(true)
    expect(h.uploadingLocal).toHaveBeenCalledTimes(cleanupCalls)
    expect(h.media).toEqual([])
    b.resolve({ asset: asset('B') })
    await b.pending
    expect(h.media[0]).toMatchObject({ assetId: 'B', role: 'last_frame' })
    expect(h.uploading).toBe(false)
  })
  it('rejects a file-dialog intent captured before a newer same-slot library choice', async () => {
    const h = harness()
    h.actions().selectFrameTarget('last_frame')
    const captured = h.actions().captureVideoReferenceSelection()
    h.actions().addAsset(asset('B'))
    await h.actions().uploadFilesToAssetLibrary([new File(['A'], 'A.png', { type: 'image/png' })], captured)
    expect(h.upload).not.toHaveBeenCalled()
    expect(h.media[0]).toMatchObject({ assetId: 'B', role: 'last_frame' })
  })
  it('does not supersede a valid upload with an empty or invalid same-slot import', async () => {
    const h = harness()
    const a = await beginPendingUpload(h, 'A')
    const epoch = h.ref.current.epoch
    await h.actions().uploadFilesToAssetLibrary([])
    await h.actions().uploadFilesToAssetLibrary([new File(['text'], 'text.txt', { type: 'text/plain' })])
    expect(h.ref.current.epoch).toBe(epoch)
    a.resolve({ asset: asset('A') })
    await a.pending
    expect(h.media[0]).toMatchObject({ assetId: 'A', role: 'last_frame' })
    expect(h.errors).toHaveBeenCalledOnce()
  })
  it('still appends concurrent uploads and a library selection in non-frame reference mode', async () => {
    const h = harness('reference')
    const a = await beginPendingUpload(h, 'A')
    const epoch = h.ref.current.epoch
    const b = await beginPendingUpload(h, 'B')
    h.actions().addAsset(asset('C'))
    b.resolve({ asset: asset('B') })
    await b.pending
    a.resolve({ asset: asset('A') })
    await a.pending
    expect(h.media.map((item) => item.assetId)).toEqual(['C', 'B', 'A'])
    expect(h.ref.current.epoch).toBe(epoch)
    expect(h.refreshAssets).toHaveBeenCalledTimes(2)
    expect(h.errors).not.toHaveBeenCalled()
  })
  it('still imports multiple files into the existing non-frame reference list', async () => {
    const h = harness('reference')
    h.actions().addAsset(asset('C'))
    h.upload.mockResolvedValueOnce({ asset: asset('A') }).mockResolvedValueOnce({ asset: asset('B') })
    const epoch = h.ref.current.epoch
    await h
      .actions()
      .uploadFilesToAssetLibrary([
        new File(['A'], 'A.png', { type: 'image/png' }),
        new File(['B'], 'B.png', { type: 'image/png' }),
      ])
    expect(h.media.map((item) => item.assetId)).toEqual(['C', 'A', 'B'])
    expect(h.ref.current.epoch).toBe(epoch)
    expect(h.upload).toHaveBeenCalledTimes(2)
    expect(h.refreshAssets).toHaveBeenCalledOnce()
    expect(h.errors).not.toHaveBeenCalled()
  })
  it('rejects ambiguous multi-file or un-targeted imports without creating assets', async () => {
    const h = harness()
    const image = new File(['x'], 'x.png', { type: 'image/png' })
    await h.actions().uploadFilesToAssetLibrary([])
    await h.actions().uploadFilesToAssetLibrary([image])
    h.actions().selectFrameTarget('first_frame')
    await h.actions().uploadFilesToAssetLibrary([image, image])
    expect(h.upload).not.toHaveBeenCalled()
    expect(h.errors).toHaveBeenCalledTimes(2)
  })
})
