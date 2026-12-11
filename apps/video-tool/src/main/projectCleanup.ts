import {
  type CanvasWorkspaceItem,
  deleteVideoProject,
  deleteWorkspaceItem as deleteWorkspaceItemFromData,
  getVideoSessionState,
  type VideoSessionState,
  type VideoToolData,
} from '@hoodmagic/storage'
import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { redactSensitiveValue } from './observability/ObservabilityRedaction'
import type { VideoToolDataStore } from './videoToolDataStore'
import type { WorkflowDeletionOwner } from './workflows/workflowLifecycle'
import type { WorkflowRepository } from './workflows/workflowRepository'

export type ProjectCleanupCoordinatorOptions = {
  dataStore: VideoToolDataStore
  repository: WorkflowRepository
  now?: () => string
  onCleanupError?: (projectId: string, error: unknown) => void
  beforeChatDeleted?(workspaceItemId: string): Promise<void>
  afterChatDeleted?(): Promise<void>
  afterWorkspaceDeleted?(workspaceItemId:string):Promise<void>
  onWorkflowDeleted?: (workflowId: string) => Promise<void>
}

export class ProjectCleanupCoordinator {
  private readonly dataStore: VideoToolDataStore
  private readonly repository: WorkflowRepository
  private readonly now: () => string
  private readonly onCleanupError: (projectId: string, error: unknown) => void
  private readonly onWorkflowDeleted: (workflowId: string) => Promise<void>

  private readonly beforeChatDeleted: (id: string) => Promise<void>
  private readonly afterChatDeleted: () => Promise<void>
  private readonly afterWorkspaceDeleted:(id:string)=>Promise<void>

  constructor(options: ProjectCleanupCoordinatorOptions) {
    this.beforeChatDeleted = options.beforeChatDeleted ?? (async () => {})
    this.afterChatDeleted = options.afterChatDeleted ?? (async () => {})
    this.afterWorkspaceDeleted=options.afterWorkspaceDeleted??(async()=>{})
    this.dataStore = options.dataStore
    this.repository = options.repository
    this.now = options.now ?? (() => new Date().toISOString())
    this.onWorkflowDeleted = options.onWorkflowDeleted ?? (async () => {})
    this.onCleanupError =
      options.onCleanupError ??
      ((projectId, error) => {
        console.error('[video-tool main] pending project workflow cleanup', projectId, redactSensitiveValue(error))
      })
  }

  deleteProject(projectId: string): Promise<VideoSessionState> {
    return this.dataStore.transact((data) => deleteVideoProject(data, projectId)).then(getVideoSessionState)
  }

  async deleteWorkspaceItem(itemId: string): Promise<VideoToolData> {
    const current = await this.dataStore.read()
    const item = current.workspaceItems.find((candidate) => candidate.id === itemId)
    if (!item) {
      throw new Error('Workspace item not found.')
    }

    if (item.kind === 'chat') {
      await this.beforeChatDeleted(itemId)
      const result = await this.dataStore.transact((data) => {
        const imageIds = new Set(data.imageTasks.filter(task => task.request.origin.kind === 'chat' && task.request.origin.workspaceItemId === itemId).map(task => task.id))
        return { ...deleteWorkspaceItemFromData(data, itemId), imageTasks: data.imageTasks.filter(task => !imageIds.has(task.id)) }
      })
      await this.afterChatDeleted()
      await this.afterWorkspaceDeleted(itemId)
      return result
    }

    const result=await this.deleteCanvasItem(itemId,item.workflowOwnerId);await this.afterWorkspaceDeleted(itemId);return result
  }

  private deleteCanvasItem(itemId: string, workflowOwnerId: string): Promise<VideoToolData> {
    const workflowId = createPrimaryWorkflow(workflowOwnerId).id
    let deletionCommitted = false
    let deletionOwner: WorkflowDeletionOwner | undefined
    return this.repository
      .withWorkflowDeletion(workflowId, async (owner) => {
        deletionOwner = owner
        const nextData = await this.dataStore.transact((data) => {
          const canvas = data.workspaceItems.find(
            (item): item is CanvasWorkspaceItem => item.id === itemId && item.kind === 'canvas',
          )
          if (!canvas || canvas.workflowOwnerId !== workflowOwnerId) {
            throw new Error('Canvas workspace item not found.')
          }
          const deleted = deleteWorkspaceItemFromData(data, itemId)
          return {
            ...deleted,
            pendingProjectCleanups: [
              ...deleted.pendingProjectCleanups.filter((cleanup) => cleanup.projectId !== workflowOwnerId),
              { projectId: workflowOwnerId, requestedAt: this.now() },
            ],
          }
        })
        deletionCommitted = true

        try {
          await this.repository.deletePrimaryWorkflow(workflowOwnerId)
          await this.onWorkflowDeleted(workflowId)
          await this.clearPendingCleanup(workflowOwnerId)
        } catch (error) {
          this.onCleanupError(workflowOwnerId, error)
        }

        return nextData
      })
      .catch(async (error) => {
        if (!deletionCommitted) {
          const current = await this.dataStore.readStrict().catch(() => undefined)
          const canvasStillExists = current?.workspaceItems.some(
            (item) => item.kind === 'canvas' && item.workflowOwnerId === workflowOwnerId,
          )
          const cleanupWasNotCommitted = current
            ? !current.pendingProjectCleanups.some((cleanup) => cleanup.projectId === workflowOwnerId)
            : true
          if ((!current || canvasStillExists) && cleanupWasNotCommitted) {
            if (deletionOwner) {
              this.repository.reopenWorkflowLifecycle(workflowId, deletionOwner)
            }
          }
        }
        throw error
      })
  }

  async recoverPendingCleanups(): Promise<void> {
    const pending = (await this.dataStore.read()).pendingProjectCleanups
    for (const cleanup of pending) {
      const workflowId = createPrimaryWorkflow(cleanup.projectId).id
      let shouldReopen = false
      let deletionOwner: WorkflowDeletionOwner | undefined
      try {
        await this.repository.withWorkflowDeletion(workflowId, async (owner) => {
          deletionOwner = owner
          const current = await this.dataStore.read()
          if (
            current.workspaceItems.some((item) => item.kind === 'canvas' && item.workflowOwnerId === cleanup.projectId)
          ) {
            await this.clearPendingCleanup(cleanup.projectId)
            shouldReopen = true
            return
          }
          await this.repository.deletePrimaryWorkflow(cleanup.projectId)
          await this.onWorkflowDeleted(workflowId)
          await this.clearPendingCleanup(cleanup.projectId)
        })
      } catch (error) {
        this.onCleanupError(cleanup.projectId, error)
      } finally {
        if (shouldReopen && deletionOwner) {
          this.repository.reopenWorkflowLifecycle(workflowId, deletionOwner)
        }
      }
    }
  }

  private async clearPendingCleanup(projectId: string): Promise<VideoToolData> {
    return this.dataStore.transact((data) => ({
      ...data,
      pendingProjectCleanups: data.pendingProjectCleanups.filter((cleanup) => cleanup.projectId !== projectId),
    }))
  }
}
