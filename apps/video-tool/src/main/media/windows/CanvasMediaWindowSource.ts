import { createHash } from 'node:crypto'
import { lstat, realpath } from 'node:fs/promises'
import { isAbsolute, relative, sep } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { type GenerationArtifact, generationOwnerForExecution } from '@hoodmagic/generation-core'
import type { VideoPrimarySourceIdentity, WorkflowDocument, WorkflowNode } from '@hoodmagic/video-core'
import { getAssetLibraryKind, migrateVideoAnnotationPrompt, resolveCanvasInputBinding } from '@hoodmagic/video-core'
import type { OpenCanvasMediaWindowRequest } from '../../../shared/ipc/canvasMediaWindow'
import { parseManagedContentLocator } from '../../../shared/workbench/managedContentLocator'
import { sha256LocalFile } from '../../assets/LocalAssetUploadByteVerification'
import { inspectVideoInputFile } from '../../assets/VideoInputMediaFacts'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import { createControlledGenerationArtifactPathResolver } from '../../features/generation/sqlite/ControlledGenerationArtifactPathResolver'
import {
  type ManagedImageInputContent,
  ManagedImageInputStoreError,
} from '../../features/generation/image/ManagedImageInputStore'
import { readBoundedRegularFile } from '../../images/readBoundedRegularFile'
import { toControlledImageArtifactUrl } from '../../images/registerImageArtifactProtocol'
import { MAX_IMAGE_BINARY_BYTES, validateImageBinary } from '../../images/validateImageBinary'
import { managedContentUrl } from '../../workbench/library/ManagedContentStore'
import { toControlledMediaArtifactUrl } from '../registerMediaArtifactProtocol'
import { retainLegacyCanvasVideoInput } from './CanvasMediaWindowLegacyVideoInput'
import { canvasMediaFingerprint, canvasMediaFail as fail, type ResolvedCanvasMedia } from './CanvasMediaWindowService'

