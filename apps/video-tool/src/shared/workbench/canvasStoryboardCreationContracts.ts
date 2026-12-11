/** Main-owned cross-store publication; the renderer supplies intent, never permanent identities. */
export type CreateStoryboardOnCanvasRequest = Readonly<{
  commandId: string
  workspaceItemId: string
  expectedGraphRevision: number
  position: Readonly<{ x: number; y: number }>
  title: string
}>
export type StoryboardCanvasCreationReceipt = Readonly<{
  operationId: string
  bookId: string
  nodeId: string
  workflowId: string
  workspaceItemId: string
  graphRevision: number
}>
