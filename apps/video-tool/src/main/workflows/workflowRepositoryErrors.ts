import type { WorkflowDocument, WorkflowValidationIssue } from '@hoodmagic/video-core'

export class StaleWorkflowRevisionError extends Error {
  readonly expectedRevision: number
  readonly actualRevision: number
  readonly latestWorkflow: WorkflowDocument

  constructor(expectedRevision: number, latestWorkflow: WorkflowDocument) {
    super(`Workflow revision is stale: expected ${expectedRevision}, current ${latestWorkflow.revision}.`)
    this.name = 'StaleWorkflowRevisionError'
    this.expectedRevision = expectedRevision
    this.actualRevision = latestWorkflow.revision
    this.latestWorkflow = latestWorkflow
  }
}

export class WorkflowNotFoundError extends Error {
  constructor(workflowId: string) {
    super(`Workflow not found: ${workflowId}`)
    this.name = 'WorkflowNotFoundError'
  }
}

export class WorkflowRunNotFoundError extends Error {
  constructor(workflowId: string, runId: string) {
    super(`Workflow run not found: ${workflowId}/${runId}`)
    this.name = 'WorkflowRunNotFoundError'
  }
}

export class WorkflowRunAlreadyExistsError extends Error {
  constructor(workflowId: string, runId: string) {
    super(`Workflow run already exists: ${workflowId}/${runId}`)
    this.name = 'WorkflowRunAlreadyExistsError'
  }
}

export class WorkflowValidationError extends Error {
  readonly issues: WorkflowValidationIssue[]

  constructor(issues: WorkflowValidationIssue[]) {
    super(`Workflow document is invalid: ${issues.map((issue) => issue.message).join(' ')}`)
    this.name = 'WorkflowValidationError'
    this.issues = issues
  }
}
