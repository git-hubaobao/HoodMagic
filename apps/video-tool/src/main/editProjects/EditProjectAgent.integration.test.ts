import { createCreativeNativeObjectLocation } from '../creative/CreativeNativeObjectLocation'
import { describe, expect, it, vi } from 'vitest'
import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../bootstrap/MainWorkflowRuntime'
import type { CreativeToolScope } from '../../shared/creative/tools'
import { templateServiceTestFixture } from '../workbench/templates/templateServiceTestFixture'
import { ChatTextService } from '../workbench/chatText/ChatTextService'
import { CreativeProjectService } from '../creative/CreativeProjectService'
import { confirmedSessionToolCandidates } from '../creative/CreativeSessionTools'
import { CreativeBusinessTools } from '../creative/tools/CreativeBusinessTools'
import { createProductionBusinessPorts } from '../creative/tools/createProductionBusinessPorts'
import { EditProjectService } from './EditProjectService'

describe('agent tools for the linked independent sequence', () => {
  it('patches the authoritative project, emits the exact tool-pane ID, rejects stale edits and foreign owners, and checks only the original operation', async () => {
    const f = await templateServiceTestFixture()
    try {
      const projects = new CreativeProjectService(f.store, f.data)
      const { projectId, sessionId } = await projects.createProject({ operationId: 'project-for-editor', title: 'Canvas owner', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
      const { projectId: foreignProjectId, sessionId: foreignSessionId } = await projects.createProject({ operationId: 'foreign-project', title: 'Other owner', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
      const edits = new EditProjectService(f.dataDirectory, f.repository)
      const core = { readVideoToolData: () => f.data.read(), getVideoToolDataDir: () => f.dataDirectory } as unknown as MainCoreRuntime
      const workflows = { getWorkflowRepository: () => f.repository, getGenerationRuntimeHost: f.notCalled } as unknown as MainWorkflowRuntime
      const canvasPorts = createProductionBusinessPorts({ core, workflows, projects, chatText: new ChatTextService({ store: f.store, chatExists: async () => false }), editProjects: edits })
      const scopeFor = (operationId: string): CreativeToolScope => ({ operationId, projectId, sessionId })
      const { workflowId, workspaceItemId } = await canvasPorts.createTask!({ operationId: 'canvas-for-editor', scope: scopeFor('canvas-for-editor'), kind: 'canvas', title: 'Motion' }) as { workflowId: string; workspaceItemId: string }
      expect(workflowId).toBe(createCanvasPrimaryWorkflow(await projects.canvasWorkflowOwnerId(workspaceItemId)).id)
      const graph = await f.repository.getWorkflow(workflowId)
      const saved = await f.repository.applyCanvasCommand({ commandId: 'canvas-edit-add-node', workflowId, expectedGraphRevision: graph.revision, operations: [{
        type: 'add_nodes', nodes: [{ id: 'timeline', type: 'edit_sequence', position: { x: 0, y: 0 }, data: {
          name: 'Opening', sequence: { id: 'old-sequence', revision: 1, tracks: [{ id: 'picture', kind: 'video', clips: [] }] },
        } }],
      }] })
      const nodeId = saved.nodeIdentityAssignments[0]!.permanentNodeId
      const editProject = await edits.adoptCanvas({ workflowId, nodeId, expectedGraphRevision: saved.graphRevision })
      const args = { workflowId, nodeId, expectedGraphRevision: saved.graphRevision + 1 }
      const authorize = vi.fn(async () => undefined)
      // Use the same registry and production ports; store the same scoped record
      // the harness journal creates before dispatch to model lost acknowledgement.
      const tools = new CreativeBusinessTools({ ports: canvasPorts, authorize, journal: { run: async (input, invoke) => {
        await projects.commit(`${input.operationId}:admit`, input, [{ kind: 'operation', id: input.operationId, projectId: input.scope.projectId,
          expectedRevision: 0, value: { phase: 'executing', tool: input.tool, scope: input.scope } }], null)
        return invoke()
      } } })
      expect((await tools.execute('canvas_edit_project_read', args, scopeFor('read-linked'))).result).toEqual(editProject)
      const patch = { ...args, expectedSequenceRevision: editProject.revision, edits: [{ subtitleTrackId: 'cc', subtitle: { cues: [{ id: 'hello', startMs: 0, endMs: 800, text: 'Opening title' }] } }] }
      const receipt = await tools.execute('canvas_edit_project_patch', patch, scopeFor('edit-linked'))
      const actual = await new EditProjectService(f.dataDirectory, f.repository).get(editProject.id)
      expect(actual.sequence.tracks[1]?.cues).toEqual(patch.edits[0]!.subtitle.cues)
      expect(receipt).toMatchObject({ effect: 'committed', artifacts: [{ kind: 'edit_project', id: editProject.id, revision: actual.revision }] })
      const record = (await projects.get('operation', 'edit-linked'))!
      expect(confirmedSessionToolCandidates([{ ...record, value: { ...record.value, phase: 'completed', receipt } }], projectId, sessionId))
        .toMatchObject([{ kind: 'video-editing', id: editProject.id, operationId: 'edit-linked' }])
      expect((await f.repository.getWorkflow(workflowId)).nodes.find(node => node.id === nodeId)).toMatchObject({ data: { sequence: { id: 'old-sequence', revision: 1 } } })
      await expect(tools.execute('canvas_edit_project_patch', patch, scopeFor('stale-edit'))).rejects.toMatchObject({ code: 'edit_project_revision_conflict' })
      await expect(tools.execute('canvas_edit_project_read', args, { projectId: foreignProjectId, sessionId: foreignSessionId, operationId: 'foreign-read' })).rejects.toThrow()
      expect((await tools.execute('canvas_edit_project_operation', { ...args, originalOperationId: 'stale-edit' }, scopeFor('read-unknown'))).result).toBeNull()
      expect((await tools.execute('canvas_edit_project_operation', { ...args, originalOperationId: 'edit-linked' }, scopeFor('read-original'))).result)
        .toEqual({ editProjectId: editProject.id, operationId: 'edit-linked', resultingRevision: actual.revision })
      const locate = createCreativeNativeObjectLocation({ core, workflows, projects, chatText: new ChatTextService({ store: f.store, chatExists: async () => false }), editProjects: edits })
      const locateRequest = { type: 'locateObject', objectKind: 'edit_project', objectId: editProject.id, projectId } as const
      await expect(locate(locateRequest)).resolves.toMatchObject({ kind: 'edit_project', id: editProject.id })
      await expect(locate({ ...locateRequest, projectId: foreignProjectId })).rejects.toThrow()
      expect(f.notCalled).not.toHaveBeenCalled()
    } finally { await f.close() }
  }, 30_000)
})
