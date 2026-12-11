import { realpath } from 'node:fs/promises'
import type { AssetItem } from '@hoodmagic/video-core'
import { managedContentPreviewUrl, parseManagedContentLocator } from '../../../shared/workbench/managedContentLocator'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import { resolveAssetOriginal } from '../../assets/AssetOriginalResolver'
import { inspectVideoInputFile } from '../../assets/VideoInputMediaFacts'
import { sha256LocalFile } from '../../assets/LocalAssetUploadByteVerification'
import { toControlledMediaArtifactUrl } from '../registerMediaArtifactProtocol'
import { isAbsolute, relative, sep } from 'node:path'
import { ChatMediaWindowInputError, type ResolvedChatMedia } from './ChatMediaWindowService'

/** Takes an exact persisted asset after assertChat, never renderer URLs or paths. */
export async function resolveChatVideoAssetOriginal(asset: AssetItem | undefined, core: Pick<MainCoreRuntime,
  'getWorkbenchLibraryService' | 'getLocalAssetResultsDir' | 'getGeneratedVideoResultsDir'>) {
  const fail = (): never => { throw new ChatMediaWindowInputError('The Chat video asset original is unavailable or changed.') }
  if (!asset || asset.status !== 'Active' || asset.assetType !== 'Video' || asset.libraryKind !== 'local' ||
    !asset.contentHash || !/^[a-f0-9]{64}$/u.test(asset.contentHash)) return fail()
  const managedLocator = parseManagedContentLocator(asset.assetUrl) ?? (asset.url ? parseManagedContentLocator(asset.url) : undefined)
  const original = await resolveAssetOriginal(asset, { managed: {
    resolve: async id => {
      const library = core.getWorkbenchLibraryService()
      await library.initialize()
      return library.managed.resolve(id)
    },
  } })
  let mediaUrl: string
  if (managedLocator) {
    const library = core.getWorkbenchLibraryService()
    await library.initialize()
    const retained = await library.managed.resolve(managedLocator.id)
    if (retained.content.contentKind !== 'video' || retained.content.sha256 !== asset.contentHash ||
      await realpath(retained.filePath) !== original.filePath || retained.content.mimeType !== original.mimeType ||
      retained.content.sizeBytes !== original.sizeBytes) return fail()
    mediaUrl = managedContentPreviewUrl(managedLocator.id)
    if (!mediaUrl.startsWith('hoodmagic-media://workbench/')) return fail()
  } else {
    const roots = await Promise.all([core.getLocalAssetResultsDir(), core.getGeneratedVideoResultsDir()]
      .map(root => realpath(root).catch(() => undefined)))
    if (!roots.some(root => {
      if (!root) return false
      const path = relative(root, original.filePath)
      return !path || (!isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`))
    })) return fail()
    mediaUrl = toControlledMediaArtifactUrl(asset.id)
    // Recorded locators may not silently route the display to a different asset.
    if (asset.assetUrl !== mediaUrl || asset.mimeType !== original.mimeType) return fail()
  }
  if (!original.mimeType.startsWith('video/')) return fail()
  const facts = await inspectVideoInputFile(original.filePath, 'Video')
  const revision = await sha256LocalFile(original.filePath, facts.sizeBytes)
  if (revision !== asset.contentHash) return fail()
  const source: ResolvedChatMedia = { kind: 'video', mediaUrl, revision, availability: 'available',
    primarySource: { kind: 'asset', assetId: asset.id }, title: asset.name,
    width: facts.width, height: facts.height, durationSeconds: facts.durationSeconds }
  return { original, source }
}
