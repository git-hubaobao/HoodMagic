import { describe, expect, it } from 'vitest'

import {
  assertFileSize,
  extensionFromMimeType,
  getAssetTypeFromMimeType,
  getAssetTypeFromPath,
  getFileFilters,
  getMimeTypeFromPath,
  isPublicHttpUrl,
} from './LocalAssetFilePolicy'

describe('LocalAssetFilePolicy', () => {
  it.each([
    ['photo.JPEG', 'Image', 'image/jpeg'],
    ['clip.webm', 'Video', 'video/webm'],
    ['voice.m4a', 'Audio', 'audio/mp4'],
  ] as const)('classifies %s without depending on Main composition', (fileName, assetType, mimeType) => {
    expect(getAssetTypeFromPath(fileName)).toBe(assetType)
    expect(getMimeTypeFromPath(fileName)).toBe(mimeType)
    expect(getAssetTypeFromMimeType(mimeType)).toBe(assetType)
  })

  it('keeps unknown media explicit', () => {
    expect(getAssetTypeFromPath('archive.zip')).toBeUndefined()
    expect(getMimeTypeFromPath('archive.zip')).toBe('application/octet-stream')
    expect(getAssetTypeFromMimeType('application/octet-stream')).toBeUndefined()
    expect(extensionFromMimeType('application/octet-stream')).toBe('.bin')
  })

  it('returns scoped and combined native file filters', () => {
    expect(getFileFilters('Image')).toEqual([
      {
        name: '图片素材',
        extensions: ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'tiff', 'tif', 'gif', 'heic', 'heif'],
      },
    ])
    expect(getFileFilters()[0]?.name).toBe('参考素材')
    expect(getFileFilters()).toHaveLength(4)
  })

  it('enforces per-media byte ceilings', () => {
    expect(() => assertFileSize('Image', 30 * 1024 * 1024)).not.toThrow()
    expect(() => assertFileSize('Image', 30 * 1024 * 1024 + 1)).toThrow(/30MB/u)
    expect(() => assertFileSize('Video', 500 * 1024 * 1024 + 1)).toThrow(/500MB/u)
    expect(() => assertFileSize('Audio', 100 * 1024 * 1024 + 1)).toThrow(/100MB/u)
  })

  it.each([
    'file:///tmp/asset.png',
    'https://localhost/asset.png',
    'https://127.0.0.1/asset.png',
    'https://10.0.0.1/asset.png',
    'https://172.16.0.1/asset.png',
    'https://192.168.1.1/asset.png',
  ])('rejects non-public URL %s', (url) => {
    expect(isPublicHttpUrl(url)).toBe(false)
  })

  it('accepts public HTTP(S) object URLs', () => {
    expect(isPublicHttpUrl('https://cdn.example.test/object.png')).toBe(true)
    expect(isPublicHttpUrl('http://203.0.113.10/object.png')).toBe(true)
  })
})
