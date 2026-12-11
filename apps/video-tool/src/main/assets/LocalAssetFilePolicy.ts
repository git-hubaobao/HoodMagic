import { extname } from 'node:path'

import type { LocalFileUploadRequest } from '@hoodmagic/video-core'
import type { FileFilter } from 'electron'

const imageExtensions = new Set(['.jpg', '.jpeg', '.png', '.webp', '.bmp', '.tiff', '.tif', '.gif', '.heic', '.heif'])
const videoExtensions = new Set(['.mp4', '.mov', '.webm', '.mkv'])
const audioExtensions = new Set(['.wav', '.mp3', '.m4a', '.aac', '.ogg'])
const mimeByExtension: Readonly<Record<string, string>> = Object.freeze({
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.tiff': 'image/tiff',
  '.tif': 'image/tiff',
  '.gif': 'image/gif',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
})

export type LocalAssetType = LocalFileUploadRequest['assetType']

export const getAssetTypeFromPath = (filePath: string): LocalAssetType | undefined => {
  const extension = extname(filePath).toLowerCase()
  if (imageExtensions.has(extension)) return 'Image'
  if (videoExtensions.has(extension)) return 'Video'
  if (audioExtensions.has(extension)) return 'Audio'
  return undefined
}

export const getMimeTypeFromPath = (filePath: string): string =>
  mimeByExtension[extname(filePath).toLowerCase()] ?? 'application/octet-stream'

export const getAssetTypeFromMimeType = (mimeType: string): LocalAssetType | undefined => {
  if (mimeType.startsWith('image/')) return 'Image'
  if (mimeType.startsWith('video/')) return 'Video'
  if (mimeType.startsWith('audio/')) return 'Audio'
  return undefined
}

export const extensionFromMimeType = (mimeType: string): string => {
  const extension = Object.entries(mimeByExtension).find((entry) => entry[1] === mimeType)?.[0]
  if (extension) return extension
  if (mimeType === 'image/png') return '.png'
  if (mimeType === 'image/jpeg') return '.jpg'
  return '.bin'
}

export const getFileFilters = (assetType?: LocalAssetType): FileFilter[] => {
  const imageFilter = {
    name: '图片素材',
    extensions: ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'tiff', 'tif', 'gif', 'heic', 'heif'],
  }
  const videoFilter = { name: '视频素材', extensions: ['mp4', 'mov'] }
  const audioFilter = { name: '音频素材', extensions: ['wav', 'mp3'] }
  if (assetType === 'Image') return [imageFilter]
  if (assetType === 'Video') return [videoFilter]
  if (assetType === 'Audio') return [audioFilter]
  return [
    { name: '参考素材', extensions: [...imageFilter.extensions, ...videoFilter.extensions, ...audioFilter.extensions] },
    imageFilter,
    videoFilter,
    audioFilter,
  ]
}

export const assertFileSize = (assetType: LocalAssetType, size: number): void => {
  const limits: Record<LocalAssetType, number> = {
    Image: 30 * 1024 * 1024,
    Video: 500 * 1024 * 1024,
    Audio: 100 * 1024 * 1024,
  }
  const limit = limits[assetType]
  if (size > limit) {
    throw new Error(`素材文件过大。${assetType} 当前限制为 ${Math.round(limit / 1024 / 1024)}MB。`)
  }
}

export const isPublicHttpUrl = (value: string): boolean => {
  try {
    const url = new URL(value.trim())
    const host = url.hostname.toLowerCase()
    const privateIp =
      /^10\./u.test(host) ||
      /^127\./u.test(host) ||
      /^192\.168\./u.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./u.test(host)
    return (url.protocol === 'http:' || url.protocol === 'https:') && host !== 'localhost' && !privateIp
  } catch {
    return false
  }
}
