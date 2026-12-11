import { createHash, randomUUID } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { join, relative, isAbsolute, sep } from 'node:path'
import { assertArtifactInvariant } from '@hoodmagic/generation-core'
import { AudioAssociatedVideoStore } from '../../features/generation/audio/AudioAssociatedVideoStore'
import { readBoundedRegularFile } from '../../images/readBoundedRegularFile'
import { inspectMp4Video } from '../../assets/VideoInputMediaFacts'
import type { GenerationArtifact } from '@hoodmagic/generation-core'
import type { VideoToolData } from '@hoodmagic/storage'
import type { CanvasCommandEnvelope, CanvasCommandResult, WorkflowDocument } from '@hoodmagic/video-core'
import type { Dialog } from 'electron'
import { WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { parseManagedContentLocator } from '../../../shared/workbench/managedContentLocator'
import type { VideoDocumentService } from '../../assets/VideoDocumentService'
import { registerPortableTransferredHistory } from '../../features/generation/GenerationRuntimeHostPortableTransferredHistory'
import type { AtomicGenerationRuntimeProjection } from '../../features/generation/GenerationRuntimeReadModel'
import type { GenerationStore } from '../../features/generation/GenerationStore'
import { createControlledGenerationArtifactPathResolver } from '../../features/generation/sqlite/ControlledGenerationArtifactPathResolver'
import type { ProviderConfigurationV5RuntimeCatalogPublicDto } from '../../media/mediaConfigurationV5Contracts'
import type { VideoAnnotationService } from '../../videos/VideoAnnotationService'
import type { downloadSafeRemoteImage } from '../../images/safeRemoteImageDownload'
import { DirectorPortableSources } from '../director/DirectorPortableSources'
import type { ManagedContentStore } from '../library/ManagedContentStore'
import type { WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { CanvasProjectCollector, type CanvasProjectCollectorDependencies, type ProjectOriginalSource } from './CanvasProjectCollector'
import { CanvasProjectCapture } from './CanvasProjectCapture'
import { CanvasProjectExport } from './CanvasProjectExport'
import { ImportedCanvasResultService } from './ImportedCanvasResultService'
import { ImportedResultExports } from './ImportedResultExports'
import { ProjectAssetOriginals } from './ProjectAssetOriginals'
import { type ProjectImportPublicationDependencies, ProjectImportPublication } from './ProjectImportPublication'
import { ProjectPortableInputs } from './ProjectPortableInputs'
import { ProjectTransferService } from './ProjectTransferService'

export function createWorkbenchProjectRuntime(d: {
  dataDirectory: string
  store: WorkbenchStorePort
  managed: ManagedContentStore
  readData(): Promise<VideoToolData>
  transactData(update: (data: VideoToolData) => VideoToolData): Promise<unknown>
  getWorkflow(workflowId: string): Promise<WorkflowDocument>
  snapshotEditProjects?: (workflow: WorkflowDocument, onlyNodeId?: string) => Promise<WorkflowDocument>
  verifySequenceOriginal?: NonNullable<CanvasProjectCollectorDependencies['verifySequenceOriginal']>
  inspectSequenceOriginal?: NonNullable<ProjectImportPublicationDependencies['inspectSequenceOriginal']>
  getProjection(workflowId: string): Promise<AtomicGenerationRuntimeProjection>
  applyCommand(command: CanvasCommandEnvelope): Promise<CanvasCommandResult>
  applyImportCommand?(
    command: CanvasCommandEnvelope,
    publication?: {
      preparePublication(): Promise<void>
      finishPublication(workflow: WorkflowDocument): Promise<void>
      preparedImportReferences?: import('../../workflows/CanvasFrameInputValidation').PreparedCanvasImportReferences
    },
  ): Promise<CanvasCommandResult>
  publishWorkflow?(workflow: WorkflowDocument): void
  getModelCatalog?(): Promise<ProviderConfigurationV5RuntimeCatalogPublicDto>
  downloadOriginal?: typeof downloadSafeRemoteImage
  dialog: Pick<Dialog, 'showOpenDialog' | 'showSaveDialog'>
  documents: VideoDocumentService
  annotations: VideoAnnotationService
}) {
  const directorSources = new DirectorPortableSources(d.store, d.managed)
  const inputs = new ProjectPortableInputs({
    dataDirectory: d.dataDirectory,
    managed: d.managed,
    documents: d.documents,
    annotations: d.annotations,
    captureScene: (id) => directorSources.capture(id),
    installScene: (input, newId, bundle) => directorSources.install(input, newId, bundle),
  })
  const artifactPath = createControlledGenerationArtifactPathResolver(d.dataDirectory)
  const assetOriginals = new ProjectAssetOriginals({ ...d, ...(d.downloadOriginal ? { download: d.downloadOriginal } : {}) })
  const resolveArtifact = async (artifact: GenerationArtifact): Promise<ProjectOriginalSource | undefined> => {
    if (artifact.availability !== 'available') return undefined
    if (artifact.locator.kind === 'inline_text')
      return {
        kind: 'text',
        text: artifact.locator.text,
        name: 'Generated text',
        format: artifact.metadata.mimeType === 'text/markdown' ? 'markdown' : 'plain',
      }
    if (artifact.locator.kind !== 'controlled_local') return undefined
    const filePath = await artifactPath(artifact)
    if (!filePath) return undefined
    const managedLocator = parseManagedContentLocator(artifact.locator.url)
    if (managedLocator) {
      const original = await d.managed.resolve(managedLocator.id)
      if (
        original.filePath !== filePath ||
        original.content.sha256 !== artifact.metadata.sha256 ||
        original.content.sizeBytes !== artifact.metadata.sizeBytes ||
        original.content.mimeType !== artifact.metadata.mimeType
      )
        return undefined
      return { kind: 'file', filePath, name: original.content.originalName, expectedHash: original.content.sha256 }
    }
    const hash =
      /^(?:sha256:)?([a-f0-9]{64})$/iu.exec(artifact.contentIdentity)?.[1] ??
      artifact.metadata.sha256 ??
      artifact.metadata.contentHash
    const mimeType = typeof artifact.metadata.mimeType === 'string' ? artifact.metadata.mimeType : ''
    const extension =
      mimeType === 'text/markdown'
        ? 'md'
        : mimeType === 'video/quicktime'
          ? 'mov'
          : mimeType === 'image/jpeg'
            ? 'jpg'
            : mimeType === 'audio/wav'
              ? 'wav'
              : artifact.mediaKind === 'text'
                ? 'txt'
                : artifact.mediaKind === 'video'
                  ? 'mp4'
                  : artifact.mediaKind === 'audio'
                    ? 'mp3'
                    : 'png'
    return {
      kind: 'file',
      filePath,
      name: `original.${extension}`,
      ...(typeof hash === 'string' && /^[a-f0-9]{64}$/iu.test(hash) ? { expectedHash: hash.toLowerCase() } : {}),
    }
  }
  const captureWorkflow = async (id: string) => {
    const workflow = await d.getWorkflow(id)
    return d.snapshotEditProjects ? d.snapshotEditProjects(workflow) : workflow
  }
  const collector = new CanvasProjectCollector({
    ...d, getWorkflow: captureWorkflow,
    getPortableModelHints: (id) => publication.portableBindingHints(id),
    captureInput: inputs.capture,
    resolveArtifact,
    resolveAssociatedArtifact: async (parent, associated) => {
      assertArtifactInvariant(parent)
      if (associated.availability !== 'available' || associated.parentArtifactId !== parent.id || associated.runId !== parent.runId ||
        associated.workflowId !== parent.workflowId || associated.nodeId !== parent.nodeId || associated.locator.kind !== 'controlled_local' ||
        associated.mediaKind !== 'video' || associated.role !== 'soundtrack_video' || parent.mediaKind !== 'audio') return undefined
      const expectedHash = /^sha256:([a-f0-9]{64})$/u.exec(associated.contentIdentity)?.[1]
      if (!expectedHash || associated.metadata.sha256 !== expectedHash || associated.metadata.mimeType !== 'video/mp4') return undefined
      let filePath: string
      const managed = parseManagedContentLocator(associated.locator.url)
      if (managed) {
        const original = await d.managed.resolve(managed.id)
        if (original.content.sha256 !== expectedHash || original.content.mimeType !== 'video/mp4' || original.content.sizeBytes !== associated.metadata.sizeBytes) return undefined
        filePath = original.filePath
      } else {
        if (associated.locator.url !== 'hoodmagic-media://artifact/' + associated.id) return undefined
        const root = join(d.dataDirectory, 'generated-results', 'audio', 'associated-videos')
        const original = await new AudioAssociatedVideoStore(root).resolve(associated.id)
        if (!original) return undefined
        const canonicalRoot = await realpath(root), canonicalFile = await realpath(original.filePath)
        const child = relative(canonicalRoot, canonicalFile)
        if (!child || child === '..' || child.startsWith('..' + sep) || isAbsolute(child)) return undefined
        filePath = canonicalFile
      }
      const bytes = await readBoundedRegularFile(filePath, 200 * 1024 * 1024)
      if (bytes.length !== associated.metadata.sizeBytes || createHash('sha256').update(bytes).digest('hex') !== expectedHash) return undefined
      inspectMp4Video(bytes)
      return { kind: 'file', filePath, name: 'soundtrack-video.mp4', expectedHash }
    },
    resolveAsset: (id, _signal, operationId) => assetOriginals.resolve(id, operationId),
    resolveImageArtifact: async (id) => {
      const image = (await d.readData()).imageArtifacts.find((item) => item.id === id)
      return image
        ? {
            kind: 'file',
            filePath: image.filePath,
            name: `image.${image.mimeType === 'image/jpeg' ? 'jpg' : image.mimeType.split('/')[1]}`,
            expectedHash: image.contentHash,
          }
        : undefined
    },
    resolveVideoTask: async (id) => {
      const video = (await d.readData()).tasks.find((item) => item.id === id)
      return video?.localFilePath ? { kind: 'file', filePath: video.localFilePath, name: 'video.mp4' } : undefined
    },
  })
  let transfers: ProjectTransferService
  const publication = new ProjectImportPublication({
    ...d,
    applyCommand:
      d.applyImportCommand ??
      (async () => {
        throw new WorkbenchInputError('project_merge_unavailable', 'Canvas import publication is unavailable.')
      }),
    installInputs: (...args) => inputs.install(...args),
    loadAnnotation: (reference) => d.annotations.load(reference),
    restoreTransferredHistory: (request) => {
      const store = d.store as WorkbenchStorePort & GenerationStore
      if (typeof store.transact !== 'function')
        throw new WorkbenchInputError(
          'project_transfer_history_unavailable',
          'Transferred versions require the writable native generation registry.',
        )
      return registerPortableTransferredHistory(request, {
        store,
        clock: { now: () => new Date().toISOString() },
        ids: { nextId: () => randomUUID() },
        assertAccepting: () => {},
        getWorkflow: d.getWorkflow,
        notifyRunUpdated: () => {},
      })
    },
    progress: (operationId, phase, completed, total, bytes) =>
      transfers?.progress({ operationId, phase, completed, total, bytes }),
  })
  const capture = new CanvasProjectCapture({ ...d, getWorkflow: captureWorkflow, collector, originals: assetOriginals })
  const exporter = new CanvasProjectExport({
    ...d,
    capture,
    title: async (id) => {
      const item = (await d.readData()).workspaceItems.find((item) => item.id === id && item.kind === 'canvas')
      if (!item) throw new WorkbenchInputError('project_owner_missing', 'The Canvas no longer exists.')
      return item.title
    },
    progress: (progress) => transfers?.progress(progress),
  })
  transfers = new ProjectTransferService({
    ...d,
    publication,
    exporter,
    reportFailure: (code) => console.warn(`[projects] ${code}`),
  })
  const results = new ImportedCanvasResultService(d)
  const resultExports = new ImportedResultExports({ ...d, results })
  return {
    transfers,
    results,
    resultExports,
    collector,
    snapshotEditProjects: d.snapshotEditProjects,
    verifySequenceOriginal: d.verifySequenceOriginal,
    capture,
    inputs,
    publishedReferences: (workflowId: string) => publication.publishedReferences(workflowId),
    hasWorkspaceItem: async (id: string) =>
      (await d.readData()).workspaceItems.some((item) => item.id === id && item.kind === 'canvas'),
    dispose: async () => {
      await Promise.all([transfers.dispose(), resultExports.dispose()])
    },
  }
}
export type WorkbenchProjectRuntime = ReturnType<typeof createWorkbenchProjectRuntime>
