import { lstat, realpath } from 'node:fs/promises'
import { lstatSync } from 'node:fs'
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { getAssetLibraryKind } from '@hoodmagic/video-core'
import type { BrowserWindow, OpenDialogOptions } from 'electron'
import { parseManagedContentLocator } from '../../shared/workbench/managedContentLocator'
import { assetPreviewProjection } from '../../shared/assetPreviewProjection'
import { redactSensitiveValue } from '../observability/ObservabilityRedaction'
import { removeOwnedLocalAssetFiles } from './LocalAssetFileCleanup'
import { materializePromotedGenerationAsset } from './LocalAssetPromotionMaterializer'
import {
  sha256LocalFile,
  type VerifiedPublicUploadImageFacts,
  verifyPublicUploadImage,
} from './LocalAssetUploadByteVerification'
import {
  type AssetItem,
  assertFileSize,
  extensionFromMimeType,
  findEquivalentLocalAsset,
  getAssetTypeFromMimeType,
  getAssetTypeFromPath,
  getFileFilters,
  getMimeTypeFromPath,
  type ImportLocalAssetsRequest,
  isPublicHttpUrl,
  type LocalAssetImportResult,
  type LocalFileUploadRequest,
  type LocalFileUploadResult,
  resolveLocalUploadFile,
  toControlledImageArtifactUrl,
  toControlledMediaArtifactUrl,
  validateImageBinary,
} from './LocalAssetUploadDomain'
import {
  basename,
  createHash,
  type Dialog,
  join,
  mkdir,
  type ObjectStorageService,
  randomUUID,
  readFile,
  stat,
  unlink,
  type VideoToolData,
  type VideoToolDataStore,
  writeFile,
} from './LocalAssetUploadInfrastructure'
import { inspectVideoInputFile, type VideoInputMediaFacts } from './VideoInputMediaFacts'

