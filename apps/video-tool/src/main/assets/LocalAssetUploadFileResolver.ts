import { randomUUID } from 'node:crypto'
import { lstat, mkdir, open, unlink } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'

import type { LocalFileUploadRequest } from '@hoodmagic/video-core'
import type { Dialog } from 'electron'

import {
  assertFileSize,
  extensionFromMimeType,
  getAssetTypeFromMimeType,
  getAssetTypeFromPath,
  getFileFilters,
  getMimeTypeFromPath,
} from './LocalAssetFilePolicy'

const createTemporaryUploadFile = async (
  bytes: ArrayBuffer,
  fileName: string,
  mimeType: string,
  temporaryDirectory: string,
): Promise<{ filePath: string; fileName: string; mimeType: string; size: number }> => {
  const suppliedExtension = extname(basename(fileName)).toLowerCase()
  const extension = /^\.[a-z0-9]{1,12}$/u.test(suppliedExtension) ? suppliedExtension : extensionFromMimeType(mimeType)
  const baseName =
    basename(fileName, extname(fileName))
      .replace(/[^\w.-]+/g, '-')
      .replace(/^-|-$/g, '') || 'clipboard-asset'
  const safeFileName = `${baseName.slice(0, 80)}${extension}`
  await mkdir(temporaryDirectory, { recursive: true })
  const filePath = join(temporaryDirectory, `hoodmagic-upload-${randomUUID()}-${safeFileName}`)
  const buffer = Buffer.from(bytes)
  // Ownership begins at exclusive creation, not after a successful write. A partial
  // write or failed flush therefore removes only this call's own temporary file.
  const handle = await open(filePath, 'wx', 0o600)
  try {
    try { await handle.writeFile(buffer); await handle.sync() } finally { await handle.close() }
  } catch (error) {
    try { await unlink(filePath) } catch (cleanupError) { if ((cleanupError as NodeJS.ErrnoException).code !== 'ENOENT') throw new AggregateError([error, cleanupError], 'The upload preparation failed and its owned temporary file could not be removed.') }
    throw error
  }

  return {
    filePath,
    fileName: safeFileName,
    mimeType,
    size: buffer.byteLength,
  }
}

export const resolveLocalUploadFile = async (
  request: LocalFileUploadRequest,
  dialog: Pick<Dialog, 'showOpenDialog'>,
  temporaryDirectory: string,
): Promise<{
  cancelled: boolean
  filePath?: string
  fileName?: string
  mimeType?: string
  size?: number
  assetType?: LocalFileUploadRequest['assetType']
  temporaryFilePath?: string
}> => {
  if (request.bytes) {
    const mimeType = request.mimeType?.trim() || 'image/png'
    const fileName = request.fileName?.trim() || `clipboard-${Date.now()}${extensionFromMimeType(mimeType)}`
    if (!(request.bytes instanceof ArrayBuffer) || !/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/iu.test(mimeType)) throw new Error('剪贴板或拖拽文件的数据格式无效。')
    const detectedType = getAssetTypeFromMimeType(mimeType) ?? getAssetTypeFromPath(fileName)
    const assetType = request.assetType ?? detectedType

    if (!assetType || (detectedType && detectedType !== assetType)) {
      throw new Error('剪贴板或拖拽文件类型与素材类型不匹配。')
    }

    assertFileSize(assetType, request.bytes.byteLength)
    const temporaryFile = await createTemporaryUploadFile(request.bytes, fileName, mimeType, temporaryDirectory)
    return {
      cancelled: false,
      ...temporaryFile,
      assetType,
      temporaryFilePath: temporaryFile.filePath,
    }
  }

  if (request.filePath?.trim()) {
    const filePath = request.filePath.trim()
    const detectedType = getAssetTypeFromPath(filePath)
    const assetType = request.assetType ?? detectedType
    if (!assetType || (detectedType && detectedType !== assetType)) {
      throw new Error('选择的文件类型与素材类型不匹配。')
    }

    const fileInfo = await lstat(filePath)
    if (!fileInfo.isFile() || fileInfo.isSymbolicLink()) throw new Error('请选择普通素材文件，不支持目录或符号链接。')
    assertFileSize(assetType, fileInfo.size)
    return {
      cancelled: false,
      filePath,
      fileName: request.fileName?.trim() || basename(filePath),
      mimeType: request.mimeType?.trim() || getMimeTypeFromPath(filePath),
      size: fileInfo.size,
      assetType,
    }
  }

  const result = await dialog.showOpenDialog({
    title: '选择要上传到对象存储的素材',
    properties: ['openFile'],
    filters: getFileFilters(request.assetType),
  })

  if (result.canceled || result.filePaths.length === 0 || !result.filePaths[0]) {
    return { cancelled: true }
  }

  const filePath = result.filePaths[0]
  const detectedType = getAssetTypeFromPath(filePath)
  const assetType = request.assetType ?? detectedType
  if (!assetType || (detectedType && detectedType !== assetType)) {
    throw new Error('选择的文件类型与素材类型不匹配。')
  }

  const fileInfo = await lstat(filePath)
  if (!fileInfo.isFile() || fileInfo.isSymbolicLink()) throw new Error('请选择普通素材文件，不支持目录或符号链接。')
  assertFileSize(assetType, fileInfo.size)
  return {
    cancelled: false,
    filePath,
    fileName: basename(filePath),
    mimeType: getMimeTypeFromPath(filePath),
    size: fileInfo.size,
    assetType,
  }
}
