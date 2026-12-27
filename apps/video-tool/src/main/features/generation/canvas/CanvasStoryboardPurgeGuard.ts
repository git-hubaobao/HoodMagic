import { DirectorInputError } from '../../../../shared/workbench/directorValidation'
import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import type { VideoToolData } from '@hoodmagic/storage'
import { StoryboardInputError } from '../../../../shared/workbench/storyboardValidation'
import { WorkflowNotFoundError, type WorkflowRepository } from '../../../workflows/workflowRepository'

/** Hold the current Canvas graph locks until the catalog tombstone has committed. */
export function createCanvasStoryboardPurgeGuard(d: {
  readData(): Promise<VideoToolData>
  workflows: Pick<WorkflowRepository,'withWorkflowLock'>
}, kind: 'storyboard' | 'director' = 'storyboard') {
  return async <T>(bookId: string, action: () => Promise<T>): Promise<T> => {
    const data=await d.readData()
    const workflowIds=[...new Set(data.workspaceItems.filter(item=>item.kind==='canvas').map(item=>createPrimaryWorkflow(item.workflowOwnerId).id))].sort()
    const visit=async(index:number):Promise<T>=>{
      const workflowId=workflowIds[index]
      if(!workflowId)return action()
      let entered=false
      try {
        return await d.workflows.withWorkflowLock(workflowId,async workflow=>{
          entered=true
          if (kind === 'director') {
            if (workflow.nodes.some(node => (node.type === 'director_scene' || node.type === 'director_stage') && node.data.documentId === bookId))
              throw new DirectorInputError('director_purge_canvas_referenced','Remove this scene from Canvas before deleting it.')
          } else if(workflow.nodes.some(node=>node.type==='storyboard_source'&&node.data.bookId===bookId)||workflow.edges.some(edge=>edge.binding?.mode==='storyboard_row'&&edge.binding.bookId===bookId))throw new StoryboardInputError('storyboard_purge_canvas_referenced','Remove this book from every Canvas before deleting it.')
          return visit(index+1)
        })
      } catch(error) { if(!entered&&error instanceof WorkflowNotFoundError)return visit(index+1);throw error }
    }
    return visit(0)
  }
}