export type LocalAssetUploadService = ReturnType<typeof createLocalAssetUploadService>
export const createLocalAssetUploadService = (dependencies: {
  dataStore: VideoToolDataStore
  readData(): Promise<VideoToolData>
  localAssetResultsDir: string
  dialog: Pick<Dialog, 'showOpenDialog'>
  objectStorageService: ObjectStorageService
}) => {
  const localImageExtension = (mimeType: 'image/png' | 'image/jpeg' | 'image/webp'): '.png' | '.jpg' | '.webp' =>
    mimeType === 'image/png' ? '.png' : mimeType === 'image/jpeg' ? '.jpg' : '.webp'
  const upsertManagedAsset = async (asset: AssetItem): Promise<AssetItem> => {
    let persistedAsset = asset
    await dependencies.dataStore.transact((current) => {
      const equivalent = findEquivalentLocalAsset(current.assetCache.items, asset, dependencies.localAssetResultsDir)
      if (equivalent) {
        persistedAsset = equivalent
        return current
      }
      return {
        ...current,
        assetCache: {
          ...current.assetCache,
          items: [...current.assetCache.items.filter((candidate) => candidate.id !== asset.id), asset],
          updatedAt: new Date().toISOString(),
        },
      }
    })
    return persistedAsset
  }

  const removeLocalAssetFiles = (filePaths: readonly string[]): Promise<void> =>
    removeOwnedLocalAssetFiles(dependencies.localAssetResultsDir, filePaths)

  const verifyImportedOwnerOriginal = async (
    asset: AssetItem,
    owner: NonNullable<AssetItem['localAssetOwner']>,
  ): Promise<string> => {
    if (
      owner.kind !== 'canvas_input' ||
      ![owner.workspaceItemId, owner.operationId, owner.dependencyKey].every(
        (value) => typeof value === 'string' && value.trim().length > 0 && value.length <= 500,
      ) ||
      asset.libraryKind !== 'local' ||
      asset.sourceType !== 'local_file' ||
      asset.status !== 'Active' ||
      !asset.localFilePath ||
      !isAbsolute(asset.localFilePath) ||
      !asset.contentHash ||
      !/^[a-f0-9]{64}$/u.test(asset.contentHash) ||
      !Number.isSafeInteger(asset.sizeBytes) ||
      (asset.sizeBytes ?? 0) <= 0
    )
      throw new Error('invalid_imported_asset_owner')
    const file = resolve(asset.localFilePath)
    const ownerRoot = join(
      resolve(dependencies.localAssetResultsDir),
      'chat-result-inputs',
      createHash('sha256').update(owner.workspaceItemId).digest('hex').slice(0, 32),
    )
    const locator = parseManagedContentLocator(asset.assetUrl)
    if (
      dirname(file) !== ownerRoot ||
      basename(file) !== `${asset.id}${extname(file)}` ||
      locator?.id !== `${asset.contentHash}${extname(file)}`
    )
      throw new Error('invalid_imported_asset_owner')
    const info = await lstat(file)
    if (
      !info.isFile() ||
      info.isSymbolicLink() ||
      info.size !== asset.sizeBytes ||
      (await realpath(ownerRoot)) !==
        join(await realpath(dependencies.localAssetResultsDir), 'chat-result-inputs', basename(ownerRoot)) ||
      (await realpath(file)) !== join(await realpath(ownerRoot), basename(file)) ||
      (await sha256LocalFile(file, asset.sizeBytes!)) !== asset.contentHash
    )
      throw new Error('invalid_imported_asset_original')
    return file
  }

  /** Main-only admission for an independently retained native Canvas input. */
  const registerImportedOwner = async (
    asset: AssetItem,
    owner: NonNullable<AssetItem['localAssetOwner']>,
  ): Promise<AssetItem> => {
    await verifyImportedOwnerOriginal(asset, owner)
    const owned: AssetItem = { ...asset, localAssetOwner: { ...owner } }
    await dependencies.dataStore.transact((current) => {
      const previous = current.assetCache.items.find((item) => item.id === asset.id)
      if (previous) {
        if (
          previous.contentHash !== asset.contentHash ||
          previous.localFilePath !== asset.localFilePath ||
          previous.assetType !== asset.assetType ||
          previous.assetUrl !== asset.assetUrl ||
          previous.sizeBytes !== asset.sizeBytes ||
          previous.mimeType !== asset.mimeType ||
          (previous.localAssetOwner && !isDeepStrictEqual(previous.localAssetOwner, owner))
        )
          throw new Error('imported_asset_identity_conflict')
        if (previous.localAssetOwner) return current
      }
      return {
        ...current,
        assetCache: {
          ...current.assetCache,
          items: [...current.assetCache.items.filter((item) => item.id !== owned.id), owned],
          updatedAt: new Date().toISOString(),
        },
      }
    })
    return owned
  }

  /** Upgrade an existing Main-owned original, retaining any imported owner's stricter contract. */
  const ensureImportedOwnerMediaFacts = async (
    assetId: string,
    options: { persist?: boolean } = {},
  ): Promise<AssetItem | undefined> => {
    const asset = (await dependencies.readData()).assetCache.items.find((item) => item.id === assetId)
    if (!asset || (!asset.localAssetOwner && getAssetLibraryKind(asset) !== 'local')) return asset
    const kind = asset.assetType
    if (kind !== 'Image' && kind !== 'Video' && kind !== 'Audio') throw new Error('invalid_imported_asset_owner')
    const facts = asset.videoInputMediaFacts
    const positive = (value: number | undefined) => value !== undefined && Number.isFinite(value) && value > 0
    if (
      facts?.mimeType === asset.mimeType &&
      facts?.sizeBytes === asset.sizeBytes &&
      (kind === 'Audio' || (positive(facts?.width) && positive(facts?.height))) &&
      (kind === 'Image' || positive(facts?.durationSeconds)) &&
      (kind !== 'Video' || (positive(facts?.framesPerSecond) && Boolean(facts?.codec)))
    )
      return asset

    const verifyOriginal = async (): Promise<string> => {
      if (asset.localAssetOwner) return verifyImportedOwnerOriginal(asset, asset.localAssetOwner)
      if (!asset.localFilePath || !asset.contentHash || !/^[a-f0-9]{64}$/u.test(asset.contentHash) || asset.status !== 'Active')
        throw new Error('invalid_local_asset_original')
      const file = await realpath(asset.localFilePath), root = await realpath(dependencies.localAssetResultsDir)
      const path = relative(root, file), info = await lstat(asset.localFilePath)
      if (!path || path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path) || file !== resolve(asset.localFilePath) ||
        !info.isFile() || info.isSymbolicLink() || info.size !== asset.sizeBytes ||
        await sha256LocalFile(file, info.size) !== asset.contentHash) throw new Error('invalid_local_asset_original')
      return file
    }
    const file = await verifyOriginal()
    const measured = await inspectVideoInputFile(file, kind)
    if (measured.mimeType !== asset.mimeType || measured.sizeBytes !== asset.sizeBytes)
      throw new Error('invalid_imported_asset_original')
    await verifyOriginal()
    const upgraded: AssetItem = {
      ...asset,
      videoInputMediaFacts: measured,
      ...(measured.width !== undefined ? { width: measured.width } : {}),
      ...(measured.height !== undefined ? { height: measured.height } : {}),
    }
    // Graph validation already holds its document lock. Inspect the exact same
    // original without taking a publication lease or publishing global data.
    if (options.persist === false) {
      const previous = (await dependencies.readData()).assetCache.items.find((item) => item.id === assetId)
      if (!previous) return undefined
      if (isDeepStrictEqual(previous, upgraded)) return previous
      if (!isDeepStrictEqual(previous, asset)) throw new Error('imported_asset_identity_conflict')
      return upgraded
    }
    let persisted: AssetItem | undefined
    await dependencies.dataStore.transact((current) => {
      const previous = current.assetCache.items.find((item) => item.id === assetId)
      // Deletion or concurrent identity changes must not resurrect a stale input.
      if (!previous) return current
      if (isDeepStrictEqual(previous, upgraded)) {
        persisted = previous
        return current
      }
      if (!isDeepStrictEqual(previous, asset)) throw new Error('imported_asset_identity_conflict')
      persisted = upgraded
      return {
        ...current,
        assetCache: {
          ...current.assetCache,
          items: current.assetCache.items.map((item) => (item.id === assetId ? upgraded : item)),
          updatedAt: new Date().toISOString(),
        },
      }
    })
    return persisted
  }

  const toRendererAsset = (asset: AssetItem): AssetItem => {
    const {
      localAssetOwner: _localAssetOwner,
      localFilePath: _localFilePath,
      contentHash: _contentHash,
      objectStorageVendor: _objectStorageVendor,
      objectStorageBucket: _objectStorageBucket,
      objectStorageKey: _objectStorageKey,
      objectStorageConnectionId: _objectStorageConnectionId,
      ...safeAsset
    } = asset
    const preview = assetPreviewProjection(asset)
    let originalAvailability = asset.originalAvailability ?? 'unknown'
    if (asset.localFilePath) {
      try {
        const info = lstatSync(asset.localFilePath)
        if (!info.isFile() || info.isSymbolicLink()) originalAvailability = 'unknown'
        else if (asset.previewState !== 'unreadable') originalAvailability = 'available'
      } catch (error) {
        if (!['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) originalAvailability = 'unknown'
        else if (asset.originalAvailability !== 'available') originalAvailability = 'missing'
      }
    }
    delete safeAsset.url
    delete safeAsset.thumbnailUrl
    return { ...safeAsset, originalAvailability,
      ...(originalAvailability !== 'missing' && preview.previewUrl ? { url: preview.previewUrl } : {}),
      ...(originalAvailability !== 'missing' && preview.thumbnailUrl ? { thumbnailUrl: preview.thumbnailUrl } : {}),
    }
  }

  const materializeGenerationAsset = (asset: AssetItem): Promise<AssetItem> =>
    materializePromotedGenerationAsset({
      asset,
      localAssetResultsDir: dependencies.localAssetResultsDir,
      upsertManagedAsset,
      removeManagedFile: async (filePath) => removeLocalAssetFiles([filePath]),
    })

  const persistLocalImageAsset = async (
    input: Readonly<{
      filePath: string
      name: string
      expectedMimeType?: string
      groupId?: number
    }>,
  ): Promise<AssetItem> => {
    const validated = await validateImageBinary(await readFile(input.filePath), {
      maxBytes: 30 * 1024 * 1024,
      ...(input.expectedMimeType ? { expectedMimeType: input.expectedMimeType } : {}),
    })
    const id = randomUUID()
    const createdAt = new Date().toISOString()
    const localDirectory = dependencies.localAssetResultsDir
    const localFilePath = join(localDirectory, `${id}${localImageExtension(validated.mimeType)}`)
    await mkdir(localDirectory, { recursive: true })
    await writeFile(localFilePath, validated.bytes, { flag: 'wx' })
    const controlledUrl = toControlledImageArtifactUrl(id)
    const asset: AssetItem = {
      id,
      name: input.name.trim() || basename(input.filePath),
      assetUrl: controlledUrl,
      url: controlledUrl,
      assetType: 'Image',
      status: 'Active',
      sourceType: 'local_file',
      libraryKind: 'local',
      localFilePath,
      fileName: basename(input.filePath),
      mimeType: validated.mimeType,
      sizeBytes: validated.sizeBytes,
      width: validated.width,
      height: validated.height,
      contentHash: createHash('sha256').update(validated.bytes).digest('hex'),
      importedAt: createdAt,
      createdAt,
      updatedAt: createdAt,
      ...(input.groupId !== undefined ? { groupId: input.groupId } : {}),
    }
    const persistedAsset = await upsertManagedAsset(asset)
    if (persistedAsset.id !== asset.id) {
      await removeLocalAssetFiles([localFilePath])
    }
    return persistedAsset
  }

  const persistLocalMediaAsset = async (
    input: Readonly<{
      filePath: string
      fileName: string
      name: string
      assetType: 'Video' | 'Audio'
      mimeType: string
      size: number
      mediaFacts?: VideoInputMediaFacts
      groupId?: number
    }>,
  ): Promise<AssetItem> => {
    assertFileSize(input.assetType, input.size)
    if (getAssetTypeFromMimeType(input.mimeType) !== input.assetType) {
      throw new Error('The selected media type does not match the file content type.')
    }
    const extension = extensionFromMimeType(input.mimeType)
    if (extension === '.bin') {
      throw new Error('The local asset library does not support this media format.')
    }
    const bytes = await readFile(input.filePath)
    if (bytes.byteLength !== input.size) {
      throw new Error('The local media file changed while it was being imported.')
    }
    const id = randomUUID()
    const createdAt = new Date().toISOString()
    const localDirectory = dependencies.localAssetResultsDir
    const localFilePath = join(localDirectory, `${id}${extension}`)
    await mkdir(localDirectory, { recursive: true })
    await writeFile(localFilePath, bytes, { flag: 'wx' })
    const mediaFacts = input.mediaFacts ?? await inspectVideoInputFile(localFilePath, input.assetType).catch(() => undefined)
    const controlledUrl = toControlledMediaArtifactUrl(id)
    const asset: AssetItem = {
      id,
      name: input.name.trim() || input.fileName,
      assetUrl: controlledUrl,
      url: controlledUrl,
      assetType: input.assetType,
      status: 'Active',
      sourceType: 'local_file',
      libraryKind: 'local',
      localFilePath,
      fileName: input.fileName,
      mimeType: input.mimeType,
      sizeBytes: bytes.byteLength,
      ...(mediaFacts
        ? {
            videoInputMediaFacts: mediaFacts,
            ...(mediaFacts.width ? { width: mediaFacts.width } : {}),
            ...(mediaFacts.height ? { height: mediaFacts.height } : {}),
          }
        : {}),
      contentHash: createHash('sha256').update(bytes).digest('hex'),
      importedAt: createdAt,
      createdAt,
      updatedAt: createdAt,
      ...(input.groupId !== undefined ? { groupId: input.groupId } : {}),
    }
    const persistedAsset = await upsertManagedAsset(asset)
    if (persistedAsset.id !== asset.id) {
      await removeLocalAssetFiles([localFilePath])
    }
    return persistedAsset
  }

  const persistPublicUrlAsset = async (
    request: LocalFileUploadRequest,
    uploadFile: Readonly<{
      fileName: string
      assetType: LocalFileUploadRequest['assetType']
    }>,
    storage: NonNullable<LocalFileUploadResult['storage']>,
    contentHash: string,
    imageFacts?: VerifiedPublicUploadImageFacts,
    videoInputMediaFacts?: VideoInputMediaFacts,
  ): Promise<AssetItem> => {
    const createdAt = new Date().toISOString()
    const asset: AssetItem = {
      id: `public-${randomUUID()}`,
      name: request.name?.trim() || uploadFile.fileName,
      assetUrl: storage.publicUrl,
      url: storage.publicUrl,
      assetType: uploadFile.assetType,
      status: 'Active',
      sourceType: 'remote',
      libraryKind: 'public_url',
      fileName: uploadFile.fileName,
      mimeType: imageFacts?.mimeType ?? storage.mimeType,
      sizeBytes: imageFacts?.sizeBytes ?? storage.size,
      objectStorageVendor: storage.vendor,
      objectStorageBucket: storage.bucket,
      objectStorageKey: storage.key,
      ...(storage.connectionId ? { objectStorageConnectionId: storage.connectionId } : {}),
      contentHash,
      ...(videoInputMediaFacts ? { videoInputMediaFacts } : {}),
      ...(imageFacts ? { width: imageFacts.width, height: imageFacts.height } : {}),
      importedAt: createdAt,
      createdAt,
      updatedAt: createdAt,
      ...(request.groupId !== undefined ? { groupId: request.groupId } : {}),
    }
    await upsertManagedAsset(asset)
    return asset
  }

  const importLocalAssets = async (
    request: ImportLocalAssetsRequest = {},
    owner?: BrowserWindow,
  ): Promise<LocalAssetImportResult> => {
    const assetType = request.assetType ?? 'Image'
    if (!['Image', 'Video', 'Audio'].includes(assetType)) throw new Error('不支持的素材类型。')
    const selection: OpenDialogOptions = {
      title:
        assetType === 'Image' ? '选择本地图片素材' : assetType === 'Video' ? '选择本地视频素材' : '选择本地音频素材',
      properties: request.allowMultiple === false ? ['openFile'] : ['openFile', 'multiSelections'],
      filters:
        assetType === 'Image'
          ? [{ name: '图片素材', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
          : assetType === 'Video'
            ? [{ name: '视频素材', extensions: ['mp4', 'mov'] }]
            : [{ name: '音频素材', extensions: ['mp3', 'wav'] }],
    }
    const result = owner
      ? await dependencies.dialog.showOpenDialog(owner, selection)
      : await dependencies.dialog.showOpenDialog(selection)
    if (result.canceled || result.filePaths.length === 0) {
      return { cancelled: true, items: [] }
    }

    const items: AssetItem[] = []
    for (const filePath of result.filePaths.slice(0, 20)) {
      if (assetType !== 'Image') {
        if (getAssetTypeFromPath(filePath) !== assetType) throw new Error('所选文件不是对应的素材类型。')
        const facts = await inspectVideoInputFile(filePath, assetType)
        items.push(
          await persistLocalMediaAsset({
            filePath,
            fileName: basename(filePath),
            name: basename(filePath),
            assetType,
            mimeType: getMimeTypeFromPath(filePath),
            size: facts.sizeBytes,
            mediaFacts: facts,
            ...(request.groupId !== undefined ? { groupId: request.groupId } : {}),
          }),
        )
        continue
      }
      items.push(
        await persistLocalImageAsset({
          filePath,
          name: basename(filePath),
          expectedMimeType: getMimeTypeFromPath(filePath),
          ...(request.groupId !== undefined ? { groupId: request.groupId } : {}),
        }),
      )
    }
    return { cancelled: false, items: items.map(toRendererAsset) }
  }

  const uploadLocalAssetFile = async (request: LocalFileUploadRequest): Promise<LocalFileUploadResult> => {
    const targetLibrary = request.targetLibrary ?? 'local'
    if (targetLibrary === 'virtual_human') throw new Error('旧人像服务已停用，请在本地人像分类中导入。')
    const uploadFile = await resolveLocalUploadFile(
      request,
      dependencies.dialog,
      join(dependencies.localAssetResultsDir, '.upload-tmp'),
    )
    // Own a resolver-created file immediately: validation, settings reads, and
    // disabled storage can all fail before an upload begins.
    try {
    if (uploadFile.cancelled) {
      return { cancelled: true }
    }

    if (
      !uploadFile.filePath ||
      !uploadFile.fileName ||
      !uploadFile.mimeType ||
      uploadFile.size === undefined ||
      !uploadFile.assetType
    ) {
      throw new Error('无法读取待处理的素材文件。')
    }

    if (targetLibrary === 'local') {
        const asset =
          uploadFile.assetType === 'Image'
            ? await persistLocalImageAsset({
                filePath: uploadFile.filePath,
                name: request.name?.trim() || uploadFile.fileName,
                expectedMimeType: uploadFile.mimeType,
                ...(request.groupId !== undefined ? { groupId: request.groupId } : {}),
              })
            : await persistLocalMediaAsset({
                filePath: uploadFile.filePath,
                fileName: uploadFile.fileName,
                name: request.name?.trim() || uploadFile.fileName,
                assetType: uploadFile.assetType,
                mimeType: uploadFile.mimeType,
                size: uploadFile.size,
                ...(request.groupId !== undefined ? { groupId: request.groupId } : {}),
              })
        return { cancelled: false, asset: toRendererAsset(asset) }
    }

    const data = await dependencies.readData()
    const objectStorageConfig = data.settings.objectStorage
    if (!objectStorageConfig.enabled) {
      throw new Error('未配置对象存储。请先到设置页开启并配置对象存储上传。')
    }

    const { filePath, fileName, size, assetType } = uploadFile
    let storage: NonNullable<LocalFileUploadResult['storage']> | undefined

    try {
      assertFileSize(assetType, size)
      const verifiedImage =
        assetType === 'Image' ? await verifyPublicUploadImage(filePath, uploadFile.mimeType, size) : undefined
      const videoInputMediaFacts =
        verifiedImage?.imageFacts ?? (await inspectVideoInputFile(filePath, assetType).catch(() => undefined))
      const mimeType = verifiedImage?.imageFacts.mimeType ?? uploadFile.mimeType
      const contentHash = verifiedImage?.contentHash ?? (await sha256LocalFile(filePath, size))
      storage = await dependencies.objectStorageService.uploadFile(
        {
          filePath,
          fileName,
          mimeType,
          size,
          contentHash,
        },
        objectStorageConfig,
      )
      if (
        storage.size !== size ||
        (await sha256LocalFile(filePath, size)) !== contentHash ||
        (verifiedImage && storage.mimeType !== mimeType)
      ) {
        throw new Error('The local asset file changed while it was being uploaded.')
      }

      if (!storage.publicUrl.trim()) {
        throw new Error('对象存储上传成功，但无法构造公网 URL。')
      }

      if (!isPublicHttpUrl(storage.publicUrl)) {
        throw new Error(`对象存储公网 URL 无效或疑似内网地址：${storage.publicUrl}`)
      }

      if (targetLibrary === 'public_url') {
        const asset = await persistPublicUrlAsset(
          request,
          { fileName, assetType },
          storage,
          contentHash,
          verifiedImage?.imageFacts,
          videoInputMediaFacts,
        )
        return {
          cancelled: false,
          storage,
          asset: toRendererAsset(asset),
        }
      }

      throw new Error('asset_upload_target_invalid')
    } catch (error) {
      console.warn(
        '[video-tool main] asset persistence failed after object storage upload',
        redactSensitiveValue(error),
      )

      if (storage) {
        return {
          cancelled: false,
          storage,
          errorMessage: error instanceof Error ? error.message : '对象存储上传成功，但素材保存失败。',
        }
      }

      throw error
    }
    } finally {
      if (uploadFile.temporaryFilePath) {
        await unlink(uploadFile.temporaryFilePath).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error })
      }
    }
  }

  const uploadObjectStorageTestFile = async (draft?: import('@hoodmagic/video-core').ObjectStorageConfig) => {
    const data = await dependencies.readData()
    const objectStorageConfig = { ...(draft ?? data.settings.objectStorage), keyPrefix: 'hoodmagic-connection-tests' }
    if (!objectStorageConfig.enabled) {
      throw new Error('未配置对象存储。请先到设置页开启并配置对象存储上传。')
    }

    const result = await dependencies.dialog.showOpenDialog({
      title: '选择对象存储测试文件',
      properties: ['openFile'],
      filters: getFileFilters(),
    })

    if (result.canceled || result.filePaths.length === 0 || !result.filePaths[0]) {
      throw new Error('已取消选择测试文件。')
    }

    const filePath = result.filePaths[0]
    const assetType = getAssetTypeFromPath(filePath)
    if (!assetType) {
      throw new Error('不支持的测试文件类型。')
    }

    const fileInfo = await stat(filePath)
    assertFileSize(assetType, fileInfo.size)
    const uploaded = await dependencies.objectStorageService.uploadFile(
      {
        filePath,
        fileName: basename(filePath),
        mimeType: getMimeTypeFromPath(filePath),
        size: fileInfo.size,
      },
      objectStorageConfig,
    )
    try {
      const head = await dependencies.objectStorageService.headObject(uploaded.key, objectStorageConfig)
      if (!head.exists || head.size !== fileInfo.size) throw new Error('object_storage_upload_probe_mismatch')
      return uploaded
    } finally {
      await dependencies.objectStorageService.deleteObject(uploaded.key, objectStorageConfig)
    }
  }

  return {
    uploadObjectStorageTestFile,
    importLocalAssets,
    removeLocalAssetFiles,
    toRendererAsset,
    uploadLocalAssetFile,
    materializePromotedGenerationAsset: materializeGenerationAsset,
    upsertManagedAsset,
    registerImportedOwner,
    ensureImportedOwnerMediaFacts,
  }
}
