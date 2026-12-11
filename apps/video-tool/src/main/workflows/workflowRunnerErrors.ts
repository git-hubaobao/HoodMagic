export class ActiveWorkflowRunError extends Error {
  readonly workflowId: string
  readonly nodeId: string
  readonly runId: string

  constructor(workflowId: string, nodeId: string, runId: string) {
    super(`Workflow node already has a non-terminal run: ${workflowId}/${nodeId}/${runId}`)
    this.name = 'ActiveWorkflowRunError'
    this.workflowId = workflowId
    this.nodeId = nodeId
    this.runId = runId
  }
}

export class CommandIdConflictError extends Error {
  readonly commandId: string

  constructor(commandId: string) {
    super(`Workflow command ID was reused for a different delivery: ${commandId}`)
    this.name = 'CommandIdConflictError'
    this.commandId = commandId
  }
}

export class WorkflowRunnerDisposedError extends Error {
  constructor() {
    super('Workflow runner is disposed and cannot accept new work.')
    this.name = 'WorkflowRunnerDisposedError'
  }
}
