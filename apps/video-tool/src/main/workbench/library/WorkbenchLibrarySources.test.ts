import type { GenerationArtifact } from '@hoodmagic/generation-core'
import { describe, expect, it, vi } from 'vitest'
import { isMissingLibraryContent, libraryArtifactMetadata, WorkbenchLibrarySources, type LibrarySourceDependencies } from './WorkbenchLibrarySources'
import { hasMpegAudioHeader } from './ManagedContentStore'
import type { LibraryEntry, LibraryPlacement } from '../../../shared/workbench/libraryContracts'

const artifact = (metadata: GenerationArtifact['metadata']): GenerationArtifact => ({ id: 'artifact-A', runId: 'run-A', workflowId: 'workflow-A', nodeId: 'node-A', mediaKind: 'video', role: 'video', outputIndex: 0, isPrimary: true, availability: 'available', locator: { kind: 'controlled_local', url: 'hoodmagic-media://artifact/artifact-A' }, contentIdentity: `sha256:${'a'.repeat(64)}`, metadata, createdAt: '2026-09-30T00:00:00.000Z', remoteAssetLinks: [] })

describe('library projection of the real stored artifact contract', () => {
  it('does not classify permissions, integrity failures, or transient I/O as a missing original', () => {
    for (const code of ['ENOENT', 'ENOTDIR', 'content_missing', 'local_content_missing']) expect(isMissingLibraryContent({ code })).toBe(true)
    for (const code of ['EACCES', 'EPERM', 'EIO', 'EBUSY', 'content_integrity_failed', 'unsafe_content']) expect(isMissingLibraryContent({ code })).toBe(false)
  })
  it('reads whitelisted JSON metadata rather than a nonexistent descriptor', () => {
    expect(libraryArtifactMetadata(artifact({ mimeType: 'video/quicktime', width: 1920, height: 1080, sizeBytes: 42, durationMs: 1000, apiKey: 'fixture-not-exported' }))).toMatchObject({ mimeType: 'video/quicktime', width: 1920, height: 1080, sizeBytes: 42, durationMs: 1000, availability: 'available' })
    expect(JSON.stringify(libraryArtifactMetadata(artifact({ apiKey: 'fixture-not-exported' })))).not.toContain('fixture-not-exported')
  })
  it('does not publish invalid dimensions or missing files as available', () => {
    const entry = artifact({ width: -1, height: 1.5, sizeBytes: -10, durationMs: -1, mimeType: 'text/html\r\nX-Injected: yes' })
    const metadata = libraryArtifactMetadata({ ...entry, availability: 'missing' })
    expect(metadata).toMatchObject({ availability: 'missing' })
    for (const key of ['width', 'height', 'sizeBytes', 'durationMs', 'mimeType']) expect(metadata).not.toHaveProperty(key)
  })
  it('requires a complete, non-reserved MPEG frame header rather than a two-byte sync prefix', () => {
    expect(hasMpegAudioHeader(new Uint8Array([0xff, 0xfb, 0x90, 0x64]))).toBe(true)
    for (const input of [[0xff, 0xfe, 0xff], [0xff, 0xfe, 0xff, 0x00], [0xff, 0xeb, 0x90, 0x64], [0xff, 0xf9, 0x90, 0x64], [0xff, 0xfb, 0xfc, 0x64], [0xff, 0xfb, 0x9c, 0x64]]) expect(hasMpegAudioHeader(new Uint8Array(input))).toBe(false)
  })
})

