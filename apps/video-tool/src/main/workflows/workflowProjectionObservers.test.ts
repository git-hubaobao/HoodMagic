import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { WorkflowRepository } from './workflowRepository'

it('rebuildable projection observers see disk reads, committed commands and deletion without becoming graph owners', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-storyboard-index-'))
  try {
    const repository = new WorkflowRepository({ dataDirectory: directory })
    const observed = vi.fn(),
      stop = repository.observeDocuments(observed)
    repository.observeDocuments(() => {
      throw new Error('derived observer failure')
    })
    const workflow = await repository.getPrimaryWorkflow('isolated-index')
    expect(observed).toHaveBeenLastCalledWith(workflow, workflow.id)
    const node = workflow.nodes[0]
    if (!node) throw new Error('fixture node missing')
    const command = {
      commandId: 'move-index-fixture',
      workflowId: workflow.id,
      expectedGraphRevision: workflow.revision,
      operations: [{ type: 'move_nodes' as const, positions: { [node.id]: { x: 23, y: 42 } } }],
    }
    const result = await repository.applyCanvasCommand(command)
    expect(observed).toHaveBeenLastCalledWith(result.workflow, workflow.id)
    const reopened = new WorkflowRepository({ dataDirectory: directory }),
      rebuilt = vi.fn()
    reopened.observeDocuments(rebuilt)
    await reopened.getWorkflow(workflow.id)
    expect(rebuilt).toHaveBeenLastCalledWith(result.workflow, workflow.id)
    const before = observed.mock.calls.length
    stop()
    await repository.getWorkflow(workflow.id)
    expect(observed).toHaveBeenCalledTimes(before)
    await reopened.deletePrimaryWorkflow('isolated-index')
    expect(rebuilt).toHaveBeenLastCalledWith(undefined, workflow.id)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
