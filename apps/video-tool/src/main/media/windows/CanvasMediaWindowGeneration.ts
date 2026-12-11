import { isDeepStrictEqual } from 'node:util'
import type { GenerationRun, NodeRunCursor } from '@hoodmagic/generation-core'
import {
  type CanvasCatalogModelCapability,
  type CanvasGenerationNode,
  parseVideoOperationParameters,
  type WorkflowDocument,
  type WorkflowEdge,
  type WorkflowImageGenerationNode,
  type WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'
import sharp from 'sharp'
import {
  type CanvasMediaSubmission,
  type CanvasMediaWindowDraft,
  canvasMediaIdentifier,
  type OpenCanvasMediaWindowRequest,
} from '../../../shared/ipc/canvasMediaWindow'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import { CanvasGenerationApplicationService } from '../../features/generation/canvas/CanvasGenerationApplicationService'
import { CanvasGenerationBindingResolver } from '../../features/generation/canvas/CanvasGenerationBindingResolver'
import { CanvasGenerationPreflightService } from '../../features/generation/canvas/CanvasGenerationPreflightService'
import { CanvasImageInvocationBindingResolver } from '../../features/generation/canvas/CanvasImageInvocationBindingResolver'
import { createCanvasGenerationOwnerResolver } from '../../features/generation/canvas/CanvasGenerationOwnerResolver'
import { resolveGenerationCatalogCapability } from '../../features/generation/GenerationCatalogCapabilityResolver'
import { validateImageBinary } from '../../images/validateImageBinary'
import {
  type CanvasMediaGenerationCommand,
  canvasVideoEditFail,
  canvasVideoEditFailureReason,
  canvasMediaFail as fail,
  type ResolvedCanvasMedia,
  canvasMediaRecord as record,
} from './CanvasMediaWindowService'
import { canvasMediaTargetFingerprint } from './CanvasMediaWindowSource'

const rejected = (error: unknown): never => {
  throw Object.assign(error instanceof Error ? error : new Error('Canvas editor preflight failed.'), {
    canvasMediaRejected: true,
  })
}
function submissionFor(run: GenerationRun): CanvasMediaSubmission {
  const error = canvasVideoEditFailureReason(run.error)
  return {
    status:
      run.status === 'failed'
        ? 'failed'
        : run.status === 'submission_unknown' || (run.status === 'submitting' && !run.providerBinding)
          ? 'acceptance_unknown'
          : 'accepted',
    commandId: run.commandId,
    runId: run.id,
    taskId: run.id,
    workflowId: run.workflowId,
    nodeId: run.nodeId,
    runStatus: run.status,
    artifactIds: [...run.artifactIds],
    ...(error ? { error } : {}),
  }
}
/** Canvas graph semantics and existing Canvas preflight/command factory own all task and result writes. */
export function createCanvasMediaGeneration(options: {
  core: MainCoreRuntime
  workflows: MainWorkflowRuntime
  resolveSource(request: OpenCanvasMediaWindowRequest): Promise<ResolvedCanvasMedia>
  resolveCapability?: (node: CanvasGenerationNode) => Promise<CanvasCatalogModelCapability | undefined>
}) {
  const { core, workflows } = options,
    repository = workflows.getWorkflowRepository(),
    host = workflows.getGenerationRuntimeHost()
  const resolveOwner = createCanvasGenerationOwnerResolver(async () => (await core.readVideoToolData()).workspaceItems)
  const assertWorkflowOwner = async (workflow: WorkflowDocument, workspaceItemId: string) => {
    const { workspaceItems } = await core.readVideoToolData(), items = workspaceItems.filter(item => item.id === workspaceItemId), item = items[0]
    if (items.length !== 1 || item?.kind !== 'canvas' || item.workflowOwnerId !== workflow.projectId || workspaceItems.filter(candidate => candidate.kind === 'canvas' && candidate.workflowOwnerId === workflow.projectId).length !== 1) return fail('The Canvas workflow owner is unavailable or ambiguous.')
  }
  const getAsset = async (id: string) => {
    const asset = (await core.readVideoToolData()).assetCache.items.find(
      (item) => item.id === id && item.status === 'Active',
    )
    return asset ?? fail('A Canvas editing reference original is unavailable.')
  }
  const createPreflight = (getWorkflow: (workflowId: string, targetNodeId?: string) => Promise<WorkflowDocument>) =>
    new CanvasGenerationPreflightService({
      getWorkflow,
      resolveCatalogCapability:
        options.resolveCapability ??
        (async (node) =>
          resolveGenerationCatalogCapability(node, await core.getMediaConfigurationV5Service().listRuntimeCatalog())),
      bindings: new CanvasGenerationBindingResolver({
        queries: host.queries,
        resolveTextArtifact: host.resolveTextArtifact,
        getAsset,
        normalizeUploadedArtifact: (artifact, asset) => host.normalizeUploadedAssetArtifact(artifact, asset),
      }),
      imageInvocationBindings: new CanvasImageInvocationBindingResolver({
        queries: host.queries,
        resolveAsset: core.resolveAuthoritativeImageAsset,
        resolveManagedInput: core.resolveManagedImageInput,
        getLegacyArtifact: core.lookupImageArtifact,
        getLegacyRun: (workflowId, runId) => repository.getRun(workflowId, runId),
      }),
      resolveStaticAssetContentIdentity: async ({ assetId }) => {
        const asset = await getAsset(assetId).catch(() => undefined)
        return asset?.contentHash && /^[a-f0-9]{64}$/u.test(asset.contentHash)
          ? `sha256:${asset.contentHash}`
          : undefined
      },
      resolveAssetMediaKind: async ({ assetId }) => {
        const asset = await getAsset(assetId).catch(() => undefined)
        return asset?.contentHash && /^[a-f0-9]{64}$/u.test(asset.contentHash)
          ? (asset.assetType.toLowerCase() as 'image' | 'video' | 'audio')
          : undefined
      },
    })
  const executionWorkflow = async (id: string, target?: string) => {
    const workflow = await repository.getWorkflow(id)
    return workflow.nodes.some(
      (node) => node.type === 'imported_result' || ('importedSelection' in node && node.importedSelection),
    ) || workflow.edges.some((edge) => edge.binding?.mode === 'imported')
      ? core.getWorkbenchProjectRuntime().results.executionWorkflow(workflow, target)
      : workflow
  }
  const application = new CanvasGenerationApplicationService({
    preflight: createPreflight(executionWorkflow),
    generationHost: {
      startCanvas: async (command) => {
        const workflow = await repository.getWorkflow(command.workflowId)
        // Standard graph compilation remains unchanged; this independent
        // window boundary additionally persists an explicit, Main-derived owner.
        return host.startCanvas({
          ...command,
          owner: await resolveOwner(workflow, command.nodeId),
        })
      },
    },
  })
  const validateDraft = async (
    _request: OpenCanvasMediaWindowRequest,
    source: ResolvedCanvasMedia,
    input: unknown,
    generating: boolean,
  ): Promise<CanvasMediaWindowDraft> => {
    const raw = record(input)
    if (raw.kind !== source.kind) return fail('The Canvas editor type does not match its fixed source.')
    const fields = raw.kind === 'image' ? raw : record(raw.operationDraft)
    const allowed =
      raw.kind === 'image'
        ? ['kind', 'modelConfigId', 'prompt', 'size', 'quality', 'outputFormat', 'mask']
        : [
            'source',
            'modelConfigId',
            'prompt',
            'duration',
            'resolution',
            'aspectRatio',
            'outputFormat',
            'direction',
            'referenceAssetIds',
            'attachments',
            'annotationDocument',
            'annotationPrompt',
            'editRange',
            'generateAudio',
            'watermark',
            'cameraFixed',
            'seed',
            'enableWebSearch',
            'returnLastFrame',
          ]
    record(raw, raw.kind === 'image' ? allowed : ['kind', 'operationDraft'])
    record(fields, allowed)
    if (
      typeof fields.modelConfigId !== 'string' ||
      fields.modelConfigId.length > 256 ||
      typeof fields.prompt !== 'string' ||
      fields.prompt.length > 32000 ||
      (generating && !fields.prompt.trim())
    )
      return fail('Enter a valid Canvas editing instruction and choose an editing model.')
    if (raw.kind === 'image') {
      if (
        typeof fields.size !== 'string' ||
        fields.size.length > 64 ||
        !['auto', 'low', 'medium', 'high', 'xhigh', 'max'].includes(fields.quality as string) ||
        !['png', 'jpeg', 'webp'].includes(fields.outputFormat as string)
      )
        return fail('Invalid Canvas image editing parameters.')
      if (fields.mask !== undefined) {
        const mask = record(fields.mask, ['base64', 'mimeType'])
        if (
          mask.mimeType !== 'image/png' ||
          typeof mask.base64 !== 'string' ||
          mask.base64.length > 6 * 1024 * 1024 ||
          !/^[A-Za-z0-9+/]+={0,2}$/u.test(mask.base64)
        )
          return fail('Invalid Canvas image edit mask.')
        if (generating) {
          const checked = await validateImageBinary(Buffer.from(mask.base64, 'base64'), {
            expectedMimeType: 'image/png',
          })
          if (checked.width !== source.width || checked.height !== source.height)
            return fail('The edit mask dimensions must match the fixed original image.')
        }
      }
    } else {
      if (!isDeepStrictEqual(fields.source, source.primarySource))
        return canvasVideoEditFail('video_edit_source_identity_invalid', 'source', 'source')
      if (
        typeof fields.duration !== 'number' ||
        !Number.isFinite(fields.duration) ||
        !['mp4', 'mov'].includes(fields.outputFormat as string) ||
        !['forward', 'backward'].includes(fields.direction as string)
      )
        return fail('Invalid Canvas video editing parameters.')
      const parsed = parseVideoOperationParameters({
        primarySource: fields.source,
        annotationDocument: fields.annotationDocument,
        annotationPrompt: fields.annotationPrompt,
        editRange: fields.editRange,
        outputFormat: fields.outputFormat,
      })
      if (!parsed || !source.primarySource) return fail('Invalid Canvas video editing source, annotation or range.')
      if (
        parsed.editRange &&
        source.durationSeconds !== undefined &&
        parsed.editRange.endSeconds > source.durationSeconds
      )
        return fail('The edit range exceeds the fixed original video.')
      if (
        fields.referenceAssetIds !== undefined &&
        (!Array.isArray(fields.referenceAssetIds) ||
          fields.referenceAssetIds.length > 32 ||
          fields.referenceAssetIds.some((id) => !canvasMediaIdentifier(id)) ||
          new Set(fields.referenceAssetIds).size !== fields.referenceAssetIds.length)
      )
        return fail('Invalid Canvas reference identities.')
      for (const field of ['generateAudio', 'watermark', 'cameraFixed', 'enableWebSearch', 'returnLastFrame'])
        if (fields[field] !== undefined && typeof fields[field] !== 'boolean')
          return fail('Invalid Canvas video editing option.')
      if (fields.seed !== undefined && (!Number.isSafeInteger(fields.seed) || Number(fields.seed) < -1))
        return fail('Invalid Canvas video seed.')
      if (fields.attachments !== undefined) {
        if (!Array.isArray(fields.attachments) || fields.attachments.length > 16)
          return fail('Invalid Canvas video attachments.')
        for (const item of fields.attachments) {
          const attachment = record(item, item?.kind === 'web_link' ? ['kind', 'url'] : ['kind', 'assetId'])
          if (attachment.kind === 'document_asset') {
            if (!canvasMediaIdentifier(attachment.assetId)) return fail('Invalid Canvas document identity.')
          } else if (
            attachment.kind === 'web_link' &&
            typeof attachment.url === 'string' &&
            attachment.url.length <= 2048
          ) {
            let url: URL
            try {
              url = new URL(attachment.url)
            } catch {
              return fail('Invalid Canvas link attachment.')
            }
            if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
              return fail('Invalid Canvas link attachment.')
          } else return fail('Invalid Canvas video attachment.')
        }
      }
    }
    if (!generating) return structuredClone(input) as CanvasMediaWindowDraft
    const model = (await core.getMediaConfigurationV5Service().listRendererGenerationRuntimeCatalog()).models.find(
      (model) =>
        model.modelConfigId === fields.modelConfigId &&
        model.mediaKind === source.kind &&
        model.readiness === 'ready' &&
        model.surfaces.canvas === 'ready',
    )
    if (!model)
      return raw.kind === 'video'
        ? canvasVideoEditFail('video_edit_model_unavailable', 'model', 'modelConfigId')
        : fail('The selected Canvas editing model is unavailable.')
    if (model.mediaKind === 'image' && raw.kind === 'image') {
      if (!model.capabilities.referenceImage || !model.capabilities.maskedEdit)
        return fail('This model does not support the Canvas image editor.')
      if (
        !model.capabilities.supportedSizes.includes(fields.size as string) ||
        !model.capabilities.supportedQualities.includes(fields.quality as never) ||
        !model.capabilities.supportedFormats.includes(fields.outputFormat as never)
      )
        return fail('The selected image output parameters are not supported.')
    } else if (model.mediaKind === 'video' && raw.kind === 'video') {
      if (model.capabilities.operations?.edit !== 'ready' || model.capabilities.annotationEditing !== true)
        return canvasVideoEditFail('video_edit_model_unavailable', 'model', 'modelConfigId')
      // The reviewed Main catalog owns edit semantics, including older drafts
      // that still carry ordinary generation ratio/duration values.
      const operation: Record<string, unknown> = {
        ...fields,
        ...(model.capabilities.inputRules?.editDurationFollowsSource ? { duration: -1 } : {}),
        ...(model.capabilities.inputRules?.operationRatioFollowsSource?.edit ? { aspectRatio: 'adaptive' } : {}),
      }
      if (
        !Number.isFinite(source.durationSeconds) ||
        source.durationSeconds! <= 0 ||
        !Number.isFinite(source.width) ||
        source.width! <= 0 ||
        !Number.isFinite(source.height) ||
        source.height! <= 0
      ) {
        return canvasVideoEditFail('video_edit_source_facts_pending', 'source', 'mediaFacts')
      }
      if (
        model.capabilities.inputRules?.editDurationFollowsSource &&
        (source.durationSeconds! < 4 || source.durationSeconds! > 30)
      ) {
        return canvasVideoEditFail('video_edit_source_duration_invalid', 'source', 'duration')
      }
      if (
        !model.capabilities.supportedResolutions.includes(operation.resolution as never) ||
        !model.capabilities.supportedRatios.includes((operation.aspectRatio ?? 'adaptive') as never) ||
        !(model.capabilities.outputFormats ?? ['mp4']).includes(operation.outputFormat as never)
      )
        return canvasVideoEditFail('video_edit_parameters_invalid', 'parameters', 'output')
      const duration = Number(operation.duration)
      if (
        duration === -1
          ? !model.capabilities.allowSmartDuration && !model.capabilities.inputRules?.editDurationFollowsSource
          : duration < model.capabilities.durationMin || duration > model.capabilities.durationMax
      )
        return fail('The selected video duration is not supported.')
      if (fields.annotationDocument) {
        const document = await core.getVideoAnnotationService().load(fields.annotationDocument as never)
        if (
          !isDeepStrictEqual(document.source, source.primarySource) ||
          document.reference.sourceRevision !== source.revision
        )
          return canvasVideoEditFail('video_edit_annotation_stale', 'annotation', 'annotationDocument')
      }
      for (const id of (fields.referenceAssetIds as string[] | undefined) ?? []) {
        const asset = await getAsset(id)
        if (
          (source.primarySource?.kind === 'asset' && source.primarySource.assetId === asset.id) ||
          (asset.assetType === 'Video' && asset.contentHash === source.revision)
        )
          return canvasVideoEditFail('video_edit_reference_duplicate', 'references', 'referenceAssetIds')
      }
      return structuredClone({ kind: 'video', operationDraft: operation }) as CanvasMediaWindowDraft
    } else return fail('Invalid Canvas editing model.')
    return structuredClone(input) as CanvasMediaWindowDraft
  }
  const findSubmission = async (
    request: OpenCanvasMediaWindowRequest,
    command: CanvasMediaGenerationCommand,
  ): Promise<CanvasMediaSubmission | undefined> => {
    const workflow = await repository.getWorkflow(request.workflowId)
    await assertWorkflowOwner(workflow, request.workspaceItemId)
    const graphReceipt = workflow.appliedCanvasCommands?.find((receipt) => receipt.commandId === command.graphCommandId)
    const targetNodeId =
      graphReceipt?.nodeIdentityAssignments?.find((assignment) => assignment.draftNodeId === command.targetNodeId)
        ?.permanentNodeId ?? command.targetNodeId
    let cursor: NodeRunCursor | undefined
    do {
      const page = await host.queries.listNodeRuns(request.workflowId, targetNodeId, cursor)
      const run = page.items.find((run) => run.commandId === command.commandId)
      if (run) {
        if (
          run.owner?.kind !== 'canvas' ||
          run.owner.workspaceItemId !== request.workspaceItemId ||
          run.workflowId !== request.workflowId ||
          run.nodeId !== targetNodeId
        )
          return fail('The Canvas command receipt has a different owner.')
        return submissionFor(run)
      }
      cursor = page.nextCursor
    } while (cursor)
    // A committed graph receipt without a durable run is not permission to
    // repeat dispatch. Recovery remains query-only after a process interruption.
    return graphReceipt
      ? { status: 'acceptance_unknown', commandId: command.commandId, workflowId: workflow.id, nodeId: targetNodeId }
      : undefined
  }
  const submit = async (
    request: OpenCanvasMediaWindowRequest,
    captured: ResolvedCanvasMedia,
    input: CanvasMediaWindowDraft,
    command: CanvasMediaGenerationCommand,
  ): Promise<CanvasMediaSubmission> => {
    let acknowledged: WorkflowDocument
    let targetNodeId = command.targetNodeId
    try {
      const fresh = await options.resolveSource(request)
      if (
        fresh.revision !== captured.revision ||
        fresh.kind !== captured.kind ||
        !isDeepStrictEqual(fresh.primarySource, captured.primarySource)
      )
        return fail('The fixed original changed before Canvas generation.')
      const draft = await validateDraft(request, fresh, input, true)
      const workflow = await repository.getWorkflow(request.workflowId)
      await assertWorkflowOwner(workflow, request.workspaceItemId)
      const applied = workflow.appliedCanvasCommands?.find((record) => record.commandId === command.graphCommandId)
      targetNodeId =
        applied?.nodeIdentityAssignments?.find((assignment) => assignment.draftNodeId === command.targetNodeId)
          ?.permanentNodeId ?? targetNodeId
      const existing = workflow.nodes.find((node) => node.id === targetNodeId)
      if (applied) {
        if (!existing) return fail('The accepted Canvas editing target was removed. Recover the original command.')
        acknowledged = workflow
      } else {
        if (request.target.kind === 'existing' && request.target.nodeId !== command.targetNodeId)
          return fail('The Canvas editing target does not match the session.')
        if (!existing && (command.targetMustExist || command.targetFingerprint))
          return fail(
            'The previously derived Canvas editing target was removed. Your draft is retained; reopen an explicit editor target.',
          )
        if (
          existing &&
          (!command.targetFingerprint || canvasMediaTargetFingerprint(workflow, existing) !== command.targetFingerprint)
        )
          return draft.kind === 'video'
            ? canvasVideoEditFail('video_edit_target_conflict', 'graph', 'target')
            : fail(
                'Canvas editing target field conflict. Your draft is retained; reopen the editor before overwriting it.',
              )
        if (request.target.kind === 'existing' && !existing)
          return fail('The existing Canvas editor target is unavailable.')
        const sourceNode = workflow.nodes.find((node) => node.id === request.nodeId)
        if (!sourceNode) return fail('The source Canvas node was removed.')
        const position = existing?.position ?? { x: sourceNode.position.x + 420, y: sourceNode.position.y }
        let node: WorkflowImageGenerationNode | WorkflowVideoGenerationNode
        const primaryEdges: WorkflowEdge[] = []
        if (draft.kind === 'image') {
          if (!fresh.bytes || !fresh.mimeType || !fresh.width || !fresh.height)
            return fail('The fixed image original cannot be read.')
          const maskBytes = draft.mask
            ? Buffer.from(draft.mask.base64, 'base64')
            : await sharp({
                create: {
                  width: fresh.width,
                  height: fresh.height,
                  channels: 4,
                  background: { r: 255, g: 255, b: 255, alpha: 1 },
                },
              })
                .png()
                .toBuffer()
          const [imageBinding, maskBinding, binding] = await Promise.all([
            core
              .getImageGenerationRuntime()
              .persistInput({ kind: 'bytes', bytes: fresh.bytes, expectedMimeType: fresh.mimeType }),
            core
              .getImageGenerationRuntime()
              .persistInput({ kind: 'bytes', bytes: maskBytes, expectedMimeType: 'image/png' }),
            core.getMediaConfigurationV5Service().resolveRuntimeBinding(draft.modelConfigId, 'image'),
          ])
          if (
            imageBinding.contentHash !== fresh.revision ||
            maskBinding.width !== fresh.width ||
            maskBinding.height !== fresh.height
          )
            return fail('The persisted image or mask dimensions changed.')
          // A self-owned managed snapshot is deliberately independent of active
          // upstream selection; it retains V1 without an output->self graph cycle.
          node = {
            ...(existing?.type === 'image_generation' ? existing : {}),
            id: command.targetNodeId,
            type: 'image_generation',
            position,
            data: {
              label: 'Image editor',
              labelMode: 'custom',
              providerProfileId: binding.providerProfileId,
              modelConfigId: draft.modelConfigId,
              prompt: draft.prompt,
              size: draft.size,
              quality: draft.quality,
              outputFormat: draft.outputFormat,
              count: 1,
              functionMode: 'image_editor',
              imageEditorSource: { sourceNodeId: command.targetNodeId },
              invocationInputs: [
                { ...imageBinding, role: 'image', order: 0 },
                { ...maskBinding, role: 'mask', order: 1 },
              ],
            },
          }
        } else {
          const operation = draft.operationDraft
          if (!fresh.primarySource) return fail('The fixed video original cannot be used for editing.')
          const references = await Promise.all((operation.referenceAssetIds ?? []).map(getAsset))
          const primaryAsset =
            fresh.primarySource.kind === 'asset' ? await getAsset(fresh.primarySource.assetId) : undefined
          if (fresh.primarySource.kind === 'generation_artifact') {
            const sourceId = fresh.sourceNodeId ?? request.nodeId
            if (
              sourceId === command.targetNodeId ||
              !workflow.nodes.some((node) => node.id === sourceId && node.type === 'video_generation')
            )
              return fail('The fixed Canvas video producer is unavailable or would create a graph cycle.')
            primaryEdges.push({
              id: `canvas-media-primary-${command.graphCommandId}`,
              sourceNodeId: sourceId,
              sourceHandle: 'video',
              targetNodeId: command.targetNodeId,
              targetHandle: 'referenceVideos',
              order: 0,
              binding: {
                mode: 'pinned',
                sourceNodeId: sourceId,
                runId: fresh.primarySource.runId,
                artifactId: fresh.primarySource.artifactId,
              },
            })
          } else if (!primaryAsset)
            return fail('This legacy video must have an authoritative native Canvas output before editing.')
          node = {
            ...(existing?.type === 'video_generation' ? existing : {}),
            id: command.targetNodeId,
            type: 'video_generation',
            position,
            data: {
              label: 'Video editor',
              labelMode: 'custom',
              modelConfigId: operation.modelConfigId,
              prompt: operation.prompt,
              duration: operation.duration,
              resolution: operation.resolution,
              ratio: operation.aspectRatio ?? 'adaptive',
              outputFormat: operation.outputFormat,
              functionMode: 'video_editor',
              generationMode: 'edit',
              primarySource: fresh.primarySource,
              primarySourceNodeId: request.nodeId,
              ...(primaryAsset
                ? {
                    sourceAsset: {
                      assetId: primaryAsset.id,
                      assetUrl: `asset://${primaryAsset.id}`,
                      previewUrl: fresh.mediaUrl,
                      name: primaryAsset.name,
                      status: primaryAsset.status,
                      namespace: 'hoodmagic' as const,
                    },
                  }
                : {}),
              generateAudio: operation.generateAudio ?? false,
              watermark: operation.watermark ?? false,
              enableWebSearch: operation.enableWebSearch ?? false,
              returnLastFrame: operation.returnLastFrame ?? false,
              ...(operation.seed === undefined ? {} : { seed: operation.seed }),
              ...(operation.annotationDocument ? { annotationDocument: operation.annotationDocument } : {}),
              ...(operation.annotationPrompt ? { annotationPrompt: operation.annotationPrompt } : {}),
              ...(operation.editRange ? { editRange: operation.editRange } : {}),
              ...(operation.attachments ? { attachments: operation.attachments } : {}),
              operationReferenceAssets: references.map((asset, order) => ({
                assetId: asset.id,
                assetUrl: `asset://${asset.id}`,
                name: asset.name,
                status: asset.status,
                namespace: 'hoodmagic',
                mediaType: asset.assetType,
                order,
                role:
                  asset.assetType === 'Image'
                    ? 'reference_image'
                    : asset.assetType === 'Video'
                      ? 'reference_video'
                      : 'reference_audio',
              })),
            },
          }
        }
        // Existing graph inputs cannot silently add extra masks/references or
        // override this window's prompt. Remove only this target's inputs in the
        // same explicit generation transaction, preserving every unrelated edit.
        const incoming = workflow.edges.filter((edge) => edge.targetNodeId === command.targetNodeId)
        const candidate: WorkflowDocument = {
          ...workflow,
          nodes: existing ? workflow.nodes.map((old) => (old.id === node.id ? node : old)) : [...workflow.nodes, node],
          edges: [...workflow.edges.filter((edge) => edge.targetNodeId !== command.targetNodeId), ...primaryEdges],
        }
        const check = await createPreflight(async () => candidate).preflight({
          workflowId: workflow.id,
          nodeId: node.id,
          expectedWorkflowRevision: workflow.revision,
        })
        if (!check.ok)
          return draft.kind === 'video'
            ? canvasVideoEditFail('video_edit_preflight_rejected', 'preflight', 'graph')
            : fail(check.diagnostics[0]?.message ?? 'Canvas editing preflight failed.')
        const result = await repository.applyCanvasCommand({
          commandId: command.graphCommandId,
          workflowId: workflow.id,
          expectedGraphRevision: workflow.revision,
          operations: [
            ...(incoming.length
              ? [{ type: 'disconnect_edges' as const, edgeIds: incoming.map((edge) => edge.id) }]
              : []),
            { type: existing ? ('replace_nodes' as const) : ('add_nodes' as const), nodes: [node] },
            ...(primaryEdges.length ? [{ type: 'connect_edges' as const, edges: primaryEdges }] : []),
          ],
        })
        acknowledged = result.workflow
        targetNodeId =
          result.nodeIdentityAssignments.find((assignment) => assignment.draftNodeId === command.targetNodeId)
            ?.permanentNodeId ?? targetNodeId
      }
      // Preflight is run again against the acknowledged graph by the native
      // Canvas application. Nothing is submitted using a stale whole graph.
    } catch (error) {
      return rejected(error)
    }
    try {
      const run = await application.start({
        commandId: command.commandId,
        workflowId: acknowledged.id,
        nodeId: targetNodeId,
        expectedWorkflowRevision: acknowledged.revision,
      })
      return submissionFor(run)
    } catch (error) {
      // Application preflight failures prove that no dispatch occurred. Runtime
      // storage/transport faults do not, so those remain acceptance-unknown.
      if (error && typeof error === 'object' && 'diagnostics' in error)
        return rejected(Object.assign(error, { canvasMediaTargetNodeId: targetNodeId }))
      throw error
    }
  }
  const cancelSubmission = async (
    request: OpenCanvasMediaWindowRequest,
    submission: CanvasMediaSubmission,
  ): Promise<CanvasMediaSubmission> => {
    const run = submission.runId ? await host.queries.getRun(submission.runId) : undefined
    if (
      !run ||
      run.owner?.kind !== 'canvas' ||
      run.owner.workspaceItemId !== request.workspaceItemId ||
      run.workflowId !== request.workflowId ||
      run.nodeId !== submission.nodeId
    )
      return fail('The run to cancel does not belong to this Canvas editor.')
    return submissionFor(
      await host.cancel({
        type: 'cancel_generation',
        commandId: `canvas-media-cancel-${run.id}`,
        runId: run.id,
        reason: 'user',
      }),
    )
  }
  return { validateDraft, submit, findSubmission, cancelSubmission }
}
