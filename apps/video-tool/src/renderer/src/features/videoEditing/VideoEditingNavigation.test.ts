import type { WorkflowDocument } from '@hoodmagic/video-core'
import { expect, it, vi } from 'vitest'
import type { VideoToolApi } from '../../../../shared/video'
import { filmNodes, filmWorkflow } from '../../workflow/canvasAvTestFixture'
import { navigateWorkspace } from '../../app/workspaceNavigation'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'
import { type CanvasEditProjectIntent, restoreCanvasEditProjectSource } from './VideoEditingNavigation'

const source: CanvasEditProjectIntent = {
  source: 'canvas', editProjectId: 'project-cut', workspaceItemId: 'original-canvas',
  workflowId: filmWorkflow.id, workflowOwnerId: filmWorkflow.projectId, nodeId: 'cut',
}
const workflow: WorkflowDocument = { ...filmWorkflow, nodes: filmNodes.map(node => node.type === 'edit_sequence'
  ? { ...node, data: { ...node.data, editProjectId: source.editProjectId } } : node) }
const original = { id: source.workspaceItemId, kind: 'canvas', title: 'Same title', workflowOwnerId: source.workflowOwnerId } as const
const lookalike = { ...original, id: 'different-canvas' }
type Session = Awaited<ReturnType<VideoToolApi['getSessionState']>>
const session = (active: typeof original | typeof lookalike, workspaceItems = [original, lookalike]) =>
  ({ activeWorkspaceItem: { id: active.id, kind: active.kind }, workspaceItems }) as Session
const fixture = () => ({
  getSessionState: vi.fn(async () => session(lookalike)),
  getWorkflowForCanvasItem: vi.fn(async (_id: string) => workflow),
  setActiveWorkspaceItem: vi.fn(async (_id: string) => session(original)),
})

it('reads and activates the exact original Canvas only after the last editor write settles', async () => {
  const api = fixture()
  let release!: () => void
  const prepare = vi.fn(() => new Promise<void>(resolve => { release = resolve }))
  const unregister = workspaceLeaveBarrier.register({ id: 'canvas-return-test', prepare })
  try {
    const navigation = navigateWorkspace(() => restoreCanvasEditProjectSource(api, source))
    await vi.waitFor(() => expect(prepare).toHaveBeenCalledWith('workspace'))
    expect(api.getSessionState).not.toHaveBeenCalled()
    release()
    await expect(navigation).resolves.toEqual(session(original))
    expect(api.getWorkflowForCanvasItem).toHaveBeenCalledExactlyOnceWith(original.id)
    expect(api.setActiveWorkspaceItem).toHaveBeenCalledExactlyOnceWith(original.id)
  } finally { unregister() }
})

it('does not touch the Canvas if the editor cannot leave safely', async () => {
  const api = fixture()
  const unregister = workspaceLeaveBarrier.register({ id: 'canvas-return-rejected', prepare: async () => { throw Error('Save rejected') } })
  try {
    await expect(navigateWorkspace(() => restoreCanvasEditProjectSource(api, source))).rejects.toThrow('Save rejected')
    expect(api.getSessionState).not.toHaveBeenCalled()
  } finally { unregister() }
})

it('rejects a missing item, changed owner, wrong workflow, deleted node, or relinked node without switching', async () => {
  const api = fixture()
  for (const items of [[lookalike], [{ ...original, workflowOwnerId: 'different-owner' }, lookalike]]) {
    api.getSessionState.mockResolvedValueOnce(session(lookalike, items))
    await expect(restoreCanvasEditProjectSource(api, source)).resolves.toBeUndefined()
  }
  expect(api.getWorkflowForCanvasItem).not.toHaveBeenCalled()
  for (const mismatched of [{ ...workflow, id: 'other-workflow' }, { ...workflow, projectId: 'other-owner' },
    { ...workflow, nodes: workflow.nodes.filter(node => node.id !== 'cut') }, filmWorkflow]) {
    api.getWorkflowForCanvasItem.mockResolvedValueOnce(mismatched)
    await expect(restoreCanvasEditProjectSource(api, source)).resolves.toBeUndefined()
  }
  expect(api.setActiveWorkspaceItem).not.toHaveBeenCalled()
})

it('does not accept a different activation and distinguishes a deleted Canvas from a failed read', async () => {
  const api = fixture()
  api.setActiveWorkspaceItem.mockResolvedValueOnce(session(lookalike))
  await expect(restoreCanvasEditProjectSource(api, source)).resolves.toBeUndefined()
  api.getWorkflowForCanvasItem.mockRejectedValueOnce(Error('Canvas disappeared'))
  api.getSessionState.mockResolvedValueOnce(session(lookalike)).mockResolvedValueOnce(session(lookalike, [lookalike]))
  await expect(restoreCanvasEditProjectSource(api, source)).resolves.toBeUndefined()
  api.getWorkflowForCanvasItem.mockRejectedValueOnce(Error('Reader offline'))
  await expect(restoreCanvasEditProjectSource(api, source)).rejects.toThrow('Reader offline')
})
