import { resolveCreativeEditProject } from '../CreativeNativeObjectLocation'
import { readCreativeChatImageOriginals } from './CreativeChatImageOriginals'
import type { CreativeArtifactPresentation, CreativeArtifactRef } from '../../../shared/creative/artifacts'
import type { AnimationApi } from '../../../shared/animation/contracts'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import type { ChatTextService } from '../../workbench/chatText/ChatTextService'
import type { CreativeProjectService } from '../CreativeProjectService'
import { libraryIdentity, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { createControlledGenerationArtifactPathResolver } from '../../features/generation/sqlite/ControlledGenerationArtifactPathResolver'
import { lstat } from 'node:fs/promises'
import { creativeObjectLinks } from '../CreativeObjectIdentity'
import { creativeLocationFailure, resolveCreativeCanvasResult } from '../CreativeCanvasResultScope'
import { resolveAssetOriginal } from '../../assets/AssetOriginalResolver'

const safeMediaUrl = (url: string | undefined) => {
  if (!url) return undefined
  try { const parsed = new URL(url); return ['hoodmagic-image:', 'hoodmagic-media:', 'hoodmagic-workbench:'].includes(parsed.protocol) && !parsed.username && !parsed.password && !/^[^:]+:\/\/[^/?#]*@/u.test(url) ? url : undefined } catch { return undefined }
}
const title = (input: unknown, fallback: string) => typeof input === 'string' && input.trim() ? input.slice(0, 240) : fallback
const kinds = new Set(['document', 'task', 'workflow', 'canvas_node', 'chat_message', 'storyboard', 'director_scene', 'director_export', 'library_entry', 'library_folder', 'asset', 'template', 'generation_run', 'image_task', 'video_task', 'animation', 'edit_project', 'photocraft'])
type Dependencies = { projects: CreativeProjectService; core: MainCoreRuntime; workflows: MainWorkflowRuntime; animation: AnimationApi; editProjects?: Pick<import('../../editProjects/EditProjectService').EditProjectService, 'get'>; photoEditor?: Pick<import('../../photo-editor/PhotoEditorService').PhotoEditorService, 'assertProject' | 'get'>; chatText: ChatTextService }

/** Read-only card projection. Membership and original availability are rechecked on every read. */
export function createCreativeArtifactPresentation(d: Dependencies) {
  return async (projectId: string, refs: readonly CreativeArtifactRef[]): Promise<readonly CreativeArtifactPresentation[]> => {
    libraryIdentity(projectId)
    if (!Array.isArray(refs) || refs.length > 30) throw new WorkbenchInputError('creative_artifact_query_invalid', 'Read at most 30 result cards.')
    await d.projects.requireProject(projectId, false)
    const links = await d.projects.list('link', projectId), tasks = await d.projects.list('task', projectId)
    const output: CreativeArtifactPresentation[] = []
    for (const ref of refs) {
      libraryIdentity(ref?.id)
      if (!kinds.has(ref.kind) || ref.revision !== undefined && (!Number.isSafeInteger(ref.revision) || ref.revision < 0)) throw new WorkbenchInputError('creative_artifact_query_invalid', 'Choose an actual result identity and version.')
      const parentId = 'parentId' in ref ? ref.parentId : undefined
      if (parentId !== undefined) libraryIdentity(parentId)
      const matches = creativeObjectLinks(links, { kind: ref.kind, id: ref.id, ...(parentId !== undefined ? { parentId } : {}) })
      const link = matches[0]
      const task = ref.kind === 'task' ? tasks.find(task => task.value.workspaceItemId === ref.id && task.value.phase === 'committed') : undefined
      const document = ref.kind === 'document' ? await d.projects.get('document', ref.id) : undefined
      if (!link && !task && !['workflow', 'canvas_node'].includes(ref.kind) && !(document?.projectId === projectId && document.value.kind !== 'decision')) throw new WorkbenchInputError('creative_artifact_scope_invalid', 'The result is outside this project.')
      const base: CreativeArtifactPresentation = { ref, title: title(task?.value.title ?? link?.value.title, ref.kind), state: 'available', readOnly: link?.value.access === 'read', openable: true, ...(ref.revision !== undefined ? { sourceRevision: ref.revision } : {}) }
      const missing = (reasonCode: CreativeArtifactPresentation['reasonCode'] = 'object_missing'): CreativeArtifactPresentation => ({ ...base, state: 'unavailable', openable: false, reasonCode })
      try {
        if (!['workflow', 'canvas_node'].includes(ref.kind) && new Set(matches.map(match => match.value.parentId ?? null)).size > 1) throw creativeLocationFailure('creative_object_ambiguous')
        if (ref.kind === 'document') {
          const requestedVersion = ref.revision === undefined || document?.revision === ref.revision
          output.push(document && requestedVersion ? { ...base, title: title(document.value.title, 'Document'), mediaKind: 'text', text: typeof document.value.text === 'string' ? document.value.text.slice(0, 16000) : '', sourceRevision: document.revision } : missing('version_missing')); continue
        }
        if (ref.kind === 'task') {
          const item = (await d.core.readVideoToolData()).workspaceItems.find(item => item.id === ref.id)
          output.push(item ? { ...base, title: title(item.title, base.title) } : missing()); continue
        }
        if (ref.kind === 'edit_project') {
          if (parentId !== undefined) { output.push(missing()); continue }
          const project = await resolveCreativeEditProject(d, projectId, ref.id, ref.revision)
          output.push({ ...base, title: project.name, sourceRevision: ref.revision ?? project.revision })
          continue
        }
        if (ref.kind === 'photocraft') {
          if (!d.photoEditor || parentId !== undefined) { output.push(missing()); continue }
          d.photoEditor.assertProject(projectId)
          const document = await d.photoEditor.get(ref.id)
          if (document.id !== ref.id || (ref.revision !== undefined && ref.revision > document.revision)) { output.push(missing('version_missing')); continue }
          output.push({ ...base, title: document.title, sourceRevision: ref.revision ?? document.revision }); continue
        }
        if (ref.kind === 'animation') {
          const document = await d.animation.get(ref.id)
          if (document.deletedAt) { output.push({ ...base, title: document.content.title, state: 'trashed', openable: false, reasonCode: 'recycled' }); continue }
          if (ref.revision !== undefined && document.revision !== ref.revision && !(await d.animation.versions(ref.id)).some(version => version.revision === ref.revision)) { output.push(missing('version_missing')); continue }
          const render = (await d.animation.renders(ref.id)).find(render => render.state === 'succeeded' && (ref.revision === undefined || render.sourceRevision === ref.revision) && render.entryId)
          const preview = render?.entryId ? await libraryPreview(render.entryId) : undefined
          output.push({ ...base, title: document.content.title, sourceRevision: ref.revision ?? document.revision, ...(preview?.mediaUrl ? { mediaKind: render?.format === 'mp4' ? 'video' : 'image', mediaUrl: preview.mediaUrl } : {}) }); continue
        }
        if (ref.kind === 'storyboard') {
          const document = await d.core.getStoryboardRuntime().api.getStoryboardBook(ref.id)
          output.push({ ...base, title: document.book.title, sourceRevision: ref.revision ?? document.book.revision, ...(document.book.deletedAt ? { state: 'trashed', openable: false, reasonCode: 'recycled' } : {}) }); continue
        }
        if (ref.kind === 'director_scene') {
          const scene = await d.core.getDirectorRuntime().api.getDirectorScene(ref.id)
          output.push({ ...base, title: scene.content.title, sourceRevision: ref.revision ?? scene.revision, ...(scene.deletedAt ? { state: 'trashed', openable: false, reasonCode: 'recycled' } : {}) }); continue
        }
        if (ref.kind === 'director_export') {
          const exported = await d.core.getDirectorRuntime().api.getDirectorExport(ref.id)
          const preview = exported.state === 'completed' && exported.entryId ? await libraryPreview(exported.entryId) : undefined
          output.push({ ...base, title: title(preview?.title, 'Director'), state: exported.state === 'completed' ? preview ? 'available' : 'unavailable' : ['failed', 'cancelled'].includes(exported.state) ? 'unavailable' : 'processing', ...(preview ?? {}), ...(exported.state === 'completed' && !preview ? { reasonCode: 'original_missing' } : {}) }); continue
        }
        if (ref.kind === 'library_entry') {
          const preview = await libraryPreview(ref.id)
          output.push(preview ? { ...base, ...preview } : missing('original_missing')); continue
        }
        if (ref.kind === 'asset') {
          const library = d.core.getWorkbenchLibraryService(); await library.initialize()
          // Prepared aliases intentionally keep their original entry/placement
          // instead of creating a second legacy_asset source during catalog
          // sync. Read that persisted alias and verify its exact cached bytes;
          // a result card must not need a later list refresh or remote fetch.
          const asset = (await d.core.readVideoToolData()).assetCache.items.find(item => item.id === ref.id)
          if (asset?.librarySelection) {
            const selection = asset.librarySelection
            const stored = await library.sources.requireEntry(selection.entryId)
            const selected = stored.placements.find(placement => placement.id === selection.placementId && !placement.deletedAt && placement.scope.kind === selection.origin
              && (placement.scope.kind !== 'cloud' || placement.scope.connectionId === selection.connectionId))
            const mediaKind = asset.assetType === 'Image' ? 'image' : asset.assetType === 'Video' ? 'video' : asset.assetType === 'Audio' ? 'audio' : undefined
            if (asset.status !== 'Active' || asset.libraryKind !== 'local' || !selected || !mediaKind || !asset.localFilePath || !asset.contentHash || !asset.sizeBytes) { output.push(missing('original_missing')); continue }
            const original = await resolveAssetOriginal(asset, { managed: library.managed })
            if (original.sizeBytes <= 0 || !original.mimeType.startsWith(mediaKind + '/') || mediaKind === 'image' && !['image/png', 'image/jpeg', 'image/webp'].includes(original.mimeType)) { output.push(missing('original_missing')); continue }
            output.push({ ...base, title: title(asset.name, base.title), mediaKind, mediaUrl: `hoodmagic-${mediaKind === 'image' ? 'image' : 'media'}://artifact/${encodeURIComponent(asset.id)}` }); continue
          }
          const source = await library.dependencies.store.workbench({ type: 'findSource', input: { source: { kind: 'legacy_asset', assetId: ref.id } } })
          const preview = source ? await libraryPreview(source.entry.id) : undefined
          output.push(preview ? { ...base, ...preview } : missing('original_missing')); continue
        }
        if (ref.kind === 'template') {
          const detail = await d.core.getWorkbenchTemplateService().getWorkbenchTemplate(ref.id)
          output.push(detail ? { ...base, title: detail.template.title, ...(detail.prompt !== undefined ? { mediaKind: 'text', text: detail.prompt.slice(0, 16000) } : {}), ...(detail.template.deletedAt ? { state: 'trashed', openable: false, reasonCode: 'recycled' } : {}) } : missing()); continue
        }
        if (ref.kind === 'image_task') {
          const owner = ref.parentId ?? link?.value.parentId
          if (typeof owner !== 'string') { output.push(missing()); continue }
          await d.projects.assertTask(projectId, owner)
          const task = (await d.core.getImageTaskCoordinator().list()).find(task => task.id === ref.id)
          if (!task || task.request.origin.kind !== 'chat' || task.request.origin.workspaceItemId !== owner) { output.push(missing()); continue }
          if (ref.revision !== undefined) { output.push(missing('version_missing')); continue }
          const image = { ...base, title: title(task.request.prompt, 'Image'), mediaKind: 'image' as const }
          if (task.status === 'submission_unknown' || /submission_unknown|cancel(?:lation)?_unknown|interrupted_ambiguous/u.test(task.error?.code ?? '')) { output.push({ ...image, state: 'outcome_unknown' }); continue }
          if (task.status === 'failed' || task.status === 'cancelled') { output.push({ ...image, state: 'unavailable', reasonCode: task.status === 'failed' ? 'generation_failed' : 'generation_cancelled' }); continue }
          if (task.status !== 'succeeded') { output.push({ ...image, state: 'processing', reasonCode: 'not_completed' }); continue }
          const delivery = await readCreativeChatImageOriginals(d.core, task)
          const originals = delivery.originals.map(({ proof, outputIndex }) => ({ id: proof.id, outputIndex, mediaUrl: `hoodmagic-image://artifact/${encodeURIComponent(proof.id)}` }))
          const imageDelivery = { requestedCount: delivery.requestedCount, originals }
          output.push(originals[0] ? { ...image, mediaUrl: originals[0].mediaUrl, imageDelivery } : { ...image, state: 'unavailable', reasonCode: 'original_missing', imageDelivery }); continue
        }
        if (ref.kind === 'video_task') {
          const owner = ref.parentId ?? link?.value.parentId
          if (typeof owner !== 'string') { output.push(missing()); continue }
          await d.projects.assertTask(projectId, owner)
          const coordinator = d.core.getVideoTaskCoordinator(), task = (await d.core.readVideoToolData()).tasks.find(task => task.id === ref.id)
          if (!task || task.hidden || task.origin?.kind !== 'quick_generate' || task.conversationId !== owner || task.origin.conversationId !== owner) { output.push(missing()); continue }
          if (task.status !== 'succeeded' || task.localSaveStatus === 'pending') { output.push({ ...base, mediaKind: 'video', state: ['submission_unknown', 'interrupted'].includes(task.status) ? 'outcome_unknown' : ['failed', 'cancelled'].includes(task.status) ? 'unavailable' : 'processing', reasonCode: 'not_completed' }); continue }
          const original = await coordinator.resolveMediaArtifact(task.id)
          const info = original ? await lstat(original.filePath) : undefined
          const url = safeMediaUrl(task.localFileUrl)
          output.push(original && info?.isFile() && !info.isSymbolicLink() && info.size > 0 ? { ...base, title: title(task.prompt, 'Video'), mediaKind: 'video', ...(url ? { mediaUrl: url } : {}) } : missing('original_missing')); continue
        }
        if (ref.kind === 'chat_message') {
          const owner = ref.parentId ?? link?.value.parentId
          if (typeof owner !== 'string') { output.push(missing()); continue }
          await d.projects.assertTask(projectId, owner)
          const message = await d.chatText.get({ workspaceItemId: owner, messageId: ref.id })
          const version = ref.revision === undefined || message?.revision === ref.revision ? message : (await d.chatText.versions({ workspaceItemId: owner, messageId: ref.id })).find(item => item.revision === ref.revision)
          output.push(message && !message.deletedAt && version ? { ...base, title: title(version.text, 'Chat'), mediaKind: 'text', text: version.text.slice(0, 16000) } : missing('version_missing')); continue
        }
        if (ref.kind === 'generation_run') {
          const host = d.workflows.getGenerationRuntimeHost(), run = await host.queries.requireRun(ref.id)
          const next = { ...base, title: title(run.inputSnapshot.prompt, run.mediaKind), mediaKind: run.mediaKind }
          if (run.status !== 'succeeded') { output.push({ ...next, state: ['submission_unknown', 'interrupted'].includes(run.status) ? 'outcome_unknown' : ['failed', 'cancelled', 'expired'].includes(run.status) ? 'unavailable' : 'processing', reasonCode: 'not_completed' }); continue }
          const artifacts = await host.queries.getArtifacts(run.id), selected = artifacts.find(artifact => run.artifactIds.includes(artifact.id) && artifact.availability === 'available')
          if (!selected) { output.push({ ...next, state: 'unavailable', reasonCode: 'original_missing' }); continue }
          if (run.mediaKind === 'text') {
            const text = await host.resolveTextArtifact(selected)
            output.push(text?.trim() ? { ...next, text: text.slice(0, 16000) } : { ...next, state: 'unavailable', reasonCode: 'original_missing' }); continue
          }
          const file = await createControlledGenerationArtifactPathResolver(d.core.getVideoToolDataDir())(selected)
          const mediaUrl = selected.locator.kind === 'controlled_local' ? safeMediaUrl(selected.locator.url) : undefined
          output.push(file && mediaUrl ? { ...next, mediaUrl } : { ...next, state: 'unavailable', reasonCode: 'original_missing' }); continue
        }
        if (ref.kind === 'workflow' || ref.kind === 'canvas_node') {
          const { workflow: graph } = await resolveCreativeCanvasResult({ projects: d.projects, repository: d.workflows.getWorkflowRepository() }, { projectId, kind: ref.kind, id: ref.id, ...(parentId !== undefined ? { parentId } : {}), ...(ref.revision !== undefined ? { revision: ref.revision } : {}) })
          const node = ref.kind === 'canvas_node' ? graph.nodes.find(node => node.id === ref.id) : undefined
          // A legacy local ID can match stale links from another graph. Resolve
          // the native owner first, then take only its exact or parentless link.
          const resolvedLink = ref.kind === 'canvas_node' ? creativeObjectLinks(links, { kind: ref.kind, id: ref.id, parentId: graph.id })[0] ?? matches.find(candidate => candidate.value.parentId === undefined) : link
          const graphTitle = title(graph.name, title(resolvedLink?.value.title, ref.kind))
          const nodeTitle = node ? title('label' in node.data ? node.data.label : undefined, title('name' in node.data ? node.data.name : undefined, graphTitle)) : graphTitle
          output.push(ref.kind === 'canvas_node' && !node ? missing() : { ...base, readOnly: resolvedLink?.value.access === 'read', title: nodeTitle, sourceRevision: ref.revision ?? graph.revision }); continue
        }
        output.push(missing())
      } catch (error) { output.push(missing(error instanceof Error && 'detail' in error && (error.detail as { code?: string })?.code === 'creative_object_version_missing' ? 'version_missing' : 'object_missing')) }
    }
    return output

    async function libraryPreview(entryId: string): Promise<Pick<CreativeArtifactPresentation, 'title' | 'mediaKind' | 'text' | 'mediaUrl'> | undefined> {
      const library = d.core.getWorkbenchLibraryService(); await library.initialize()
      const stored = await library.sources.requireEntry(entryId), placement = stored.placements.find(item => item.scope.kind === 'local' && !item.deletedAt)
      if (!placement) return undefined
      const preview = await library.preview(entryId, placement.id)
      if (preview.entry.availability !== 'available' || preview.warning === 'missing-content' || preview.warning === 'unreadable-content') return undefined
      const mediaUrl = safeMediaUrl(preview.mediaUrl)
      return { title: preview.entry.title, ...(preview.kind !== 'file' ? { mediaKind: preview.kind } : {}), ...(preview.text !== undefined ? { text: preview.text.slice(0, 16000) } : {}), ...(mediaUrl ? { mediaUrl } : {}) }
    }
  }
}
