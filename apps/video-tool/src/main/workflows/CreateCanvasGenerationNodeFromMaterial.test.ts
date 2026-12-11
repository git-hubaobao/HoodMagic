import { createPrimaryWorkflow, type CanvasCommandEnvelope, type WorkflowDocument } from '@hoodmagic/video-core'
import type { TextLibraryItem } from '@hoodmagic/storage'
import { describe, expect, it, vi } from 'vitest'

import { CreateCanvasGenerationNodeFromMaterial } from './CreateCanvasGenerationNodeFromMaterial'

const activeAsset = (assetType: 'Image' | 'Video' | 'Audio') => ({
  id: `${assetType.toLowerCase()}-asset-1`,
  name: `${assetType} material`,
  assetUrl: `hoodmagic-media://asset/${assetType.toLowerCase()}-asset-1`,
  assetType,
  status: 'Active' as const,
})

const createHarness = (
  asset = activeAsset('Image'),
  options: Readonly<{ adoptionReceiptLost?: boolean; wrongAssignment?: boolean; duplicateAtRevision?: number }> = {},
) => {
  const workflowSeed = createPrimaryWorkflow('material-test', '2026-08-14T00:00:00.000Z')
  let workflow: WorkflowDocument = { ...workflowSeed, id: 'workflow-1', revision: 4 }
  const applyCanvasCommand = vi.fn(async (command: CanvasCommandEnvelope) => {
    if (command.expectedGraphRevision !== workflow.revision) throw new Error('workflow revision stale')
    const operation = command.operations[0]
    const nodeId = `${asset.assetType.toLowerCase()}-7`
    workflow =
      operation?.type === 'add_nodes'
        ? {
            ...workflow,
            revision: workflow.revision + 1,
            nodes: [...workflow.nodes, ...operation.nodes.flatMap((node) => [
              { ...node, id: 'old-lookalike' }, { ...node, id: nodeId },
            ])],
          }
        : operation?.type === 'remove_nodes'
          ? {
              ...workflow,
              revision: workflow.revision + 1,
              nodes: workflow.nodes.filter((node) => !operation.nodeIds.includes(node.id)),
            }
          : workflow
    return {
      commandId: command.commandId,
      graphRevision: workflow.revision,
      changedNodeIds: operation?.type === 'add_nodes' ? ['old-lookalike', nodeId] : [],
      changedEdgeIds: [],
      nodeIdentityAssignments: operation?.type === 'add_nodes' ? operation.nodes.map(node => ({
        draftNodeId: options.wrongAssignment ? 'unrelated-draft' : node.id,
        permanentNodeId: options.wrongAssignment ? 'old-lookalike' : nodeId,
      })) : [],
      duplicate: options.duplicateAtRevision !== undefined,
      workflow: options.duplicateAtRevision ? { ...workflow, revision: options.duplicateAtRevision } : workflow,
    }
  })
  const bindAndAdopt = vi.fn(async (command: { expectedWorkflowRevision: number }) => {
    workflow = { ...workflow, revision: command.expectedWorkflowRevision + 1 }
    if (options.adoptionReceiptLost) throw new Error('adoption receipt lost after commit')
    return { workflow, run: {} as never, artifact: {} as never, selection: {} as never, adoptedCandidateIsActive: true }
  })
  return {
    applyCanvasCommand,
    bindAndAdopt,
    currentWorkflow: () => workflow,
    service: new CreateCanvasGenerationNodeFromMaterial({
      getAsset: vi.fn(async () => asset),
      getTextLibraryItem: vi.fn(
        async (): Promise<TextLibraryItem> => ({
          id: 'text-library-1',
          title: 'Launch note',
          content: 'Controlled library content.',
          format: 'text/markdown' as const,
          contentHash: 'a'.repeat(64),
          characterCount: 27,
          byteCount: 27,
          excerpt: 'Controlled library content.',
          createdAt: '2026-08-14T00:00:00.000Z',
          updatedAt: '2026-08-14T00:00:00.000Z',
        }),
      ),
      getWorkflow: async () => workflow,
      applyCanvasCommand,
      assetAdoption: { bindAndAdopt },
    }),
  }
}

