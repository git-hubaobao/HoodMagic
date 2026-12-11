import { createHash } from 'node:crypto'
import { parseFile } from 'music-metadata'
import type { AssetItem } from '@hoodmagic/video-core'
import { managedContentPreviewUrl, parseManagedContentLocator } from '../../shared/workbench/managedContentLocator'
import { inspectVideoInputFile } from '../assets/VideoInputMediaFacts'
import { probeLocalVideoFile } from '../videos/LocalVideoMediaService'
import { resolveNativeSequenceMediaSource } from '../videos/NativeSequenceVideoProbe'
import { CanvasLocalMediaService } from '../workflows/CanvasLocalMediaService'
import type { WorkflowRepository } from '../workflows/workflowRepository'
import type { MainCoreRuntime } from './MainCoreRuntime'
import { archivedSequenceOriginalRoot } from '../workbench/projects/PortableSequenceOriginals'

export const createMainCanvasLocalMedia = (core: MainCoreRuntime, repository: Pick<WorkflowRepository, 'getWorkflow'>) =>
  new CanvasLocalMediaService({
    dataDirectory: core.getVideoToolDataDir(),
    readWorkflow: id => repository.getWorkflow(id),
    resolveOriginal: async (workflow, nodeId) => {
      const library = core.getWorkbenchLibraryService()
      await library.initialize()
      const assets = (await core.getVideoToolDataStore().readStrict()).assetCache.items
      return resolveNativeSequenceMediaSource(workflow, { workflowId: workflow.id, nodeId }, {
        managed: library.managed, findAsset: async id => assets.find(asset => asset.id === id),
      })
    },
    hasArchivedSequenceOriginal: async (workflow, source) => {
      const store = core.getGenerationStorageRuntime().workbenchStore
      const root = await store?.workbench({ type: 'getManagedRoot', input: archivedSequenceOriginalRoot(workflow, source) })
      return root?.id === source.assetId && root.sha256 === source.contentHash
    },
    resolveManagedArtifact: async (contentId, role, signal) => {
      const library = core.getWorkbenchLibraryService()
      await library.initialize()
      // ManagedContentStore resolves only contained originals and verifies their recorded size and hash.
      const { content, filePath } = await library.managed.resolve(contentId)
      if (content.id !== contentId || content.sha256 !== contentId.slice(0, 64) || content.contentKind !== role)
        throw new Error('local_media_artifact_unavailable')
      const facts = await probeLocalVideoFile(filePath, signal)
      if (facts.kind !== role || (role === 'video' && facts.hasAudio)) throw new Error('local_media_artifact_unavailable')
      // FFmpeg's header rounds to centiseconds. Use track/sample timing for integral edit trims.
      const timing = role === 'video' ? await inspectVideoInputFile(filePath, 'Video') : undefined
      if (timing && (timing.hasAudio || !timing.frameCount)) throw new Error('local_media_artifact_unavailable')
      const durationSeconds = timing ? timing.durationSeconds
        : (await parseFile(filePath, { duration: true, skipCovers: true })).format.duration
      return { filePath, contentHash: content.sha256, durationMs: Math.floor((durationSeconds ?? 0) * 1000) }
    },
    resolvePlayback: async (workflow, source) => {
      const library = core.getWorkbenchLibraryService()
      await library.initialize()
      const data = await core.getVideoToolDataStore().readStrict()
      const findAsset = async (id: string) => data.assetCache.items.find(asset => asset.id === id)
      const resolved = await resolveNativeSequenceMediaSource(workflow, { workflowId: workflow.id, nodeId: source.nodeId },
        { managed: library.managed, findAsset })
      if (resolved.assetId !== source.assetId || resolved.contentHash !== source.contentHash || resolved.durationMs !== source.durationMs)
        return undefined
      const asset = await findAsset(source.assetId)
      if (!asset) return undefined
      const managed = parseManagedContentLocator(asset.assetUrl)
      if (managed?.id.startsWith(`${source.contentHash}.`)) return managedContentPreviewUrl(managed.id)
      const scheme = asset.assetType === 'Image' ? 'hoodmagic-image' : 'hoodmagic-media'
      if (/^[A-Za-z0-9_-]{1,128}$/u.test(asset.id) && asset.assetUrl === `${scheme}://artifact/${asset.id}`) return asset.assetUrl
      return undefined
    },
    importOriginal: async (artifact, signal) => {
      const library = core.getWorkbenchLibraryService()
      await library.initialize()
      const { content } = await library.managed.importFile(artifact.filePath, { signal })
      return { contentId: content.id }
    },
    saveOriginal: async (contentId, role, authorize, name) => {
      const library = core.getWorkbenchLibraryService()
      await library.initialize()
      const { content } = await library.managed.resolve(contentId)
      if (content.contentKind !== role) throw new Error('local_media_original_unavailable')
      const identity = name === undefined ? contentId : JSON.stringify([contentId, name])
      const assetId = `local-derived-${createHash('sha256').update(identity).digest('hex')}`
      const locator = managedContentPreviewUrl(contentId)
      const asset: AssetItem = {
        id: assetId, name: name ?? content.originalName, assetType: role === 'image' ? 'Image' : role === 'audio' ? 'Audio' : 'Video',
        status: 'Active', libraryKind: 'local', sourceType: 'local_file', contentHash: content.sha256,
        fileName: content.originalName, assetUrl: locator, url: locator, mimeType: content.mimeType,
        sizeBytes: content.sizeBytes, createdAt: content.createdAt, updatedAt: content.createdAt,
      }
      await core.getVideoToolDataStore().transact(async data => {
        await authorize()
        const existing = data.assetCache.items.find(item => item.id === assetId)
        if (existing && (existing.contentHash !== asset.contentHash || existing.assetUrl !== locator))
          throw new Error('local_media_original_identity_conflict')
        return existing ? data : { ...data, assetCache: { ...data.assetCache, items: [...data.assetCache.items, asset] } }
      })
      return { assetId }
    },
    retainOriginals: async (receipt, artifacts) => {
      const store = core.getGenerationStorageRuntime().workbenchStore
      if (!store) throw new Error('local_media_store_unavailable')
      const ownerId = `canvas-media-${createHash('sha256').update(JSON.stringify([receipt.workflowId, receipt.operationId])).digest('hex')}`
      await store.workbench({ type: 'replaceRoots', input: { ownerKind: 'operation', ownerId,
        roots: artifacts.map(({ contentId, role }) => ({ contentId, referenceId: role })),
      } })
    },
  })
