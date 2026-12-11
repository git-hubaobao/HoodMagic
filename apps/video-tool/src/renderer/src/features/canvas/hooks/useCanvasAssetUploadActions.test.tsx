import { type AssetItem, createPrimaryWorkflow } from '@hoodmagic/video-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { createHistory } from '../../../workflow/history'
import { useCanvasAssetUploadActions } from './useCanvasAssetUploadActions'

it.each([false, true])('imports portraits locally and handles classification failure=%s before binding', async failClassification => {
  const uploaded = { id: 'portrait-local', assetType: 'Video', libraryKind: 'local' } as AssetItem
  const api = {
    uploadLocalAssetFile: vi.fn(async (_request: unknown) => ({ cancelled: false, asset: uploaded })),
    classifyWorkbenchAsset: vi.fn(async () => { if (failClassification) throw new Error('Category storage failed') }),
  }
  const bindAssetItem = vi.fn(async () => true)
  const onError = vi.fn()
  let actions!: ReturnType<typeof useCanvasAssetUploadActions>
  function Host() {
    actions = useCanvasAssetUploadActions({
      api: api as never, historyRef: { current: createHistory(createPrimaryWorkflow('portrait')) },
      bindAssetItem, onError, groupsRef: { current: [] }, languageRef: { current: 'zh' },
      onRefreshAssets: async () => {}, persistenceRef: { current: { status: 'idle', acknowledgedRevision: 0 } },
      setUploadingAssetNodeIds: () => {}, labels: { assetTypeMismatch: 'mismatch' },
    } as Parameters<typeof useCanvasAssetUploadActions>[0])
    return null
  }
  renderToStaticMarkup(createElement(Host))
  await actions.uploadAssetFiles('video-1', 'Video', [new File(['fixture'], 'portrait.mp4', { type: 'video/mp4' })], 'portrait')
  expect(api.uploadLocalAssetFile).toHaveBeenCalledWith(expect.objectContaining({ targetLibrary: 'local' }))
  expect(api.uploadLocalAssetFile.mock.calls[0]?.[0]).not.toHaveProperty('groupId')
  expect(api.classifyWorkbenchAsset).toHaveBeenCalledWith(expect.objectContaining({ assetId: 'portrait-local', category: 'portrait' }))
  if (failClassification) {
    expect(bindAssetItem).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledOnce()
  } else {
    expect(bindAssetItem).toHaveBeenCalledWith('video-1', uploaded, expect.any(Function), expect.stringContaining('本地人像分类'))
    expect(onError).not.toHaveBeenCalled()
  }
})

it('does not bind a delayed file import into a different project with the same node id', async () => {
  const origin = createPrimaryWorkflow('origin')
  const historyRef = { current: createHistory(origin) }
  let finish!: (result: unknown) => void
  const bindAssetItem = vi.fn(async () => true)
  const onError = vi.fn()
  let action!: ReturnType<typeof useCanvasAssetUploadActions>
  const Host = () => {
    action = useCanvasAssetUploadActions({
      api: {
        uploadLocalAssetFile: () =>
          new Promise((resolve) => {
            finish = resolve
          }),
      } as never,
      historyRef,
      bindAssetItem,
      onError,
      groupsRef: { current: [] },
      languageRef: { current: 'en' },
      onRefreshAssets: async () => {},
      persistenceRef: { current: { status: 'idle', acknowledgedRevision: 0 } },
      setUploadingAssetNodeIds: () => {},
      labels: { assetTypeMismatch: 'mismatch' },
    } as Parameters<typeof useCanvasAssetUploadActions>[0])
    return null
  }
  renderToStaticMarkup(createElement(Host))
  const pending = action.uploadAssetFiles(
    'video-1',
    'Video',
    [new File(['fixture'], 'clip.mp4', { type: 'video/mp4' })],
    'local',
  )
  await new Promise((resolve) => setTimeout(resolve, 0))
  historyRef.current = createHistory({ ...origin, id: 'other', projectId: 'other' })
  finish({ cancelled: false, asset: { id: 'clip', assetType: 'Video' } as AssetItem })
  await pending
  expect(bindAssetItem).not.toHaveBeenCalled()
  expect(onError).not.toHaveBeenCalled()
})

it.each(['read', 'upload', 'refresh'] as const)('retains a generated result arriving during asynchronous %s', async phase => {
  const historyRef = { current: createHistory(createPrimaryWorkflow('upload-output-race')) }
  let allowed = true
  let finish!: (result?: unknown) => void
  const barrier = () => new Promise(resolve => { finish = resolve })
  const uploadLocalAssetFile = vi.fn(async () => {
    if (phase === 'upload') await barrier()
    return { cancelled: false, asset: { id: 'uploaded', assetType: 'Video' } as AssetItem }
  })
  const bindAssetItem = vi.fn(async () => true)
  const onError = vi.fn()
  let actions!: ReturnType<typeof useCanvasAssetUploadActions>
  const Host = () => {
    actions = useCanvasAssetUploadActions({
      api: { uploadLocalAssetFile } as never,
      historyRef,
      canReplaceMaterial: () => allowed,
      bindAssetItem, onError,
      groupsRef: { current: [] }, languageRef: { current: 'en' },
      onRefreshAssets: async () => { if (phase === 'refresh') await barrier() },
      persistenceRef: { current: { status: 'idle', acknowledgedRevision: 0 } },
      setUploadingAssetNodeIds: () => {}, labels: { assetTypeMismatch: 'mismatch' },
    } as Parameters<typeof useCanvasAssetUploadActions>[0])
    return null
  }
  renderToStaticMarkup(createElement(Host))
  const file = new File(['fixture'], 'clip.mp4', { type: 'video/mp4' })
  if (phase === 'read') Object.defineProperty(file, 'arrayBuffer', { value: barrier })
  const pending = actions.uploadAssetFiles('video-1', 'Video', [file], 'local')
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
  allowed = false
  finish(new ArrayBuffer(0))
  await pending
  expect(bindAssetItem).not.toHaveBeenCalled()
  expect(onError).not.toHaveBeenCalled()
  if (phase === 'read') expect(uploadLocalAssetFile).not.toHaveBeenCalled()
  expect(historyRef.current.present.nodes.find(node => node.id === 'video-1')?.type).toBe('video_generation')
})
