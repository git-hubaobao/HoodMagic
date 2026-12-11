import { isDeepStrictEqual as same } from 'node:util'
import type {
  AssetItem,
  CanvasCommandEnvelope,
  VideoAnnotationSaveResult,
  WorkflowDocument,
  WorkflowEdge,
  WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'
import {
  parseVideoOperationParameters,
  reduceCanvasOperations,
  remapCanvasOperationNodeIdentities,
} from '@hoodmagic/video-core'
import type { CanvasMediaOperationDraft, OpenCanvasMediaWindowRequest } from '../../../shared/ipc/canvasMediaWindow'
import type { AnnotationSaveReceipt, CanvasVideoAnnotationSavedEvent } from '../../../shared/ipc/videoAnnotation'
import type { WorkflowRepository } from '../../workflows/workflowRepository'
import { StaleWorkflowRevisionError } from '../../workflows/workflowRepositoryErrors'
import type { ResolvedCanvasMedia } from './CanvasMediaWindowService'
import {
  type AnnotationJournalStore,
  assertAnnotationPromptBaseline,
  emptyVideoOperationDraft,
  parseCanvasAnnotationTargetSave,
  parseLocalVideoOperationDraft,
  targetFingerprint,
  targetIdentifier,
  targetRecord,
  targetReference,
  validateAnnotationPromptMaterials,
} from './VideoAnnotationTargetSupport'

type SaveOperation = {
  fingerprint: string
  prepared: VideoAnnotationSaveResult
  plannedNodeId: string
  receipt?: AnnotationSaveReceipt
  beforeWorkflow?: WorkflowDocument
  command?: CanvasCommandEnvelope
  event?: CanvasVideoAnnotationSavedEvent
}
export type CanvasAnnotationTargetJournal = {
  version: 1
  targetNodeId?: string
  operations: Record<string, SaveOperation>
}
export function parseCanvasAnnotationTargetJournal(input: unknown): CanvasAnnotationTargetJournal {
  const value = targetRecord(input, ['version', 'targetNodeId', 'operations'])
  if (value.version !== 1 || (value.targetNodeId !== undefined && !targetIdentifier(value.targetNodeId)))
    throw Error('Invalid Canvas annotation journal.')
  const operations = targetRecord(value.operations)
  if (Object.keys(operations).length > 2048) throw Error('Canvas annotation receipt limit reached.')
  for (const [id, item] of Object.entries(operations)) {
    const operation = targetRecord(item, [
      'fingerprint',
      'prepared',
      'plannedNodeId',
      'receipt',
      'beforeWorkflow',
      'command',
      'event',
    ])
    if (
      !targetIdentifier(id) ||
      !targetIdentifier(operation.plannedNodeId) ||
      typeof operation.fingerprint !== 'string' ||
      !/^[a-f0-9]{64}$/u.test(operation.fingerprint)
    )
      throw Error('Invalid Canvas annotation receipt.')
    const prepared = targetRecord(operation.prepared, ['document', 'materials'])
    targetReference(prepared.document)
    if (!Array.isArray(prepared.materials)) throw Error('Invalid Canvas annotation materials.')
    if (operation.receipt !== undefined) {
      const receipt = targetRecord(operation.receipt, [
        'operationId',
        'document',
        'materials',
        'targetRevision',
        'targetNodeId',
        'prompt',
        'annotationPrompt',
      ])
      if (
        receipt.operationId !== id ||
        !targetIdentifier(receipt.targetNodeId) ||
        !Number.isSafeInteger(receipt.targetRevision) ||
        Number(receipt.targetRevision) < 1 ||
        !Array.isArray(receipt.materials)
      )
        throw Error('Invalid Canvas annotation receipt.')
      targetReference(receipt.document)
      if (!parseVideoOperationParameters(receipt)) throw Error('Invalid Canvas annotation prompt receipt.')
    }
  }
  return structuredClone(input) as CanvasAnnotationTargetJournal
}
function commandPromptReceipt(
  command: CanvasCommandEnvelope | undefined,
): Pick<AnnotationSaveReceipt, 'prompt' | 'annotationPrompt'> {
  const operation = command?.operations.find((item) => item.type === 'replace_nodes' || item.type === 'add_nodes')
  const node =
    operation && 'nodes' in operation ? operation.nodes.find((node) => node.type === 'video_generation') : undefined
  if (node?.type !== 'video_generation' || !node.data.annotationPrompt) return {}
  return { prompt: node.data.prompt ?? '', annotationPrompt: node.data.annotationPrompt }
}
export class CanvasVideoAnnotationTargetService {
  constructor(
    private readonly dependencies: {
      store: AnnotationJournalStore<CanvasAnnotationTargetJournal>
      repository: Pick<WorkflowRepository, 'getWorkflow' | 'applyCanvasCommand'>
      resolveCanvasWorkspace(workspaceItemId: string): Promise<{ workspaceItemId: string; workflowId: string; workflowOwnerId: string }>
      resolveSource(request: OpenCanvasMediaWindowRequest): Promise<ResolvedCanvasMedia>
      save(request: import('@hoodmagic/video-core').VideoAnnotationSaveRequest): Promise<VideoAnnotationSaveResult>
      project(
        reference: import('@hoodmagic/video-core').VideoAnnotationDocumentRef,
      ): Promise<readonly import('@hoodmagic/video-core').VideoAnnotationMaterialProjection[]>
      getAsset(id: string): Promise<AssetItem | undefined>
      published?(event: CanvasVideoAnnotationSavedEvent): void
    },
  ) {}
  private async assertOwner(request: OpenCanvasMediaWindowRequest, workflow: WorkflowDocument): Promise<void> {
    const owner = await this.dependencies.resolveCanvasWorkspace(request.workspaceItemId)
    if (owner.workspaceItemId !== request.workspaceItemId || owner.workflowId !== request.workflowId || workflow.id !== owner.workflowId || workflow.projectId !== owner.workflowOwnerId) throw Error('The Canvas annotation target has a different owner.')
  }
  async list(input: unknown): Promise<readonly CanvasVideoAnnotationSavedEvent[]> {
    const value = targetRecord(input, ['workflowId'])
    if (!targetIdentifier(value.workflowId)) throw new TypeError('Invalid Canvas annotation history request.')
    const workflow = await this.dependencies.repository.getWorkflow(value.workflowId)
    const journals = (await this.dependencies.store.list?.()) ?? []
    return journals
      .flatMap((journal) =>
        Object.values(journal.operations).flatMap((operation) =>
          operation.event?.workflow.id === workflow.id && operation.event.workflow.projectId === workflow.projectId
            ? [structuredClone(operation.event)]
            : [],
        ),
      )
      .sort((left, right) => left.receipt.targetRevision - right.receipt.targetRevision)
  }
  private publish(event: CanvasVideoAnnotationSavedEvent | undefined) {
    if (event)
      try {
        this.dependencies.published?.(structuredClone(event))
      } catch {
        /* Durable history can be replayed by the host. */
      }
  }
  async save(
    request: OpenCanvasMediaWindowRequest,
    captured: ResolvedCanvasMedia,
    input: unknown,
    legacyDraft?: CanvasMediaOperationDraft,
    establishedTarget?: string,
  ): Promise<AnnotationSaveReceipt> {
    const command = parseCanvasAnnotationTargetSave(input)
    if (
      captured.kind !== 'video' ||
      !captured.primarySource ||
      !same(command.annotation.source, captured.primarySource)
    )
      throw Error('The annotation does not belong to this Canvas source.')
    const fixedSource = captured.primarySource
    const key = targetFingerprint([
      'canvas-video-annotation',
      request.workflowId,
      request.target.kind === 'existing' ? request.target : { nodeId: request.nodeId, source: request.source },
    ])
    const fingerprint = targetFingerprint({ key, command }),
      graphCommandId = `video-annotation-${targetFingerprint([key, command.operationId]).slice(0, 48)}`
    return this.dependencies.store.transaction(key, async (access) => {
      let journal = (await access.read()) ?? { version: 1 as const, operations: {} }
      let operation = Object.hasOwn(journal.operations, command.operationId)
        ? journal.operations[command.operationId]
        : undefined
      if (operation && operation.fingerprint !== fingerprint)
        throw Error('An annotation operation cannot be reused with different input.')
      // Reconcile any graph success whose journal acknowledgement was interrupted.
      // Otherwise a new operation ID could accidentally create a second derived node.
      const recoveredWorkflow = await this.dependencies.repository.getWorkflow(request.workflowId)
      await this.assertOwner(request, recoveredWorkflow)
      let recovered = false
      for (const [id, pending] of Object.entries(journal.operations)) {
        if (pending.receipt || !pending.command || !pending.beforeWorkflow) continue
        const applied = recoveredWorkflow.appliedCanvasCommands?.find(
          (item) => item.commandId === pending.command!.commandId,
        )
        if (!applied) continue
        const assignment = applied.nodeIdentityAssignments?.find((item) => item.draftNodeId === pending.plannedNodeId)
        const replacement = pending.command.operations.find((item) => item.type === 'replace_nodes')
        const targetNodeId =
          assignment?.permanentNodeId ?? (replacement?.type === 'replace_nodes' ? replacement.nodes[0]?.id : undefined)
        if (!targetNodeId) throw Error('The Canvas annotation graph receipt has no permanent target.')
        const receipt: AnnotationSaveReceipt = {
          operationId: id,
          ...pending.prepared,
          ...commandPromptReceipt(pending.command),
          targetRevision: applied.graphRevision,
          targetNodeId,
        }
        const event: CanvasVideoAnnotationSavedEvent = {
          receipt,
          beforeWorkflow: pending.beforeWorkflow,
          workflow: {
            ...reduceCanvasOperations(
              pending.beforeWorkflow,
              remapCanvasOperationNodeIdentities(pending.command.operations, applied.nodeIdentityAssignments ?? []),
            ).workflow,
            revision: applied.graphRevision,
            appliedCanvasCommands: [...(pending.beforeWorkflow.appliedCanvasCommands ?? []), applied],
          },
        }
        journal = {
          ...journal,
          targetNodeId,
          operations: { ...journal.operations, [id]: { ...pending, receipt, event } },
        }
        recovered = true
      }
      if (recovered) {
        await access.write(journal)
        operation = journal.operations[command.operationId]
      }
      const assertSource = async () => {
        const current = await this.dependencies.resolveSource(request)
        if (
          current.availability !== 'available' ||
          current.kind !== 'video' ||
          current.revision !== captured.revision ||
          !same(current.primarySource, fixedSource)
        )
          throw Error('The fixed Canvas video changed. Your annotations are retained.')
        if (
          captured.annotationSourceFingerprint &&
          current.annotationSourceFingerprint !== captured.annotationSourceFingerprint
        )
          throw Error('The Canvas primary source binding changed. Your annotations are retained.')
        return current
      }
      await assertSource()
      if (operation?.receipt) {
        const workflow = await this.dependencies.repository.getWorkflow(request.workflowId)
        if (!workflow.nodes.some((node) => node.id === operation!.receipt!.targetNodeId))
          throw Error('The saved Canvas editing target was removed. It will not be recreated automatically.')
        await this.dependencies.project(operation.receipt.document)
        this.publish(operation.event)
        return structuredClone(operation.receipt)
      }
      const replacedTarget = journal.targetNodeId ?? establishedTarget
      if (
        command.saveAsNew &&
        (request.target.kind !== 'derived' ||
          !replacedTarget ||
          recoveredWorkflow.nodes.some((node) => node.id === replacedTarget))
      )
        throw Error('Saving as a new editor is only available after the previous derived target was deleted.')
      if (!operation) {
        if (Object.keys(journal.operations).length >= 2048) throw Error('Canvas annotation receipt limit reached.')
        const prepared = await this.dependencies.save({
          ...command.annotation,
          ...(command.annotationPrompt ? { schemaVersion: 3 as const } : {}),
        })
        if (prepared.document.sourceRevision !== captured.revision)
          throw Error('The Canvas original changed during save.')
        operation = {
          fingerprint,
          prepared,
          plannedNodeId: `annotation-editor-${(command.saveAsNew ? targetFingerprint([key, command.operationId]) : key).slice(0, 40)}`,
        }
        journal = { ...journal, operations: { ...journal.operations, [command.operationId]: operation } }
        // Files and exact submitted content survive a graph persistence failure.
        await access.write(journal)
      } else await this.dependencies.project(operation.prepared.document)
      const prepared = operation.prepared
      for (let attempt = 0; attempt < 3; attempt++) {
        await assertSource()
        const workflow = await this.dependencies.repository.getWorkflow(request.workflowId)
        await this.assertOwner(request, workflow)
        const applied = workflow.appliedCanvasCommands?.find((receipt) => receipt.commandId === graphCommandId)
        let targetNodeId = command.saveAsNew
          ? undefined
          : request.target.kind === 'existing'
            ? request.target.nodeId
            : (journal.targetNodeId ?? establishedTarget)
        const assigned = applied?.nodeIdentityAssignments?.find(
          (item) => item.draftNodeId === operation!.plannedNodeId,
        )?.permanentNodeId
        if (applied) {
          targetNodeId = assigned ?? targetNodeId
          if (!targetNodeId || !workflow.nodes.some((node) => node.id === targetNodeId))
            throw Error('The saved Canvas editing target was removed. It will not be recreated automatically.')
          const receipt: AnnotationSaveReceipt = {
            operationId: command.operationId,
            ...prepared,
            ...commandPromptReceipt(operation.command),
            targetRevision: applied.graphRevision,
            targetNodeId,
          }
          const event =
            operation.beforeWorkflow && operation.command
              ? {
                  receipt,
                  beforeWorkflow: operation.beforeWorkflow,
                  workflow: {
                    ...reduceCanvasOperations(
                      operation.beforeWorkflow,
                      remapCanvasOperationNodeIdentities(
                        operation.command.operations,
                        applied.nodeIdentityAssignments ?? [],
                      ),
                    ).workflow,
                    revision: applied.graphRevision,
                    appliedCanvasCommands: [...(operation.beforeWorkflow.appliedCanvasCommands ?? []), applied],
                  },
                }
              : undefined
          await access.write({
            ...journal,
            targetNodeId,
            operations: {
              ...journal.operations,
              [command.operationId]: { ...operation, receipt, ...(event ? { event } : {}) },
            },
          })
          this.publish(event)
          return receipt
        }
        const existing = targetNodeId ? workflow.nodes.find((node) => node.id === targetNodeId) : undefined
        if (targetNodeId && !existing)
          throw Error('The Canvas editing target was removed. Your annotations are retained.')
        if (
          existing &&
          (existing.type !== 'video_generation' ||
            existing.data.functionMode !== 'video_editor' ||
            !same(existing.data.primarySource, fixedSource))
        )
          throw Error('The Canvas editing target source changed.')
        const existingVideo = existing as WorkflowVideoGenerationNode | undefined
        const draft = existingVideo
          ? undefined
          : legacyDraft
            ? parseLocalVideoOperationDraft(legacyDraft, fixedSource)
            : emptyVideoOperationDraft(fixedSource)
        const previousDocument =
          existingVideo?.data.annotationDocument ??
          draft?.annotationDocument ??
          (command.saveAsNew ? command.expectedAnnotationDocument : undefined)
        if (!same(previousDocument, command.expectedAnnotationDocument))
          throw Error('The Canvas annotations changed. Your edits are retained; load the latest version.')
        assertAnnotationPromptBaseline(
          command,
          existingVideo?.data ?? draft ?? {},
          previousDocument ? await this.dependencies.project(previousDocument) : [],
        )
        if (command.prompt !== undefined && command.annotationPrompt)
          validateAnnotationPromptMaterials(
            command.prompt,
            command.annotationPrompt,
            prepared.document,
            prepared.materials,
          )
        let node: WorkflowVideoGenerationNode
        const primaryEdges: WorkflowEdge[] = []
        if (existingVideo) {
          const data = { ...existingVideo.data }
          if (command.prompt !== undefined && command.annotationPrompt) {
            data.prompt = command.prompt
            data.annotationPrompt = command.annotationPrompt
          }
          if (prepared.materials.length) data.annotationDocument = prepared.document
          else delete data.annotationDocument
          node = { ...existingVideo, data }
        } else {
          // Empty saves are valid deletions on an established editor, not consent
          // to create a new target. Keep prepared/legacy journals recoverable.
          if (!prepared.materials.length && !command.prompt?.trim() && !draft?.prompt.trim())
            throw Error('Add a valid annotation before creating a Canvas editing target.')
          const sourceNode = workflow.nodes.find((node) => node.id === request.nodeId)
          if (!sourceNode) throw Error('The originating Canvas node was removed.')
          const primaryAsset =
            fixedSource.kind === 'asset' ? await this.dependencies.getAsset(fixedSource.assetId) : undefined
          if (fixedSource.kind === 'generation_artifact') {
            const sourceNodeId = captured.sourceNodeId ?? request.nodeId
            if (!workflow.nodes.some((node) => node.id === sourceNodeId && node.type === 'video_generation'))
              throw Error('The pinned Canvas video producer is unavailable.')
            primaryEdges.push({
              id: `annotation-primary-${key.slice(0, 40)}`,
              sourceNodeId,
              sourceHandle: 'video',
              targetNodeId: operation.plannedNodeId,
              targetHandle: 'referenceVideos',
              order: 0,
              binding: { mode: 'pinned', sourceNodeId, runId: fixedSource.runId, artifactId: fixedSource.artifactId },
            })
          } else if (!primaryAsset || primaryAsset.assetType !== 'Video' || primaryAsset.status !== 'Active')
            throw Error('The Canvas video original is unavailable.')
          const references = await Promise.all(
            (draft!.referenceAssetIds ?? []).map((id) => this.dependencies.getAsset(id)),
          )
          if (references.some((asset) => !asset || asset.status !== 'Active'))
            throw Error('An existing editing reference is unavailable; the legacy draft is retained.')
          node = {
            id: operation.plannedNodeId,
            type: 'video_generation',
            position: { x: sourceNode.position.x + 420, y: sourceNode.position.y },
            data: {
              label: 'Video editor',
              labelMode: 'custom',
              functionMode: 'video_editor',
              generationMode: 'edit',
              primarySource: fixedSource,
              primarySourceNodeId: captured.sourceNodeId ?? request.nodeId,
              modelConfigId: draft!.modelConfigId,
              prompt: command.prompt ?? draft!.prompt,
              ...(command.annotationPrompt
                ? { annotationPrompt: command.annotationPrompt }
                : draft!.annotationPrompt
                  ? { annotationPrompt: draft!.annotationPrompt }
                  : {}),
              duration: draft!.duration,
              resolution: draft!.resolution,
              ratio: draft!.aspectRatio ?? 'adaptive',
              outputFormat: draft!.outputFormat,
              generateAudio: draft!.generateAudio ?? false,
              watermark: draft!.watermark ?? false,
              enableWebSearch: draft!.enableWebSearch ?? false,
              returnLastFrame: draft!.returnLastFrame ?? false,
              ...(draft!.seed === undefined ? {} : { seed: draft!.seed }),
              ...(draft!.editRange ? { editRange: draft!.editRange } : {}),
              ...(draft!.attachments ? { attachments: draft!.attachments } : {}),
              ...(prepared.materials.length ? { annotationDocument: prepared.document } : {}),
              ...(primaryAsset
                ? {
                    sourceAsset: {
                      assetId: primaryAsset.id,
                      assetUrl: `asset://${primaryAsset.id}`,
                      previewUrl: captured.mediaUrl,
                      name: primaryAsset.name,
                      status: primaryAsset.status,
                      namespace: 'hoodmagic',
                    },
                  }
                : {}),
              operationReferenceAssets: references.map((asset, order) => ({
                assetId: asset!.id,
                assetUrl: `asset://${asset!.id}`,
                name: asset!.name,
                status: asset!.status,
                namespace: 'hoodmagic',
                mediaType: asset!.assetType,
                order,
                role:
                  asset!.assetType === 'Image'
                    ? 'reference_image'
                    : asset!.assetType === 'Video'
                      ? 'reference_video'
                      : 'reference_audio',
              })),
            },
          }
        }
        const graphCommand: CanvasCommandEnvelope = {
          commandId: graphCommandId,
          workflowId: workflow.id,
          expectedGraphRevision: workflow.revision,
          operations: [
            { type: existingVideo ? 'replace_nodes' : 'add_nodes', nodes: [node] },
            ...(primaryEdges.length ? [{ type: 'connect_edges' as const, edges: primaryEdges }] : []),
          ],
        }
        operation = { ...operation, beforeWorkflow: structuredClone(workflow), command: graphCommand }
        journal = { ...journal, operations: { ...journal.operations, [command.operationId]: operation } }
        await access.write(journal)
        try {
          const result = await this.dependencies.repository.applyCanvasCommand(graphCommand)
          targetNodeId =
            result.nodeIdentityAssignments.find((item) => item.draftNodeId === node.id)?.permanentNodeId ?? node.id
          const receipt: AnnotationSaveReceipt = {
            operationId: command.operationId,
            ...prepared,
            ...commandPromptReceipt(graphCommand),
            targetRevision: result.graphRevision,
            targetNodeId,
          }
          const event: CanvasVideoAnnotationSavedEvent = {
            receipt,
            beforeWorkflow: workflow,
            workflow: result.workflow,
          }
          await access.write({
            ...journal,
            targetNodeId,
            operations: { ...journal.operations, [command.operationId]: { ...operation, receipt, event } },
          })
          this.publish(event)
          return receipt
        } catch (error) {
          if (!(error instanceof StaleWorkflowRevisionError) || attempt === 2) throw error
          // A rejected stale revision did not mutate the graph. Reload only the
          // current node, compare source/document fields, and preserve new config.
        }
      }
      throw Error('The Canvas annotation target changed repeatedly. Retry after other edits finish.')
    })
  }
}