const SHA = /^[a-f0-9]{64}$/u
/** Authored fields/inputs only. Moving a node or selecting a newer output does not conflict with an editor draft. */
export function canvasMediaTargetFingerprint(workflow: WorkflowDocument, node: WorkflowNode): string {
  const {
    selectedRunId: _run,
    selectedOutputId: _output,
    selection: _selection,
    stale: _stale,
    ...data
  } = node.data as Record<string, unknown>
  return canvasMediaFingerprint({
    type: node.type,
    data,
    incoming: workflow.edges.filter((edge) => edge.targetNodeId === node.id).sort((a, b) => a.id.localeCompare(b.id)),
  })
}
function sourceOwnedNode(node: WorkflowNode, source: OpenCanvasMediaWindowRequest['source']): string {
  if (node.type === 'image_result' && 'binding' in node.data) {
    if (
      source.kind !== 'generation_artifact' ||
      source.runId !== node.data.binding.runId ||
      source.artifactId !== node.data.binding.artifactId
    )
      return fail('The result node does not own this pinned artifact.')
    return node.data.binding.sourceNodeId
  }
  return node.id
}
export function createCanvasMediaSourceResolver(options: {
  core: MainCoreRuntime
  workflows: MainWorkflowRuntime
  readGenerationImage?: (artifact: GenerationArtifact) => Promise<Uint8Array>
  /** Tool preflight resolves retained originals without registering or downloading inputs. */
  allowInputPersistence?: boolean
  managedInputRole?: 'image' | 'mask'
}) {
  const { core, workflows } = options
  const controlledPath = createControlledGenerationArtifactPathResolver(core.getVideoToolDataDir())
  const image = async (
    bytes: Uint8Array,
    expectedHash: string,
    url: string,
    title: string,
  ): Promise<ResolvedCanvasMedia> => {
    if (!SHA.test(expectedHash) || createHash('sha256').update(bytes).digest('hex') !== expectedHash)
      return fail('The Canvas image original failed its content identity check.')
    const checked = await validateImageBinary(bytes, { maxBytes: MAX_IMAGE_BINARY_BYTES })
    return {
      kind: 'image',
      bytes: checked.bytes,
      mimeType: checked.mimeType,
      revision: expectedHash,
      mediaUrl: url,
      title,
      width: checked.width,
      height: checked.height,
      workflowRevision: 0,
      availability: 'available',
    }
  }
  const video = async (
    filePath: string | undefined,
    primarySource: VideoPrimarySourceIdentity | undefined,
    expectedHash: string | undefined,
    url: string,
    title: string,
    managed = false,
  ): Promise<ResolvedCanvasMedia> => {
    if (!filePath) return fail('The Canvas video original is missing.')
    if (!managed) {
      const canonical = await realpath(filePath),
        roots = [core.getLocalAssetResultsDir(), core.getGeneratedVideoResultsDir()]
      const allowed = await Promise.all(
        roots.map(async (root) => {
          const path = relative(await realpath(root).catch(() => root), canonical)
          return !path || (!isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`))
        }),
      )
      const stat = await lstat(filePath)
      if (!allowed.some(Boolean) || !stat.isFile() || stat.isSymbolicLink())
        return fail('The Canvas video original is outside managed media storage.')
    }
    const facts = await inspectVideoInputFile(filePath, 'Video')
    const revision = await sha256LocalFile(filePath, facts.sizeBytes)
    if (expectedHash && expectedHash !== revision)
      return fail('The Canvas video original failed its content identity check.')
    return {
      kind: 'video',
      filePath,
      primarySource,
      revision,
      mediaUrl: url,
      title,
      width: facts.width,
      height: facts.height,
      durationSeconds: facts.durationSeconds,
      workflowRevision: 0,
      availability: 'available',
    }
  }
  return async (request: OpenCanvasMediaWindowRequest): Promise<ResolvedCanvasMedia> => {
    const data = await core.readVideoToolData()
    const items = data.workspaceItems.filter(item => item.id === request.workspaceItemId), item = items[0]
    if (items.length !== 1 || item?.kind !== 'canvas' || data.workspaceItems.filter(candidate => candidate.kind === 'canvas' && candidate.workflowOwnerId === item.workflowOwnerId).length !== 1)
      return fail('The originating Canvas project is unavailable. Your draft is retained.')
    const workflow = await workflows.getWorkflowRepository().getWorkflow(request.workflowId)
    if (workflow.projectId !== item.workflowOwnerId) return fail('The workflow does not belong to this Canvas.')
    const node = workflow.nodes.find((candidate) => candidate.id === request.nodeId)
    if (!node) return fail('The originating Canvas node is unavailable. Your draft is retained.')
    let sourceNodeId = sourceOwnedNode(node, request.source)
    const source = request.source
    const host = workflows.getGenerationRuntimeHost()
    let resolved: ResolvedCanvasMedia
    if (source.kind === 'generation_artifact') {
      const run = await host.queries.getRun(source.runId)
      if (
        !run ||
        run.status !== 'succeeded' ||
        run.workflowId !== workflow.id ||
        run.nodeId !== sourceNodeId ||
        !run.artifactIds.includes(source.artifactId)
      )
        return fail('The generation source does not belong to this Canvas node.')
      const graph = run.graphSnapshot
      if (!run.owner && (!graph || graph.workflowId !== workflow.id || graph.targetNodeId !== sourceNodeId))
        return fail('The generation source has no authoritative Canvas owner.')
      const owner = generationOwnerForExecution(
        run.owner ?? {
          kind: 'canvas',
          workspaceItemId: request.workspaceItemId,
          workflowId: workflow.id,
          nodeId: sourceNodeId,
        },
        run,
      )
      if (
        owner.kind !== 'canvas' ||
        owner.workspaceItemId !== request.workspaceItemId ||
        owner.workflowId !== workflow.id ||
        owner.nodeId !== sourceNodeId
      )
        return fail('The generation source does not belong to this Canvas.')
      const matches = (await host.queries.getArtifacts(run.id)).filter((item) => item.id === source.artifactId)
      const artifact = matches[0]
      if (
        matches.length !== 1 ||
        !artifact ||
        artifact.runId !== run.id ||
        artifact.nodeId !== sourceNodeId ||
        artifact.workflowId !== workflow.id ||
        artifact.availability !== 'available' ||
        artifact.mediaKind !== run.mediaKind ||
        !['image', 'video'].includes(artifact.mediaKind)
      )
        return fail('The exact Canvas generation artifact is unavailable.')
      const hash = /^sha256:([a-f0-9]{64})$/u.exec(artifact.contentIdentity)?.[1]
      if (
        !hash ||
        [artifact.metadata.contentHash, artifact.metadata.sha256].some((value) => value !== undefined && value !== hash)
      )
        return fail('The Canvas generation original has no verified content identity.')
      if (artifact.mediaKind === 'image') {
        const bytes = options.readGenerationImage
          ? await options.readGenerationImage(artifact)
          : await core
              .resolveManagedImageInput(hash)
              .then((content) => content.bytes)
              .catch(async () => {
                const path = await controlledPath(artifact)
                if (!path) return fail('The Canvas generation image original is missing.')
                return readBoundedRegularFile(path, MAX_IMAGE_BINARY_BYTES)
              })
        resolved = await image(
          bytes,
          hash,
          `hoodmagic-image://generation-content/${hash}`,
          typeof run.inputSnapshot.prompt === 'string' ? run.inputSnapshot.prompt : '',
        )
        // Transferred content is served by its existing controlled workbench locator.
        if (artifact.locator?.kind === 'controlled_local' && artifact.locator.url.includes('://workbench/'))
          resolved.mediaUrl = artifact.locator.url
      } else {
        const managed = artifact.locator.kind === 'controlled_local' && parseManagedContentLocator(artifact.locator.url)
        // A transfer retains a workbench original, not a generated-video
        // manifest. Resolve the positively verified locator without pretending
        // it is a native materializer ID or widening the permitted file roots.
        const filePath = managed
          ? await controlledPath(artifact)
          : (await core.resolveVideoGenerationArtifact(artifact.id, artifact.contentIdentity))?.filePath
        resolved = await video(
          filePath,
          source,
          hash,
          managed && artifact.locator.kind === 'controlled_local'
            ? artifact.locator.url
            : toControlledMediaArtifactUrl(artifact.id),
          '',
          !!managed,
        )
      }
      resolved.modelConfigId =
        typeof run.configurationSnapshot.modelConfigId === 'string'
          ? run.configurationSnapshot.modelConfigId
          : undefined
    } else if (source.kind === 'image_artifact') {
      const artifact = data.imageArtifacts.find((item) => item.id === source.artifactId)
      const task = artifact && data.imageTasks.find((item) => item.id === artifact.taskId)
      const origin = task?.request.origin
      if (node.type === 'image_result' && 'source' in node.data) {
        const pinned = node.data.source,
          snapshot = node.data.snapshot
        if (
          !artifact ||
          origin?.kind !== 'workflow' ||
          pinned.artifactId !== source.artifactId ||
          snapshot.id !== source.artifactId ||
          snapshot.taskId !== task?.id ||
          snapshot.outputId !== artifact.outputId ||
          (snapshot.contentHash && snapshot.contentHash !== artifact.contentHash) ||
          (pinned.kind === 'image_node_run' &&
            (pinned.workflowId !== workflow.id ||
              pinned.runId !== origin.runId ||
              pinned.outputId !== artifact.outputId))
        )
          return fail('The legacy image result does not belong to this pinned Canvas artifact.')
        sourceNodeId = origin.nodeId
        if (!workflow.nodes.some((candidate) => candidate.id === sourceNodeId && candidate.type === 'image_generation'))
          return fail('The original Canvas image node is unavailable.')
      }
      if (
        !artifact ||
        !task ||
        origin?.kind !== 'workflow' ||
        origin.workflowId !== workflow.id ||
        origin.nodeId !== sourceNodeId ||
        !task.result?.artifactIds.includes(artifact.id)
      )
        return fail('The legacy image source does not belong to this Canvas node.')
      const legacyRun = await workflows
        .getWorkflowRepository()
        .getRun(workflow.id, origin.runId)
        .catch(() => undefined)
      const nativeRun = !legacyRun ? await host.queries.getRun(origin.runId) : undefined
      if (
        !(
          legacyRun?.mediaKind === 'image' &&
          legacyRun.status === 'succeeded' &&
          legacyRun.nodeId === sourceNodeId &&
          legacyRun.output?.artifacts.some((item) => item.source.artifactId === artifact.id)
        ) &&
        !(
          nativeRun?.mediaKind === 'image' &&
          nativeRun.status === 'succeeded' &&
          nativeRun.workflowId === workflow.id &&
          nativeRun.nodeId === sourceNodeId &&
          nativeRun.owner?.kind === 'canvas' &&
          nativeRun.owner.workspaceItemId === request.workspaceItemId
        )
      )
        return fail('The legacy image has no authoritative successful Canvas run.')
      resolved = await image(
        await core.getImageReferenceStagingService().readOwnedArtifact(artifact),
        artifact.contentHash,
        toControlledImageArtifactUrl(artifact.id),
        task.request.prompt,
      )
      resolved.modelConfigId = task.request.modelConfigId
    } else if (source.kind === 'video_task') {
      const task = data.tasks.find((item) => item.id === source.taskId)
      if (node.type === 'video_result') {
        const pinned = node.data.source
        if (
          !task ||
          task.origin?.kind !== 'workflow' ||
          (pinned.kind === 'node_run'
            ? pinned.workflowId !== workflow.id || pinned.runId !== task.origin.runId
            : pinned.taskId !== task.id)
        )
          return fail('The legacy video result does not belong to this pinned Canvas task.')
        sourceNodeId = task.origin.nodeId
        if (!workflow.nodes.some((candidate) => candidate.id === sourceNodeId && candidate.type === 'video_generation'))
          return fail('The original Canvas video node is unavailable.')
      }
      if (
        !task ||
        task.status !== 'succeeded' ||
        task.origin?.kind !== 'workflow' ||
        task.origin.projectId !== workflow.projectId ||
        task.origin.workflowId !== workflow.id ||
        task.origin.nodeId !== sourceNodeId
      )
        return fail('The legacy video source does not belong to this Canvas node.')
      const run = await workflows
        .getWorkflowRepository()
        .getRun(workflow.id, task.origin.runId)
        .catch(() => undefined)
      if (
        !run ||
        run.mediaKind !== 'video' ||
        run.status !== 'succeeded' ||
        run.nodeId !== sourceNodeId ||
        run.taskId !== task.id
      )
        return fail('The legacy video has no authoritative successful Canvas run.')
      resolved = await video(
        task.localFilePath,
        source,
        undefined,
        toControlledMediaArtifactUrl(task.id),
        task.prompt ?? '',
      )
      // Canonical execution consumes a retained local Asset identity. The
      // window's public source remains the exact Canvas-owned legacy task;
      // annotation/model/reference state does not enter Chat submission/store.
      const retained = await retainLegacyCanvasVideoInput({
        core,
        workspaceItemId: request.workspaceItemId,
        workflowId: workflow.id,
        nodeId: sourceNodeId,
        runId: run.id,
        taskId: task.id,
        filePath: resolved.filePath!,
        revision: resolved.revision,
        createdAt: task.completedAt ?? task.updatedAt,
      })
      resolved.primarySource = { kind: 'asset', assetId: retained.id }
      resolved.filePath = retained.localFilePath
      resolved.modelConfigId = task.modelConfigId
    } else if (source.kind === 'asset') {
      const asset = data.assetCache.items.find((item) => item.id === source.assetId)
      const nodeData = node.data as Record<string, unknown>
      const existingTargetId = request.target.kind === 'existing' ? request.target.nodeId : undefined
      const retainedEdge = existingTargetId
        ? workflow.edges.find(
            (edge) =>
              edge.targetNodeId === existingTargetId &&
              edge.sourceNodeId === node.id &&
              edge.binding?.mode === 'asset' &&
              edge.binding.assetId === source.assetId &&
              edge.binding.sourceNodeId === node.id,
          )
        : undefined
      const bound =
        !!retainedEdge ||
        nodeData.assetId === source.assetId ||
        (nodeData.sourceAsset as { assetId?: string } | undefined)?.assetId === source.assetId ||
        ((nodeData.primarySource as VideoPrimarySourceIdentity | undefined)?.kind === 'asset' &&
          (nodeData.primarySource as { assetId: string }).assetId === source.assetId) ||
        (Array.isArray(nodeData.invocationInputs) &&
          nodeData.invocationInputs.some(
            (input) => input.role === 'image' && input.kind === 'asset' && input.assetId === source.assetId,
          ))
      if (
        !bound ||
        !asset ||
        asset.status !== 'Active' ||
        !['Image', 'Video'].includes(asset.assetType) ||
        !asset.contentHash ||
        !SHA.test(asset.contentHash)
      )
        return fail('The asset is not a verified original bound to this Canvas node.')
      if (asset.assetType === 'Image') {
        if (getAssetLibraryKind(asset) === 'local' && asset.assetUrl === toControlledImageArtifactUrl(asset.id)) {
          // The local library already owns a controlled original. Preview and
          // live session verification must not copy it into generation storage.
          // Imported nested originals use a different protocol and keep their
          // existing managed-input path; artifact protocol roots stay unchanged.
          const original = await core.lookupImageArtifact(asset.id)
          if (
            !original ||
            original.id !== asset.id ||
            original.contentHash !== asset.contentHash ||
            original.contentIdentity !== `sha256:${asset.contentHash}` ||
            (asset.mimeType !== undefined && original.mimeType !== asset.mimeType) ||
            (asset.sizeBytes !== undefined && original.sizeBytes !== asset.sizeBytes)
          )
            return fail('The Canvas image original failed its content identity check.')
          resolved = await image(
            await core.getImageReferenceStagingService().readOwnedArtifact(original),
            asset.contentHash,
            toControlledImageArtifactUrl(original.id),
            asset.name,
          )
        } else if (getAssetLibraryKind(asset) === 'public_url') {
          // A cloud asset can already have the exact retained original from
          // generation or a previous download. Verify its live authority first;
          // opening it must not depend on downloading the same bytes again.
          const authoritative = await core.resolveAuthoritativeImageAsset(asset.id)
          if (
            !authoritative?.remoteUrl ||
            authoritative.id !== asset.id ||
            authoritative.contentHash !== asset.contentHash ||
            authoritative.contentIdentity !== `sha256:${asset.contentHash}` ||
            authoritative.remoteUrl !== new URL(asset.assetUrl).href ||
            authoritative.mimeType !== asset.mimeType ||
            authoritative.sizeBytes !== asset.sizeBytes
          )
            return fail('The Canvas image original failed its content identity check.')
          let content: ManagedImageInputContent
          try {
            content = await core.resolveManagedImageInput(asset.contentHash)
          } catch (error) {
            // A corrupt or inaccessible original must not be concealed by a
            // download fallback. Only a genuinely absent retained file is cold.
            if (!(error instanceof ManagedImageInputStoreError) || error.code !== 'managed_image_input_missing')
              throw error
            if (options.allowInputPersistence === false)
              return fail('Retain the exact image original before preparing this operation.')
            const binding = await core.getImageGenerationRuntime().persistInput({ kind: 'asset', assetId: asset.id })
            if (binding.inputId !== asset.contentHash)
              return fail('The Canvas image original failed its content identity check.')
            content = await core.resolveManagedImageInput(asset.contentHash)
          }
          if (
            content.descriptor.inputId !== asset.contentHash ||
            content.descriptor.contentHash !== asset.contentHash ||
            content.descriptor.contentIdentity !== authoritative.contentIdentity ||
            content.descriptor.mimeType !== authoritative.mimeType ||
            content.descriptor.sizeBytes !== authoritative.sizeBytes
          )
            return fail('The Canvas image original failed its content identity check.')
          resolved = await image(
            content.bytes,
            asset.contentHash,
            `hoodmagic-image://generation-content/${asset.contentHash}`,
            asset.name,
          )
        } else {
          const inputId = options.allowInputPersistence === false
            ? asset.contentHash
            : (await core.getImageGenerationRuntime().persistInput({ kind: 'asset', assetId: asset.id })).inputId
          const content = await core.resolveManagedImageInput(inputId)
          resolved = await image(
            content.bytes,
            asset.contentHash,
            `hoodmagic-image://generation-content/${inputId}`,
            asset.name,
          )
        }
      } else
        resolved = await video(
          asset.localFilePath,
          source,
          asset.contentHash,
          toControlledMediaArtifactUrl(asset.id),
          asset.name,
        )
    } else if (source.kind === 'managed_input') {
      if (
        node.type !== 'image_generation' ||
        node.data.functionMode !== 'image_editor' ||
        !node.data.invocationInputs?.some(
          (input) => input.kind === 'managed_input' && input.role === (options.managedInputRole ?? 'image') && input.inputId === source.inputId,
        )
      )
        return fail('The managed image input does not belong to this Canvas editor.')
      const content = await core.resolveManagedImageInput(source.inputId)
      resolved = await image(
        content.bytes,
        content.descriptor.contentHash,
        `hoodmagic-image://generation-content/${source.inputId}`,
        node.data.prompt ?? '',
      )
      resolved.modelConfigId = node.data.modelConfigId
    } else {
      const reference = { snapshotId: source.snapshotId, outputId: source.outputId }
      const original = await core.getWorkbenchProjectRuntime().results.original(workflow.id, reference)
      const { snapshot, output } = original
      const importedTargetId = request.target.kind === 'existing' ? request.target.nodeId : undefined
      const fixedImported = workflow.edges.some(
        (edge) =>
          edge.sourceNodeId === node.id &&
          edge.targetNodeId === importedTargetId &&
          edge.binding?.mode === 'imported' &&
          edge.binding.sourceNodeId === node.id &&
          edge.binding.snapshotId === source.snapshotId &&
          edge.binding.outputId === source.outputId,
      )
      if (
        snapshot.workspaceItemId !== request.workspaceItemId ||
        snapshot.workflowId !== workflow.id ||
        (!fixedImported &&
          (node.type === 'imported_result'
            ? !isDeepStrictEqual(node.data.reference, reference)
            : snapshot.sourceNodeId !== node.id)) ||
        output.content.kind !== 'managed' ||
        !['image', 'video'].includes(output.mediaKind)
      )
        return fail('The imported original does not belong to this Canvas node.')
      const content = output.content
      if (output.mediaKind === 'image')
        resolved = await image(
          await readBoundedRegularFile(original.filePath, MAX_IMAGE_BINARY_BYTES),
          content.sha256,
          managedContentUrl(content.contentId),
          output.name,
        )
      else {
        const asset = original.asset
        const primarySource =
          asset?.status === 'Active' && asset.assetType === 'Video' && asset.contentHash === content.sha256
            ? { kind: 'asset' as const, assetId: asset.id }
            : undefined
        resolved = await video(
          original.filePath,
          primarySource,
          content.sha256,
          managedContentUrl(content.contentId),
          output.name,
          true,
        )
      }
    }
    resolved.workflowRevision = workflow.revision
    resolved.sourceNodeId = sourceNodeId
    if (request.target.kind === 'existing') {
      const targetId = request.target.nodeId
      const target = workflow.nodes.find((candidate) => candidate.id === targetId)
      if (resolved.kind === 'video') {
        if (
          target?.type !== 'video_generation' ||
          target.data.functionMode !== 'video_editor' ||
          target.data.generationMode !== 'edit' ||
          !resolved.primarySource ||
          !isDeepStrictEqual(target.data.primarySource, resolved.primarySource)
        )
          return fail('The existing Canvas video target has a different primary source or type.')
        resolved.annotationSourceFingerprint = canvasMediaFingerprint({
          primarySource: target.data.primarySource,
          primarySourceNodeId: target.data.primarySourceNodeId,
          primaryEdges: workflow.edges
            .filter(
              (edge) =>
                edge.targetNodeId === target.id &&
                edge.sourceNodeId === target.data.primarySourceNodeId &&
                edge.sourceHandle === 'video',
            )
            .map((edge) => ({ sourceNodeId: edge.sourceNodeId, binding: edge.binding })),
        })
        resolved.initialDraft = {
          kind: 'video',
          operationDraft: {
            source: resolved.primarySource!,
            modelConfigId: target.data.modelConfigId ?? '',
            ...migrateVideoAnnotationPrompt(
              target.data.prompt ?? '',
              target.data.annotationDocument
                ? await core.getVideoAnnotationService().load(target.data.annotationDocument)
                : undefined,
              target.data.annotationPrompt,
            ),
            duration: target.data.duration,
            resolution: target.data.resolution,
            aspectRatio: target.data.ratio,
            outputFormat: target.data.outputFormat ?? 'mp4',
            direction: 'forward',
            referenceAssetIds: (target.data.operationReferenceAssets ?? []).map((asset) => asset.assetId),
            ...(target.data.annotationDocument ? { annotationDocument: target.data.annotationDocument } : {}),
            ...(target.data.editRange ? { editRange: target.data.editRange } : {}),
            ...(target.data.attachments ? { attachments: [...target.data.attachments] } : {}),
            generateAudio: target.data.generateAudio,
            watermark: target.data.watermark,
            enableWebSearch: target.data.enableWebSearch,
            returnLastFrame: target.data.returnLastFrame,
            ...(target.data.seed === undefined ? {} : { seed: target.data.seed }),
          },
        }
      } else {
        if (target?.type !== 'image_generation' || target.data.functionMode !== 'image_editor')
          return fail('The existing Canvas image target has a different type.')
        const input = target.data.invocationInputs?.find((input) => input.role === 'image')
        let bound = input
          ? !(input.kind === 'managed_input'
              ? input.contentHash !== resolved.revision
              : input.kind === 'generation_artifact'
                ? source.kind !== 'generation_artifact' ||
                  input.runId !== source.runId ||
                  input.artifactId !== source.artifactId
                : input.kind === 'asset'
                  ? source.kind !== 'asset' || input.assetId !== source.assetId
                  : source.kind !== 'image_artifact' || input.legacyArtifactId !== source.artifactId)
          : false
        if (!input) {
          const incoming = workflow.edges.filter(
            (edge) => edge.targetNodeId === targetId && edge.targetHandle === 'referenceImages',
          )
          const provenance = target.data.imageEditorSource
          if (provenance) {
            const identityMatches =
              source.kind === 'asset'
                ? provenance.assetId === source.assetId
                : source.kind === 'generation_artifact'
                  ? provenance.runId === source.runId && provenance.artifactId === source.artifactId
                  : source.kind === 'image_artifact'
                    ? provenance.artifactId === source.artifactId
                    : false
            bound =
              identityMatches &&
              [request.nodeId, sourceNodeId].includes(provenance.sourceNodeId) &&
              (provenance.edgeId
                ? incoming.length === 1 &&
                  incoming[0]?.id === provenance.edgeId &&
                  incoming[0]?.sourceNodeId === provenance.sourceNodeId
                : incoming.length === 0 &&
                  source.kind === 'asset' &&
                  target.data.sourceAsset?.assetId === source.assetId)
          } else if (
            source.kind === 'asset' &&
            target.data.sourceAsset?.assetId === source.assetId &&
            incoming.length === 0
          )
            bound = true
          else if (incoming.length === 1) {
            const edge = incoming[0]!,
              upstream = workflow.nodes.find((node) => node.id === edge.sourceNodeId)
            if (source.kind === 'asset')
              bound =
                edge.sourceNodeId === request.nodeId &&
                ((edge.binding?.mode === 'asset' &&
                  edge.binding.assetId === source.assetId &&
                  edge.binding.sourceNodeId === request.nodeId) ||
                  (upstream?.type === 'image_asset' && upstream.data.assetId === source.assetId) ||
                  (upstream?.type === 'image_generation' && upstream.data.sourceAsset?.assetId === source.assetId))
            else if (source.kind === 'imported_result') {
              const selected =
                edge.binding?.mode === 'imported'
                  ? edge.binding
                  : upstream?.type === 'imported_result'
                    ? upstream.data.reference
                    : upstream && 'importedSelection' in upstream
                      ? upstream.importedSelection
                      : undefined
              bound =
                edge.sourceNodeId === request.nodeId &&
                !!selected &&
                selected.snapshotId === source.snapshotId &&
                selected.outputId === source.outputId
            } else if (
              source.kind === 'image_artifact' &&
              upstream?.type === 'image_generation' &&
              edge.sourceNodeId === request.nodeId
            ) {
              const selectedRun = upstream.data.selectedRunId
                ? await workflows
                    .getWorkflowRepository()
                    .getRun(workflow.id, upstream.data.selectedRunId)
                    .catch(() => undefined)
                : undefined
              bound =
                selectedRun?.mediaKind === 'image' &&
                selectedRun.status === 'succeeded' &&
                selectedRun.nodeId === upstream.id &&
                !!selectedRun.output?.artifacts.some(
                  (item) =>
                    item.source.artifactId === source.artifactId &&
                    item.source.outputId === upstream.data.selectedOutputId,
                )
            } else if (source.kind === 'generation_artifact') {
              const binding = resolveCanvasInputBinding(workflow, edge)
              if (binding.ok && binding.sourceNodeId === sourceNodeId) {
                const selected =
                  binding.binding.mode === 'pinned'
                    ? binding.binding
                    : await host.queries.getSelection(workflow.id, binding.sourceNodeId)
                bound = selected?.runId === source.runId && selected?.artifactId === source.artifactId
              }
            }
          }
        }
        if (!bound) return fail('The existing Canvas image target has a different fixed source.')
        let mask: { base64: string; mimeType: 'image/png' } | undefined
        const maskInput = target.data.invocationInputs?.find((input) => input.role === 'mask')
        if (maskInput?.kind === 'managed_input')
          mask = {
            base64: Buffer.from((await core.resolveManagedImageInput(maskInput.inputId)).bytes).toString('base64'),
            mimeType: 'image/png',
          }
        resolved.initialDraft = {
          kind: 'image',
          modelConfigId: target.data.modelConfigId,
          prompt: target.data.prompt ?? '',
          size: target.data.size,
          quality: target.data.quality,
          outputFormat: target.data.outputFormat,
          ...(mask ? { mask } : {}),
        }
      }
      resolved.targetFingerprint = canvasMediaTargetFingerprint(workflow, target!)
      resolved.modelConfigId =
        resolved.kind === 'image' && target?.type === 'image_generation'
          ? target.data.modelConfigId
          : target?.type === 'video_generation'
            ? target.data.modelConfigId
            : resolved.modelConfigId
    }
    return resolved
  }
}
