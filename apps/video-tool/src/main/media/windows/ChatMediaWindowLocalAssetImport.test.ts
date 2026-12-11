import type { AssetItem } from '@hoodmagic/video-core'
import type { BrowserWindow } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import type { ChatMediaWindowSession } from '../../../shared/ipc/chatMediaWindow'
import {
  createChatMediaWindowLocalAssetImporter,
  projectChatMediaWindowReferenceAssets,
} from './ChatMediaWindowLocalAssetImport'

function fixture() {
  const session: ChatMediaWindowSession = {
    sessionId: 'caller-session', draftRevision: 0,
    workspaceItemId: 'captured-chat',
    source: { kind: 'video_task', taskId: 'captured-video' },
    primarySource: { kind: 'video_task', taskId: 'captured-video' },
    kind: 'video',
    mode: 'edit',
    mediaUrl: 'hoodmagic-media://artifact/captured-video',
    title: 'Original video',
    theme: 'dark',
    language: 'en',
    models: [],
    availability: 'available',
  }
  const owner = {
    isDestroyed: vi.fn(() => false),
    webContents: { id: 20, isDestroyed: vi.fn(() => false) },
  } as unknown as BrowserWindow
  const dependencies = {
    readSession: vi.fn(async () => structuredClone(session)),
    windowFor: vi.fn((child: number) => (child === 20 ? owner : undefined)),
    importAssets: vi.fn(async () => ({ cancelled: true, items: [] as AssetItem[] })),
  }
  return { session, owner, dependencies, importLocalAssets: createChatMediaWindowLocalAssetImporter(dependencies) }
}

function localAsset(assetType: AssetItem['assetType'], id = 'imported-reference'): AssetItem {
  return {
    id,
    name: `${assetType} reference`,
    assetType,
    status: 'Active',
    libraryKind: 'local',
    assetUrl: 'https://private-storage.invalid/signed?credential=secret',
    url: 'file:///C:/private/reference',
    localFilePath: 'C:/private/reference',
    contentHash: 'main-only-secret-hash',
    objectStorageKey: 'main-only-secret-key',
    rawStatus: 'raw-secret-provider-response',
    width: 160,
    height: 288,
    videoInputMediaFacts: {
      mimeType: 'video/mp4',
      sizeBytes: 1234,
      width: 160,
      height: 288,
      durationSeconds: 3,
    },
  }
}

