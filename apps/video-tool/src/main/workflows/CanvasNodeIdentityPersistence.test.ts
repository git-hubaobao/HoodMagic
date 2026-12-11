import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'

import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'

import { assignMainCanvasNodeIdentities } from './CanvasNodeIdentityPersistence'

const generationNode = (id: string, type: string, label: string) =>
  ({
    id,
    type,
    position: { x: 1, y: 2 },
    data: { label },
  }) as never

const addNodes = (commandId: string, workflowId: string, nodes: readonly unknown[]) =>
  ({
    commandId,
    workflowId,
    expectedGraphRevision: 1,
    operations: [{ type: 'add_nodes', nodes }],
  }) as never

const addedNodes = (command: { operations: readonly unknown[] }) => {
  const operation = command.operations[0] as { type?: string; nodes?: readonly unknown[] } | undefined
  if (operation?.type !== 'add_nodes' || !operation.nodes) throw new Error('Expected rewritten add_nodes command.')
  return operation.nodes as readonly { id: string; data: { label: string } }[]
}

const identityAssignments = (assigned: unknown): readonly { draftNodeId: string; permanentNodeId: string }[] => {
  if (!assigned || typeof assigned !== 'object') throw new Error('Expected Main assignment result.')
  const value = (assigned as { nodeIdentityAssignments?: unknown }).nodeIdentityAssignments
  if (!Array.isArray(value)) throw new Error('Expected node identity assignments.')
  return value as readonly { draftNodeId: string; permanentNodeId: string }[]
}

const temporaryLedgerDirectory = async (): Promise<string> => {
  const root = join(process.cwd(), 'tmp', 'canvas-node-identity-persistence-tests')
  await mkdir(root, { recursive: true })
  return mkdtemp(join(root, 'ledger-'))
}

