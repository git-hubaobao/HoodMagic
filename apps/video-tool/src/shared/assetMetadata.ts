import { getAssetLibraryKind, type AssetItem } from '@hoodmagic/video-core'
import type { TextLibraryItem } from '@hoodmagic/storage'
import type { DirectorExport } from './workbench/director'
import type { LibraryEntry, LibraryPlacement } from './workbench/libraryContracts'

type Language = 'zh' | 'en'
type MediaKind = 'text' | 'image' | 'video' | 'audio' | 'file'
type AssetOrigin = 'local' | 'cloud' | 'portrait' | 'director'
type FileFacts = Readonly<{ mimeType?: string | undefined; fileName?: string | undefined; fileExtension?: string | undefined }>
const kinds = { zh: { text: '文本', image: '图片', video: '视频', audio: '音频', file: '文件' }, en: { text: 'Text', image: 'Image', video: 'Video', audio: 'Audio', file: 'File' } } as const
const origins = { zh: { local: '本地', cloud: '云端', portrait: '人像资产库', director: '导演台' }, en: { local: 'Local', cloud: 'Cloud', portrait: 'Portrait library', director: 'Director' } } as const
const mimeExtensions: Readonly<Record<string, string>> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif', 'image/heic': 'heic', 'image/bmp': 'bmp', 'image/tiff': 'tiff', 'image/svg+xml': 'svg',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'video/x-matroska': 'mkv', 'video/x-msvideo': 'avi',
  'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/flac': 'flac', 'audio/x-flac': 'flac', 'audio/ogg': 'ogg', 'audio/opus': 'opus', 'audio/aac': 'aac', 'audio/mp4': 'm4a', 'audio/webm': 'webm',
  'text/plain': 'txt', 'text/markdown': 'md', 'text/x-markdown': 'md', 'text/csv': 'csv', 'text/tab-separated-values': 'tsv', 'text/html': 'html',
  'application/pdf': 'pdf', 'application/json': 'json', 'application/msword': 'doc', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx', 'application/zip': 'zip',
}

/** Only original file identities belong here. Display titles and thumbnail URLs are deliberately absent. */
export function originalFileExtension(fileName: string | undefined): string | undefined {
  const extension = fileName?.split(/[\\/]/u).at(-1)?.match(/\.([a-z0-9]{1,12})$/iu)?.[1]
  return extension?.toLowerCase()
}

export function assetFileFormat({ mimeType, fileName, fileExtension }: FileFacts): string | undefined {
  const mime = mimeType?.split(';', 1)[0]?.trim().toLowerCase()
  const known = mime ? mimeExtensions[mime] : undefined
  if (known) return known
  return fileExtension && /^[a-z0-9]{1,12}$/iu.test(fileExtension) ? fileExtension.toLowerCase() : originalFileExtension(fileName)
}

export function formatAssetMetadata(facts: FileFacts & Readonly<{ kind: MediaKind; origin: AssetOrigin }>, language: Language): string {
  return [kinds[language][facts.kind], origins[language][facts.origin], assetFileFormat(facts) ?? (language === 'zh' ? '未知格式' : 'Unknown format')].join('·')
}

export function assetMetadataLine(asset: AssetItem, language: Language): string {
  const libraryKind = getAssetLibraryKind(asset)
  const origin: AssetOrigin = (asset.libraryOrigin ?? asset.librarySelection?.origin) === 'cloud' || libraryKind === 'public_url' || Boolean(asset.objectStorageConnectionId && asset.objectStorageKey)
    ? 'cloud' : asset.directorExportId ? 'director' : libraryKind === 'virtual_human' ? 'portrait' : 'local'
  return formatAssetMetadata({ kind: asset.assetType === 'Image' ? 'image' : asset.assetType === 'Video' ? 'video' : 'audio', origin,
    mimeType: asset.mimeType ?? asset.videoInputMediaFacts?.mimeType, fileName: asset.fileName ?? asset.localFilePath ?? asset.objectStorageKey }, language)
}

export function libraryMetadataLine({ entry, placement }: Readonly<{ entry: LibraryEntry; placement: LibraryPlacement }>, language: Language): string {
  return formatAssetMetadata({ kind: entry.contentKind, origin: placement.scope.kind === 'cloud' || entry.recordedOrigin === 'cloud' ? 'cloud' : entry.source?.kind === 'director_export' ? 'director' : 'local',
    mimeType: entry.mimeType, fileExtension: entry.originalFileExtension, fileName: entry.source?.kind === 'managed_file' ? entry.source.fileId : undefined }, language)
}

export const textMetadataLine = (text: Pick<TextLibraryItem, 'format'>, language: Language): string =>
  formatAssetMetadata({ kind: 'text', origin: 'local', mimeType: text.format }, language)

export const directorMetadataLine = (job: Pick<DirectorExport, 'kind' | 'contentId'>, language: Language): string =>
  formatAssetMetadata({ kind: job.kind, origin: 'director', fileName: job.contentId }, language)