describe('original file format projection', () => {
  const entry: LibraryEntry = { id: 'audio-entry', source: { kind: 'legacy_asset', assetId: 'asset-A' }, title: 'Renamed title.png', contentKind: 'audio', revision: 1, createdAt: '', updatedAt: '', availability: 'unknown' }
  const dependencies = (readData: () => Promise<unknown> = vi.fn(async () => ({ assetCache: { items: [] } }))): LibrarySourceDependencies => ({ dataDirectory: 'unused', managed: {}, store: {}, readData } as unknown as LibrarySourceDependencies)

  it('projects the verified local file extension without exposing a path or trusting a display name', async () => {
    const sources = new WorkbenchLibrarySources(dependencies())
    vi.spyOn(sources, 'resolveLocal').mockResolvedValue({ entry, filePath: 'C:\\private-originals\\recording.flac', originalName: 'Renamed title.png', mimeType: 'audio/flac', sizeBytes: 16 })
    const projected = await sources.inspectLocal(entry)
    expect(projected).toMatchObject({ title: 'Renamed title.png', originalFileExtension: 'flac', availability: 'available' })
    expect(JSON.stringify(projected)).not.toContain('private-originals')
    await sources.dispose()
  })

  it('reads registered cloud original facts once per page without resolving or downloading originals', async () => {
    const readData = vi.fn(async () => ({ assetCache: { items: [{ id: 'asset-A', name: 'Misleading title.png', objectStorageKey: 'originals/recording.MP3' }, { id: 'asset-B', name: 'Misleading title.mp4', fileName: 'actual.FLAC' }] } }))
    const sources = new WorkbenchLibrarySources(dependencies(readData))
    const local = vi.spyOn(sources, 'resolveLocal')
    const placement: LibraryPlacement = { id: 'placement', entryId: entry.id, revision: 1, folderId: null, scope: { kind: 'cloud', connectionId: 'connection' } }
    const rows = await sources.projectPage([{ entry, placement }, { entry: { ...entry, id: 'entry-B', source: { kind: 'legacy_asset', assetId: 'asset-B' } }, placement: { ...placement, id: 'placement-B' } }])
    expect(rows.map(row => row.entry.originalFileExtension)).toEqual(['mp3', 'flac'])
    expect(rows.every(row => row.entry.availability === 'remote')).toBe(true)
    expect(readData).toHaveBeenCalledTimes(1)
    expect(local).not.toHaveBeenCalled()
    await sources.dispose()
  })

  it('does not read global asset data for a local page without legacy asset sources', async () => {
    const deps = dependencies(), sources = new WorkbenchLibrarySources(deps)
    const localEntry: LibraryEntry = { ...entry, source: { kind: 'text_item', textItemId: 'text-A' }, contentKind: 'text' }
    const local = vi.spyOn(sources, 'resolveLocal').mockResolvedValue({ entry: localEntry, text: 'body', mimeType: 'text/plain', originalName: 'title.png' })
    const projected = await sources.projectPage([{ entry: localEntry, placement: { id: 'local', entryId: localEntry.id, revision: 1, folderId: null, scope: { kind: 'local' as const } } }])
    expect(deps.readData).not.toHaveBeenCalled()
    expect(local).toHaveBeenCalledTimes(1)
    expect(local).toHaveBeenCalledWith(localEntry)
    expect(projected[0]?.entry.originalFileExtension).toBeUndefined()
    await sources.dispose()
  })

  it('reads recorded origins once for local legacy assets and derives formats from verified local files', async () => {
    const readData = vi.fn(async () => ({ assetCache: { items: [
      { id: 'asset-A', libraryOrigin: 'cloud', fileName: 'misleading.png' },
      { id: 'asset-B', libraryOrigin: 'local', fileName: 'misleading.mp4' },
    ] } }))
    const sources = new WorkbenchLibrarySources(dependencies(readData))
    const local = vi.spyOn(sources, 'resolveLocal').mockImplementation(async localEntry => ({ entry: localEntry, filePath: localEntry.id === entry.id ? 'C:\\private-originals\\recording.flac' : 'C:\\private-originals\\recording.wav', mimeType: localEntry.id === entry.id ? 'audio/flac' : 'audio/wav', sizeBytes: 16, originalName: 'misleading.png' }))
    const placement: LibraryPlacement = { id: 'local-A', entryId: entry.id, revision: 1, folderId: null, scope: { kind: 'local' } }
    const projected = await sources.projectPage([{ entry, placement }, { entry: { ...entry, id: 'entry-B', source: { kind: 'legacy_asset', assetId: 'asset-B' } }, placement: { ...placement, id: 'local-B', entryId: 'entry-B' } }])
    expect(readData).toHaveBeenCalledTimes(1)
    expect(local).toHaveBeenCalledTimes(2)
    expect(projected.map(row => row.entry.recordedOrigin)).toEqual(['cloud', 'local'])
    expect(projected.map(row => row.entry.originalFileExtension)).toEqual(['flac', 'wav'])
    expect(projected.every(row => row.entry.availability === 'available')).toBe(true)
    expect(JSON.stringify(projected)).not.toContain('private-originals')
    await sources.dispose()
  })
})

it('defers startup and watcher scans until the project binds transferred asset views', async () => {
  const view = { id: 'board-view', name: 'Imported', localFilePath: 'not-read', librarySelection: undefined as unknown }
  const readData = vi.fn(async () => ({ assetCache: { items: [view], groups: [] }, tasks: [], imageArtifacts: [] }))
  const workbench = vi.fn()
  const sources = new WorkbenchLibrarySources({ dataDirectory: 'unused', managed: {}, store: { workbench }, readData,
    listCloudConnections: async () => [], listControlledArtifacts: async () => [],
  } as unknown as LibrarySourceDependencies)
  sources.beginProjectRestore()
  await Promise.all([sources.sync(true), sources.sync(), sources.sync(true)])
  expect(readData).not.toHaveBeenCalled()
  view.librarySelection = { entryId: 'transferred', placementId: 'local', origin: 'local' }
  await sources.finishProjectRestore()
  expect(readData).toHaveBeenCalledOnce()
  expect(workbench).not.toHaveBeenCalled()
  expect(() => sources.beginProjectRestore()).toThrow(/already started/)
  await sources.dispose()
})
