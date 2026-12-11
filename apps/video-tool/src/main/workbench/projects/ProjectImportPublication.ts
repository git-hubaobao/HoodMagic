import { editSequenceSourceKind } from '@hoodmagic/video-core'
import { adoptedSequenceSources, archivedSequenceOriginalRoot } from './PortableSequenceOriginals'
import { createHash, randomUUID } from 'node:crypto'
import { lstat, realpath, rm } from 'node:fs/promises'
import { basename, extname, join, resolve } from 'node:path'
import type { VideoToolData } from '@hoodmagic/storage'
import {
  type AssetItem,
  type CanvasCommandEnvelope,
  type CanvasCommandResult,
  rebindVideoAnnotationPrompt,
  type VideoAnnotationDocument,
  type VideoAnnotationDocumentRef,
  validateWorkflowArchiveDocument,
  type WorkflowDocument,
  type WorkflowEmbeddedAsset,
} from '@hoodmagic/video-core'
import type { ImportedResultContent, ImportedResultSnapshot } from '../../../shared/workbench/importedResults'
import { libraryIdentity, libraryRecord, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import type {
  PortableProjectBundle,
  PortableRuntimeBindingHint,
  ProjectImportDestination,
} from '../../../shared/workbench/portableProject'
import type { RegisterPortableTransferredHistoryInput } from '../../features/generation/GenerationRuntimeHostPortableTransferredHistory'
import type { ProviderConfigurationV5RuntimeCatalogPublicDto } from '../../media/mediaConfigurationV5Contracts'
import { withContentPublication } from '../../persistence/ContentPublicationGate'
import type { PreparedCanvasImportReferences } from '../../workflows/CanvasFrameInputValidation'
import { CanvasCommandRejectedError } from '../../workflows/canvasCommandOutcome'
import { getWorkflowFilePath } from '../../workflows/workflowRepositorySupport'
import { type ManagedContentStore, managedContentUrl } from '../library/ManagedContentStore'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import type { ManagedWorkbenchContent, WorkbenchOperation, WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { allocateProjectIdentities, type ProjectIdentityMap, remapPortableProject } from './PortableProjectIdentityMap'
import { restorePortableModelBindings } from './PortableProjectModelBindings'
import { portableCanvasAsWorkflow, validateStagedPortableProject } from './PortableProjectValidation'
import { withPortableResultOriginals } from './PortableResultOriginals'
import { publishPreparedProjectFile, readPreparedProjectJson } from './PreparedProjectFiles'
import { projectContainerPath } from './ProjectContainerPaths'
import type { StagedProjectContainer, StagedProjectFile } from './ProjectContainerReader'

export type ProjectImportIntent = Readonly<{
  destination?: ProjectImportDestination
  beforeWorkflow?: WorkflowDocument
  confirmedExternalDependencyIds?: readonly string[]
  version: 1
  sourcePath: string
  format: 'folder' | 'zip'
  purpose?: 'template_import' | 'template_instance'
  templateSource?: Readonly<{ templateId: string; version: number; title: string; slotBindings?: readonly import('../../../shared/workbench/templates').CanvasSequenceSlotBinding[]; sequenceAv?: import('../../../shared/workbench/templates').SequenceAvTemplate }>
  stagingName?: string
  files?: readonly Omit<StagedProjectFile, 'filePath'>[]
  bundle?: PortableProjectBundle
  ids?: ProjectIdentityMap
  title?: string
  publicationFingerprint?: string
}>
export type ProjectImportPublicationDependencies = Readonly<{
  dataDirectory: string
  store: WorkbenchStorePort
  managed: ManagedContentStore
  readData(): Promise<VideoToolData>
  transactData(update: (data: VideoToolData) => VideoToolData): Promise<unknown>
  getWorkflow(workflowId: string): Promise<WorkflowDocument>
  inspectSequenceOriginal?(contentId: string, role: 'video' | 'audio'): Promise<{ contentHash: string; durationMs: number } | undefined>
  applyCommand?(
    command: CanvasCommandEnvelope,
    publication?: {
      preparePublication(): Promise<void>
      finishPublication(workflow: WorkflowDocument): Promise<void>
      preparedImportReferences?: PreparedCanvasImportReferences
    },
  ): Promise<CanvasCommandResult>
  installInputs(
    bundle: PortableProjectBundle,
    ids: ProjectIdentityMap,
    assets: readonly AssetItem[],
    operationId: string,
  ): Promise<ReadonlyMap<string, VideoAnnotationDocumentRef>>
  loadAnnotation?(reference: VideoAnnotationDocumentRef): Promise<VideoAnnotationDocument>
  publishWorkflow?(workflow: WorkflowDocument): void
  restoreTransferredHistory?(input: RegisterPortableTransferredHistoryInput): Promise<unknown>
  getModelCatalog?(): Promise<ProviderConfigurationV5RuntimeCatalogPublicDto>
  progress?(operationId: string, phase: string, completed: number, total: number, bytes: number): void
}>
export const projectTransferRoot = (dataDirectory: string, operationId: string): string =>
  join(
    resolve(dataDirectory),
    'workbench',
    'project-transfers',
    createHash('sha256').update(libraryIdentity(operationId)).digest('hex'),
  )
const contentReferences = (bundle: PortableProjectBundle): ImportedResultContent[] => [
  ...(bundle.storyboards?.contents ?? []),
  ...bundle.materials.map((item) => item.content),
  ...bundle.inputs.map((item) => item.content),
  ...bundle.results.flatMap((snapshot) => snapshot.outputs.map((output) => output.content)),
  ...bundle.canvas.nodes.flatMap((node) =>
    node.type === 'compatibility'
      ? (node.data.archive.files ?? [])
          .filter((file) => !file.missing)
          .map((file) => ({ kind: 'managed' as const, ...file }))
      : [],
  ),
]
const assertImportedReferenceOwners = (
  workflow: WorkflowDocument,
  snapshots: readonly ImportedResultSnapshot[],
): void => {
  for (const edge of workflow.edges) {
    const source = workflow.nodes.find((node) => node.id === edge.sourceNodeId)
    const reference =
      edge.binding?.mode === 'imported'
        ? edge.binding
        : source?.type === 'imported_result'
          ? source.data.reference
          : undefined
    if (!reference || !source) continue
    const snapshot = snapshots.find((snapshot) => snapshot.id === reference.snapshotId)
    const output = snapshot?.outputs.find((output) => output.id === reference.outputId)
    const owns =
      source.type === 'imported_result'
        ? source.data.reference.snapshotId === reference.snapshotId &&
          source.data.reference.outputId === reference.outputId
        : snapshot?.sourceNodeId === source.id
    if (!snapshot || !output) continue // A disconnected business reference remains archived and non-executable.
    if (!owns || output.mediaKind !== edge.sourceHandle)
      throw new WorkbenchInputError(
        'project_reference_owner_mismatch',
        'A project reference does not belong to its recorded source node and media kind.',
      )
  }
}

/** Crash-safe publication spanning the SQLite result registry and the existing JSON workspace index. */
export class ProjectImportPublication {
  constructor(private readonly d: ProjectImportPublicationDependencies) {}

  /** Durable, Main-only ownership evidence for undo/redo after the initial merge. */
  async publishedReferences(workflowId: string): Promise<readonly PreparedCanvasImportReferences[]> {
    const records: PreparedCanvasImportReferences[] = []
    for (const receipt of (await this.d.readData()).workspaceImportReceipts ?? []) {
      if (receipt.workflowId !== workflowId) continue
      const operation = await this.d.store.workbench({ type: 'getOperation', input: { id: receipt.operationId } })
      if (!operation || !['published', 'indexed'].includes(operation.state)) continue
      const intent = this.intent(operation),
        ids = intent.ids
      if (!ids || !intent.bundle || ids.workflowId !== workflowId) continue
      const root = projectTransferRoot(this.d.dataDirectory, operation.id)
      const publication = await readPreparedProjectJson<{ version: number; workflow: WorkflowDocument }>(
        root,
        join(root, 'publication.json'),
      )
      if (
        workbenchFingerprint(publication) !== intent.publicationFingerprint ||
        publication.version !== 1 ||
        publication.workflow.id !== workflowId ||
        publication.workflow.projectId !== (intent.beforeWorkflow?.projectId ?? receipt.workspaceItemId) ||
        !validateWorkflowArchiveDocument(publication.workflow).ok
      )
        throw new WorkbenchInputError('prepared_project_invalid', 'The saved import ownership evidence is invalid.')
      records.push({
        nodes: publication.workflow.nodes,
        edges: publication.workflow.edges,
        missingAssetIds: intent.bundle.materials
          .filter((material) => material.content.kind === 'missing')
          .map((material) => ids.materials[material.id]!),
        missingOutputs: intent.bundle.results.flatMap((snapshot) =>
          snapshot.outputs
            .filter((output) => output.content.kind === 'missing')
            .map((output) => ({
              snapshotId: ids.snapshots[snapshot.id]!,
              outputId: ids.outputs[output.id]!,
              sourceNodeId: ids.nodes[snapshot.sourceNodeId]!,
              mediaKind: output.mediaKind,
            })),
        ),
      })
    }
    return records
  }
  async portableBindingHints(workflowId: string): Promise<readonly PortableRuntimeBindingHint[]> {
    const hints: PortableRuntimeBindingHint[] = []
    for (const receipt of (await this.d.readData()).workspaceImportReceipts ?? []) {
      if (receipt.workflowId !== workflowId) continue
      const operation = await this.d.store.workbench({ type: 'getOperation', input: { id: receipt.operationId } })
      if (!operation || !['published', 'indexed'].includes(operation.state)) continue
      const intent = this.intent(operation),
        root = projectTransferRoot(this.d.dataDirectory, operation.id)
      const publication = await readPreparedProjectJson<{
        version: number
        workflow: WorkflowDocument
        bindingHints: PortableRuntimeBindingHint[]
      }>(root, join(root, 'publication.json'))
      if (
        workbenchFingerprint(publication) !== intent.publicationFingerprint ||
        publication.version !== 1 ||
        publication.workflow.id !== workflowId ||
        publication.workflow.projectId !== (intent.beforeWorkflow?.projectId ?? receipt.workspaceItemId) ||
        !Array.isArray(publication.bindingHints)
      )
        throw new WorkbenchInputError('prepared_project_invalid', 'The saved portable model intentions are invalid.')
      hints.push(...publication.bindingHints)
    }
    return hints
  }

  async publish(
    operation: WorkbenchOperation,
    title?: string,
    signal?: AbortSignal,
  ): Promise<{ workspaceItemId: string; workflow: WorkflowDocument; beforeWorkflow?: WorkflowDocument }> {
    const d = this.d
    return withContentPublication(d.dataDirectory, async () => {
      let current = await this.operation(operation.id),
        intent = this.intent(current)
      if (current.state === 'cancelled')
        throw new WorkbenchInputError(
          'project_import_cancelled',
          'This import was cancelled. Select the package again to create a new import.',
        )
      const data = await d.readData()
      const mergeOwnerId = intent.destination?.kind === 'current_canvas'
        ? intent.destination.workspaceItemId : intent.beforeWorkflow ? intent.ids?.workspaceItemId : undefined
      // A merge never owns its destination's lifetime. Old published operations
      // can outlive a deleted Canvas; reject them before restoring any history,
      // material or graph so startup recovery can retire only that operation.
      // A surviving owner's unreadable graph still follows the strict read path.
      if (mergeOwnerId && !data.workspaceItems.some((item) => item.id === mergeOwnerId && item.kind === 'canvas' && (!intent.beforeWorkflow || item.workflowOwnerId === intent.beforeWorkflow.projectId))) {
        throw new WorkbenchInputError(
          'project_target_changed',
          'The destination Canvas was deleted. This import cannot be resumed and will not recreate it.',
        )
      }
      const receipt = data.workspaceImportReceipts?.find((item) => item.operationId === current.id)
      if (receipt) {
        if (
          intent.ids &&
          (receipt.workspaceItemId !== intent.ids.workspaceItemId || receipt.workflowId !== intent.ids.workflowId)
        )
          throw new WorkbenchInputError(
            'project_receipt_conflict',
            'The visible publication receipt does not match the accepted project identities.',
          )
        if (current.state !== 'indexed') await this.update(current, 'indexed', intent)
        const workflow = await d.getWorkflow(receipt.workflowId).catch(() => {
          throw new WorkbenchInputError(
            'imported_project_deleted',
            'This import was already published and the project is no longer available. It will not be recreated automatically.',
          )
        })
        return {
          workspaceItemId: receipt.workspaceItemId,
          workflow,
          ...(intent.beforeWorkflow ? { beforeWorkflow: intent.beforeWorkflow } : {}),
        }
      }
      if (current.state === 'indexed')
        throw new WorkbenchInputError(
          'project_receipt_missing',
          'The committed workspace publication receipt is missing. No project was recreated.',
        )
      if (!intent.bundle || !intent.files || !intent.stagingName)
        throw new WorkbenchInputError(
          'project_inspection_incomplete',
          'Inspect and verify the project package before publishing it.',
        )
      if (current.state === 'published') return this.indexPublished(current, intent)
      if (['prepared', 'publishing'].includes(current.state) && intent.publicationFingerprint) {
        if (current.state === 'prepared') current = await this.update(current, 'publishing', intent)
        return this.indexPublished(current, intent)
      }
      signal?.throwIfAborted()
      const staged = await this.restoreStaged(current)
      const verifiedBundle = await validateStagedPortableProject(staged)
      if (workbenchFingerprint(verifiedBundle) !== workbenchFingerprint(intent.bundle))
        throw new WorkbenchInputError(
          'project_inspection_changed',
          'The verified project changed after inspection. No workspace entry was added.',
        )
      const bundle = withPortableResultOriginals(verifiedBundle)
      const adoptedSources = adoptedSequenceSources(bundle.canvas.nodes)
      if (adoptedSources.length && (intent.destination?.kind === 'current_canvas' || intent.purpose === 'template_import'))
        throw new WorkbenchInputError('project_adopted_outputs_open_separately', 'Open this project as a separate Canvas to keep access to its adopted originals.')
      if (!intent.ids) {
        let ids = allocateProjectIdentities(bundle)
        if (intent.destination?.kind === 'current_canvas') {
          const target = intent.destination,
            before = await d.getWorkflow(target.workflowId)
          if (
            before.revision !== target.expectedRevision ||
            !(await d.readData()).workspaceItems.some(
              (item) => item.id === target.workspaceItemId && item.kind === 'canvas' && item.workflowOwnerId === before.projectId,
            )
          )
            throw new WorkbenchInputError(
              'project_target_changed',
              'The destination Canvas changed. Save it and inspect the project again.',
            )
          ids = { ...ids, workspaceItemId: target.workspaceItemId, workflowId: target.workflowId }
          intent = { ...intent, beforeWorkflow: before }
        }
        intent = { ...intent, ids, title: title?.trim() || bundle.manifest.title }
        current = await this.update(current, 'allocating', intent)
      } else {
        if (title?.trim() && title.trim() !== intent.title)
          throw new WorkbenchInputError(
            'project_import_title_locked',
            'The accepted import is already being prepared under its original name. Rename it after publication.',
          )
        // An allocating operation from an older build may predate derived output
        // materials. Retain all accepted IDs and persist only the missing ones.
        const additions = bundle.materials.filter((material) => !Object.hasOwn(intent.ids!.materials, material.id))
        if (additions.length) {
          intent = {
            ...intent,
            ids: {
              ...intent.ids,
              materials: {
                ...intent.ids.materials,
                ...Object.fromEntries(additions.map((material) => [material.id, randomUUID()])),
              },
            },
          }
          current = await this.update(current, 'allocating', intent)
        }
      }
      const ids = intent.ids!
      const contents = new Map<string, ManagedWorkbenchContent>()
      const required = new Map(
        contentReferences(bundle)
          .filter(
            (content): content is Extract<ImportedResultContent, { kind: 'managed' }> => content.kind === 'managed',
          )
          .map((content) => [content.contentId, content]),
      )
      let copied = 0,
        bytes = 0
      for (const expected of required.values()) {
        signal?.throwIfAborted()
        const source = staged.files.get(`blobs/${expected.contentId}`)
        if (!source)
          throw new WorkbenchInputError(
            'project_original_missing',
            'A required original is missing from the inspected project.',
          )
        const { content } = await d.managed.importFile(source.filePath, {
          preserveUndecodable: true,
          ownerOperationId: operation.id,
          originalName: expected.contentId,
          ...(signal ? { signal } : {}),
        })
        if (
          content.id !== expected.contentId ||
          content.sha256 !== expected.sha256 ||
          content.mimeType !== expected.mimeType ||
          content.sizeBytes !== expected.sizeBytes
        )
          throw new WorkbenchInputError(
            'project_original_type_mismatch',
            'A project original does not match its declared file type or immutable identity.',
          )
        contents.set(content.id, content)
        bytes += content.sizeBytes
        d.progress?.(current.id, 'preparing-originals', ++copied, required.size, bytes)
      }
      const verifiedOriginals = new Map<string, { contentHash: string; durationMs: number }>()
      for (const source of adoptedSources) {
        signal?.throwIfAborted()
        const role = editSequenceSourceKind(source.output!.port)
        const verified = verifiedOriginals.get(source.assetId) ??
          await d.inspectSequenceOriginal?.(source.assetId, role).catch(() => undefined)
        if (!verified || verified.contentHash !== source.contentHash || verified.durationMs !== source.durationMs) {
          throw new WorkbenchInputError('project_sequence_original_invalid',
            `The adopted ${source.output!.port} original ${source.assetId} does not match its media facts.`)
        }
        verifiedOriginals.set(source.assetId, verified)
      }
      const assets: AssetItem[] = [],
        byMaterial = new Map<string, AssetItem>()
      for (const material of bundle.materials) {
        signal?.throwIfAborted()
        if (material.mediaKind === 'text' || material.content.kind !== 'managed') continue
        const original = await d.managed.resolve(material.content.contentId),
          assetId = ids.materials[material.id]!
        if (original.content.contentKind !== material.mediaKind)
          throw new WorkbenchInputError(
            'project_original_type_mismatch',
            'A material does not match its original media kind.',
          )
        const extension = extname(original.content.relativePath),
          fileName = `${assetId}${extension}`
        const filePath = join(d.dataDirectory, 'local-assets', 'project-imports', ids.workspaceItemId, fileName)
        await publishPreparedProjectFile(d.dataDirectory, filePath, {
          filePath: original.filePath,
          sha256: original.content.sha256,
          sizeBytes: original.content.sizeBytes,
        })
        // Imported images are not legacy image artifacts. Their immutable managed
        // original has an existing controlled route without widening legacy roots.
        const url =
          material.mediaKind === 'image'
            ? managedContentUrl(original.content.id)
            : `hoodmagic-media://artifact/${encodeURIComponent(assetId)}`
        const asset: AssetItem = {
          ...(intent.beforeWorkflow ? { pendingProjectImportId: operation.id } : {}),
          id: assetId,
          name: material.name,
          assetType: material.mediaKind === 'image' ? 'Image' : material.mediaKind === 'video' ? 'Video' : 'Audio',
          status: 'Active',
          sourceType: 'local_file',
          libraryKind: 'local',
          assetUrl: url,
          url,
          localFilePath: filePath,
          fileName: `${basename(material.name, extname(material.name))}${extension}`,
          mimeType: original.content.mimeType,
          sizeBytes: original.content.sizeBytes,
          contentHash: original.content.sha256,
          createdAt: current.createdAt,
          updatedAt: current.createdAt,
          ...(material.content.width ? { width: material.content.width } : {}),
          ...(material.content.height ? { height: material.content.height } : {}),
          ...(material.directorExportId ? { directorExportId: ids.scenes[material.directorExportId]! } : {}),
          ...(material.libraryOrigin ? { libraryOrigin: material.libraryOrigin } : {}),
        }
        assets.push(asset)
        byMaterial.set(material.id, asset)
      }
      const annotationReferences = await d.installInputs(bundle, ids, assets, current.id)
      const annotationDocuments = new Map<string, VideoAnnotationDocument>()
      if (d.loadAnnotation)
        for (const [oldId, reference] of annotationReferences)
          annotationDocuments.set(oldId, await d.loadAnnotation(reference))
      for (const asset of assets)
        if (asset.directorExportId) {
          const source = await d.store.workbench({
            type: 'getDirectorOutput',
            input: { exportId: asset.directorExportId },
          })
          if (!source || source.snapshot.kind !== (asset.assetType === 'Video' ? 'video' : 'image'))
            throw new WorkbenchInputError(
              'project_scene_source_missing',
              'The imported director material has no matching frozen source.',
            )
          const scene = source.snapshot
          asset.videoInputMediaFacts = {
            mimeType: asset.mimeType!,
            sizeBytes: asset.sizeBytes!,
            width: scene.width,
            height: scene.height,
            ...(scene.kind === 'video'
              ? { durationSeconds: scene.frameCount / scene.spec.fps, framesPerSecond: scene.spec.fps, codec: 'avc1' }
              : {}),
          }
        }
      const mapped = remapPortableProject(bundle, ids, {
        asset: (oldId, newId): WorkflowEmbeddedAsset => {
          const asset = byMaterial.get(oldId)
          return asset
            ? {
                assetId: newId,
                assetUrl: asset.assetUrl,
                name: asset.name,
                status: 'Active',
                namespace: 'public',
                ...(asset.width && asset.height ? { width: asset.width, height: asset.height } : {}),
              }
            : {
                assetId: newId,
                assetUrl: `hoodmagic-project://missing/${encodeURIComponent(newId)}`,
                name: bundle.materials.find((item) => item.id === oldId)?.name ?? 'Missing original',
                status: 'Unknown',
                namespace: 'public',
              }
        },
        annotation: (oldId, newId, previous) => annotationReferences.get(oldId) ?? { ...previous, id: newId },
        annotationPrompt: (oldId, previous) => {
          const document = annotationDocuments.get(oldId)
          return document ? rebindVideoAnnotationPrompt(previous, document) : previous
        },
      })
      if (mapped.storyboards) await d.store.workbench({ type: 'importStoryboardPortable', input: { operationId: 'storyboard:' + current.id, document: mapped.storyboards } })
      const workflow = restorePortableModelBindings(
        portableCanvasAsWorkflow({ ...mapped.canvas, name: intent.title! }, ids, current.createdAt),
        mapped.manifest.runtimeBindingHints,
        await d.getModelCatalog?.().catch(() => undefined),
      )
      // A merge adopts new objects into the original graph owner, while its
      // publication receipts and imported snapshots retain the visible task ID.
      if (intent.beforeWorkflow) workflow.projectId = intent.beforeWorkflow.projectId
      workflow.nodes = workflow.nodes.map((node) => {
        if (node.type !== 'compatibility') return node
        const files = new Map((node.data.archive.files ?? []).map((file) => [file.contentId, file]))
        for (const attachment of node.data.archive.attachments) {
          const candidates =
            attachment.kind === 'material'
              ? mapped.materials
                  .filter((item) => item.id === attachment.id)
                  .map((item) => ({ name: item.name, content: item.content }))
              : attachment.kind === 'input'
                ? mapped.inputs
                    .filter((item) => item.inputId === attachment.id)
                    .map((item) => ({ name: item.name, content: item.content }))
                : mapped.results
                    .filter((item) => item.id === attachment.id)
                    .flatMap((item) => item.outputs.map((output) => ({ name: output.name, content: output.content })))
          for (const item of candidates)
            if (item.content.kind === 'managed')
              files.set(item.content.contentId, {
                contentId: item.content.contentId,
                sha256: item.content.sha256,
                mimeType: item.content.mimeType,
                sizeBytes: item.content.sizeBytes,
                name: item.name,
              })
        }
        return { ...node, data: { ...node.data, archive: { ...node.data.archive, files: [...files.values()] } } }
      })
      if (intent.beforeWorkflow) {
        const before = intent.beforeWorkflow
        // One offset preserves the entire imported subgraph. Leave a generous
        // measured-media allowance beside the existing graph; never rearrange it.
        const right = before.nodes.length
          ? Math.max(...before.nodes.map((node) => node.position.x + 640))
          : -before.viewport.x / before.viewport.zoom
        const minX = workflow.nodes.length ? Math.min(...workflow.nodes.map((node) => node.position.x)) : 0
        const minY = workflow.nodes.length ? Math.min(...workflow.nodes.map((node) => node.position.y)) : 0
        const top = before.nodes.length
          ? Math.min(...before.nodes.map((node) => node.position.y))
          : -before.viewport.y / before.viewport.zoom
        workflow.nodes = workflow.nodes.map((node) => ({
          ...node,
          position: { x: node.position.x + right - minX, y: node.position.y + top - minY },
        }))
      }
      const restoredNodes = new Set(mapped.transferredHistories?.map((history) => history.nodeId) ?? [])
      workflow.nodes = workflow.nodes.map((node) => {
        if (!restoredNodes.has(node.id) || !('importedSelection' in node)) return node
        const { importedSelection: _fallback, ...native } = node
        return native
      })
      if (!validateWorkflowArchiveDocument(workflow).ok)
        throw new WorkbenchInputError(
          'invalid_prepared_canvas',
          'The prepared project graph is not valid and was not published.',
        )
      assertImportedReferenceOwners(workflow, mapped.results)
      const roots = [
        ...adoptedSequenceSources(workflow.nodes).map(source => ({
          referenceId: archivedSequenceOriginalRoot(workflow, source).referenceId,
          contentId: source.assetId,
        })),
        ...workflow.nodes.flatMap((node) =>
          node.type === 'compatibility'
            ? (node.data.archive.files ?? [])
                .filter((file) => !file.missing)
                .map((file) => ({ referenceId: `archive:${node.id}:${file.contentId}`, contentId: file.contentId }))
            : [],
        ),
        ...mapped.materials.flatMap((item) =>
          item.content.kind === 'managed'
            ? [{ referenceId: `material:${item.id}`, contentId: item.content.contentId }]
            : [],
        ),
        ...mapped.inputs.flatMap((item) =>
          item.content.kind === 'managed'
            ? [{ referenceId: `input:${item.kind}:${item.inputId}`, contentId: item.content.contentId }]
            : [],
        ),
      ]
      // Never replace the snapshot-specific roots created in the same project ownership domain.
      for (const root of roots)
        await d.store.workbench({
          type: 'retainContentRoot',
          input: { ownerKind: 'project', ownerId: ids.workspaceItemId, ...root },
        })
      for (let index = 0; index < mapped.results.length; index += 50)
        await d.store.workbench({
          type: 'putImportedSnapshots',
          input: { operationId: current.id, snapshots: mapped.results.slice(index, index + 50) },
        })
      const root = projectTransferRoot(d.dataDirectory, current.id)
      const publication = {
        version: 1,
        workflow,
        assets,
        bindingHints: mapped.manifest.runtimeBindingHints,
        externalDependencies: mapped.manifest.externalDependencies,
        ...(mapped.transferredHistories?.length
          ? {
              transferredHistory: {
                commandId: `project-history:${current.id}`,
                workflow,
                workspaceItemId: ids.workspaceItemId,
                histories: mapped.transferredHistories,
                results: mapped.results,
              },
            }
          : {}),
      }
      intent = { ...intent, publicationFingerprint: workbenchFingerprint(publication) }
      await publishPreparedProjectFile(d.dataDirectory, join(root, 'publication.json'), {
        bytes: Buffer.from(JSON.stringify(publication)),
      })
      if (!intent.beforeWorkflow)
        await publishPreparedProjectFile(
          d.dataDirectory,
          getWorkflowFilePath(join(d.dataDirectory, 'workflows'), workflow.id),
          { bytes: Buffer.from(JSON.stringify(workflow)) },
        )
      current = await this.update(current, 'prepared', intent)
      signal?.throwIfAborted()
      current = await this.update(current, 'publishing', intent)
      // This is the no-cancellation point: all content exists and final publication
      // must complete or be finished on restart. No provider execution is involved.
      if (!intent.beforeWorkflow)
        current = await d.store.workbench({
          type: 'commitImportedPublication',
          input: {
            operationId: current.id,
            expectedRevision: current.revision,
            publicResult: { workspaceItemId: ids.workspaceItemId, workflowId: ids.workflowId },
          },
        })
      return this.indexPublished(current, intent)
    })
  }

  async cancel(operation: WorkbenchOperation): Promise<void> {
    const current = await this.operation(operation.id),
      intent = this.intent(current)
    if (
      ['published', 'indexed'].includes(current.state) ||
      (await this.d.readData()).workspaceImportReceipts?.some((receipt) => receipt.operationId === current.id)
    )
      throw new WorkbenchInputError(
        'project_already_published',
        'The project was already published. Remove it through the normal workspace controls.',
      )
    if (intent.beforeWorkflow && intent.ids) {
      const workflow = await this.d.getWorkflow(intent.ids.workflowId)
      if (workflow.appliedCanvasCommands?.some((receipt) => receipt.commandId === `project-import:${current.id}`)) {
        await this.indexPublished(current, intent)
        throw new WorkbenchInputError(
          'project_already_published',
          'The Canvas graph already contains this import. Its receipt was recovered; use normal undo to remove it.',
        )
      }
      await this.d.transactData((data) => ({
        ...data,
        assetCache: {
          ...data.assetCache,
          items: data.assetCache.items.filter((asset) => asset.pendingProjectImportId !== current.id),
        },
      }))
    }
    await this.d.store.workbench({ type: 'discardPreparedImportedSnapshots', input: { operationId: current.id } })
    if (intent.ids && !intent.beforeWorkflow)
      await this.d.store.workbench({
        type: 'replaceRoots',
        input: { ownerKind: 'project', ownerId: intent.ids.workspaceItemId, roots: [] },
      })
    await this.d.store.workbench({
      type: 'replaceRoots',
      input: { ownerKind: 'operation', ownerId: current.id, roots: [] },
    })
    await this.update(current, 'cancelled', intent)
    // Remove only staging that is private to this operation. Prepared immutable
    // originals remain eligible for ordinary retention-aware cleanup, not broad rm.
    if (intent.stagingName) await this.discardStaging(current)
  }

  async discardStaging(operation: WorkbenchOperation): Promise<void> {
    const intent = this.intent(operation)
    if (!intent.stagingName) return
    if (!/^project-import-[a-zA-Z0-9_-]{6,80}$/u.test(intent.stagingName))
      throw new WorkbenchInputError('invalid_project_staging', 'The operation staging identity is invalid.')
    const root = projectTransferRoot(this.d.dataDirectory, operation.id),
      directory = join(root, intent.stagingName)
    let info: Awaited<ReturnType<typeof lstat>>
    try {
      info = await lstat(directory)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
      throw error
    }
    if (
      !info.isDirectory() ||
      info.isSymbolicLink() ||
      (await realpath(directory)) !== join(await realpath(root), intent.stagingName)
    )
      throw new WorkbenchInputError(
        'invalid_project_staging',
        'The owned staging directory failed its containment check.',
      )
    await rm(directory, { recursive: true, force: true })
  }
  async restoreStaged(operation: WorkbenchOperation): Promise<StagedProjectContainer> {
    const intent = this.intent(operation),
      root = projectTransferRoot(this.d.dataDirectory, operation.id)
    if (
      !intent.stagingName ||
      !/^project-import-[a-zA-Z0-9_-]{6,80}$/u.test(intent.stagingName) ||
      !intent.files ||
      !intent.bundle
    )
      throw new WorkbenchInputError('project_staging_missing', 'The inspected project staging record is unavailable.')
    const directory = join(root, intent.stagingName),
      info = await lstat(directory),
      actual = await realpath(directory)
    if (!info.isDirectory() || info.isSymbolicLink() || actual !== join(await realpath(root), intent.stagingName))
      throw new WorkbenchInputError(
        'invalid_project_staging',
        'The inspected project staging directory failed its containment check.',
      )
    const files = new Map<string, StagedProjectFile>()
    for (const file of intent.files) {
      const path = projectContainerPath(file.path)
      files.set(path, { ...file, filePath: join(directory, path) })
    }
    return {
      directory,
      format: intent.format,
      files,
      totalBytes: intent.files.reduce((sum, file) => sum + file.sizeBytes, 0),
      dispose: () => rm(directory, { recursive: true, force: true }),
    }
  }
  intent(operation: WorkbenchOperation): ProjectImportIntent {
    const value = operation.privateData
    if (
      !libraryRecord(value) ||
      value.version !== 1 ||
      typeof value.sourcePath !== 'string' ||
      !['folder', 'zip'].includes(String(value.format))
    )
      throw new WorkbenchInputError(
        'project_import_record_invalid',
        'The accepted project import record is damaged. Originals were not overwritten.',
      )
    return value as unknown as ProjectImportIntent
  }
  private async indexPublished(
    operation: WorkbenchOperation,
    intent: ProjectImportIntent,
  ): Promise<{ workspaceItemId: string; workflow: WorkflowDocument; beforeWorkflow?: WorkflowDocument }> {
    const ids = intent.ids
    if (!ids)
      throw new WorkbenchInputError(
        'project_identity_missing',
        'The prepared project identity allocation is unavailable.',
      )
    const root = projectTransferRoot(this.d.dataDirectory, operation.id)
    const prepared = await readPreparedProjectJson<{
      version: number
      workflow: WorkflowDocument
      assets: AssetItem[]
      transferredHistory?: RegisterPortableTransferredHistoryInput
    }>(root, join(root, 'publication.json'))
    if (
      !intent.publicationFingerprint ||
      workbenchFingerprint(prepared) !== intent.publicationFingerprint ||
      prepared.version !== 1 ||
      prepared.workflow.id !== ids.workflowId ||
      prepared.workflow.projectId !== (intent.beforeWorkflow?.projectId ?? ids.workspaceItemId) ||
      !validateWorkflowArchiveDocument(prepared.workflow).ok ||
      !Array.isArray(prepared.assets)
    )
      throw new WorkbenchInputError('prepared_project_invalid', 'The prepared project publication record is invalid.')
    const preparePublication = async () => {
      if (prepared.transferredHistory) {
        if (!this.d.restoreTransferredHistory)
          throw new WorkbenchInputError(
            'project_transfer_history_unavailable',
            'Transferred versions require the native generation registry. The prepared project was not indexed as a fallback-only import.',
          )
        await this.d.restoreTransferredHistory(prepared.transferredHistory)
      }
      await this.d.transactData((data) => {
        if (intent.beforeWorkflow && !data.workspaceItems.some(item => item.id === ids.workspaceItemId && item.kind === 'canvas' && item.workflowOwnerId === intent.beforeWorkflow!.projectId))
          throw new WorkbenchInputError('project_target_changed', 'The destination Canvas owner changed. No imported work was indexed.')
        const existing = data.workspaceImportReceipts?.find((receipt) => receipt.operationId === operation.id)
        if (existing) {
          if (existing.workspaceItemId !== ids.workspaceItemId || existing.workflowId !== ids.workflowId)
            throw new WorkbenchInputError(
              'project_receipt_conflict',
              'The import publication identity conflicts with its existing receipt.',
            )
          return data
        }
        if (
          (!intent.beforeWorkflow && data.workspaceItems.some((item) => item.id === ids.workspaceItemId)) ||
          prepared.assets.some((asset) =>
            data.assetCache.items.some((item) => item.id === asset.id && item.contentHash !== asset.contentHash),
          )
        )
          throw new WorkbenchInputError(
            'project_identity_collision',
            'An allocated project identity is already in use. Existing work was not overwritten.',
          )
        if ((data.workspaceImportReceipts?.length ?? 0) >= 100_000)
          throw new WorkbenchInputError(
            'project_receipt_capacity',
            'The workspace import receipt capacity has been reached. No old publication evidence was removed.',
          )
        const sortOrder = data.workspaceItems.reduce((maximum, item) => Math.max(maximum, item.sortOrder), -1) + 1
        return {
          ...data,
          workspaceItems: intent.beforeWorkflow
            ? data.workspaceItems
            : [
                ...data.workspaceItems,
                {
                  id: ids.workspaceItemId,
                  kind: 'canvas',
                  workflowOwnerId: ids.workspaceItemId,
                  title: prepared.workflow.name,
                  sortOrder,
                  createdAt: operation.createdAt,
                  updatedAt: operation.createdAt,
                },
              ],
          assetCache: {
            ...data.assetCache,
            items: [
              ...data.assetCache.items,
              ...prepared.assets.filter((asset) => !data.assetCache.items.some((item) => item.id === asset.id)),
            ],
          },
          workspaceImportReceipts: intent.beforeWorkflow
            ? (data.workspaceImportReceipts ?? [])
            : [
                ...(data.workspaceImportReceipts ?? []),
                {
                  operationId: operation.id,
                  workspaceItemId: ids.workspaceItemId,
                  workflowId: ids.workflowId,
                  publishedAt: new Date().toISOString(),
                },
              ],
        }
      })
    }
    const finishPublication = async (workflow: WorkflowDocument) => {
      if (intent.beforeWorkflow) {
        const current = await this.operation(operation.id)
        if (current.state !== 'published' && current.state !== 'indexed')
          await this.d.store.workbench({
            type: 'commitImportedPublication',
            input: {
              operationId: current.id,
              expectedRevision: current.revision,
              publicResult: { workspaceItemId: ids.workspaceItemId, workflowId: ids.workflowId },
            },
          })
      }
      if (intent.beforeWorkflow)
        await this.d.transactData((data) =>
          data.workspaceImportReceipts?.some((receipt) => receipt.operationId === operation.id)
            ? data
            : {
                ...data,
                assetCache: {
                  ...data.assetCache,
                  items: data.assetCache.items.map((asset) => {
                    if (asset.pendingProjectImportId !== operation.id) return asset
                    const { pendingProjectImportId: _pending, ...published } = asset
                    return published
                  }),
                },
                workspaceImportReceipts: [
                  ...(data.workspaceImportReceipts ?? []),
                  {
                    kind: 'merge' as const,
                    ...(prepared.workflow.projectId !== ids.workspaceItemId ? { workflowOwnerId: prepared.workflow.projectId } : {}),
                    operationId: operation.id,
                    workspaceItemId: ids.workspaceItemId,
                    workflowId: ids.workflowId,
                    publishedAt: new Date().toISOString(),
                  },
                ],
              },
        )
      const current = await this.operation(operation.id)
      if (current.state !== 'indexed') await this.update(current, 'indexed', intent)
      await this.d.store.workbench({
        type: 'replaceRoots',
        input: { ownerKind: 'operation', ownerId: operation.id, roots: [] },
      })
      this.d.publishWorkflow?.(workflow)
      this.d.progress?.(operation.id, 'published', 1, 1, 0)
    }
    if (intent.beforeWorkflow) {
      if (!this.d.applyCommand)
        throw new WorkbenchInputError('project_merge_unavailable', 'Canvas publication is unavailable.')
      const before = intent.beforeWorkflow
      try {
        await this.d.applyCommand(
          {
            commandId: `project-import:${operation.id}`,
            workflowId: ids.workflowId,
            expectedGraphRevision: before.revision,
            operations: [
              { type: 'restore_nodes', nodes: prepared.workflow.nodes },
              ...(prepared.workflow.edges.length
                ? [{ type: 'connect_edges' as const, edges: prepared.workflow.edges }]
                : []),
              ...(prepared.workflow.archivedEdges?.length
                ? [
                    {
                      type: 'replace_archived_edges' as const,
                      edges: [...(before.archivedEdges ?? []), ...prepared.workflow.archivedEdges],
                    },
                  ]
                : []),
              ...(prepared.workflow.groups?.length
                ? [{ type: 'replace_groups' as const, groups: [...(before.groups ?? []), ...prepared.workflow.groups] }]
                : []),
            ],
          },
          {
            preparePublication,
            finishPublication,
            preparedImportReferences: {
              nodes: prepared.workflow.nodes,
              edges: prepared.workflow.edges,
              missingAssetIds: intent
                .bundle!.materials.filter((material) => material.content.kind === 'missing')
                .map((material) => ids.materials[material.id]!),
              missingOutputs: intent.bundle!.results.flatMap((snapshot) =>
                snapshot.outputs
                  .filter((output) => output.content.kind === 'missing')
                  .map((output) => ({
                    snapshotId: ids.snapshots[snapshot.id]!,
                    outputId: ids.outputs[output.id]!,
                    sourceNodeId: ids.nodes[snapshot.sourceNodeId]!,
                    mediaKind: output.mediaKind,
                  })),
              ),
            },
          },
        )
      } catch (error) {
        if (error instanceof CanvasCommandRejectedError) {
          await this.d.transactData((data) => ({
            ...data,
            assetCache: {
              ...data.assetCache,
              items: data.assetCache.items.filter((asset) => asset.pendingProjectImportId !== operation.id),
            },
          }))
          await this.update(await this.operation(operation.id), 'prepared', intent)
        }
        if (
          (error as Error)?.name === 'StaleWorkflowRevisionError' ||
          (error as { code?: string })?.code === 'canvas_revision_conflict'
        ) {
          await this.update(await this.operation(operation.id), 'merge_conflict', intent)
          throw new WorkbenchInputError(
            'project_target_changed',
            'The destination Canvas changed. Its existing work is preserved. Cancel this preparation and inspect the project again after saving.',
          )
        }
        throw error
      }
    } else {
      await preparePublication()
      const workflow = await this.d.getWorkflow(ids.workflowId).catch(() => {
        throw new WorkbenchInputError(
          'imported_project_deleted',
          'The already-published project was deleted. It was not recreated.',
        )
      })
      await finishPublication(workflow)
    }
    const workflow = await this.d.getWorkflow(ids.workflowId)
    return {
      workspaceItemId: ids.workspaceItemId,
      workflow,
      ...(intent.beforeWorkflow ? { beforeWorkflow: intent.beforeWorkflow } : {}),
    }
  }
  private async operation(id: string): Promise<WorkbenchOperation> {
    const operation = await this.d.store.workbench({ type: 'getOperation', input: { id: libraryIdentity(id) } })
    if (!operation || !['project_import', 'canvas_template'].includes(operation.kind))
      throw new WorkbenchInputError('project_import_missing', 'The project import no longer exists.')
    return operation
  }
  private update(
    operation: WorkbenchOperation,
    state: string,
    privateData: ProjectImportIntent,
  ): Promise<WorkbenchOperation> {
    return this.d.store.workbench({
      type: 'updateOperation',
      input: {
        id: operation.id,
        expectedRevision: operation.revision,
        state,
        privateData,
        publicResult: operation.publicResult,
      },
    })
  }
}