describe('CreateCanvasGenerationNodeFromMaterial', () => {
  it.each([
    ['Image', 'image_generation'],
    ['Video', 'video_generation'],
    ['Audio', 'audio_generation'],
  ] as const)(
    'maps an active %s material to a Main-owned %s node with a controlled source asset',
    async (assetType, expectedType) => {
      const fixture = createHarness(activeAsset(assetType))

      const result = await fixture.service.create({
        commandId: `create-${assetType}`,
        workflowId: 'workflow-1',
        expectedWorkflowRevision: 4,
        position: { x: 360, y: 260 },
        material: { kind: 'asset', assetId: `${assetType.toLowerCase()}-asset-1` },
      })

      const command = fixture.applyCanvasCommand.mock.calls[0]?.[0]
      const operation = command?.operations[0]
      if (!operation || operation.type !== 'add_nodes') throw new Error('Expected an add-nodes command.')
      const node = operation.nodes[0]
      if (!node) throw new Error('Expected one node.')
      expect(node).toMatchObject({
        type: expectedType,
        position: { x: 360, y: 260 },
        data: { label: `${assetType} material`, labelMode: 'custom' },
      })
      if (node.type !== 'image_generation' && node.type !== 'video_generation' && node.type !== 'audio_generation') {
        throw new Error('Expected a generation media node.')
      }
      expect(node.data.sourceAsset).toEqual({
        assetId: `${assetType.toLowerCase()}-asset-1`,
        assetUrl: `hoodmagic-media://asset/${assetType.toLowerCase()}-asset-1`,
        name: `${assetType} material`,
        status: 'Active',
        namespace: 'hoodmagic',
      })
      expect(result.nodeId).toBe(`${assetType.toLowerCase()}-7`)
    },
  )

  it('maps a controlled text-library item to text_generation without asking the Renderer for its content', async () => {
    const fixture = createHarness()
    await fixture.service.create({
      commandId: 'create-text',
      workflowId: 'workflow-1',
      expectedWorkflowRevision: 4,
      position: { x: 11, y: 22 },
      material: { kind: 'text_library', textItemId: 'text-library-1' },
    })

    const command = fixture.applyCanvasCommand.mock.calls[0]?.[0]
    const operation = command?.operations[0]
    if (!operation || operation.type !== 'add_nodes') throw new Error('Expected an add-nodes command.')
    expect(operation.nodes[0]).toMatchObject({
      type: 'text_generation',
      position: { x: 11, y: 22 },
      data: { label: 'Launch note', labelMode: 'custom', documentText: 'Controlled library content.' },
    })
  })

  const drag = {
    commandId: 'create-image', workflowId: 'workflow-1', expectedWorkflowRevision: 4,
    position: { x: 360, y: 260 }, material: { kind: 'asset', assetId: 'image-asset-1' } as const,
  }

  it('does not delete an existing node when the adoption receipt is lost after commit', async () => {
    const fixture = createHarness(activeAsset('Image'), { adoptionReceiptLost: true })
    await expect(fixture.service.create(drag)).rejects.toThrow('adoption receipt lost after commit')
    expect(fixture.applyCanvasCommand).toHaveBeenCalledTimes(1)
    expect(fixture.currentWorkflow().nodes).toContainEqual(expect.objectContaining({ id: 'image-7' }))
  })

  it('rejects a receipt pointing at a same-shape old node under an unrelated draft identity', async () => {
    const fixture = createHarness(activeAsset('Image'), { wrongAssignment: true })
    await expect(fixture.service.create(drag)).rejects.toThrow('creation receipt could not be verified')
    expect(fixture.bindAndAdopt).not.toHaveBeenCalled()
  })

  it('reconciles a duplicate with the original adoption revision, not a later user edit revision', async () => {
    const fixture = createHarness(activeAsset('Image'), { duplicateAtRevision: 12 })
    await fixture.service.create(drag)
    expect(fixture.bindAndAdopt).toHaveBeenCalledWith(expect.objectContaining({
      commandId: 'create-image:adopt', nodeId: 'image-7', expectedWorkflowRevision: 5,
    }))
  })
})
