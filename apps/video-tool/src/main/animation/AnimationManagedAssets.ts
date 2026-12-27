import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { Dialog } from 'electron'
import type { AnimationAsset } from '../../shared/animation/contracts'
import { AnimationError, REMOTION_TITLE } from '../../shared/animation/model'
import type { WorkbenchStorePort } from '../workbench/WorkbenchStoreContracts'
import type { WorkbenchLibraryService } from '../workbench/library/WorkbenchLibraryService'
import { managedContentUrl } from '../workbench/library/ManagedContentStore'
import { exportWorkbenchOriginal } from '../workbench/library/WorkbenchOriginalExport'
import type { AnimationAssetPort } from './AnimationService'

/** The same managed-original store used by Director and Library; no animation
 * renderer or Agent ever receives the native file selection or filesystem path. */
export function createAnimationManagedAssets(input: { library: WorkbenchLibraryService; store: WorkbenchStorePort; dialog: Pick<Dialog, 'showOpenDialog' | 'showSaveDialog'>; dataDirectory: string; saveDialog?: ReturnType<typeof import('../exportDestination').exportDestination> }): AnimationAssetPort {
  const { library, store, dialog, dataDirectory } = input
  return {
    async read(asset, limits) {
      const resolved = await library.managed.resolve(asset.contentId)
      const maxBytes = Math.min(limits?.maxBytes ?? 256 * 1024 ** 2, 256 * 1024 ** 2)
      if (resolved.content.sha256 !== asset.sha256 || resolved.content.mimeType !== asset.mimeType || resolved.content.sizeBytes > maxBytes) throw new AnimationError('animation_asset_invalid', 'The animation original does not match its frozen identity or exceeds its size limit.')
      return { bytes: await readFile(resolved.filePath), mimeType: resolved.content.mimeType, path: resolved.filePath }
    },
    async import(animation, operationId) {
      const audioOnly = animation.content.source === REMOTION_TITLE
      const previous = await store.workbench({ type: 'getManagedRoot', input: { ownerKind: 'operation', ownerId: `animation-import:${operationId}`, referenceId: 'original' } })
      let content = previous
      if (!content) {
        const selected = await dialog.showOpenDialog({ title: '动画素材 / Animation original', properties: ['openFile'],
          filters: [audioOnly ? { name: '音频 / Audio', extensions: ['wav', 'mp3', 'm4a', 'ogg'] }
            : { name: '图片、视频、音频 / Image, video and audio', extensions: ['png', 'jpg', 'jpeg', 'webp', 'mp4', 'wav', 'mp3', 'm4a', 'ogg'] }] })
        if (selected.canceled || !selected.filePaths[0]) return undefined
        const imported = await library.managed.importFile(selected.filePaths[0], { ownerOperationId: `animation-import:${operationId}` })
        content = imported.content
        if (audioOnly && content.contentKind !== 'audio') throw new AnimationError('animation_template_invalid', 'Choose an audio original for the built-in title.')
        if (!['image', 'video', 'audio'].includes(content.contentKind)) throw new AnimationError('animation_asset_invalid', 'Choose a supported image, video or audio original.')
        await store.workbench({ type: 'retainContentRoot', input: { ownerKind: 'operation', ownerId: `animation-import:${operationId}`, referenceId: 'original', contentId: content.id } })
      }
      return { id: `animation-asset-${createHash('sha256').update(`${animation.id}:${content.id}`).digest('hex').slice(0, 32)}`, contentId: content.id, sha256: content.sha256, mimeType: content.mimeType, name: content.originalName } satisfies AnimationAsset
    },
    async publish(path, render) {
      const imported = await library.managed.importFile(path, { ownerOperationId: `animation-render:${render.id}`, originalName: `${render.snapshot.title}.${render.format}` }), content = imported.content
      const sources = await store.workbench({ type: 'syncSources', input: { sources: [{ creativeOutput: true, source: { kind: 'managed_file', fileId: content.id }, contentKind: content.contentKind, title: `${render.snapshot.title} · r${render.sourceRevision}`, createdAt: content.createdAt, metadata: { availability: 'available', mimeType: content.mimeType, sizeBytes: content.sizeBytes, width: render.snapshot.width, height: render.snapshot.height, durationMs: render.format === 'mp4' ? render.snapshot.frameCount / render.snapshot.fps * 1000 : 0, previewUrl: managedContentUrl(content.id) }, placements: [{ scope: { kind: 'local' }, folderId: null }] }] } })
      const entry = sources[0]?.entry
      if (!entry) throw new AnimationError('animation_publication_failed', 'The animation original was saved but the library receipt is unavailable.')
      await store.workbench({ type: 'retainContentRoot', input: { ownerKind: 'project', ownerId: `animation-output:${render.id}`, referenceId: 'original', contentId: content.id } })
      library.notifyContentPublished()
      return { contentId: content.id, entryId: entry.id, previewUrl: managedContentUrl(content.id) }
    },
    async exportFile(render) {
      if (!render.contentId) throw new AnimationError('animation_export_missing', 'The rendered original is unavailable.')
      const resolved = await library.managed.resolve(render.contentId)
      const saveDialog = input.saveDialog ?? (options => dialog.showSaveDialog(options))
      const selection = await saveDialog({ title: '导出动画 / Export animation', defaultPath: `${render.snapshot.title}.${render.format}`, filters: [{ name: render.format.toUpperCase(), extensions: [render.format] }] })
      if (selection.canceled || !selection.filePath) return
      await exportWorkbenchOriginal({ source: { filePath: resolved.filePath, expectedBytes: resolved.content.sizeBytes, expectedHash: resolved.content.sha256 }, targetPath: selection.filePath, dataDirectory, fetchImpl: fetch })
    },
  }
}
