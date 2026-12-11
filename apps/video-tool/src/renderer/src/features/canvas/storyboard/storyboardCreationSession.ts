import type {
  CreateStoryboardOnCanvasRequest,
  StoryboardCanvasCreationReceipt,
} from '../../../../../shared/workbench/canvasStoryboardCreationContracts'

type StoryboardCreationSession = {
  readonly workspaceItemId: string
  pending: {
    readonly request: CreateStoryboardOnCanvasRequest
    receipt?: StoryboardCanvasCreationReceipt
  } | undefined
  busy: boolean
  readonly integratedOperationIds: Set<string>
}

// A Canvas view can unmount while Main still owns an unfinished creation.
// Keep its original request/receipt for this renderer lifetime; Main owns
// durable recovery across application restarts. No global leave barrier is needed.
const sessions = new WeakMap<object, Map<string, StoryboardCreationSession>>()

export function storyboardCreationSession(api: object, workflowId: string, workspaceItemId: string): StoryboardCreationSession {
  let workflows = sessions.get(api)
  if (!workflows) { workflows = new Map(); sessions.set(api, workflows) }
  let session = workflows.get(workflowId)
  if (!session) {
    session = { workspaceItemId, pending: undefined, busy: false, integratedOperationIds: new Set() }
    workflows.set(workflowId, session)
  }
  if (session.workspaceItemId !== workspaceItemId) throw Error('storyboard_canvas_owner_mismatch')
  return session
}
