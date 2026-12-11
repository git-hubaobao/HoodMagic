import { join } from 'node:path'
import { WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import type { GenerationRun } from '@hoodmagic/generation-core'
import type { CreativeObjectRef } from '../../../shared/creative/tools'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import { createControlledGenerationArtifactPathResolver } from '../../features/generation/sqlite/ControlledGenerationArtifactPathResolver'
import { readBoundedRegularFile } from '../../images/readBoundedRegularFile'
import { extractNativeVideoFrame } from '../../videos/NativeVideoFrameExtraction'
import { inspectVideoInputFile } from '../../assets/VideoInputMediaFacts'
import type { CreativeProjectService } from '../CreativeProjectService'
import { creativeObjectLinks } from '../CreativeObjectIdentity'
import { KnownToolRejectionError } from '../CreativeToolRejection'
import { NativeMediaObservation, type NativeMediaObservationRequest, type NativeObservationOriginal, type NativeObservationSourceRef } from './NativeMediaObservation'
import { inspectCreativeLocalOriginal } from './createProductionCreativeDeliveryVerifier'
import { createProductionNativeGoalProofPorts } from './createProductionNativeGoalProofPorts'

const fail = (): never => { throw new KnownToolRejectionError('native_observation_original_unavailable', '原生媒体原件或权限已变化，请回读原对象和原操作。 The exact native media original or permission changed; reread the original object and operation.') }
/** Resolves native successful artifacts, exact render originals and active local library placements. No URL fetch, registration or upload. */
export function createProductionNativeMediaObservation(d: { core: MainCoreRuntime; workflows: MainWorkflowRuntime; projects: CreativeProjectService }): NativeMediaObservation {
  const host = d.workflows.getGenerationRuntimeHost()
  const renderProofs = createProductionNativeGoalProofPorts(d)
  const linked = async (projectId: string, ref: CreativeObjectRef) => { if (!creativeObjectLinks(await d.projects.list('link', projectId), ref).length) return fail() }
  const runOwner = async (projectId: string, run: GenerationRun) => {
    if (run.owner?.kind === 'chat' || run.owner?.kind === 'canvas') return d.projects.assertTask(projectId, run.owner.workspaceItemId)
    if (run.owner?.kind === 'storyboard') return linked(projectId, { kind: 'storyboard', id: run.owner.bookId })
    const workflow = await d.workflows.getWorkflowRepository().getWorkflow(run.workflowId), workspaceItemId = await d.projects.canvasWorkspaceItemId(workflow.projectId)
    if (!workspaceItemId) return fail()
    await d.projects.assertTask(projectId, workspaceItemId)
  }
  const fileOriginal = async (input: NativeMediaObservationRequest, ref: NativeObservationSourceRef, path: string, mediaKind: NativeObservationOriginal['mediaKind'], mimeType: string, options: { roots?: readonly string[]; sha256?: string; sizeBytes?: number } = {}): Promise<NativeObservationOriginal> => {
    const verified = await inspectCreativeLocalOriginal(input.artifactId ?? ref.id, path, { ...options, sha256: input.expectedContentHash })
    const verify = () => inspectCreativeLocalOriginal(verified.id, path, { ...options, sha256: verified.sha256, sizeBytes: verified.sizeBytes })
    if (mediaKind === 'video') {
      const facts = await inspectVideoInputFile(path, 'Video')
      return { ref, mediaKind, mimeType, contentHash: verified.sha256, sizeBytes: verified.sizeBytes, sampleFrame: async seconds => {
        if (!facts.durationSeconds || seconds >= facts.durationSeconds) return fail()
        await verify()
        const frame = await extractNativeVideoFrame(path, seconds)
        await verify()
        return frame
      } }
    }
    return { ref, mediaKind, mimeType, contentHash: verified.sha256, sizeBytes: verified.sizeBytes, readBytes: async () => { await verify(); const bytes = await readBoundedRegularFile(path, 8 * 1024 * 1024); await verify(); return bytes } }
  }
  return new NativeMediaObservation({
    authorize: async input => {
      await d.projects.requireProject(input.scope.projectId)
      if ((await d.projects.session(input.scope.sessionId)).projectId !== input.scope.projectId) return fail()
    },
    readOriginal: async input => {
      const { source, scope } = input
      if (source.kind === 'director_export' || source.kind === 'animation_render') {
        try {
          // Use the same read-only provenance proof as delivery. An authorized
          // render does not grant access to unrelated Library entries or writes.
          let proof
          try { proof = await renderProofs.getNativeRenderOriginalProof!({ source: { kind: source.kind, id: source.id }, scope }) }
          catch (error) { if (error instanceof WorkbenchInputError) return fail(); throw error }
          if (proof.sourceRef.kind !== source.kind || proof.sourceRef.id !== source.id
            || proof.ownerId !== source.parentId || proof.sourceRevision !== source.revision
            || proof.original.id !== proof.contentId || proof.original.sha256 !== input.expectedContentHash) return fail()
          const resolved = await d.core.getWorkbenchLibraryService().managed.resolve(proof.contentId)
          if (resolved.content.id !== proof.contentId || resolved.content.sha256 !== proof.original.sha256
            || resolved.content.sizeBytes !== proof.original.sizeBytes || !['image', 'video'].includes(resolved.content.contentKind)) return fail()
          return await fileOriginal(input, { ...source, parentId: proof.ownerId, revision: proof.sourceRevision }, resolved.filePath,
            resolved.content.contentKind as 'image' | 'video', resolved.content.mimeType, { sizeBytes: proof.original.sizeBytes })
        } catch (error) {
          // This exact path only reads native records and existing local files.
          // A missing original is a known failed observation, with no business
          // side effect; other I/O and service errors retain their classification.
          if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
            const code = 'native_observation_original_missing', messageZh = '该渲染的真实原件文件缺失，请核对原渲染记录；尚未观察媒体内容。', messageEn = 'The exact render original file is missing; no media content was observed.'
            throw new KnownToolRejectionError(code, `${messageZh} ${messageEn}`, 'failed', [{ code, category: 'observation', path: '$.source', operationId: scope.operationId, messageZh, messageEn, effect: 'none', recovery: 'after_reread' }])
          }
          throw error
        }
      }
      if (source.kind === 'generation_run') {
        const run = await host.queries.requireRun(source.id)
        await runOwner(scope.projectId, run)
        if (run.status !== 'succeeded' || source.revision === undefined || source.revision !== run.revision || !input.artifactId || !run.artifactIds.includes(input.artifactId)) return fail()
        const matches = (await host.queries.getArtifacts(run.id)).filter(item => item.id === input.artifactId), artifact = matches[0]
        if (matches.length !== 1 || !artifact || artifact.runId !== run.id || artifact.workflowId !== run.workflowId || artifact.nodeId !== run.nodeId || artifact.mediaKind !== run.mediaKind || artifact.availability !== 'available' || !['image', 'video', 'audio'].includes(artifact.mediaKind) || artifact.contentIdentity !== `sha256:${input.expectedContentHash}`) return fail()
        const path = await createControlledGenerationArtifactPathResolver(d.core.getVideoToolDataDir())(artifact)
        if (!path) return fail()
        const mimeType = typeof artifact.metadata.mimeType === 'string' ? artifact.metadata.mimeType : ''
        return fileOriginal(input, { ...source, revision: run.revision }, path, artifact.mediaKind as NativeObservationOriginal['mediaKind'], mimeType)
      }
      if (source.kind === 'image_task') {
        if (!source.parentId || !input.artifactId) return fail()
        await d.projects.assertTask(scope.projectId, source.parentId)
        const task = (await d.core.getImageTaskCoordinator().list()).find(item => item.id === source.id)
        if (!task || task.status !== 'succeeded' || task.request.origin.kind !== 'chat' || task.request.origin.workspaceItemId !== source.parentId || !task.result?.artifactIds.includes(input.artifactId)) return fail()
        const artifact = await d.core.lookupImageArtifact(input.artifactId)
        if (!artifact || artifact.taskId !== task.id || artifact.contentHash !== input.expectedContentHash) return fail()
        return fileOriginal(input, source, artifact.filePath, 'image', artifact.mimeType, { roots: [join(d.core.getVideoToolDataDir(), 'generated-results', 'images'), join(d.core.getVideoToolDataDir(), 'image-artifacts')], sizeBytes: artifact.sizeBytes })
      }
      if (source.kind === 'video_task') {
        if (!source.parentId) return fail()
        await d.projects.assertTask(scope.projectId, source.parentId)
        const coordinator = d.core.getVideoTaskCoordinator(), task = (await d.core.readVideoToolData()).tasks.find(item => item.id === source.id)
        if (!task || task.hidden || task.origin?.kind !== 'quick_generate' || task.conversationId !== source.parentId || task.origin.conversationId !== source.parentId || task.status !== 'succeeded' || task.localSaveStatus === 'pending' || task.localSaveStatus === 'failed') return fail()
        const artifact = await coordinator.resolveMediaArtifact(task.id)
        if (!artifact) return fail()
        return fileOriginal(input, source, artifact.filePath, 'video', artifact.mimeType, { roots: [join(d.core.getVideoToolDataDir(), 'generated-results')] })
      }
      if (source.kind === 'library_entry') {
        await linked(scope.projectId, { kind: 'library_entry', id: source.id })
        const library = d.core.getWorkbenchLibraryService(); await library.initialize()
        const stored = await library.sources.requireEntry(source.id), placement = stored.placements.find(item => item.id === source.parentId && item.scope.kind === 'local' && !item.deletedAt)
        if (!placement || placement.revision !== input.expectedPlacementRevision || stored.entry.revision !== input.expectedEntryRevision || source.revision !== undefined && source.revision !== stored.entry.revision || stored.entry.availability !== 'available' || !['image', 'video', 'audio'].includes(stored.entry.contentKind)) return fail()
        const resolved = await library.sources.resolveLocal(stored.entry)
        if (!('filePath' in resolved)) return fail()
        return fileOriginal(input, { ...source, revision: stored.entry.revision }, resolved.filePath, stored.entry.contentKind as NativeObservationOriginal['mediaKind'], resolved.mimeType, { sizeBytes: resolved.sizeBytes })
      }
      return fail()
    },
  })
}
