export type GenerationRunReference = Readonly<{
  workflowId: string
  runId: string
}>

/**
 * Cross-workflow lookup used only to enter a workflow-scoped unit of work.
 * Implementations must be backed by durable state rather than an in-memory registry.
 */
export interface GenerationRunDirectory {
  findWorkflowId(runId: string): Promise<string | undefined>
  listActiveRunReferences(): Promise<readonly GenerationRunReference[]>
}
