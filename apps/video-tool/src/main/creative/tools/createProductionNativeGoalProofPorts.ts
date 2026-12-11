import type { AnimationRender } from '../../../shared/animation/contracts'
import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { readFile } from 'node:fs/promises'
import { libraryIdentity, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import { resolveAssetOriginal } from '../../assets/AssetOriginalResolver'
import { creativeObjectLinks } from '../CreativeObjectIdentity'
import type { CreativeProjectService } from '../CreativeProjectService'
import type { NativeRenderGoalProofPorts, NativeRenderIdentity, NativeRenderSourceRef } from '../CreativeGoalNativeRenderProof'
import type { CreativeToolScope } from '../../../shared/creative/tools'
import { inspectCreativeLocalOriginal } from './createProductionCreativeDeliveryVerifier'
import type { CreativeBusinessPorts } from './CreativeBusinessTools'
import { readDirectorExportSnapshot } from '../../workbench/director/readDirectorExportSnapshot'

/** Read-only Main ports. Native provenance is joined by the goal reader, not
 * granted by these methods, and none of these methods is a model tool. */
export function createProductionNativeGoalProofPorts(d: { core: MainCoreRuntime; workflows: MainWorkflowRuntime; projects: CreativeProjectService }): NativeRenderGoalProofPorts & Pick<CreativeBusinessPorts, 'getLibraryPreparedAssetProof' | 'getNativeLibraryTextContent'> {
  const invalid = (): never => { throw new WorkbenchInputError('native_goal_original_unavailable', 'The exact native owner, publication or original is unavailable or changed.') }
  const scope = async (value: CreativeToolScope) => {
    await d.projects.requireProject(value.projectId)
    if ((await d.projects.session(value.sessionId)).projectId !== value.projectId) return invalid()
  }
  const renderIdentity = async (request: { source: NativeRenderSourceRef; scope: CreativeToolScope }): Promise<NativeRenderIdentity> => {
    await scope(request.scope)
    const id = libraryIdentity(request.source.id)
    let ownerId: string, sourceRevision: number, state: string, entryId: string | undefined, contentId: string | undefined, mediaKind: 'image' | 'video'
    if (request.source.kind === 'animation_render') {
      const render = await d.projects.store.workbench({ type: 'animationCall', input: { type: 'renderGet', input: { renderId: id } } }) as AnimationRender | undefined
      if (!render || render.id !== id) return invalid()
      ownerId = render.animationId; sourceRevision = render.sourceRevision; state = render.state; entryId = render.entryId; contentId = render.contentId; mediaKind = render.format === 'png' ? 'image' : 'video'
    } else {
      const output = (await readDirectorExportSnapshot(d.projects.store, id)).export
      if (output.id !== id) return invalid()
      ownerId = output.sceneId; sourceRevision = output.sceneRevision; state = output.state; entryId = output.entryId; contentId = output.contentId; mediaKind = output.kind
    }
    const ownerKind = request.source.kind === 'animation_render' ? 'animation' : 'director_scene'
    if (!Number.isSafeInteger(sourceRevision) || sourceRevision < 1
      || !creativeObjectLinks(await d.projects.list('link', request.scope.projectId), { kind: ownerKind, id: ownerId }).length) return invalid()
    return { sourceRef: { kind: request.source.kind, id }, ownerId, sourceRevision, state, ...(entryId ? { entryId } : {}), ...(contentId ? { contentId } : {}), mediaKind }
  }
  return {
    // Authority is independent of original availability. Missing media remains
    // a known delivery failure, rather than an authorization/read failure.
    getNativeRenderIdentity: renderIdentity,
    getNativeLibraryTextContent: async request => {
      await scope(request.scope)
      const library = d.core.getWorkbenchLibraryService()
      const { stored } = await library.sources.requireSelection(libraryIdentity(request.entryId), libraryIdentity(request.placementId), request.expectedRevision)
      if (stored.entry.contentKind !== 'text' || stored.entry.availability !== 'available'
        || !stored.placements.some(item => item.id === request.placementId && item.scope.kind === 'local' && !item.deletedAt)) return invalid()
      const resolved = await library.sources.resolveLocal(stored.entry)
      if ('sizeBytes' in resolved && resolved.sizeBytes > 10 * 1024 * 1024) return invalid()
      const text = 'text' in resolved ? resolved.text : new TextDecoder('utf-8', { fatal: true }).decode(await readFile(resolved.filePath))
      if (Buffer.byteLength(text, 'utf8') > 10 * 1024 * 1024 || text.includes('\u0000')) return invalid()
      return { entry: stored.entry, text }
    },
    getLibraryPreparedAssetProof: async request => {
      await scope(request.scope)
      const library = d.core.getWorkbenchLibraryService()
      const stored = await library.sources.requireEntry(libraryIdentity(request.entryId))
      const placement = stored.placements.find(item => item.id === libraryIdentity(request.placementId) && !item.deletedAt)
      const asset = (await d.core.readVideoToolData()).assetCache.items.find(item => item.id === libraryIdentity(request.assetId))
      if (!placement || stored.entry.availability !== 'available' || !asset || asset.status !== 'Active'
        || asset.librarySelection?.entryId !== stored.entry.id || asset.librarySelection.placementId !== placement.id
        || asset.librarySelection.origin !== placement.scope.kind
        || (placement.scope.kind === 'cloud' ? asset.librarySelection.connectionId !== placement.scope.connectionId : asset.librarySelection.connectionId !== undefined)
        || !asset.contentHash || !/^[a-f0-9]{64}$/u.test(asset.contentHash) || !Number.isSafeInteger(asset.sizeBytes) || Number(asset.sizeBytes) <= 0) return invalid()
      const resolved = await library.managed.resolve(libraryIdentity(request.contentId))
      if (resolved.content.id !== request.contentId || resolved.content.sha256 !== asset.contentHash || resolved.content.sizeBytes !== asset.sizeBytes
        || resolved.content.contentKind !== stored.entry.contentKind || resolved.content.mimeType !== asset.mimeType
        || (stored.entry.source.kind === 'managed_file' && stored.entry.source.fileId !== resolved.content.id)) return invalid()
      const actualAsset = await resolveAssetOriginal(asset, { managed: library.managed })
      const original = await inspectCreativeLocalOriginal(asset.id, actualAsset.filePath, { sha256: asset.contentHash, sizeBytes: asset.sizeBytes! })
      const libraryOriginal = await inspectCreativeLocalOriginal(resolved.content.id, resolved.filePath, { sha256: resolved.content.sha256, sizeBytes: resolved.content.sizeBytes })
      return { asset, original, libraryOriginal }
    },
    getNativeRenderOriginalProof: async request => {
      const identity = await renderIdentity(request), { ownerId, sourceRevision, entryId, contentId, mediaKind } = identity, id = identity.sourceRef.id
      if (!entryId || !contentId || identity.state !== (request.source.kind === 'animation_render' ? 'succeeded' : 'completed')) return invalid()
      const library = d.core.getWorkbenchLibraryService()
      const entry = await library.sources.requireEntry(entryId), resolved = await library.managed.resolve(contentId)
      if (entry.entry.id !== entryId || entry.entry.availability !== 'available' || entry.entry.contentKind !== mediaKind
        || !entry.placements.some(item => item.scope.kind === 'local' && !item.deletedAt) || resolved.content.id !== contentId || resolved.content.contentKind !== mediaKind
        || (request.source.kind === 'animation_render'
          ? entry.entry.source.kind !== 'managed_file' || entry.entry.source.fileId !== contentId
          : entry.entry.source.kind !== 'director_export' || entry.entry.source.exportId !== id)) return invalid()
      const original = await inspectCreativeLocalOriginal(contentId, resolved.filePath, { sha256: resolved.content.sha256, sizeBytes: resolved.content.sizeBytes })
      return { sourceRef: { kind: request.source.kind, id }, ownerId, sourceRevision, entryId, contentId, original }
    },
    getNativeRenderTargetState: async request => {
      await scope(request.scope)
      const { target } = request
      const data = await d.core.readVideoToolData()
      if (target.kind === 'canvas_node') {
        if (!target.parentId) return invalid()
        const workflow = await d.workflows.getWorkflowRepository().getWorkflow(libraryIdentity(target.parentId))
        const workspaceItemId = await d.projects.canvasWorkspaceItemId(workflow.projectId)
        if (!workspaceItemId || !workflow.nodes.some(item => item.id === target.id)) return invalid()
        await d.projects.assertTask(request.scope.projectId, workspaceItemId)
        return { data, workflow }
      }
      const workspaceItemId = target.kind === 'task' ? target.id : target.kind === 'chat_message' ? target.parentId : undefined
      if (!workspaceItemId) return invalid()
      await d.projects.assertTask(request.scope.projectId, workspaceItemId)
      const task = data.workspaceItems.find(item => item.id === workspaceItemId)
      if (!task) return invalid()
      if (task.kind === 'canvas') {
        const owner = await d.projects.canvasWorkflowOwnerId(workspaceItemId)
        const workflow = await d.workflows.getWorkflowRepository().getWorkflow(createPrimaryWorkflow(owner).id)
        if (workflow.projectId !== owner) return invalid()
        return { data, workflow }
      }
      if (task.kind !== 'chat') return invalid()
      return { data }
    },
    getNativeRenderAssetOriginalProof: async request => {
      await scope(request.scope)
      const asset = (await d.core.readVideoToolData()).assetCache.items.find(item => item.id === libraryIdentity(request.assetId))
      if (!asset || asset.status !== 'Active' || !asset.contentHash || !/^[a-f0-9]{64}$/u.test(asset.contentHash)
        || !Number.isSafeInteger(asset.sizeBytes) || Number(asset.sizeBytes) <= 0) return invalid()
      const library = d.core.getWorkbenchLibraryService()
      const original = await resolveAssetOriginal(asset, { managed: library.managed })
      return inspectCreativeLocalOriginal(asset.id, original.filePath, { sha256: asset.contentHash, sizeBytes: asset.sizeBytes! })
    },
  }
}
