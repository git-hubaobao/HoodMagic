import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { dialog } from 'electron'
import { editSequenceSourceKind, type EditSequenceSource } from '@hoodmagic/video-core'
import { managedContentPreviewUrl, parseManagedContentLocator } from '../../shared/workbench/managedContentLocator'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import { verifyNativeSequenceLibraryAsset } from '../videos/NativeSequenceVideoProbe'
import type { WorkflowRepository } from '../workflows/workflowRepository'
import { EditProjectAssets } from './EditProjectAssets'
import { EditProjectMedia } from './EditProjectMedia'
import { EditProjectService } from './EditProjectService'
import { workbenchFingerprint } from '../workbench/SqliteWorkbenchRecords'
import { creationDimensions } from '../creationPreferences'
import { exportDestination } from '../exportDestination'

export function createMainEditProjects(core: MainCoreRuntime, workflows: WorkflowRepository) {
  const directory = core.getVideoToolDataDir()
  const saveDialog = exportDestination(directory, async () =>
    (await core.readVideoToolData()).settings.desktopPreferences?.exportLocation === 'last', options => dialog.showSaveDialog(options))
  const libraryForAssets = async () => {
    const library = core.getWorkbenchLibraryService()
    await library.initialize()
    return library
  }
  const assets = new EditProjectAssets({
    directory,
    library: libraryForAssets,
    findLibraryAsset: async id => (await core.getVideoToolDataStore().readStrict()).assetCache.items.find(item => item.id === id),
    chooseFiles: async (options, owner) => {
      const answer = await (owner ? dialog.showOpenDialog(owner, options) : dialog.showOpenDialog(options))
      return answer.canceled ? undefined : answer.filePaths
    },
  })
  const retainedRoot = (source: Pick<EditSequenceSource, 'assetId' | 'contentHash'>) => ({ ownerKind: 'operation' as const,
    ownerId: `edit-source-${createHash('sha256').update(JSON.stringify([source.assetId, source.contentHash])).digest('hex')}`,
    referenceId: 'original' })
  const resolveLibrary = async (assetId: string, nodeId: string) => {
    const asset = (await core.getVideoToolDataStore().readStrict()).assetCache.items.find(item => item.id === assetId)
    if (!asset) throw new Error('edit_project_asset_unavailable')
    const library = core.getWorkbenchLibraryService()
    await library.initialize()
    const source = await verifyNativeSequenceLibraryAsset(asset, nodeId, { managed: library.managed })
    let managed = parseManagedContentLocator(asset.assetUrl) ?? (asset.url ? parseManagedContentLocator(asset.url) : undefined)
    const controlled = `${asset.assetType === 'Image' ? 'hoodmagic-image' : 'hoodmagic-media'}://artifact/${asset.id}`
    // Director publishes a flat Canvas copy. Only retain its exact, verified workbench original.
    if (!managed && asset.directorExportId && asset.assetUrl === controlled && asset.contentHash === source.contentHash) {
      const exportId = asset.directorExportId
      const output = await core.getGenerationStorageRuntime().workbenchStore?.workbench({ type: 'getDirectorOutput', input: { exportId } })
      const kind = asset.assetType === 'Image' ? 'image' : 'video'
      const contentId = source.contentHash + (kind === 'video' ? '.mp4' : '.png')
      const fingerprint = workbenchFingerprint({ purpose: 'canvas-body', exportId, contentId })
      const expected = kind === 'image' ? 'artifact-' + fingerprint.slice(0, 32) : 'director-asset-' + fingerprint.slice(0, 40)
      if (asset.id === expected && output?.contentId === contentId && output.snapshot.kind === kind) {
        const { content } = await library.managed.resolve(contentId)
        if (content.contentKind === kind && content.sha256 === source.contentHash)
          managed = parseManagedContentLocator(managedContentPreviewUrl(contentId))
      }
    }
    const url = managed?.id.startsWith(`${source.contentHash}.`) ? managedContentPreviewUrl(managed.id)
      : /^[A-Za-z0-9_-]{1,128}$/u.test(asset.id) && (asset.assetUrl === controlled || asset.url === controlled) ? controlled : undefined
    return { asset, source, managed, url }
  }
  const projects = new EditProjectService(directory, workflows, undefined, async (assetId, sourceNodeId) => {
    const nodeId = sourceNodeId ?? `edit-asset-${createHash('sha256').update(assetId).digest('hex')}`
    const { asset, source: { filePath: _filePath, ...source }, managed, url } = await resolveLibrary(assetId, nodeId)
    // New clips require an in-app managed preview; arbitrary file/network locators never cross Preload.
    if (!managed || !url) throw new Error('edit_project_asset_not_managed')
    const store = core.getGenerationStorageRuntime().workbenchStore
    if (!store) throw new Error('edit_project_asset_store_unavailable')
    await store.workbench({ type: 'retainContentRoot', input: { ...retainedRoot(source), contentId: managed.id } })
    return { kind: asset.assetType === 'Image' ? 'image' : asset.assetType === 'Video' ? 'video' : 'audio', source }
  }, assets, async () => creationDimensions((await core.readVideoToolData()).settings.desktopPreferences))
  const media = new EditProjectMedia(projects, join(directory, 'edit-projects', 'render'), async (_project, source: EditSequenceSource) => {
    if (source.output) {
      const library = core.getWorkbenchLibraryService()
      await library.initialize()
      const { content, filePath } = await library.managed.resolve(source.assetId)
      if (content.id !== source.assetId || content.contentKind !== editSequenceSourceKind(source.output.port) || content.sha256 !== source.contentHash)
        return undefined
      return { filePath, url: managedContentPreviewUrl(content.id) }
    }
    const projectOriginal = await assets.resolveOriginal(source)
    if (projectOriginal) return projectOriginal
    const verified = await resolveLibrary(source.assetId, source.nodeId).catch(() => undefined)
    if (verified && verified.source.contentHash === source.contentHash && verified.source.durationMs === source.durationMs)
      return { filePath: verified.source.filePath, ...(verified.url ? { url: verified.url } : {}) }
    const store = core.getGenerationStorageRuntime().workbenchStore
    const root = await store?.workbench({ type: 'getManagedRoot', input: retainedRoot(source) })
    if (!root || root.sha256 !== source.contentHash) return undefined
    const library = core.getWorkbenchLibraryService()
    await library.initialize()
    const { content, filePath } = await library.managed.resolve(root.id)
    return content.sha256 === source.contentHash ? { filePath, url: managedContentPreviewUrl(content.id) } : undefined
  }, async name => {
    const safeName = name.replace(/[<>:"/\\|?*\u0000-\u001f]/gu, '_').replace(/[. ]+$/u, '').slice(0, 100)
    const answer = await saveDialog({ defaultPath: `${safeName || 'video'}.mp4`, filters: [{ name: 'MP4', extensions: ['mp4'] }] })
    return answer.canceled ? undefined : answer.filePath
  })
  return { projects, media, assets }
}
