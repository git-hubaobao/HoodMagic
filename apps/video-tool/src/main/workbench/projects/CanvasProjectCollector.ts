import { isProjectFileEditCapture } from '../../editProjects/EditProjectCapture'
import { portablePortraitReferences } from './PortablePortraitReferences'
import { createHash, randomUUID } from 'node:crypto'
import {
  type GenerationArtifact,
  type GenerationRun,
  generationRunPurpose,
  immutableJsonSnapshot,
  type JsonObject,
  type JsonValue,
} from '@hoodmagic/generation-core'
import type { VideoToolData } from '@hoodmagic/storage'
import {
  createPrimaryWorkflow,
  mapWorkflowNodeReferences,
  parseWorkflowPromptMentions,
  visitWorkflowNodeReferences,
  editSequenceSourceKind,
  type EditSequenceSource,
  type WorkflowDocument,
  type WorkflowEmbeddedAsset,
  type WorkflowImageInvocationInput,
  type WorkflowImportedResultRef,
  type WorkflowNode,
  type WorkflowRecipeReferenceAsset,
  type WorkflowTransferRecipeState,
  type WorkflowVideoGenerationNode,
  type WorkflowVideoOperationSourcePromptDraft,
} from '@hoodmagic/video-core'
import type {
  ImportedResultContent,
  ImportedResultMedia,
  ImportedResultSnapshot,
} from '../../../shared/workbench/importedResults'
import {
  libraryIdentity,
  libraryName,
  libraryRecord,
  WorkbenchInputError,
} from '../../../shared/workbench/libraryValidation'
import { parseManagedContentLocator } from '../../../shared/workbench/managedContentLocator'
import {
  PORTABLE_CANVAS_SCHEMA,
  PORTABLE_STORYBOARD_CANVAS_SCHEMA,
  PORTABLE_STORYBOARD_PROJECT_VERSION,
  PORTABLE_STORYBOARD_DOCUMENT,
  PORTABLE_PROJECT_DOCUMENTS,
  PORTABLE_PROJECT_FORMAT,
  PORTABLE_PROJECT_VERSION,
  type PortableExternalDependency,
  type PortableProjectBundle,
  type PortableProjectInput,
  type PortableProjectMaterial,
  type PortableRuntimeBindingHint,
  type PortableTransferredHistory,
} from '../../../shared/workbench/portableProject'
import type { AtomicGenerationRuntimeProjection } from '../../features/generation/GenerationRuntimeReadModel'
import { withContentPublication } from '../../persistence/ContentPublicationGate'
import type { ManagedContentStore } from '../library/ManagedContentStore'
import { isMissingLibraryContent } from '../library/WorkbenchLibrarySources'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import type { ManagedWorkbenchContent, WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { portableAudioParameters } from './PortableAudioParameters'
import {
  type AssembledPortableProject,
  assemblePortableProject,
  type PortableProjectOriginal,
} from './PortableProjectAssembly'
import { portableAssetUrl } from './PortableProjectIdentityMap'
import { portableModelHint, portableStandardModelName } from './PortableProjectModelBindings'
import { parsePortableInputs } from './PortableProjectValidation'
import { portableHistorySnapshot, storyboardHistoryReference } from './PortableTransferredHistory'

export type ProjectOriginalSource = Readonly<
  | { kind: 'file'; filePath: string; name: string; expectedHash?: string }
  | { kind: 'text'; text: string; name: string; format: 'plain' | 'markdown' }
>
export type ProjectAttachmentCapture = Readonly<{
  source: ProjectOriginalSource
  descriptor: PortableProjectInput['descriptor']
  additional?: readonly {
    inputId: string
    name: string
    source: ProjectOriginalSource
    descriptor: PortableProjectInput['descriptor']
  }[]
}>
export type CanvasProjectCollectorDependencies = Readonly<{
  dataDirectory: string
  store: WorkbenchStorePort
  managed: ManagedContentStore
  readData(): Promise<VideoToolData>
  getWorkflow(workflowId: string): Promise<WorkflowDocument>
  verifySequenceOriginal?(workflow: WorkflowDocument, source: EditSequenceSource, requireCurrent?: boolean): Promise<EditSequenceSource | undefined>
  getProjection(workflowId: string): Promise<AtomicGenerationRuntimeProjection>
  getPortableModelHints?(workflowId: string): Promise<readonly PortableRuntimeBindingHint[]>
  resolveArtifact(artifact: GenerationArtifact): Promise<ProjectOriginalSource | undefined>
  resolveAssociatedArtifact?(parent: GenerationArtifact, associated: NonNullable<GenerationArtifact['associatedArtifacts']>[number]): Promise<ProjectOriginalSource | undefined>
  resolveImageArtifact(id: string): Promise<ProjectOriginalSource | undefined>
  resolveVideoTask(id: string): Promise<ProjectOriginalSource | undefined>
  resolveAsset?(assetId: string, signal?: AbortSignal, operationId?: string): Promise<ProjectOriginalSource | undefined>
  captureInput(
    kind: PortableProjectInput['kind'],
    inputId: string,
    descriptor: unknown,
  ): Promise<ProjectAttachmentCapture>
}>
const mediaHandle = (handle: import('@hoodmagic/video-core').WorkflowSourceHandle): ImportedResultMedia => {
  if (handle === 'image' || handle === 'video' || handle === 'audio' || handle === 'text') return handle
  throw new WorkbenchInputError('invalid_storyboard_media_binding', 'A shot endpoint must use a storyboard row binding, never a media result binding.')
}
const identity = (kind: string, ...values: string[]) =>
  `${kind}-${createHash('sha256').update(JSON.stringify(values)).digest('hex')}`
// biome-ignore lint/suspicious/noControlCharactersInRegex: Portable labels intentionally remove non-printing control characters.
const portableLabelControlCharacters = /[\u0000-\u001f\u007f]/gu
const label = (value: string, fallback = 'Original'): string =>
  value.trim().replace(portableLabelControlCharacters, ' ').slice(0, 220) || fallback
const generationKind = (node: WorkflowNode): ImportedResultMedia | undefined =>
  ['text_generation', 'image_generation', 'video_generation', 'audio_generation'].includes(node.type)
    ? (node.type.replace('_generation', '') as ImportedResultMedia)
    : undefined
export type CanvasProjectSnapshotScope = 'project' | 'template'
export const canvasProjectSnapshotSignature = (
  workflow: WorkflowDocument,
  projection: AtomicGenerationRuntimeProjection,
  scope: CanvasProjectSnapshotScope = 'project',
) =>
  workbenchFingerprint({
    workflow,
    // A template captures the existing document and history without waiting for
    // active work. Progress and lifecycle events do not change that content.
    // Immutable run inputs still participate so a different attempt or payload
    // cannot cross the originals-preparation boundary unnoticed.
    ...(scope === 'template' ? { attempts: projection.runs.map((run) => ({
      id: run.id, nodeId: run.nodeId, mediaKind: run.mediaKind, purpose: generationRunPurpose(run),
      submissionSequence: run.submissionSequence, acceptedAt: run.acceptedAt,
      inputSnapshot: run.inputSnapshot, configurationSnapshot: run.configurationSnapshot,
      ...(run.graphSnapshot ? { graphSnapshot: run.graphSnapshot } : {}),
      ...(run.transferSource ? { transferSource: run.transferSource } : {}),
    })) } : { watermark: projection.watermark }),
    selections: projection.selections,
    artifacts: projection.artifacts,
  })

/**
 * Captures real Canvas intent and its dependency closure, not a directory-shaped guess.
 * No network requests or provider commands are issued. A missing original remains an
 * explicit dependency, while model identities become non-executable rebinding hints.
 */
export class CanvasProjectCollector {
  constructor(private readonly dependencies: CanvasProjectCollectorDependencies) {}

  async collect(request: {
    workspaceItemId: string
    expectedRevision: number
    operationId: string
    signal?: AbortSignal
    expectedSnapshotSignature?: string
    snapshotScope?: CanvasProjectSnapshotScope
  }): Promise<AssembledPortableProject> {
    const d = this.dependencies,
      workspaceItemId = libraryIdentity(request.workspaceItemId),
      operationId = libraryIdentity(request.operationId)
    return withContentPublication(d.dataDirectory, async () => {
      const data = await d.readData()
      const owner = data.workspaceItems.find((item) => item.id === workspaceItemId && item.kind === 'canvas')
      if (!owner || owner.kind !== 'canvas')
        throw new WorkbenchInputError('project_owner_missing', 'The Canvas no longer exists.')
      const workflowId = createPrimaryWorkflow(owner.workflowOwnerId).id
      const workflow = await d.getWorkflow(workflowId),
        projection = await d.getProjection(workflowId)
      if (workflow.id !== workflowId || workflow.projectId !== owner.workflowOwnerId || workflow.revision !== request.expectedRevision)
        throw new WorkbenchInputError(
          'project_snapshot_changed',
          'The Canvas changed. Save the current document and retry the export.',
        )
      // A projection is scoped by Main, not by a node name (which can be
      // identical in two projects). Old runs may predate explicit owners.
      if (projection.runs.some(run => run.workflowId !== workflowId || (run.owner &&
          (run.owner.kind !== 'canvas' || run.owner.workspaceItemId !== workspaceItemId ||
           run.owner.workflowId !== workflowId))) ||
          projection.artifacts.some(artifact => artifact.workflowId !== workflowId))
        throw new WorkbenchInputError('project_history_owner_invalid', 'The generation history belongs to another Canvas.')
      const before = canvasProjectSnapshotSignature(workflow, projection, request.snapshotScope)
      if (request.expectedSnapshotSignature && request.expectedSnapshotSignature !== before)
        throw new WorkbenchInputError(
          'project_snapshot_changed',
          'The Canvas or selected results changed while preparing its originals. Retry the current document.',
        )
      const collected = await this.capture(workspaceItemId, workflow, projection, data, operationId, request.snapshotScope ?? 'project', request.signal)
      const [afterWorkflow, afterProjection, afterData] = await Promise.all([
        d.getWorkflow(workflowId),
        d.getProjection(workflowId),
        d.readData(),
      ])
      if (
        !afterData.workspaceItems.some((item) => item.id === workspaceItemId && item.kind === 'canvas' && item.workflowOwnerId === owner.workflowOwnerId) ||
        before !== canvasProjectSnapshotSignature(afterWorkflow, afterProjection, request.snapshotScope)
      )
        throw new WorkbenchInputError(
          'project_snapshot_changed',
          'The Canvas or selected results changed while capturing the project. No mixed-version export was published.',
        )
      request.signal?.throwIfAborted()
      return assemblePortableProject(collected.bundle, collected.originals)
    })
  }

  private async capture(
    workspaceItemId: string,
    workflow: WorkflowDocument,
    projection: AtomicGenerationRuntimeProjection,
    data: VideoToolData,
    operationId: string,
    scope: CanvasProjectSnapshotScope,
    signal?: AbortSignal,
  ): Promise<{ bundle: PortableProjectBundle; originals: PortableProjectOriginal[] }> {
    const d = this.dependencies,
      now = new Date().toISOString()
    const packageId = randomUUID()
    const fallbackHints = new Map(
      ((await d.getPortableModelHints?.(workflow.id)) ?? []).map((hint) => [hint.nodeId, hint]),
    )
    const materials = new Map<string, PortableProjectMaterial>(),
      snapshots = new Map<string, ImportedResultSnapshot>(),
      inputs = new Map<string, PortableProjectInput>(),
      originals = new Map<string, PortableProjectOriginal>()
    const external = new Map<string, PortableExternalDependency>(),
      hints: PortableRuntimeBindingHint[] = []
    const nativeReferences = new Map<string, WorkflowImportedResultRef>()
    const missing = (
      id: string,
      name: string,
      nodeId: string,
      slot: string,
      kind: PortableExternalDependency['kind'] = 'missing_original',
    ): ImportedResultContent => {
      const dependencyId = identity('dependency', id),
        previous = external.get(dependencyId)
      const references = [...(previous?.references ?? []), { nodeId, slot }].filter(
        (ref, index, values) =>
          values.findIndex((other) => other.nodeId === ref.nodeId && other.slot === ref.slot) === index,
      )
      external.set(dependencyId, {
        id: dependencyId,
        kind,
        label: label(name),
        reason: 'Original content must be supplied or explicitly rebound on the destination.',
        references,
      })
      return { kind: 'missing', dependencyId, label: label(name) }
    }
    const freeze = async (
      source: ProjectOriginalSource,
      expectedKind?: ImportedResultMedia,
    ): Promise<ImportedResultContent> => {
      signal?.throwIfAborted()
      let content: ManagedWorkbenchContent,
        dimensions: { width?: number; height?: number } = {}
      if (source.kind === 'text')
        content = await d.managed.importText(label(source.name), source.text, source.format, operationId)
      else {
        const copied = await d.managed.importFile(source.filePath, {
          preserveUndecodable: true,
          ownerOperationId: operationId,
          originalName: source.name,
          ...(signal ? { signal } : {}),
        })
        content = copied.content
        dimensions = copied.facts
        if (source.expectedHash && content.sha256 !== source.expectedHash)
          throw new WorkbenchInputError(
            'project_source_identity_changed',
            'An original no longer matches the content referenced by the Canvas.',
          )
      }
      if (expectedKind && content.contentKind !== expectedKind)
        throw new WorkbenchInputError(
          'project_source_kind_changed',
          'An original does not match its declared media kind.',
        )
      originals.set(content.id, await d.managed.resolve(content.id))
      return {
        kind: 'managed',
        contentId: content.id,
        sha256: content.sha256,
        mimeType: content.mimeType,
        sizeBytes: content.sizeBytes,
        ...(dimensions.width ? { width: dimensions.width } : {}),
        ...(dimensions.height ? { height: dimensions.height } : {}),
      }
    }
    const attempt = async (
      key: string,
      name: string,
      nodeId: string,
      slot: string,
      resolve: () => Promise<ProjectOriginalSource | undefined>,
      kind?: ImportedResultMedia,
    ): Promise<ImportedResultContent> => {
      let source: ProjectOriginalSource | undefined
      try {
        source = await resolve()
      } catch (error) {
        signal?.throwIfAborted()
        if (!isMissingLibraryContent(error)) throw error
      }
      if (!source) return missing(key, name, nodeId, slot)
      try {
        return await freeze(source, kind)
      } catch (error) {
        signal?.throwIfAborted()
        if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return missing(key, name, nodeId, slot)
        // An I/O failure, corruption, or unsupported content is not a successful export.
        throw error
      }
    }
    const captureAsset = async (
      assetId: string,
      name: string,
      nodeId: string,
      kind: ImportedResultMedia,
      sourceHint?: WorkflowEmbeddedAsset,
    ): Promise<WorkflowEmbeddedAsset> => {
      const existing = materials.get(assetId)
      if (!existing) {
        const asset = data.assetCache.items.find((item) => item.id === assetId)
        const locator = parseManagedContentLocator(asset?.assetUrl || asset?.url || sourceHint?.assetUrl || '')
        const content =
          locator || (asset && (asset.localFilePath || d.resolveAsset))
            ? await attempt(
                `asset:${assetId}`,
                asset?.name ?? name,
                nodeId,
                'material',
                async () => {
                  // Workbench originals have an authoritative content registry. Resolve
                  // its immutable bytes, never a thumbnail, remote URL or Renderer path.
                  if (locator) {
                    try {
                      const original = await d.managed.resolve(locator.id)
                      if (
                        original.content.contentKind !== kind ||
                        (asset?.contentHash && asset.contentHash !== original.content.sha256)
                      )
                        throw new WorkbenchInputError(
                          'project_source_identity_changed',
                          'The library original no longer matches this material.',
                        )
                      return {
                        kind: 'file',
                        filePath: original.filePath,
                        name: original.content.originalName,
                        expectedHash: original.content.sha256,
                      }
                    } catch (error) {
                      if (!isMissingLibraryContent(error) || !d.resolveAsset) throw error
                    }
                  }
                  if (d.resolveAsset) return d.resolveAsset(assetId, signal, operationId)
                  return {
                    kind: 'file',
                    filePath: asset!.localFilePath!,
                    name: asset!.fileName || asset!.name,
                    ...(asset!.contentHash ? { expectedHash: asset!.contentHash } : {}),
                  }
                },
                kind,
              )
            : missing(
                `asset:${assetId}`,
                asset?.name ?? name,
                nodeId,
                'material',
                asset?.libraryKind === 'virtual_human'
                  ? 'provider_asset'
                  : asset?.assetUrl?.startsWith('http')
                    ? 'remote_asset'
                    : 'missing_original',
              )

        // Imported slots have no file or registry record. Never convert a failed
        // lookup of a real original (including a hash mismatch) into a slot.
        if (!asset && !locator && content.kind === 'missing' && sourceHint?.status === 'Unknown' &&
            sourceHint.assetId === assetId && sourceHint.assetUrl === `hoodmagic-project://missing/${encodeURIComponent(assetId)}`) {
          const dep = external.get(content.dependencyId)!
          external.set(dep.id, { ...dep, reason: '模板不含原件，请重新绑定。' })
        }
        materials.set(assetId, {
          id: assetId,
          name: label(asset?.name ?? name),
          mediaKind: kind,
          content,
          ...(asset?.directorExportId ? { directorExportId: asset.directorExportId } : {}),
          ...(asset?.libraryOrigin || asset?.librarySelection ? { libraryOrigin: asset.libraryOrigin ?? asset.librarySelection!.origin } : {}),
        })
        if (asset?.directorExportId)
          await attachment('scene', asset.directorExportId, { sourceKind: 'director_scene' }, nodeId)
      } else if (existing.mediaKind !== kind)
        throw new WorkbenchInputError(
          'project_asset_kind_conflict',
          'The same material is referenced using incompatible media kinds.',
        )
      const material = materials.get(assetId)!
      if (material.content.kind === 'missing') {
        const dependency = external.get(material.content.dependencyId)
        if (
          dependency &&
          !dependency.references.some((reference) => reference.nodeId === nodeId && reference.slot === 'material')
        )
          external.set(dependency.id, {
            ...dependency,
            references: [...dependency.references, { nodeId, slot: 'material' }],
          })
      }
      return {
        assetId,
        assetUrl: portableAssetUrl(assetId),
        name: material.name,
        namespace: 'public',
        status: material.content.kind === 'managed' ? 'Active' : 'Unknown',
        ...(material.content.kind === 'managed' && material.content.width && material.content.height
          ? { width: material.content.width, height: material.content.height }
          : {}),
      }
    }
    const materialForResult = (reference: WorkflowImportedResultRef, kind: ImportedResultMedia): string => {
      const snapshot = snapshots.get(reference.snapshotId),
        output = snapshot?.outputs.find((item) => item.id === reference.outputId)
      if (!snapshot || !output || output.mediaKind !== kind)
        throw new WorkbenchInputError(
          'project_result_kind_conflict',
          'A result reference does not match its original media kind.',
        )
      const id =
        output.content.kind === 'managed' && output.content.assetId
          ? output.content.assetId
          : identity('result-material', reference.snapshotId, reference.outputId)
      if (!materials.has(id))
        materials.set(id, {
          id,
          name: output.name,
          mediaKind: kind,
          content: output.content,
          fromResult: reference,
          ...(snapshot.directorExportId ? { directorExportId: snapshot.directorExportId } : {}),
        })
      else if (materials.get(id)!.directorExportId !== snapshot.directorExportId)
        throw new WorkbenchInputError(
          'project_scene_source_mismatch',
          'An original material was linked to a different frozen scene result.',
        )
      if (output.content.kind === 'managed' && output.content.assetId !== id)
        snapshots.set(snapshot.id, {
          ...snapshot,
          outputs: snapshot.outputs.map((item) =>
            item.id === output.id && item.content.kind === 'managed'
              ? { ...item, content: { ...item.content, assetId: id } }
              : item,
          ),
        })
      return id
    }
    const captureAssociated = async (parent: GenerationArtifact): Promise<NonNullable<PortableTransferredHistory['versions'][number]['associatedOutputs']>> => {
      const links: NonNullable<PortableTransferredHistory['versions'][number]['associatedOutputs']>[number][] = []
      for (const associated of parent.associatedArtifacts ?? []) {
        if (parent.mediaKind !== 'audio' || associated.parentArtifactId !== parent.id || associated.runId !== parent.runId || associated.nodeId !== parent.nodeId || associated.workflowId !== parent.workflowId || associated.mediaKind !== 'video' || associated.role !== 'soundtrack_video') throw new WorkbenchInputError('project_associated_owner_invalid', 'An associated result has an invalid parent.')
        const snapshotId = typeof associated.metadata.portableSnapshotId === 'string' ? associated.metadata.portableSnapshotId : identity('associated-snapshot', workflow.id, associated.id)
        const outputId = typeof associated.metadata.portableOutputId === 'string' ? associated.metadata.portableOutputId : identity('associated-output', associated.id)
        if (!snapshots.has(snapshotId)) {
          const name = 'Associated soundtrack video'
          const content = await attempt(`associated:${associated.id}`, name, parent.nodeId, 'associated_result',
            async () => d.resolveAssociatedArtifact?.(parent, associated), 'video')
          snapshots.set(snapshotId, {
            id: snapshotId, workflowId: 'portable-canvas', workspaceItemId: 'portable-canvas', sourceNodeId: parent.nodeId,
            mediaKind: 'video', name, outputs: [{ id: outputId, index: 0, role: 'soundtrack_video', mediaKind: 'video', name, content }],
            selectedOutputId: outputId, sourceSummary: { label: 'Associated soundtrack video', createdAt: associated.createdAt }, createdAt: associated.createdAt,
          })
          materialForResult({ snapshotId, outputId }, 'video')
        }
        links.push({ parentOutputId: typeof parent.metadata.portableOutputId === 'string' ? parent.metadata.portableOutputId : identity('output', parent.id), snapshotId, outputId, role: 'soundtrack_video' })
      }
      return links
    }
    const native = async (
      runId: string,
      artifactId: string | undefined,
      nodeId: string,
      kind: ImportedResultMedia,
    ): Promise<WorkflowImportedResultRef> => {
      const key = JSON.stringify([runId, artifactId]),
        found = nativeReferences.get(key)
      if (found) return found
      const candidates = projection.artifacts.filter(
        (artifact) => artifact.runId === runId && artifact.nodeId === nodeId && artifact.mediaKind === kind,
      )
      const selected = artifactId
        ? candidates.find((artifact) => artifact.id === artifactId)
        : (candidates.find((artifact) => artifact.isPrimary) ?? candidates[0])
      const restoredRun = projection.runs.find(
        (run) =>
          run.id === runId &&
          run.nodeId === nodeId &&
          run.transferSource?.sourceIdentity.kind === 'portable_canvas_import',
      )
      const restoredSnapshotId = restoredRun?.transferSource?.sourceIdentity.snapshotId
      const restoredOutputId = selected?.metadata.portableOutputId
      if (selected && typeof restoredSnapshotId === 'string' && typeof restoredOutputId === 'string') {
        const reference = await imported({ snapshotId: restoredSnapshotId, outputId: restoredOutputId })
        nativeReferences.set(key, reference)
        return reference
      }
      const snapshotId = identity('snapshot', workflow.id, runId, kind),
        outputId = identity('output', artifactId ?? selected?.id ?? runId)
      if (!snapshots.has(snapshotId)) {
        const run = projection.runs.find((item) => item.id === runId && item.nodeId === nodeId)
        const outputs: ImportedResultSnapshot['outputs'][number][] = []
        for (const artifact of candidates) {
          const id = identity('output', artifact.id)
          const name = `${kind} ${artifact.outputIndex + 1}`
          const content = await attempt(
            `artifact:${artifact.id}`,
            name,
            nodeId,
            'result',
            () => d.resolveArtifact(artifact),
            kind,
          )
          outputs.push({ id, index: artifact.outputIndex, role: artifact.role, mediaKind: kind, name, content })
        }
        if (!outputs.some((output) => output.id === outputId))
          outputs.push({
            id: outputId,
            index: outputs.length ? Math.max(...outputs.map((output) => output.index)) + 1 : 0,
            role: 'primary',
            mediaKind: kind,
            name: `${kind} original`,
            content: missing(`artifact:${artifactId ?? runId}`, `${kind} original`, nodeId, 'result'),
          })
        const transferred =
          run &&
          generationRunPurpose(run) === 'result_transfer' &&
          run.transferSource?.sourceIdentity.originalPurpose !== 'generation'
        snapshots.set(snapshotId, {
          id: snapshotId,
          workflowId: 'portable-canvas',
          workspaceItemId: 'portable-canvas',
          sourceNodeId: nodeId,
          mediaKind: kind,
          name: label(`${kind} results`),
          outputs,
          selectedOutputId: outputId,
          sourceSummary: {
            label: transferred ? 'From Chat' : 'Canvas generation',
            ...(run
              ? { createdAt: transferred ? (run.transferSource?.sourceCreatedAt ?? run.acceptedAt) : run.acceptedAt }
              : {}),
          },
          createdAt: run?.acceptedAt ?? now,
        })
      } else if (!snapshots.get(snapshotId)!.outputs.some((output) => output.id === outputId)) {
        const previous = snapshots.get(snapshotId)!
        snapshots.set(snapshotId, {
          ...previous,
          outputs: [
            ...previous.outputs,
            {
              id: outputId,
              index: Math.max(...previous.outputs.map((output) => output.index)) + 1,
              role: 'primary',
              mediaKind: kind,
              name: `${kind} original`,
              content: missing(`artifact:${artifactId ?? runId}`, `${kind} original`, nodeId, 'result'),
            },
          ],
        })
      }
      const reference = { snapshotId, outputId }
      nativeReferences.set(key, reference)
      if (kind !== 'text') materialForResult(reference, kind)
      return reference
    }
    const legacy = async (kind: 'image' | 'video', id: string, nodeId: string): Promise<WorkflowImportedResultRef> => {
      const snapshotId = identity('legacy-snapshot', kind, id),
        outputId = identity('legacy-output', kind, id)
      if (!snapshots.has(snapshotId)) {
        const content = await attempt(
          `${kind}:${id}`,
          `${kind} original`,
          nodeId,
          'result',
          () => (kind === 'image' ? d.resolveImageArtifact(id) : d.resolveVideoTask(id)),
          kind,
        )
        snapshots.set(snapshotId, {
          id: snapshotId,
          workflowId: 'portable-canvas',
          workspaceItemId: 'portable-canvas',
          sourceNodeId: nodeId,
          mediaKind: kind,
          name: `${kind} result`,
          outputs: [{ id: outputId, index: 0, role: 'primary', mediaKind: kind, name: `${kind} original`, content }],
          selectedOutputId: outputId,
          sourceSummary: { label: 'Legacy Canvas result' },
          createdAt: now,
        })
      }
      const reference = { snapshotId, outputId }
      materialForResult(reference, kind)
      return reference
    }
    const imported = async (reference: WorkflowImportedResultRef): Promise<WorkflowImportedResultRef> => {
      if (!snapshots.has(reference.snapshotId)) {
        const snapshot = await d.store.workbench({
          type: 'getImportedSnapshot',
          input: { snapshotId: reference.snapshotId, workflowId: workflow.id },
        })
        if (!snapshot || snapshot.workspaceItemId !== workspaceItemId) return reference // Preserve the disconnected archived identity; diagnostics describe the gap.
        const outputs: ImportedResultSnapshot['outputs'][number][] = []
        for (const output of snapshot.outputs) {
          let content = output.content
          if (content.kind === 'managed') {
            try {
              const original = await d.managed.resolve(content.contentId)
              if (
                original.content.sha256 !== content.sha256 ||
                original.content.sizeBytes !== content.sizeBytes ||
                original.content.contentKind !== output.mediaKind
              )
                throw new WorkbenchInputError(
                  'project_source_identity_changed',
                  'An imported result no longer matches its content identity.',
                )
              await d.store.workbench({
                type: 'retainContentRoot',
                input: {
                  ownerKind: 'operation',
                  ownerId: operationId,
                  referenceId: original.content.id,
                  contentId: original.content.id,
                },
              })
              originals.set(original.content.id, original)
            } catch (error) {
              if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw error
              content = missing(`imported:${snapshot.id}:${output.id}`, output.name, snapshot.sourceNodeId, 'result')
            }
          } else
            content = missing(`imported:${snapshot.id}:${output.id}`, content.label, snapshot.sourceNodeId, 'result')
          outputs.push({ ...output, content })
        }
        snapshots.set(snapshot.id, {
          ...snapshot,
          workflowId: 'portable-canvas',
          workspaceItemId: 'portable-canvas',
          outputs,
        })
        for (const output of outputs)
          if (output.mediaKind !== 'text')
            materialForResult({ snapshotId: snapshot.id, outputId: output.id }, output.mediaKind)
        if (snapshot.directorExportId)
          await attachment('scene', snapshot.directorExportId, { sourceKind: 'director_scene' }, snapshot.sourceNodeId)
      }
      // A deleted historical output stays a disconnected reference, never a substituted result.
      return reference
    }
    const attachment = async (
      kind: PortableProjectInput['kind'],
      inputId: string,
      descriptor: unknown,
      nodeId: string,
      allowMissingScene = false,
    ): Promise<void> => {
      const key = `${kind}:${inputId}`
      if (inputs.has(key)) return
      let captured: ProjectAttachmentCapture
      try {
        captured = await d.captureInput(kind, inputId, descriptor)
      } catch (error) {
        signal?.throwIfAborted()
        // A missing editor original must not prevent saving the rest of the user's
        // document. Invalid identities, tampering and arbitrary I/O errors still fail.
        const code = (error as NodeJS.ErrnoException)?.code
        if (kind === 'scene' && allowMissingScene && ['ENOENT','content_missing','project_scene_source_missing'].includes(code ?? '')) {
          const content=missing('director-source:'+inputId,'Missing frozen Director scene or texture original',nodeId,'scene')
          inputs.set(key,{inputId,kind:'scene',name:'Unavailable Director source',content,descriptor:{inputId,sourceKind:'director_scene',schemaVersion:1}})
          return
        }
        if (
          !['markdown', 'document', 'image', 'video', 'audio'].includes(kind) ||
          !['ENOENT', 'managed_markdown_input_missing', 'managed_image_input_missing', 'managed_text_media_input_missing', 'managed_text_document_input_missing'].includes(code ?? '')
        )
          throw error
        const source = libraryRecord(descriptor) ? descriptor : {}
        const allowed = [
          'inputId',
          'contentHash',
          'contentIdentity',
          'mimeType',
          'width',
          'height',
          'sizeBytes',
          'characterCount',
          'kind',
          'name',
          'durationSeconds',
          'processing',
          'format',
          'pageCount',
        ]
        const safeDescriptor = Object.fromEntries(Object.entries(source).filter(([key]) => allowed.includes(key)))
        const name = label(typeof source.name === 'string' ? source.name : `${kind} input`)
        const content = missing(`input:${kind}:${inputId}`, name, nodeId, 'input')
        const [input] = parsePortableInputs({
          version: 1,
          inputs: [{ inputId, kind, name, content, descriptor: safeDescriptor }],
        })
        inputs.set(key, input!)
        return
      }
      const name = label(typeof captured.descriptor.name === 'string' ? captured.descriptor.name : `${kind} input`)
      const content = await freeze(captured.source)
      if (content.kind !== 'managed')
        throw new WorkbenchInputError('project_attachment_missing', 'A required editor input could not be preserved.')
      inputs.set(key, { inputId, kind, name, content, descriptor: captured.descriptor })
      for (const extra of captured.additional ?? []) {
        const original = await freeze(extra.source, 'image')
        inputs.set(`image:${extra.inputId}`, {
          inputId: extra.inputId,
          kind: 'image',
          name: label(extra.name),
          content: original,
          descriptor: extra.descriptor,
        })
      }
      if (typeof captured.descriptor.sourceAssetId === 'string')
        await captureAsset(captured.descriptor.sourceAssetId, name, nodeId, 'video')
    }
    const cleanSourcePrompt = async (
      value: WorkflowVideoOperationSourcePromptDraft,
      nodeId: string,
    ): Promise<WorkflowVideoOperationSourcePromptDraft> => {
      const draft = { ...value }
      if (draft.primarySource) {
        const source = draft.primarySource
        const sourceNodeId =
          source.kind === 'generation_artifact'
            ? (projection.artifacts.find(
                (artifact) => artifact.id === source.artifactId && artifact.runId === source.runId,
              )?.nodeId ?? nodeId)
            : nodeId
        const id =
          source.kind === 'asset'
            ? source.assetId
            : materialForResult(
                source.kind === 'video_task'
                  ? await legacy('video', source.taskId, sourceNodeId)
                  : await native(source.runId, source.artifactId, sourceNodeId, 'video'),
                'video',
              )
        if (source.kind === 'asset') await captureAsset(id, 'Archived video operation source', nodeId, 'video')
        draft.primarySource = { kind: 'asset', assetId: id }
      }
      if (draft.annotationDocument)
        await attachment(
          'video_annotation',
          draft.annotationDocument.id,
          { reference: draft.annotationDocument, source: draft.primarySource },
          nodeId,
        )
      return draft
    }
    const cleanVideo = async (
      value: WorkflowVideoGenerationNode['data'],
      nodeId: string,
    ): Promise<WorkflowVideoGenerationNode['data']> => {
      const {
        modelConfigId: _model,
        provider: _provider,
        model: _legacyModel,
        selectedRunId: _selected,
        selection: _selection,
        requiredCapability: _capability,
        videoOperationDrafts: drafts,
        videoOperationSourceDrafts: sourceDrafts,
        ...base
      } = value
      if (base.storyboardInput) {
        const { modelConfigId: _binding, ...configuration } = base.storyboardInput.overrides.configuration ?? {}
        base.storyboardInput = { ...base.storyboardInput, overrides: { ...base.storyboardInput.overrides, configuration }, ...(base.storyboardInput.localDraft ? { localDraft: await cleanVideo(base.storyboardInput.localDraft, nodeId) } : {}) }
      }
      if (base.lipSync) {
        const { detectionId, faceId, ...parameters } = base.lipSync
        if (detectionId || faceId) missing(`face:${detectionId ?? faceId}`, 'Lip-sync face selection requires detection on this connection', nodeId, 'lipSync', 'provider_asset')
        base.lipSync = parameters
      }
      if (base.frameInputs && Array.isArray(base.frameInputs.slots))
        base.frameInputs = {
          ...base.frameInputs,
          slots: await Promise.all(
            base.frameInputs.slots.map(async (slot) => {
              if (
                !libraryRecord(slot) ||
                !libraryRecord(slot.source) ||
                !['asset', 'generation_artifact', 'imported'].includes(String(slot.source.kind))
              )
                return slot
              if (slot.source.kind === 'asset') {
                if (typeof slot.source.assetId === 'string')
                  await captureAsset(slot.source.assetId, 'Selected video frame', nodeId, 'image')
                return slot
              }
              let reference: WorkflowImportedResultRef
              if (slot.source.kind === 'generation_artifact') {
                if (
                  typeof slot.source.runId !== 'string' ||
                  typeof slot.source.artifactId !== 'string' ||
                  typeof slot.sourceNodeId !== 'string'
                )
                  return slot
                reference = await native(slot.source.runId, slot.source.artifactId, slot.sourceNodeId, 'image')
              } else {
                if (typeof slot.source.snapshotId !== 'string' || typeof slot.source.outputId !== 'string') return slot
                reference = await imported({ snapshotId: slot.source.snapshotId, outputId: slot.source.outputId })
              }
              return { ...slot, source: { kind: 'imported' as const, ...reference } }
            }),
          ),
        }
      if (base.sourceAsset)
        base.sourceAsset = await captureAsset(
          base.sourceAsset.assetId,
          base.sourceAsset.name,
          nodeId,
          'video',
          base.sourceAsset,
        )
      if (base.primarySource) {
        const source = base.primarySource
        const id =
          source.kind === 'asset'
            ? source.assetId
            : materialForResult(
                source.kind === 'video_task'
                  ? await legacy('video', source.taskId, base.primarySourceNodeId ?? nodeId)
                  : await native(source.runId, source.artifactId, base.primarySourceNodeId ?? nodeId, 'video'),
                'video',
              )
        if (source.kind === 'asset') await captureAsset(id, 'Video operation source', nodeId, 'video')
        base.primarySource = { kind: 'asset', assetId: id }
      }
      if (base.operationReferenceAssets)
        base.operationReferenceAssets = await captureReferences(base.operationReferenceAssets, nodeId)
      if (base.transferRecipe) base.transferRecipe = await captureRecipe(base.transferRecipe, nodeId)
      for (const item of Array.isArray(base.attachments) ? base.attachments : []) {
        if (!libraryRecord(item)) continue
        if (item.kind === 'document_asset' && typeof item.assetId === 'string')
          await attachment('video_document', item.assetId, item, nodeId)
        else if (typeof item.url === 'string') {
          const url = new URL(item.url)
          if (url.username || url.password || url.search || url.hash || url.protocol !== 'https:')
            throw new WorkbenchInputError(
              'project_private_link',
              'A web attachment contains a private or signed link. Replace it with a public link before exporting.',
            )
          missing(`web:${item.url}`, url.hostname, nodeId, 'web attachment', 'remote_asset')
        }
      }
      if (base.annotationDocument)
        await attachment(
          'video_annotation',
          base.annotationDocument.id,
          { reference: base.annotationDocument, source: base.primarySource },
          nodeId,
        )
      const portableDrafts: NonNullable<WorkflowVideoGenerationNode['data']['videoOperationDrafts']> = { ...drafts }
      if (libraryRecord(drafts))
        for (const mode of ['normal', 'edit', 'extend'] as const)
          if (libraryRecord(drafts[mode])) portableDrafts[mode] = await cleanVideo(drafts[mode]!, nodeId)
      const portableSources = sourceDrafts
        ? Object.fromEntries(
            await Promise.all(
              Object.values(sourceDrafts).map(async (draft) => {
                const captured = await cleanSourcePrompt(draft, nodeId)
                return [JSON.stringify([captured.generationMode, captured.primarySource]), captured]
              }),
            ),
          )
        : undefined
      return {
        ...base,
        ...(drafts === undefined ? {} : { videoOperationDrafts: libraryRecord(drafts) ? portableDrafts : drafts }),
        ...(portableSources ? { videoOperationSourceDrafts: portableSources } : {}),
      }
    }
    const captureImageInput = async (
      input: WorkflowImageInvocationInput,
      nodeId: string,
    ): Promise<WorkflowImageInvocationInput> => {
      if (input.kind === 'managed_input') {
        await attachment('image', input.inputId, input, nodeId)
        return input
      }
      if (input.kind === 'asset') {
        await captureAsset(input.assetId, 'Image input', nodeId, 'image')
        return input
      }
      const reference =
        input.kind === 'legacy_artifact'
          ? await legacy('image', input.legacyArtifactId, nodeId)
          : await native(
              input.runId,
              input.artifactId,
              projection.artifacts.find((artifact) => artifact.id === input.artifactId)?.nodeId ?? nodeId,
              'image',
            )
      return {
        kind: 'asset',
        assetId: materialForResult(reference, 'image'),
        role: input.role,
        order: input.order,
        contentIdentity: input.contentIdentity,
      }
    }
    const captureReferences = async (
      assets: readonly WorkflowRecipeReferenceAsset[],
      nodeId: string,
    ): Promise<readonly WorkflowRecipeReferenceAsset[]> =>
      Promise.all(
        assets.map(async (asset) => ({
          ...(await captureAsset(
            asset.assetId,
            asset.name,
            nodeId,
            asset.mediaType.toLowerCase() as ImportedResultMedia,
            asset,
          )),
          mediaType: asset.mediaType,
          ...(asset.role === undefined ? {} : { role: asset.role }),
          ...(asset.order === undefined ? {} : { order: asset.order }),
        })),
      )
    const captureContentId = async (contentId: string, nodeId: string, mediaKind?: string, sourceKind = 'chat_result_recipe'): Promise<void> => {
      const original = await d.managed.resolve(contentId)
      if (mediaKind && mediaKind !== 'document' && original.content.contentKind !== mediaKind)
        throw new WorkbenchInputError(
          'project_input_kind_conflict',
          'A transferred recipe input has the wrong media kind.',
        )
      originals.set(contentId, original)
      await d.store.workbench({
        type: 'retainContentRoot',
        input: { ownerKind: 'operation', ownerId: operationId, referenceId: contentId, contentId },
      })
      if (!inputs.has(`transfer_original:${contentId}`)) inputs.set(`transfer_original:${contentId}`, {
        inputId: contentId,
        kind: 'transfer_original',
        name: label(original.content.originalName),
        content: {
          kind: 'managed',
          contentId,
          sha256: original.content.sha256,
          mimeType: original.content.mimeType,
          sizeBytes: original.content.sizeBytes,
        },
        descriptor: { inputId: contentId, sourceKind },
      })
      // Frozen storyboard references use the workbench content store. They
      // never created an image editor attachment with the same hash.
      if (original.content.contentKind === 'image' && sourceKind !== 'storyboard_original')
        await attachment('image', original.content.sha256, { contentHash: original.content.sha256 }, nodeId)
    }
    const captureRecipe = async (
      recipe: WorkflowTransferRecipeState,
      nodeId: string,
    ): Promise<WorkflowTransferRecipeState> => {
      for (const input of Array.isArray(recipe.inputs) ? recipe.inputs : [])
        if (libraryRecord(input) && input.state === 'retained') {
          if (typeof input.contentId !== 'string' || input.contentIdentity !== `sha256:${input.contentId.slice(0, 64)}`)
            throw new WorkbenchInputError(
              'project_input_identity_changed',
              'A transferred recipe input has an invalid immutable identity.',
            )
          await captureContentId(
            input.contentId,
            nodeId,
            typeof input.mediaKind === 'string' ? input.mediaKind : undefined,
          )
          if (input.assetId) {
            const asset = data.assetCache.items.find((asset) => asset.id === input.assetId)
            if (!asset || asset.contentHash !== input.contentId.slice(0, 64))
              throw new WorkbenchInputError(
                'project_input_identity_changed',
                'The transferred native asset differs from its retained original.',
              )
            await captureAsset(asset.id, asset.name, nodeId, asset.assetType.toLowerCase() as ImportedResultMedia)
          }
        }
      return structuredClone(recipe)
    }
    const shotOwners = new Map<string, string>()
    const shotOriginals = new Map<string, { nodeId: string; mediaKind: string }>()
    const retainShot = (snapshotId: string, nodeId: string) => {
      if (shotOwners.has(snapshotId) && shotOwners.get(snapshotId) !== nodeId)
        throw new WorkbenchInputError('project_history_owner_invalid', 'A frozen shot cannot belong to two Canvas nodes.')
      shotOwners.set(snapshotId, nodeId)
    }
    const captureHistorySnapshot = async (snapshot: JsonObject, run: GenerationRun): Promise<JsonObject> => {
      const { nodeId } = run
      let visited = 0
      const visit = async (value: JsonValue, depth = 0): Promise<JsonValue> => {
        if (++visited > 100_000 || depth > 64)
          throw new WorkbenchInputError(
            'project_snapshot_limit',
            'A transferred input snapshot exceeds the portable safety limit.',
          )
        if (Array.isArray(value)) return Promise.all(value.map((item) => visit(item, depth + 1)))
        if (!libraryRecord(value)) return value
        if (
          (value.kind === 'generation_artifact' || value.kind === 'legacy_artifact') &&
          typeof value.artifactId === 'string' &&
          typeof value.runId === 'string'
        ) {
          const artifact = projection.artifacts.find(
            (item) => item.id === value.artifactId && item.runId === value.runId,
          )
          if (!artifact)
            throw new WorkbenchInputError(
              'project_input_missing',
              'A historical transferred input artifact is missing.',
            )
          const reference = await native(
            artifact.runId,
            artifact.id,
            artifact.nodeId,
            artifact.mediaKind as ImportedResultMedia,
          )
          const { runId: _run, artifactId: _artifact, origin: _origin, ...rest } = value
          return visit(
            {
              ...rest,
              kind: 'asset',
              origin: 'uploaded_asset',
              assetId: materialForResult(reference, artifact.mediaKind as ImportedResultMedia),
            },
            depth + 1,
          )
        }
        if (value.kind === 'managed_input' || value.kind === 'image_input') {
          if (typeof value.inputId !== 'string')
            throw new WorkbenchInputError('project_input_missing', 'A historical image input identity is missing.')
          await attachment('image', value.inputId, value, nodeId)
        }
        if ((value.kind === 'video' || value.kind === 'audio') && typeof value.inputId === 'string' && typeof value.contentHash === 'string')
          await attachment(value.kind, value.inputId, value, nodeId)
        if (typeof value.assetId === 'string') {
          const asset = data.assetCache.items.find((item) => item.id === value.assetId)
          if (asset)
            await captureAsset(asset.id, asset.name, nodeId, asset.assetType.toLowerCase() as ImportedResultMedia)
          else if (!materials.has(value.assetId))
            throw new WorkbenchInputError('project_input_missing', 'A historical transferred native asset is missing.')
        }
        const shot = storyboardHistoryReference(value)
        if (shot) {
          const graph = run.graphSnapshot, source = graph?.storyboard
          if (run.mediaKind !== 'video' || shot.ownerNodeId !== nodeId || (run.owner?.kind === 'canvas' && run.owner.nodeId !== nodeId) || (graph &&
              (graph.workflowId !== workflow.id || graph.targetNodeId !== nodeId || !libraryRecord(source) ||
               source.snapshotId !== shot.snapshotId || source.bookId !== shot.bookId || source.rowId !== shot.rowId)))
            throw new WorkbenchInputError('project_history_owner_invalid', 'The storyboard reference differs from the accepted run.')
          // Results restored from a portable file have no executable graph.
          // Resolve the immutable snapshot in this store, never a caller-supplied
          // book ID. Defer reading its original until ownership is established.
          retainShot(shot.snapshotId, nodeId)
          const previous = shotOriginals.get(shot.contentId)
          if (previous && previous.mediaKind !== shot.mediaKind)
            throw new WorkbenchInputError('project_input_kind_conflict', 'A frozen original has conflicting media kinds.')
          shotOriginals.set(shot.contentId, { nodeId, mediaKind: shot.mediaKind })
        } else if (typeof value.contentId === 'string') {
          await captureContentId(value.contentId, nodeId, typeof value.mediaKind === 'string' ? value.mediaKind : undefined)
        }
        const result: Record<string, JsonValue> = {}
        for (const [key, child] of Object.entries(value))
          result[key] =
            ['model', 'upstreamModel', 'modelLabel', 'modelLabelSnapshot'].includes(key) && typeof child === 'string'
              ? portableStandardModelName(child)
              : await visit(child as JsonValue, depth + 1)
        if (
          libraryRecord(result.source) &&
          result.source.kind === 'asset' &&
          (result.origin === 'transferred_generation' || result.origin === 'provider_generation')
        )
          result.origin = 'uploaded_asset'
        return result
      }
      return portableHistorySnapshot(immutableJsonSnapshot(await visit(snapshot)))
    }
    const nodes: WorkflowNode[] = []
    const captureNode = async (node: WorkflowNode): Promise<WorkflowNode> => {
      signal?.throwIfAborted()
      const kind = generationKind(node)
      if (kind) {
        const hint = portableModelHint(node, data, fallbackHints.get(node.id))!
        hints.push({
          ...hint,
          ...(hint.modelLabel ? { modelLabel: label(hint.modelLabel) } : {}),
          ...(node.type === 'audio_generation' && portableAudioParameters(node.data).requiresVoiceBinding
            ? { requiresVoiceBinding: true }
            : {}),
        })
      }
      const originalSelection = 'importedSelection' in node ? node.importedSelection : undefined
      let selection = originalSelection
        ? { ...(await imported(originalSelection)), mode: originalSelection.mode }
        : undefined
      const nativeSelection = projection.selections.find((selection) => selection.nodeId === node.id)
      if (kind && nativeSelection?.artifactId && selection?.mode !== 'pinned')
        selection = {
          ...(await native(
            nativeSelection.runId ??
              projection.artifacts.find((artifact) => artifact.id === nativeSelection.artifactId)?.runId ??
              '',
            nativeSelection.artifactId,
            node.id,
            kind,
          )),
          mode: 'fallback',
        }
      if (kind && !selection && 'selection' in node.data && node.data.selection?.artifactId)
        selection = {
          ...(await native(node.data.selection.runId ?? '', node.data.selection.artifactId, node.id, kind)),
          mode: 'fallback',
        }
      const base = { ...node }
      if ('importedSelection' in base) delete base.importedSelection
      const common = { ...base, ...(selection ? { importedSelection: selection } : {}) }
      let next: WorkflowNode
      switch (node.type) {
        case 'director_stage':
        case 'director_scene':
        case 'photocraft_source':
        case 'animation_source':
          if (!isProjectFileEditCapture()) throw new WorkbenchInputError('project_plugin_requires_file', 'Save this board with its source documents in the full project file.')
          next = { ...common, type: node.type, data: structuredClone(node.data) }
          break
        case 'storyboard_source':
          next = { ...common, type: 'storyboard_source', data: structuredClone(node.data) }
          break
        case 'compatibility': {
          const archive = node.data.archive
          let nextArchive = structuredClone(archive)
          // Known obsolete parameters still use their reviewed portable adapter.
          // Unknown payloads never go through this typed traversal.
          if (
            [
              'prompt',
              'text_generation',
              'image_generation',
              'video_generation',
              'audio_generation',
              'image_asset',
              'video_asset',
              'audio_asset',
            ].includes(archive.originalType) &&
            libraryRecord(archive.payload.data)
          ) {
            const original = {
              id: node.id,
              type: archive.originalType,
              position: node.position,
              ...(node.groupId ? { groupId: node.groupId } : {}),
              data: archive.payload.data,
              ...(archive.payload.importedSelection ? { importedSelection: archive.payload.importedSelection } : {}),
              ...(archive.payload.materialOrigin ? { materialOrigin: archive.payload.materialOrigin } : {}),
            } as WorkflowNode
            const kinds: Record<string, string> = {
              node: 'nodes',
              edge: 'edges',
              asset: 'materials',
              snapshot: 'snapshots',
              output: 'outputs',
              input: 'inputs',
              annotation: 'annotations',
            }
            const current = mapWorkflowNodeReferences(
              original,
              (ref) => archive.identityMap[kinds[ref.kind] ?? '']?.[ref.id] ?? ref.id,
            )
            const clean = await captureNode(current)
            nextArchive = {
              ...nextArchive,
              payload: {
                ...nextArchive.payload,
                data: structuredClone(clean.data) as typeof archive.payload.data,
                ...('importedSelection' in clean && clean.importedSelection
                  ? { importedSelection: structuredClone(clean.importedSelection) }
                  : {}),
                ...('materialOrigin' in clean && clean.materialOrigin
                  ? { materialOrigin: structuredClone(clean.materialOrigin) as unknown as typeof archive.payload.data }
                  : {}),
              },
            }
            const attachments = new Map(nextArchive.attachments.map((item) => [`${item.kind}:${item.id}`, item]))
            visitWorkflowNodeReferences(clean, (ref) => {
              const kind =
                ref.kind === 'asset'
                  ? 'material'
                  : ref.kind === 'snapshot'
                    ? 'snapshot'
                    : ref.kind === 'input' || ref.kind === 'annotation'
                      ? 'input'
                      : undefined
              if (kind) attachments.set(`${kind}:${ref.id}`, { kind, id: ref.id })
            })
            nextArchive = { ...nextArchive, attachments: [...attachments.values()] }
          }
          // Explicit dependency records are the only bridge out of an unknown
          // namespace. Never infer attachments from arbitrary payload strings.
          for (const item of nextArchive.attachments) {
            if (item.kind === 'material' && !materials.has(item.id)) {
              const asset = data.assetCache.items.find((asset) => asset.id === item.id)
              if (asset)
                await captureAsset(asset.id, asset.name, node.id, asset.assetType.toLowerCase() as ImportedResultMedia)
            } else if (item.kind === 'snapshot' && !snapshots.has(item.id)) {
              const snapshot = await d.store.workbench({
                type: 'getImportedSnapshot',
                input: { snapshotId: item.id, workflowId: workflow.id },
              })
              const output =
                snapshot?.outputs.find((output) => output.id === snapshot.selectedOutputId) ?? snapshot?.outputs[0]
              if (output) await imported({ snapshotId: item.id, outputId: output.id })
            }
          }
          const attachmentFiles = new Map((nextArchive.files ?? []).map((file) => [file.contentId, file]))
          for (const item of nextArchive.attachments) {
            const candidates =
              item.kind === 'material'
                ? [...materials.values()]
                    .filter((value) => value.id === item.id)
                    .map((value) => ({ name: value.name, content: value.content }))
                : item.kind === 'input'
                  ? [...inputs.values()]
                      .filter((value) => value.inputId === item.id)
                      .map((value) => ({ name: value.name, content: value.content }))
                  : [...snapshots.values()]
                      .filter((value) => value.id === item.id)
                      .flatMap((value) =>
                        value.outputs.map((output) => ({ name: output.name, content: output.content })),
                      )
            for (const candidate of candidates)
              if (candidate.content.kind === 'managed')
                attachmentFiles.set(candidate.content.contentId, {
                  contentId: candidate.content.contentId,
                  sha256: candidate.content.sha256,
                  mimeType: candidate.content.mimeType,
                  sizeBytes: candidate.content.sizeBytes,
                  name: candidate.name,
                })
          }
          if (attachmentFiles.size) nextArchive = { ...nextArchive, files: [...attachmentFiles.values()] }
          for (const file of archive.files ?? []) {
            const captured = await attempt(
              `archive:${file.contentId}`,
              file.name,
              node.id,
              'archive_attachment',
              async () => {
                const original = await d.managed.resolve(file.contentId)
                return { kind: 'file', filePath: original.filePath, name: file.name, expectedHash: file.sha256 }
              },
            )
            inputs.set(`transfer_original:${file.contentId}`, {
              inputId: file.contentId,
              kind: 'transfer_original',
              name: label(file.name),
              content: captured,
              descriptor: { inputId: file.contentId, sourceKind: 'compatibility_node' },
            })
            const { missing: _missing, ...facts } = file
            attachmentFiles.set(file.contentId, {
              ...facts,
              ...(captured.kind === 'missing' ? { missing: true as const } : {}),
            })
          }
          nextArchive = { ...nextArchive, ...(attachmentFiles.size ? { files: [...attachmentFiles.values()] } : {}) }
          next = { ...node, data: { ...node.data, archive: nextArchive } }
          break
        }
        case 'prompt':
          next = node
          break
        case 'image_asset':
        case 'video_asset':
        case 'audio_asset':
          next = {
            ...common,
            type: node.type,
            data: {
              ...(await captureAsset(
                node.data.assetId,
                node.data.name,
                node.id,
                node.type.replace('_asset', '') as ImportedResultMedia,
                node.data,
              )),
              name: node.data.name,
              ...(node.data.placeholder ? { placeholder: true } : {}),
            },
          } as WorkflowNode
          break
        case 'local_media_recipe':
          next = { ...common, type: node.type, data: structuredClone(node.data) }
          break
        case 'edit_sequence': {
          const sequence = structuredClone(node.data.sequence)
          const tracks = []
          for (const track of sequence.tracks) {
            const clips = []
            for (const clip of track.clips) {
              const { source } = clip
              if (!source.output) { clips.push(clip); continue }
              if (scope === 'template') throw new WorkbenchInputError('project_sequence_output_not_portable',
                'Save this timeline as a portable project to carry its adopted originals.')
              try {
                const verified = await d.verifySequenceOriginal?.(workflow, source)
                if (!verified || verified.assetId !== source.assetId || verified.contentHash !== source.contentHash || verified.durationMs !== source.durationMs)
                  throw new Error('sequence original identity mismatch')
                await captureContentId(source.assetId, node.id, editSequenceSourceKind(source.output.port), 'sequence_adopted_output')
              } catch {
                signal?.throwIfAborted()
                throw new WorkbenchInputError('project_sequence_original_missing',
                  `Could not verify the adopted ${source.output.port} original ${source.assetId}.`)
              }
              clips.push({ ...clip, source: { ...source, archive: source.archive ?? {
                packageId, projectId: workspaceItemId, workflowId: workflow.id, nodeId: source.nodeId,
              } } })
            }
            tracks.push({ ...track, clips })
          }
          next = { ...common, type: node.type, data: { ...node.data, sequence: { ...sequence, tracks } } }
          break
        }
        case 'imported_result':
          next = { ...common, type: node.type, data: { ...node.data, reference: await imported(node.data.reference) } }
          break
        case 'image_result': {
          const source = 'source' in node.data ? node.data.source : undefined
          const ref =
            'binding' in node.data
              ? await native(
                  node.data.binding.runId,
                  node.data.binding.artifactId,
                  node.data.binding.sourceNodeId,
                  'image',
                )
              : source?.kind === 'image_artifact'
                ? await legacy('image', source.artifactId, node.id)
                : source?.kind === 'image_node_run'
                  ? await native(
                      source.runId,
                      source.artifactId,
                      projection.artifacts.find((artifact) => artifact.id === source.artifactId)?.nodeId ?? node.id,
                      'image',
                    )
                  : undefined
          if (!ref)
            throw new WorkbenchInputError(
              'project_result_source_missing',
              'The image result has no recognized immutable source.',
            )
          next = {
            ...base,
            type: 'imported_result',
            data: { name: node.data.name, mediaKind: 'image', reference: ref },
          }
          break
        }
        case 'audio_result':
          next = {
            ...base,
            type: 'imported_result',
            data: {
              name: node.data.name,
              mediaKind: 'audio',
              reference: await native(
                node.data.binding.runId,
                node.data.binding.artifactId,
                node.data.binding.sourceNodeId,
                'audio',
              ),
            },
          }
          break
        case 'video_result': {
          const source = node.data.source
          const ref =
            source.kind === 'video_task'
              ? await legacy('video', source.taskId, node.id)
              : await native(
                  source.runId,
                  undefined,
                  projection.runs.find((run) => run.id === source.runId)?.nodeId ?? node.id,
                  'video',
                )
          next = {
            ...base,
            type: 'imported_result',
            data: { name: node.data.name, mediaKind: 'video', reference: ref },
          }
          break
        }
        case 'text_generation': {
          const { output: _output, modelConfigId: _model, ...text } = node.data
          for (const item of Array.isArray(text.attachments) ? text.attachments : [])
            if (
              libraryRecord(item) &&
              typeof item.inputId === 'string' &&
              (item.kind === 'image' || item.kind === 'markdown' || item.kind === 'document' || item.kind === 'video' || item.kind === 'audio')
            )
              await attachment(item.kind, item.inputId, item, node.id)
          next = { ...common, type: node.type, data: { ...text, providerId: '', model: '' } }
          break
        }
        case 'image_generation': {
          const {
            selection: _selection,
            selectedRunId: _run,
            selectedOutputId: _output,
            imageEditorSource: provenance,
            invocationInputs,
            ...image
          } = node.data
          if (image.sourceAsset)
            image.sourceAsset = await captureAsset(
              image.sourceAsset.assetId,
              image.sourceAsset.name,
              node.id,
              'image',
              image.sourceAsset,
            )
          if (image.imageReferenceAssets)
            image.imageReferenceAssets = await captureReferences(image.imageReferenceAssets, node.id)
          if (image.transferRecipe) image.transferRecipe = await captureRecipe(image.transferRecipe, node.id)
          const capturedInputs = Array.isArray(invocationInputs)
            ? await Promise.all(
                invocationInputs.map((item) =>
                  libraryRecord(item) &&
                  ['managed_input', 'asset', 'generation_artifact', 'legacy_artifact'].includes(String(item.kind))
                    ? captureImageInput(item as WorkflowImageInvocationInput, node.id)
                    : item,
                ),
              )
            : invocationInputs
          let editorSource: typeof provenance
          if (provenance) {
            let assetId = provenance.assetId
            if (assetId) await captureAsset(assetId, 'Image editor original', node.id, 'image')
            else if (provenance.artifactId)
              assetId = materialForResult(
                provenance.runId
                  ? await native(provenance.runId, provenance.artifactId, provenance.sourceNodeId, 'image')
                  : await legacy('image', provenance.artifactId, provenance.sourceNodeId),
                'image',
              )
            editorSource = {
              sourceNodeId: provenance.sourceNodeId,
              ...(provenance.edgeId ? { edgeId: provenance.edgeId } : {}),
              ...(assetId ? { assetId } : {}),
            }
          }
          next = {
            ...common,
            type: node.type,
            data: {
              ...image,
              providerProfileId: '',
              modelConfigId: '',
              ...(capturedInputs === undefined ? {} : { invocationInputs: capturedInputs }),
              ...(editorSource ? { imageEditorSource: editorSource } : {}),
            },
          }
          break
        }
        case 'video_generation':
          next = { ...common, type: node.type, data: portablePortraitReferences(await cleanVideo(node.data, node.id)) }
          break
        case 'audio_generation': {
          const { modelConfigId: _model, outputAssetId: _outputAsset, outputUrl: _url, ...audio } = node.data
          if (audio.sourceAsset)
            audio.sourceAsset = await captureAsset(
              audio.sourceAsset.assetId,
              audio.sourceAsset.name,
              node.id,
              'audio',
              audio.sourceAsset,
            )
          if (audio.audioReferenceAssets)
            audio.audioReferenceAssets = await captureReferences(audio.audioReferenceAssets, node.id)
          if (audio.transferRecipe) audio.transferRecipe = await captureRecipe(audio.transferRecipe, node.id)
          if (audio.parameterState) audio.parameterState = portableAudioParameters(node.data).parameterState!
          next = {
            ...common,
            type: node.type,
            data: { ...audio, providerId: '', model: '', ...(audio.voice ? { voice: '' } : {}) },
          }
          break
        }
      }
      const texts =
        next.type === 'prompt' && typeof next.data.text === 'string'
          ? [next.data.text]
          : 'prompt' in next.data && typeof next.data.prompt === 'string'
            ? [next.data.prompt]
            : []
      // Inactive mode drafts are editable intent too. Their originals must travel
      // with the document even when the currently visible mode never uses them.
      if (next.type === 'video_generation')
        for (const draft of Object.values(next.data.videoOperationDrafts ?? {}))
          if (draft.prompt) texts.push(draft.prompt)
      if (next.type === 'video_generation')
        for (const data of [next.data, ...Object.values(next.data.videoOperationDrafts ?? {})])
          for (const draft of Object.values(data.videoOperationSourceDrafts ?? {}))
            if (draft.prompt) texts.push(draft.prompt)
      if (next.type === 'audio_generation') texts.push(...Object.values(next.data.audioContent?.modePrompts ?? {}))
      if (next.type === 'text_generation' && next.data.generationPrompt) texts.push(next.data.generationPrompt)
      for (const text of texts)
        for (const segment of parseWorkflowPromptMentions(text))
          if (segment.type !== 'text') {
            const asset = data.assetCache.items.find((item) => item.id === segment.assetId)
            if (!materials.has(segment.assetId))
              await captureAsset(
                segment.assetId,
                asset?.name ?? 'Mentioned material',
                node.id,
                (asset?.assetType.toLowerCase() as ImportedResultMedia) || 'image',
              )
          }
      if (
        'materialOrigin' in node &&
        node.materialOrigin &&
        (next.type === 'image_asset' || next.type === 'video_asset' || next.type === 'audio_asset')
      ) {
        const original = await captureNode(node.materialOrigin.node)
        const incomingEdges = []
        for (const edge of node.materialOrigin.incomingEdges) {
          if (edge.binding?.mode === 'pinned')
            incomingEdges.push({
              ...edge,
              binding: {
                mode: 'imported' as const,
                sourceNodeId: edge.sourceNodeId,
                ...(await native(edge.binding.runId, edge.binding.artifactId, edge.sourceNodeId, mediaHandle(edge.sourceHandle))),
              },
            })
          else if (edge.binding?.mode === 'imported')
            incomingEdges.push({ ...edge, binding: { ...edge.binding, ...(await imported(edge.binding)) } })
          else if (edge.binding?.mode === 'asset') {
            await captureAsset(edge.binding.assetId, 'Retained generation input', edge.sourceNodeId, mediaHandle(edge.sourceHandle))
            incomingEdges.push(edge)
          } else incomingEdges.push(edge)
        }
        next = { ...next, materialOrigin: { node: original as typeof node.materialOrigin.node, incomingEdges } }
      }
      return next
    }
    for (const node of workflow.nodes) nodes.push(await captureNode(node))
    const edges: WorkflowDocument['edges'] = []
    const archivedEdgeIds = new Set((workflow.archivedEdges ?? []).map((edge) => edge.id))
    for (const edge of [...workflow.edges, ...(workflow.archivedEdges ?? [])]) {
      const binding = edge.binding
      if (binding?.mode === 'pinned')
        edges.push({
          ...edge,
          binding: {
            mode: 'imported',
            sourceNodeId: binding.sourceNodeId,
            ...(await native(binding.runId, binding.artifactId, binding.sourceNodeId, mediaHandle(edge.sourceHandle))),
            ...(binding.outputRole ? { outputRole: binding.outputRole } : {}),
          },
        })
      else if (binding?.mode === 'imported')
        edges.push({ ...edge, binding: { ...binding, ...(await imported(binding)) } })
      else if (binding?.mode === 'asset') {
        await captureAsset(binding.assetId, 'Pinned material', binding.sourceNodeId, mediaHandle(edge.sourceHandle))
        edges.push(edge)
      } else edges.push(edge)
    }
    // History belongs to the Canvas, not only to its currently selected output.
    // Capture all completed originals for still-present generation nodes without
    // changing their selected result or importing any executable run state.
    const generationNodes = new Map(
      nodes.flatMap((owner) => {
        const node = 'materialOrigin' in owner && owner.materialOrigin ? owner.materialOrigin.node : owner
        const kind = generationKind(node)
        return kind ? [[node.id, kind] as const] : []
      }),
    )
    const capturedRuns = new Set<string>()
    for (const artifact of projection.artifacts) {
      if (generationNodes.get(artifact.nodeId) !== artifact.mediaKind || capturedRuns.has(artifact.runId)) continue
      capturedRuns.add(artifact.runId)
      await native(artifact.runId, artifact.id, artifact.nodeId, artifact.mediaKind as ImportedResultMedia)
    }
    const transferredHistories: PortableTransferredHistory[] = []
    for (const nodeId of generationNodes.keys()) {
      const kind = generationNodes.get(nodeId)
      if (!kind) continue
      const versions: PortableTransferredHistory['versions'][number][] = []
      const archivedAttempts: NonNullable<PortableTransferredHistory['archivedAttempts']>[number][] = []
      for (const run of projection.runs
        .filter(
          (run) =>
            run.nodeId === nodeId &&
            run.status !== 'succeeded' &&
            ['generation', 'result_transfer'].includes(generationRunPurpose(run)),
        )
        .sort((a, b) => a.submissionSequence - b.submissionSequence)) {
        const prior = run.transferSource?.sourceIdentity
        archivedAttempts.push({
          attemptId:
            prior?.kind === 'portable_canvas_attempt' && typeof prior.attemptId === 'string'
              ? prior.attemptId
              : identity('attempt', run.id),
          submissionSequence: run.submissionSequence,
          originalStatus: (prior?.kind === 'portable_canvas_attempt'
            ? prior.originalStatus
            : run.status) as NonNullable<PortableTransferredHistory['archivedAttempts']>[number]['originalStatus'],
          acceptedAt: run.acceptedAt,
          updatedAt: run.updatedAt,
          inputSnapshot: await captureHistorySnapshot(run.inputSnapshot, run),
          configurationSnapshot: await captureHistorySnapshot(run.configurationSnapshot, run),
        })
      }
      const runs = projection.runs
        .filter(
          (run) =>
            run.nodeId === nodeId &&
            run.status === 'succeeded' &&
            ['generation', 'result_transfer'].includes(generationRunPurpose(run)),
        )
        .sort((a, b) => a.submissionSequence - b.submissionSequence)
      for (const run of runs) {
        // Missing originals still own their historical version and pinned identity.
        // Do not omit V1 merely because a healthy V2 exists.
        const outputs = projection.artifacts.filter(
          (artifact) =>
            artifact.runId === run.id && (artifact.availability === 'available' || artifact.availability === 'missing'),
        )
        if (!outputs.length) continue
        const reference = await native(run.id, outputs[0]!.id, nodeId, kind)
        const associatedOutputs = (await Promise.all(outputs.map(captureAssociated))).flat()
        const originalPurpose =
          generationRunPurpose(run) === 'result_transfer' &&
          run.transferSource?.sourceIdentity.originalPurpose !== 'generation'
            ? 'result_transfer'
            : 'generation'
        const factKeys = new Set([
          'width',
          'height',
          'durationMs',
          'durationSeconds',
          'framesPerSecond',
          'codec',
          'outputIndex',
          'revisedPrompt',
          'videoInputMediaFacts',
        ])
        versions.push({
          snapshotId: reference.snapshotId,
          ...(associatedOutputs.length ? { associatedOutputs } : {}),
          submissionSequence: run.submissionSequence,
          originalPurpose,
          inputSnapshot: await captureHistorySnapshot(run.inputSnapshot, run),
          configurationSnapshot: await captureHistorySnapshot(run.configurationSnapshot, run),
          outputMetadata: Object.fromEntries(
            outputs.map((artifact) => [
              run.transferSource?.sourceIdentity.kind === 'portable_canvas_import' &&
              typeof artifact.metadata.portableOutputId === 'string'
                ? artifact.metadata.portableOutputId
                : identity('output', artifact.id),
              immutableJsonSnapshot(
                Object.fromEntries(Object.entries(artifact.metadata).filter(([key]) => factKeys.has(key))),
              ),
            ]),
          ),
        })
      }
      const selected = projection.selections.find((selection) => selection.nodeId === nodeId)
      const selectedRef =
        selected?.runId && selected.artifactId
          ? await native(selected.runId, selected.artifactId, nodeId, kind)
          : undefined
      if (versions.length || archivedAttempts.length)
        transferredHistories.push({
          nodeId,
          versions,
          ...(archivedAttempts.length ? { archivedAttempts } : {}),
          ...(selectedRef
            ? {
                selection: { ...selectedRef, policy: selected?.policy === 'pinned' ? 'pinned' : 'auto_latest_success' },
              }
            : {}),
        })
    }
    let cursor: string | undefined
    do {
      signal?.throwIfAborted()
      const page = await d.store.workbench({
        type: 'listImportedSnapshots',
        input: { workflowId: workflow.id, limit: 500, ...(cursor ? { cursor } : {}) },
      })
      for (const snapshot of page.items) {
        if (
          snapshot.workspaceItemId !== workspaceItemId ||
          generationNodes.get(snapshot.sourceNodeId) !== snapshot.mediaKind
        )
          continue
        if (
          projection.runs.some(
            (run) =>
              run.transferSource?.sourceIdentity.kind === 'portable_canvas_import' &&
              run.transferSource.sourceIdentity.snapshotId === snapshot.id,
          )
        )
          continue
        const output = snapshot.outputs.find((item) => item.id === snapshot.selectedOutputId) ?? snapshot.outputs[0]
        if (output) await imported({ snapshotId: snapshot.id, outputId: output.id })
      }
      cursor = page.nextCursor
    } while (cursor)
    // Snapshot output material roots are assigned after every reference has been visited.
    // Include unselected siblings of a required run as immutable historical outputs too.
    for (const snapshot of snapshots.values())
      for (const output of snapshot.outputs)
        if (output.mediaKind !== 'text')
          materialForResult({ snapshotId: snapshot.id, outputId: output.id }, output.mediaKind)
    const bookIds = [...new Set(nodes.flatMap(node => node.type === 'storyboard_source' ? [node.data.bookId] : node.type === 'video_generation' && node.data.storyboardInput?.source ? [node.data.storyboardInput.source.bookId] : []))]
    for (const node of nodes) {
      const source = 'materialOrigin' in node && node.materialOrigin ? node.materialOrigin.node : node
      if (source.type === 'video_generation' && source.data.storyboardInput?.retainedSnapshotId)
        retainShot(source.data.storyboardInput.retainedSnapshotId, source.id)
    }
    const snapshotIds = [...shotOwners.keys()]
    let storyboards = bookIds.length || snapshotIds.length ? await d.store.workbench({ type: 'captureStoryboardPortable', input: { bookIds, snapshotIds, includeHistory: true } }) : undefined
    if (storyboards) {
      // Other boards can legitimately have shots in the same book. Only the
      // requested snapshots must be owned by this exact source workflow.
      for (const book of storyboards.books) for (const shot of book.snapshots) {
        const nodeId = shotOwners.get(shot.snapshotId)
        if (!nodeId) continue
        const owner = shot.snapshot.canvasOwner
        if (!libraryRecord(owner) || owner.workflowId !== workflow.id || owner.nodeId !== nodeId)
          throw new WorkbenchInputError('project_history_owner_invalid', 'The frozen shot belongs to another Canvas.')
        shotOwners.delete(shot.snapshotId)
      }
      if (shotOwners.size) throw new WorkbenchInputError('project_input_missing', 'A frozen Canvas shot is missing.')
      for (const item of storyboards.books) for (const version of item.versions) if (version.mediaSource?.director) await attachment('scene', version.mediaSource.director.exportId, { sourceKind: 'director_scene' }, nodes.find(node => node.type === 'storyboard_source' && node.data.bookId === item.document.book.bookId)?.id ?? nodes[0]!.id, true)
      const contents: ImportedResultContent[] = []
      for (const content of storyboards.contents) {
        if (content.kind === 'managed') {
          try {
            const historical = shotOriginals.get(content.contentId)
            if (historical) {
              await captureContentId(content.contentId, historical.nodeId, historical.mediaKind, 'storyboard_original')
              shotOriginals.delete(content.contentId)
            }
            const original = historical ? originals.get(content.contentId)! : await d.managed.resolve(content.contentId)
            if (original.content.sha256 !== content.sha256 || original.content.sizeBytes !== content.sizeBytes || original.content.mimeType !== content.mimeType)
              throw new WorkbenchInputError('project_source_identity_changed', 'A storyboard original changed.')
            if (!historical) await freeze({ kind: 'file', filePath: original.filePath, name: original.content.originalName, expectedHash: content.sha256 })
            contents.push(content)
            continue
          } catch (error) { if (!isMissingLibraryContent(error) && (error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw error }
        }
        const contentId = content.kind === 'managed' ? content.contentId : content.dependencyId
        const label = content.kind === 'missing' ? content.label : 'Missing storyboard original'
        external.set(contentId, { id: contentId, kind: 'missing_original', label, reason: 'The storyboard original must be supplied before generation.', references: nodes.filter(node => node.type === 'storyboard_source').map(node => ({ nodeId: node.id, slot: 'storyboard' })) })
        contents.push({kind:'missing',dependencyId:contentId,label})
      }
      if (shotOriginals.size) throw new WorkbenchInputError('project_input_missing', 'A frozen storyboard original is unavailable.')
      storyboards = {...storyboards,contents}
      for (const item of storyboards.books) {
        const current = await d.store.workbench({ type: 'getStoryboardBookCaptureState', input: { bookId: item.document.book.bookId } })
        if (current.revision !== item.document.book.revision || current.retainedOnly !== Boolean(item.retainedOnly)) throw new WorkbenchInputError('project_source_changed', 'A storyboard changed while its originals were being captured.')
      }
    }
    const nodeIds = new Set(nodes.map((node) => node.id))
    const dependencies = [...external.values()].map((item) => ({
      ...item,
      references: item.references.filter((ref) => nodeIds.has(ref.nodeId)),
    }))
    return {
      bundle: {
        manifest: {
          format: PORTABLE_PROJECT_FORMAT,
          formatVersion: storyboards ? PORTABLE_STORYBOARD_PROJECT_VERSION : PORTABLE_PROJECT_VERSION,
          packageId,
          title: label(workflow.name, 'Canvas project'),
          createdAt: now,
          producerVersion: 'hoodmagic-desktop/1',
          canvasSchema: storyboards ? PORTABLE_STORYBOARD_CANVAS_SCHEMA : PORTABLE_CANVAS_SCHEMA,
          documents: storyboards ? { ...PORTABLE_PROJECT_DOCUMENTS, storyboards: PORTABLE_STORYBOARD_DOCUMENT } : PORTABLE_PROJECT_DOCUMENTS,
          files: [],
          externalDependencies: dependencies,
          runtimeBindingHints: hints,
        },
        canvas: {
          schema: storyboards ? PORTABLE_STORYBOARD_CANVAS_SCHEMA : PORTABLE_CANVAS_SCHEMA,
          name: workflow.name,
          viewport: structuredClone(workflow.viewport),
          nodes,
          edges: edges.filter((edge) => !archivedEdgeIds.has(edge.id)),
          ...(workflow.archivedEdges ? { archivedEdges: edges.filter((edge) => archivedEdgeIds.has(edge.id)) } : {}),
          groups: structuredClone(workflow.groups ?? []),
        },
        ...(storyboards ? { storyboards } : {}),
        results: [...snapshots.values()],
        materials: [...materials.values()],
        inputs: [...inputs.values()],
        ...(transferredHistories.length ? { transferredHistories } : {}),
      },
      originals: [...originals.values()],
    }
  }
}
