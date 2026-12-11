import type { WorkflowDocument } from '@hoodmagic/video-core'
import { createContext } from 'react'
import type { EditProjectIpcApi } from '../../../../shared/ipc/editProjects'
import type { VideoToolApi } from '../../../../shared/video'

export type CanvasEditProjectIntent = Readonly<{
  source: 'canvas'
  editProjectId: string
  workspaceItemId: string
  workflowId: string
  workflowOwnerId: string
  nodeId: string
}>

export type VideoEditingIntent = CanvasEditProjectIntent | Readonly<{ source: 'directory'; editProjectId: string }>

export function matchesCanvasEditProject(workflow: WorkflowDocument, source: CanvasEditProjectIntent): boolean {
  return workflow.id === source.workflowId && workflow.projectId === source.workflowOwnerId &&
    workflow.nodes.some(node => node.id === source.nodeId && node.type === 'edit_sequence' && node.data.editProjectId === source.editProjectId)
}

/** Run behind the leave barrier. Never activate a lookalike item or redirect by its title. */
export async function restoreCanvasEditProjectSource(
  api: Pick<VideoToolApi, 'getSessionState' | 'getWorkflowForCanvasItem' | 'setActiveWorkspaceItem'>,
  source: CanvasEditProjectIntent,
) {
  const { workspaceItemId, workflowOwnerId } = source
  type Session = Awaited<ReturnType<typeof api.getSessionState>>
  const hasSource = (session: Session) => session.workspaceItems.some(item =>
    item.id === workspaceItemId && item.kind === 'canvas' && item.workflowOwnerId === workflowOwnerId)
  if (!hasSource(await api.getSessionState())) return
  let workflow: WorkflowDocument
  try { workflow = await api.getWorkflowForCanvasItem(workspaceItemId) }
  catch (error) {
    // The source may have been removed between the session and graph reads.
    if (!hasSource(await api.getSessionState())) return
    throw error
  }
  if (!matchesCanvasEditProject(workflow, source)) return
  const session = await api.setActiveWorkspaceItem(workspaceItemId)
  if (hasSource(session) && session.activeWorkspaceItem?.kind === 'canvas' && session.activeWorkspaceItem.id === workspaceItemId) return session
}

export const VideoEditingNavigation = createContext<Readonly<{
  api: EditProjectIpcApi
  canAdoptLegacy: boolean
  onError: (message: string) => void
  open: (intent: CanvasEditProjectIntent) => Promise<void>
}> | null>(null)

/** Legacy/preload fixtures do not claim support until the whole bridge is present. */
export const editProjectBridge = (bridge: unknown): EditProjectIpcApi | undefined => {
  if (!bridge || typeof bridge !== 'object') return
  const api = bridge as Partial<EditProjectIpcApi>
  return typeof api.listEditProjects === 'function' && typeof api.createEditProject === 'function' &&
  typeof api.getEditProject === 'function' && typeof api.adoptCanvasEditProject === 'function' &&
  typeof api.applyEditProjectCommand === 'function' && typeof api.getEditProjectOperation === 'function' &&
  typeof api.getEditProjectPlayback === 'function' && typeof api.exportEditProject === 'function' &&
  typeof api.onEditProjectChanged === 'function' ? api as EditProjectIpcApi : undefined
}