describe('media-window owned local reference import', () => {
  it('keeps existing local, cloud and Volcano reference choices without exposing their transport addresses', () => {
    const legacyVolcano: AssetItem = { ...localAsset('Audio', 'legacy-volcano'), sourceType: 'remote' }
    delete legacyVolcano.libraryKind
    const items = projectChatMediaWindowReferenceAssets([
      localAsset('Image', 'local-reference'),
      { ...localAsset('Video', 'cloud-reference'), libraryKind: 'public_url', sourceType: 'remote' },
      { ...localAsset('Image', 'volcano-reference'), libraryKind: 'virtual_human', sourceType: 'remote' },
      legacyVolcano,
      { ...localAsset('Image', 'processing-reference'), status: 'Processing' },
    ])
    expect(items.map(({ id, assetType, libraryKind, assetUrl }) => ({ id, assetType, libraryKind, assetUrl }))).toEqual(
      [
        {
          id: 'local-reference',
          assetType: 'Image',
          libraryKind: 'local',
          assetUrl: 'hoodmagic-image://artifact/local-reference',
        },
        { id: 'cloud-reference', assetType: 'Video', libraryKind: 'public_url', assetUrl: 'asset://cloud-reference' },
        {
          id: 'volcano-reference',
          assetType: 'Image',
          libraryKind: 'virtual_human',
          assetUrl: 'asset://volcano-reference',
        },
        { id: 'legacy-volcano', assetType: 'Audio', libraryKind: 'virtual_human', assetUrl: 'asset://legacy-volcano' },
      ],
    )
    expect(items.map((item) => item.name)).toEqual([
      'Image reference',
      'Video reference',
      'Image reference',
      'Audio reference',
    ])
    expect(JSON.stringify(items)).not.toMatch(
      /secret|private|credential|localFilePath|contentHash|objectStorage|https:/u,
    )
  })

  it('rejects an unowned or stale caller before opening a picker', async () => {
    const f = fixture()
    f.dependencies.readSession.mockRejectedValueOnce(Error('Session does not belong to this caller'))
    await expect(f.importLocalAssets(99, 'caller-session', { assetType: 'Image' })).rejects.toThrow('caller')
    expect(f.dependencies.importAssets).not.toHaveBeenCalled()
    f.dependencies.windowFor.mockReturnValueOnce(undefined)
    await expect(f.importLocalAssets(20, 'caller-session', { assetType: 'Image' })).rejects.toThrow('closed')
    expect(f.dependencies.importAssets).not.toHaveBeenCalled()
  })

  it('keeps cancellation separate and binds the picker to the exact media window', async () => {
    const f = fixture()
    await expect(f.importLocalAssets(20, 'caller-session', { assetType: 'Video', allowMultiple: false })).resolves.toEqual({
      cancelled: true,
      items: [],
    })
    expect(f.dependencies.importAssets).toHaveBeenCalledExactlyOnceWith(
      { assetType: 'Video', allowMultiple: false },
      f.owner,
    )
    expect(f.dependencies.readSession.mock.calls).toEqual([[20, 'caller-session'], [20, 'caller-session']])
  })

  it.each(['Image', 'Video', 'Audio'] as const)(
    'projects only the selected %s local asset and safe measured metadata',
    async (assetType) => {
      const f = fixture()
      const asset = localAsset(assetType)
      f.dependencies.importAssets.mockResolvedValueOnce({ cancelled: false, items: [asset] })
      const result = await f.importLocalAssets(20, 'caller-session', { assetType })
      expect(result).toEqual({
        cancelled: false,
        items: [
          {
            id: asset.id,
            name: asset.name,
            assetType,
            status: 'Active',
            libraryKind: 'local',
            assetUrl: `${assetType === 'Image' ? 'hoodmagic-image' : 'hoodmagic-media'}://artifact/${asset.id}`,
            width: 160,
            height: 288,
            videoInputMediaFacts: {
              mimeType: 'video/mp4',
              sizeBytes: 1234,
              width: 160,
              height: 288,
              durationSeconds: 3,
            },
          },
        ],
      })
      expect(JSON.stringify(result)).not.toMatch(/secret|private|credential|localFilePath|contentHash|objectStorage/u)
      expect(f.dependencies.importAssets).toHaveBeenCalledExactlyOnceWith({ assetType, allowMultiple: false }, f.owner)
    },
  )

  it('permits a controlled preview refresh but never changes business source or project attribution', async () => {
    const f = fixture()
    f.dependencies.readSession.mockResolvedValueOnce(f.session).mockResolvedValueOnce({
      ...f.session,
      mediaUrl: 'hoodmagic-media://artifact/captured-video?preview=main-issued-refresh',
    })
    f.dependencies.importAssets.mockResolvedValueOnce({ cancelled: false, items: [localAsset('Image')] })
    expect((await f.importLocalAssets(20, 'caller-session', { assetType: 'Image' })).items[0]?.id).toBe('imported-reference')
  })

  it.each([
    { sessionId: 'other-session' },
    { workspaceItemId: 'other-chat' },
    { source: { kind: 'video_task', taskId: 'other-video' } },
    { primarySource: { kind: 'video_task', taskId: 'other-video' } },
  ] as const)('refuses a result after its captured editor identity changes: %j', async (patch) => {
    const f = fixture()
    f.dependencies.readSession.mockResolvedValueOnce(f.session).mockResolvedValueOnce({ ...f.session, ...patch })
    f.dependencies.importAssets.mockResolvedValueOnce({ cancelled: false, items: [localAsset('Image')] })
    await expect(f.importLocalAssets(20, 'caller-session', { assetType: 'Image' })).rejects.toThrow('source changed')
  })

  it('refuses a result if the owner closes while the native picker is pending', async () => {
    const f = fixture()
    f.dependencies.importAssets.mockImplementationOnce(async () => {
      vi.mocked(f.owner.isDestroyed).mockReturnValue(true)
      return { cancelled: false, items: [localAsset('Image')] }
    })
    await expect(f.importLocalAssets(20, 'caller-session', { assetType: 'Image' })).rejects.toThrow('source changed')
  })

  it('rejects mismatched types, remote results and excess single-select results', async () => {
    const f = fixture()
    for (const items of [
      [localAsset('Video')],
      [{ ...localAsset('Image'), libraryKind: 'public_url' as const }],
      [localAsset('Image'), localAsset('Image', 'second-reference')],
    ]) {
      f.dependencies.importAssets.mockResolvedValueOnce({ cancelled: false, items })
      await expect(f.importLocalAssets(20, 'caller-session', { assetType: 'Image', allowMultiple: false })).rejects.toThrow(
        'selected local media type',
      )
    }
  })

  it('does not open a second picker for rapid repeated import intents', async () => {
    const f = fixture()
    let release!: () => void
    f.dependencies.importAssets.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ cancelled: true, items: [] })
        }),
    )
    const first = f.importLocalAssets(20, 'caller-session', { assetType: 'Image' })
    await vi.waitFor(() => expect(f.dependencies.importAssets).toHaveBeenCalledTimes(1))
    await expect(f.importLocalAssets(20, 'caller-session', { assetType: 'Audio' })).rejects.toThrow('already pending')
    release()
    await first
    await f.importLocalAssets(20, 'caller-session', { assetType: 'Audio' })
    expect(f.dependencies.importAssets).toHaveBeenCalledTimes(2)
  })
})
