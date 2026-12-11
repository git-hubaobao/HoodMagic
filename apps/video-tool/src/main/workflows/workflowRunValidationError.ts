export class WorkflowRunValidationError extends Error {
  constructor(message: string) {
    super(`Workflow run record is invalid: ${message}`)
    this.name = 'WorkflowRunValidationError'
  }
}
