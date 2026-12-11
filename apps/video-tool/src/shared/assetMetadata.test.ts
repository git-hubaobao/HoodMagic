import type { AssetItem } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { assetFileFormat, assetMetadataLine, directorMetadataLine, formatAssetMetadata, libraryMetadataLine, originalFileExtension, textMetadataLine } from './assetMetadata'
import type { LibraryEntry, LibraryPlacement } from './workbench/libraryContracts'

const asset = (overrides: Partial<AssetItem> = {}): AssetItem => ({ id: 'asset', name: 'Renamed display title.pdf', assetType: 'Image', status: 'Active', assetUrl: 'asset://asset', libraryKind: 'local', ...overrides })
const entry = (overrides: Partial<LibraryEntry> = {}): LibraryEntry => ({ id: 'entry', source: { kind: 'managed_file', fileId: `${'a'.repeat(64)}.png` }, contentKind: 'image', title: 'Renamed title.mp3', revision: 1, createdAt: '', updatedAt: '', availability: 'available', ...overrides })
const placement = (scope: LibraryPlacement['scope'] = { kind: 'local' }): LibraryPlacement => ({ id: 'placement', entryId: 'entry', scope, folderId: null, revision: 1 })

describe('asset metadata uses actual origin and original format', () => {
  it.each([
    ['image/jpeg; charset=binary', 'jpg'], ['IMAGE/PNG', 'png'], ['text/markdown', 'md'], ['text/plain', 'txt'],
    ['video/quicktime', 'mov'], ['audio/mpeg', 'mp3'], ['application/pdf', 'pdf'],
    ['application/msword', 'doc'], ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'xlsx'],
  ])('normalizes known MIME %s without consulting a title', (mimeType, expected) => {
    expect(assetFileFormat({ mimeType, fileName: 'contradictory-title.zip' })).toBe(expected)
  })

  it('falls back only to actual original identities and explicitly preserves unknown format', () => {
    expect(originalFileExtension('C:\\originals\\voice.FLAC')).toBe('flac')
    expect(assetFileFormat({ mimeType: 'application/octet-stream', fileExtension: 'WebM' })).toBe('webm')
    expect(assetFileFormat({ fileExtension: '../png', fileName: 'objects/original.WAV' })).toBe('wav')
    expect(originalFileExtension('folder.with.dot/original')).toBeUndefined()
    expect(assetMetadataLine(asset(), 'zh')).toBe('图片·本地·未知格式')
    expect(assetMetadataLine(asset({ name: 'renamed.png', thumbnailUrl: 'hoodmagic-image://cover/fake.png' }), 'en')).toBe('Image·Local·Unknown format')
  })

  it('projects local, cloud, portrait and Director identities, regardless of display names', () => {
    expect(assetMetadataLine(asset({ mimeType: 'image/png' }), 'zh')).toBe('图片·本地·png')
    expect(assetMetadataLine(asset({ libraryKind: 'public_url', objectStorageKey: 'bucket/original.jpg' }), 'zh')).toBe('图片·云端·jpg')
    expect(assetMetadataLine(asset({ libraryKind: 'virtual_human', mimeType: 'image/webp' }), 'zh')).toBe('图片·人像资产库·webp')
    expect(assetMetadataLine(asset({ directorExportId: 'director', fileName: 'original.png' }), 'zh')).toBe('图片·导演台·png')
    expect(assetMetadataLine(asset({ directorExportId: 'director', objectStorageConnectionId: 'cloud', objectStorageKey: 'published.png' }), 'zh')).toBe('图片·云端·png')
    expect(assetMetadataLine(asset({ assetType: 'Video', videoInputMediaFacts: { mimeType: 'video/mp4', sizeBytes: 16 } }), 'en')).toBe('Video·Local·mp4')
    expect(assetMetadataLine(asset({ assetType: 'Audio', localFilePath: 'C:\\originals\\voice.wav' }), 'zh')).toBe('音频·本地·wav')
    const { libraryKind: _kind, ...legacyLocal } = asset({ sourceType: 'local_file', mimeType: 'image/png' })
    expect(assetMetadataLine(legacyLocal, 'en')).toBe('Image·Local·png')
  })

  it('uses the selected placement as cloud source and retains local Director identity', () => {
    const director = entry({ source: { kind: 'director_export', exportId: 'director' }, originalFileExtension: 'png' })
    expect(libraryMetadataLine({ entry: director, placement: placement() }, 'zh')).toBe('图片·导演台·png')
    expect(libraryMetadataLine({ entry: director, placement: placement({ kind: 'cloud', connectionId: 'cloud' }) }, 'zh')).toBe('图片·云端·png')
    expect(libraryMetadataLine({ entry: entry(), placement: placement() }, 'en')).toBe('Image·Local·png')
    expect(libraryMetadataLine({ entry: entry({ source: { kind: 'text_item', textItemId: 'text' }, contentKind: 'text', mimeType: 'text/markdown' }), placement: placement() }, 'zh')).toBe('文本·本地·md')
  })

  it('keeps text and Director selectors on the same format contract', () => {
    expect(textMetadataLine({ format: 'text/markdown' }, 'zh')).toBe('文本·本地·md')
    expect(textMetadataLine({ format: 'text/plain' }, 'en')).toBe('Text·Local·txt')
    expect(directorMetadataLine({ kind: 'video', contentId: `${'b'.repeat(64)}.mp4` }, 'zh')).toBe('视频·导演台·mp4')
    expect(directorMetadataLine({ kind: 'image' }, 'en')).toBe('Image·Director·Unknown format')
    expect(formatAssetMetadata({ kind: 'file', origin: 'cloud', mimeType: 'application/pdf' }, 'zh')).toBe('文件·云端·pdf')
  })
})
