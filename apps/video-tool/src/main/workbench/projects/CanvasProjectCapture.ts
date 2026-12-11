import type { VideoToolData } from '@hoodmagic/storage'
import { createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { libraryIdentity, libraryRevision, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import type { AtomicGenerationRuntimeProjection } from '../../features/generation/GenerationRuntimeReadModel'
import { type CanvasProjectCollector, type CanvasProjectSnapshotScope, canvasProjectSnapshotSignature } from './CanvasProjectCollector'
import type { ProjectAssetOriginals } from './ProjectAssetOriginals'

export type CanvasProjectCaptureRequest = Readonly<{
  workspaceItemId: string
  expectedRevision: number
  operationId: string
  signal: AbortSignal
  snapshotScope?: CanvasProjectSnapshotScope
}>

/** The only live-document capture entry: network preparation stays outside the collector's publication gate. */
export class CanvasProjectCapture {
  constructor(
    private readonly d: {
      collector: CanvasProjectCollector
      originals: ProjectAssetOriginals
      readData(): Promise<VideoToolData>
      getWorkflow(id: string): Promise<WorkflowDocument>
      getProjection(id: string): Promise<AtomicGenerationRuntimeProjection>
    },
  ) {}

  async collect(request: CanvasProjectCaptureRequest) {
    const workspaceItemId = libraryIdentity(request.workspaceItemId)
    const operationId = libraryIdentity(request.operationId)
    const expectedRevision = libraryRevision(request.expectedRevision)
    request.signal.throwIfAborted()
    const data = await this.d.readData()
    const owner = data.workspaceItems.find((item) => item.id === workspaceItemId && item.kind === 'canvas')
    if (!owner || owner.kind !== 'canvas')
      throw new WorkbenchInputError('project_owner_missing', 'The Canvas no longer exists.')
    const workflow = await this.d.getWorkflow(createPrimaryWorkflow(owner.workflowOwnerId).id)
    if (workflow.projectId !== owner.workflowOwnerId || workflow.revision !== expectedRevision)
      throw new WorkbenchInputError(
        'project_snapshot_changed',
        'The Canvas changed. Save the current document before capturing it.',
      )
    const projection = await this.d.getProjection(workflow.id)
    const expectedSnapshotSignature = canvasProjectSnapshotSignature(workflow, projection, request.snapshotScope)
    await this.d.originals.prepare(workspaceItemId, operationId, request.signal, { workflow, projection })
    request.signal.throwIfAborted()
    return this.d.collector.collect({
      workspaceItemId,
      operationId,
      expectedRevision,
      signal: request.signal,
      expectedSnapshotSignature,
      ...(request.snapshotScope ? { snapshotScope: request.snapshotScope } : {}),
    })
  }
}