describe('assignMainCanvasNodeIdentities', () => {
  it('preserves a reserved identity only for an explicit history restore, while a new node receives Main allocation', async () => {
    const workflow = createPrimaryWorkflow('identity-history-restore', '2026-08-11T00:00:00.000Z')
    const video = workflow.nodes.find((node) => node.type === 'video_generation')
    if (!video) throw new Error('Expected a video generation node.')
    const restored = { ...video, data: { ...video.data, label: 'Archived launch cut', labelMode: 'custom' as const } }
    const deleted = { ...workflow, nodes: workflow.nodes.filter((node) => node.id !== video.id) }
    const assigned = await assignMainCanvasNodeIdentities(
      {
        commandId: 'restore-and-create',
        workflowId: workflow.id,
        expectedGraphRevision: deleted.revision,
        operations: [
          { type: 'restore_nodes', nodes: [restored], insertAt: 0 },
          { type: 'add_nodes', nodes: [{ ...video, id: 'renderer-video-id', position: { x: 80, y: 120 } }] },
        ],
      } as never,
      deleted,
      {
        workflowsDirectory: `${process.cwd()}\\tmp\\identity-ledger-not-written`,
        listHistoricalNodeIds: async () => [video.id],
      },
    )

    expect(assigned.command.operations).toMatchObject([
      { type: 'restore_nodes', nodes: [{ id: video.id, data: { label: 'Archived launch cut' } }] },
      { type: 'add_nodes', nodes: [{ id: 'video-2' }] },
    ])
    expect(identityAssignments(assigned)).toEqual([{ draftNodeId: 'renderer-video-id', permanentNodeId: 'video-2' }])
  })

  it('reserves a historical V2 generation-run node ID before Main allocates a replacement', async () => {
    const workflow = createPrimaryWorkflow('identity-v2-history', '2026-08-11T00:00:00.000Z')
    const assigned = await assignMainCanvasNodeIdentities(
      {
        commandId: 'new-video',
        workflowId: workflow.id,
        expectedGraphRevision: workflow.revision,
        operations: [
          {
            type: 'add_nodes',
            nodes: [
              {
                id: 'renderer-video-id',
                type: 'video_generation',
                position: { x: 1, y: 2 },
                data: {
                  label: 'New video',
                  prompt: 'isolated',
                  provider: 'hoodmagic',
                  model: 'video-model',
                  resolution: '720p',
                  ratio: '16:9',
                  duration: 5,
                  generateAudio: false,
                  enableWebSearch: false,
                  watermark: false,
                  returnLastFrame: false,
                },
              },
            ],
          },
        ],
      } as never,
      workflow,
      {
        workflowsDirectory: `${process.cwd()}\\tmp\\identity-ledger-not-written`,
        listHistoricalNodeIds: async () => ['video-2'],
      },
    )
    const operation = assigned.command.operations[0]
    if (!operation || operation.type !== 'add_nodes') throw new Error('Expected rewritten add_nodes command.')
    expect(operation.nodes[0]?.id).toBe('video-3')
  })

  it('uses identity-sidecar and historical run reservations without projecting permanent ordinals into default labels', async () => {
    const workflow = createPrimaryWorkflow('identity-label-reservations', '2026-08-11T00:00:00.000Z')
    const current = {
      ...workflow,
      nodes: [...workflow.nodes, generationNode('image-1', 'image_generation', 'Image 1')],
    }
    const workflowsDirectory = await temporaryLedgerDirectory()

    try {
      const sidecarReservation = await assignMainCanvasNodeIdentities(
        addNodes('reserve-image-two', workflow.id, [generationNode('image-2', 'image_generation', 'Image 2')]),
        current,
        { workflowsDirectory, listHistoricalNodeIds: async () => [] },
      )
      await sidecarReservation.persistReservation()

      const assigned = await assignMainCanvasNodeIdentities(
        addNodes('allocate-after-reservations', workflow.id, [
          generationNode('image-1', 'image_generation', 'Image 1'),
          generationNode('video-2', 'video_generation', 'Video 2'),
        ]),
        current,
        { workflowsDirectory, listHistoricalNodeIds: async () => ['video-2'] },
      )

      expect(addedNodes(assigned.command)).toEqual([
        expect.objectContaining({ id: 'image-3', data: { label: 'Image', labelMode: 'default' } }),
        expect.objectContaining({ id: 'video-3', data: { label: 'Video', labelMode: 'default' } }),
      ])
      expect(identityAssignments(assigned)).toEqual([
        { draftNodeId: 'image-1', permanentNodeId: 'image-3' },
        { draftNodeId: 'video-2', permanentNodeId: 'video-3' },
      ])
    } finally {
      await rm(workflowsDirectory, { recursive: true, force: true })
    }
  })

  it('returns every accepted add assignment, including equal identities, while remapping connected endpoints', async () => {
    const workflow = createPrimaryWorkflow('identity-label-multi-node', '2026-08-11T00:00:00.000Z')
    const assigned = await assignMainCanvasNodeIdentities(
      {
        commandId: 'multi-node-defaults',
        workflowId: workflow.id,
        expectedGraphRevision: workflow.revision,
        operations: [
          {
            type: 'add_nodes',
            nodes: [
              generationNode('text-1', 'text_generation', 'Text 1'),
              generationNode('text-2', 'text_generation', 'Text 2'),
              generationNode('audio-1', 'audio_generation', 'Audio 1'),
              generationNode('audio-2', 'audio_generation', 'Audio 2'),
            ],
          },
          {
            type: 'connect_edges',
            edges: [
              {
                id: 'renderer-edge',
                sourceNodeId: 'text-1',
                targetNodeId: 'audio-1',
                binding: { sourceNodeId: 'text-1' },
              },
            ],
          },
        ],
      } as never,
      workflow,
      {
        workflowsDirectory: `${process.cwd()}\\tmp\\identity-ledger-not-written`,
        listHistoricalNodeIds: async () => ['text-1', 'audio-1'],
      },
    )

    const nodes = addedNodes(assigned.command)
    expect(nodes).toEqual([
      expect.objectContaining({ id: 'text-3', data: { label: 'Text', labelMode: 'default' } }),
      expect.objectContaining({ id: 'text-4', data: { label: 'Text', labelMode: 'default' } }),
      expect.objectContaining({ id: 'audio-3', data: { label: 'Audio', labelMode: 'default' } }),
      expect.objectContaining({ id: 'audio-4', data: { label: 'Audio', labelMode: 'default' } }),
    ])
    expect(identityAssignments(assigned)).toEqual([
      { draftNodeId: 'text-1', permanentNodeId: 'text-3' },
      { draftNodeId: 'text-2', permanentNodeId: 'text-4' },
      { draftNodeId: 'audio-1', permanentNodeId: 'audio-3' },
      { draftNodeId: 'audio-2', permanentNodeId: 'audio-4' },
    ])
    expect(assigned.command.operations[1]).toMatchObject({
      type: 'connect_edges',
      edges: [{ sourceNodeId: 'text-3', targetNodeId: 'audio-3', binding: { sourceNodeId: 'text-3' } }],
    })
  })

  it('does not overwrite custom, material, historical, or nonexact default-like labels', async () => {
    const workflow = createPrimaryWorkflow('identity-label-preservation', '2026-08-11T00:00:00.000Z')
    const assigned = await assignMainCanvasNodeIdentities(
      addNodes('preserve-names', workflow.id, [
        generationNode('image-1', 'image_generation', 'Poster exploration'),
        generationNode('video-1', 'video_generation', 'Source clip.mov'),
        generationNode('audio-1', 'audio_generation', 'Audio 01'),
        generationNode('text-2', 'text_generation', 'Text 1'),
      ]),
      workflow,
      {
        workflowsDirectory: `${process.cwd()}\\tmp\\identity-ledger-not-written`,
        listHistoricalNodeIds: async () => [],
      },
    )

    expect(addedNodes(assigned.command).map((node) => node.data.label)).toEqual([
      'Poster exploration',
      'Source clip.mov',
      'Audio 01',
      'Text 1',
    ])
    expect(addedNodes(assigned.command)).toEqual([
      expect.objectContaining({ data: { label: 'Poster exploration', labelMode: 'custom' } }),
      expect.objectContaining({ data: { label: 'Source clip.mov', labelMode: 'custom' } }),
      expect.objectContaining({ data: { label: 'Audio 01', labelMode: 'custom' } }),
      expect.objectContaining({ data: { label: 'Text 1', labelMode: 'custom' } }),
    ])
  })

  it('emits an equality assignment when Main accepts a renderer draft that already matches the permanent identity', async () => {
    const workflow = createPrimaryWorkflow('identity-equal-assignment', '2026-08-11T00:00:00.000Z')
    const assigned = await assignMainCanvasNodeIdentities(
      addNodes('accept-image-one', workflow.id, [generationNode('image-1', 'image_generation', 'Image 1')]),
      workflow,
      {
        workflowsDirectory: `${process.cwd()}\\tmp\\identity-ledger-not-written`,
        listHistoricalNodeIds: async () => [],
      },
    )

    expect(addedNodes(assigned.command)).toEqual([
      expect.objectContaining({ id: 'image-1', data: { label: 'Image', labelMode: 'default' } }),
    ])
    expect(identityAssignments(assigned)).toEqual([{ draftNodeId: 'image-1', permanentNodeId: 'image-1' }])
  })
})
