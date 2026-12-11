import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'

const workflowDirectory = new URL('.', import.meta.url)

const productionFiles = [
  ['workflowRunnerApplication.ts', 200],
  ['workflowRunnerContext.ts', 500],
  ['workflowRunnerRunNodeUseCase.ts', 500],
  ['workflowRunnerRetryUseCase.ts', 500],
  ['workflowRunnerImageReferences.ts', 500],
  ['workflowRunnerImageExecution.ts', 500],
  ['workflowRunnerVideoReferences.ts', 500],
  ['workflowRunnerVideoExecution.ts', 500],
  ['workflowRunnerVideoValidation.ts', 500],
] as const

describe('WorkflowRunner application boundaries', () => {
  it.each(productionFiles)('keeps %s within its review budget', async (fileName, maximumLines) => {
    const source = await readFile(new URL(fileName, workflowDirectory), 'utf8')
    expect(source.split(/\r?\n/u).length).toBeLessThanOrEqual(maximumLines)
  })

  it('keeps the application entrypoint focused on orchestration', async () => {
    const source = await readFile(new URL('workflowRunnerApplication.ts', workflowDirectory), 'utf8')
    expect(source).toContain('createWorkflowRunnerContext')
    expect(source).toContain('executeRunNode')
    expect(source).toContain('executeRetryRun')
    expect(source).not.toContain('compileWorkflowVideoRequest')
  })
})
