import type { WorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { createCanvasGenerationOwnerResolver } from './CanvasGenerationOwnerResolver'

const workflow = () => ({ id: 'workflow-one', projectId: 'project-one', nodes: [{ id: 'audio-one', type: 'audio_generation' }] }) as unknown as WorkflowDocument
const item = () => ({ id: 'workspace-one', kind: 'canvas', workflowOwnerId: 'project-one' })

describe('Main Canvas generation owner resolution', () => {
  it('maps distinct workspace and project identities without modifying the workflow', async () => {
    const document = workflow(), before = JSON.stringify(document)
    await expect(createCanvasGenerationOwnerResolver(async () => [item()])(document, 'audio-one')).resolves.toEqual({
      kind: 'canvas', workspaceItemId: 'workspace-one', workflowId: 'workflow-one', nodeId: 'audio-one',
    })
    expect(JSON.stringify(document)).toBe(before)
  })
  it.each([
    [],
    [{ ...item(), kind: 'chat' }],
    [{ ...item(), workflowOwnerId: 'other-project' }],
    [item(), { ...item(), id: 'other-workspace' }],
    [item(), { ...item(), kind: 'chat', workflowOwnerId: 'other-project' }],
    [{ ...item(), id: '' }],
  ])('fails closed for unavailable or ambiguous workspace records %#', async (...items) => {
    await expect(createCanvasGenerationOwnerResolver(async () => items)(workflow(), 'audio-one')).rejects.toMatchObject({ code: 'generation_owner_invalid' })
  })
  it('rejects missing and duplicate nodes and invalid workflow identity', async () => {
    const resolve = createCanvasGenerationOwnerResolver(async () => [item()])
    await expect(resolve(workflow(), 'missing')).rejects.toThrow()
    const duplicate = workflow()
    ;(duplicate.nodes as any[]).push(duplicate.nodes[0])
    await expect(resolve(duplicate, 'audio-one')).rejects.toThrow()
    await expect(resolve({ ...workflow(), projectId: '' }, 'audio-one')).rejects.toThrow()
    await expect(resolve({ ...workflow(), id: '' }, 'audio-one')).rejects.toThrow()
  })
  it('reads current records on every validation and propagates read failure', async () => {
    let items = [item()]
    const resolve = createCanvasGenerationOwnerResolver(async () => items)
    await expect(resolve(workflow(), 'audio-one')).resolves.toMatchObject({ workspaceItemId: 'workspace-one' })
    items = []
    await expect(resolve(workflow(), 'audio-one')).rejects.toThrow()
    await expect(createCanvasGenerationOwnerResolver(async () => { throw new Error('storage unavailable') })(workflow(), 'audio-one')).rejects.toThrow('storage unavailable')
  })
})
