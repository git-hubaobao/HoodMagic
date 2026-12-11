import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { type StaleWorkflowRevisionError, WorkflowRepository } from './workflowRepository'

const directories: string[] = []

const createRepository = async (onWorkflowUpdated = vi.fn()) => {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'hoodmagic-canvas-command-'))
  directories.push(dataDirectory)
  const repository = new WorkflowRepository({
    dataDirectory,
    now: () => '2026-07-29T00:00:00.000Z',
    onWorkflowUpdated,
  })
  const workflow = await repository.getPrimaryWorkflow('canvas-command-project')
  return { repository, workflow, onWorkflowUpdated, dataDirectory }
}

afterEach(async () => {
  vi.unstubAllEnvs()
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

describe('WorkflowRepository canvas commands', () => {
  it('assigns new node IDs in Main and never reuses a deleted identity after restart', async () => {
    const fixture = await createRepository()
    const requestedVideo = {
      id: 'video-1',
      type: 'video_generation' as const,
      position: { x: 400, y: 120 },
      data: {
        label: 'Video',
        prompt: 'A small isolated test scene',
        provider: 'hoodmagic' as const,
        model: 'video-model',
        resolution: '720p' as const,
        ratio: '16:9' as const,
        duration: 5,
        generateAudio: false,
        enableWebSearch: false,
        watermark: false,
        returnLastFrame: false,
      },
    }
    const first = await fixture.repository.applyCanvasCommand({
      commandId: 'add-video-one',
      workflowId: fixture.workflow.id,
      expectedGraphRevision: fixture.workflow.revision,
      operations: [{ type: 'add_nodes', nodes: [requestedVideo] }],
    })
    const firstVideoId = first.changedNodeIds[0]
    expect(firstVideoId).toBe('video-2')

    const removed = await fixture.repository.applyCanvasCommand({
      commandId: 'remove-video-one',
      workflowId: fixture.workflow.id,
      expectedGraphRevision: first.graphRevision,
      operations: [{ type: 'remove_nodes', nodeIds: firstVideoId ? [firstVideoId] : [] }],
    })
    const second = await fixture.repository.applyCanvasCommand({
      commandId: 'add-video-two',
      workflowId: fixture.workflow.id,
      expectedGraphRevision: removed.graphRevision,
      operations: [{ type: 'add_nodes', nodes: [requestedVideo] }],
    })
    expect(second.changedNodeIds).toEqual(['video-3'])
    expect(second.workflow.nodes.filter((node) => node.type === 'video_generation').map((node) => node.id)).toEqual([
      'video-1',
      'video-3',
    ])

    const restarted = new WorkflowRepository({ dataDirectory: fixture.dataDirectory })
    const third = await restarted.applyCanvasCommand({
      commandId: 'add-video-three',
      workflowId: fixture.workflow.id,
      expectedGraphRevision: second.graphRevision,
      operations: [{ type: 'add_nodes', nodes: [requestedVideo] }],
    })
    expect(third.workflow.nodes.filter((node) => node.type === 'video_generation').map((node) => node.id)).toEqual([
      'video-1',
      'video-3',
      'video-4',
    ])
  })

  it('restores an already reserved node identity without creating an assignment', async () => {
    const fixture = await createRepository()
    const video = fixture.workflow.nodes.find((node) => node.type === 'video_generation')
    if (!video) throw new Error('Expected initial video generation node.')

    const removed = await fixture.repository.applyCanvasCommand({
      commandId: 'remove-video-for-restore',
      workflowId: fixture.workflow.id,
      expectedGraphRevision: fixture.workflow.revision,
      operations: [{ type: 'remove_nodes', nodeIds: [video.id] }],
    })
    const restored = await fixture.repository.applyCanvasCommand({
      commandId: 'restore-video-without-assignment',
      workflowId: fixture.workflow.id,
      expectedGraphRevision: removed.graphRevision,
      operations: [{ type: 'restore_nodes', nodes: [video], insertAt: 1 }],
    })

    expect(restored.nodeIdentityAssignments).toEqual([])
    expect(restored.workflow.nodes.find((node) => node.id === video.id)).toEqual(video)
    expect(restored.workflow.appliedCanvasCommands?.at(-1)).toMatchObject({
      commandId: 'restore-video-without-assignment',
      nodeIdentityAssignments: [],
    })
  })

  it('atomically remaps edge endpoints to the Main-assigned identities in a multi-node creation command', async () => {
    const fixture = await createRepository()
    const result = await fixture.repository.applyCanvasCommand({
      commandId: 'add-connected-generation-nodes',
      workflowId: fixture.workflow.id,
      expectedGraphRevision: fixture.workflow.revision,
      operations: [
        {
          type: 'add_nodes',
          nodes: [
            {
              id: 'renderer-draft-image',
              type: 'image_generation',
              position: { x: 180, y: 120 },
              data: {
                label: 'Image',
                prompt: 'A deterministic source image',
                providerProfileId: 'provider-1',
                modelConfigId: 'image-model',
                size: '1024x1024',
                quality: 'auto',
                outputFormat: 'png',
                count: 1,
              },
            },
            {
              id: 'renderer-draft-video',
              type: 'video_generation',
              position: { x: 520, y: 120 },
              data: {
                label: 'Video',
                prompt: 'A deterministic downstream video',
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
        {
          type: 'connect_edges',
          edges: [
            {
              id: 'renderer-draft-edge',
              sourceNodeId: 'renderer-draft-image',
              sourceHandle: 'image',
              targetNodeId: 'renderer-draft-video',
              targetHandle: 'referenceImages',
              order: 0,
              binding: { mode: 'follow_active', sourceNodeId: 'renderer-draft-image' },
            },
          ],
        },
      ],
    })

    expect(result.changedNodeIds).toEqual(['image-1', 'video-2'])
    expect(result.workflow.edges).toContainEqual({
      id: 'renderer-draft-edge',
      sourceNodeId: 'image-1',
      sourceHandle: 'image',
      targetNodeId: 'video-2',
      targetHandle: 'referenceImages',
      order: 0,
      binding: { mode: 'follow_active', sourceNodeId: 'image-1' },
    })
  })

  it('reserves V2 historical node owners before allocating a new durable node identity', async () => {
    const fixture = await createRepository()
    const repository = new WorkflowRepository({
      dataDirectory: fixture.dataDirectory,
      listGenerationRuntimeNodeIds: async () => ['image-1'],
    })
    const result = await repository.applyCanvasCommand({
      commandId: 'add-image-after-historical-owner',
      workflowId: fixture.workflow.id,
      expectedGraphRevision: fixture.workflow.revision,
      operations: [
        {
          type: 'add_nodes',
          nodes: [
            {
              id: 'renderer-draft-image',
              type: 'image_generation',
              position: { x: 180, y: 120 },
              data: {
                label: 'Image',
                prompt: 'A new image node',
                providerProfileId: 'provider-1',
                modelConfigId: 'image-model',
                size: '1024x1024',
                quality: 'auto',
                outputFormat: 'png',
                count: 1,
              },
            },
          ],
        },
      ],
    })

    expect(result.changedNodeIds).toEqual(['image-2'])
    expect(result.workflow.nodes.find((node) => node.id === 'image-1')).toBeUndefined()
    expect(result.workflow.nodes.find((node) => node.id === 'image-2')?.type).toBe('image_generation')
  })

  it('durably applies a command and returns the same acknowledgement after restart', async () => {
    const fixture = await createRepository()
    const command = {
      commandId: 'move-command-1',
      workflowId: fixture.workflow.id,
      expectedGraphRevision: fixture.workflow.revision,
      operations: [
        {
          type: 'move_nodes' as const,
          positions: { 'prompt-1': { x: 123, y: 456 } },
        },
      ],
    }

    const applied = await fixture.repository.applyCanvasCommand(command)
    const restarted = new WorkflowRepository({ dataDirectory: fixture.dataDirectory })
    const duplicate = await restarted.applyCanvasCommand(command)

    expect(applied).toMatchObject({
      graphRevision: fixture.workflow.revision + 1,
      changedNodeIds: ['prompt-1'],
      changedEdgeIds: [],
      duplicate: false,
    })
    expect(duplicate).toMatchObject({
      graphRevision: applied.graphRevision,
      changedNodeIds: ['prompt-1'],
      changedEdgeIds: [],
      duplicate: true,
    })
    expect(duplicate.workflow.nodes.find((node) => node.id === 'prompt-1')?.position).toEqual({
      x: 123,
      y: 456,
    })
    expect(fixture.onWorkflowUpdated).toHaveBeenCalledTimes(1)
  })

  it('persists a Main node identity assignment in the command journal and returns it unchanged after restart', async () => {
    const fixture = await createRepository()
    const command = {
      commandId: 'add-image-with-assignment',
      workflowId: fixture.workflow.id,
      expectedGraphRevision: fixture.workflow.revision,
      operations: [
        {
          type: 'add_nodes' as const,
          nodes: [
            {
              id: 'image-1',
              type: 'image_generation' as const,
              position: { x: 180, y: 120 },
              data: {
                label: 'Image 1',
                prompt: 'A deterministic image',
                providerProfileId: 'provider-1',
                modelConfigId: 'image-model',
                size: '1024x1024',
                quality: 'auto' as const,
                outputFormat: 'png' as const,
                count: 1,
              },
            },
          ],
        },
      ],
    }

    const applied = await fixture.repository.applyCanvasCommand(command)
    const restarted = new WorkflowRepository({ dataDirectory: fixture.dataDirectory })
    const duplicate = await restarted.applyCanvasCommand(command)

    const expectedAssignments = [{ draftNodeId: 'image-1', permanentNodeId: 'image-1' }]
    expect(applied).toMatchObject({ nodeIdentityAssignments: expectedAssignments, duplicate: false })
    expect(applied.workflow.appliedCanvasCommands?.[0]).toMatchObject({
      commandId: command.commandId,
      nodeIdentityAssignments: expectedAssignments,
    })
    expect(duplicate).toMatchObject({ nodeIdentityAssignments: expectedAssignments, duplicate: true })
  })

  it('preserves the command journal while the mutation-batch kill switch uses the legacy adapter', async () => {
    const fixture = await createRepository()
    const first = await fixture.repository.applyCanvasCommand({
      commandId: 'journal-command',
      workflowId: fixture.workflow.id,
      expectedGraphRevision: fixture.workflow.revision,
      operations: [{ type: 'move_nodes', positions: { 'prompt-1': { x: 12, y: 34 } } }],
    })
    const legacy = new WorkflowRepository({
      dataDirectory: fixture.dataDirectory,
      canvasMutationBatch: false,
      now: () => '2026-07-29T00:01:00.000Z',
    })
    const command = {
      commandId: 'legacy-command',
      workflowId: fixture.workflow.id,
      expectedGraphRevision: first.graphRevision,
      operations: [{ type: 'move_nodes' as const, positions: { 'prompt-1': { x: 56, y: 78 } } }],
    }

    const applied = await legacy.applyCanvasCommand(command)

    expect(applied).toMatchObject({
      graphRevision: first.graphRevision + 1,
      changedNodeIds: ['prompt-1'],
      duplicate: false,
    })
    expect(applied.workflow.appliedCanvasCommands).toHaveLength(1)
    expect(applied.workflow.appliedCanvasCommands?.[0]?.commandId).toBe('journal-command')
    await expect(legacy.applyCanvasCommand(command)).rejects.toMatchObject({
      name: 'StaleWorkflowRevisionError',
      expectedRevision: first.graphRevision,
      actualRevision: first.graphRevision + 1,
    } satisfies Partial<StaleWorkflowRevisionError>)
  })

  it('takes the mutation-batch kill switch from the Main process environment by default', async () => {
    vi.stubEnv('HOODMAGIC_CANVAS_MUTATION_BATCH', '0')
    const fixture = await createRepository()

    const applied = await fixture.repository.applyCanvasCommand({
      commandId: 'environment-legacy-command',
      workflowId: fixture.workflow.id,
      expectedGraphRevision: fixture.workflow.revision,
      operations: [{ type: 'move_nodes', positions: { 'prompt-1': { x: 90, y: 91 } } }],
    })

    expect(applied.workflow.appliedCanvasCommands).toBeUndefined()
    expect(applied.workflow.nodes.find((node) => node.id === 'prompt-1')?.position).toEqual({ x: 90, y: 91 })
  })

  it('returns a structured stale revision error without mutating the graph', async () => {
    const fixture = await createRepository()
    await fixture.repository.applyCanvasCommand({
      commandId: 'first-command',
      workflowId: fixture.workflow.id,
      expectedGraphRevision: fixture.workflow.revision,
      operations: [{ type: 'move_nodes', positions: { 'prompt-1': { x: 1, y: 2 } } }],
    })

    await expect(
      fixture.repository.applyCanvasCommand({
        commandId: 'stale-command',
        workflowId: fixture.workflow.id,
        expectedGraphRevision: fixture.workflow.revision,
        operations: [{ type: 'move_nodes', positions: { 'prompt-1': { x: 9, y: 9 } } }],
      }),
    ).rejects.toMatchObject({
      name: 'StaleWorkflowRevisionError',
      expectedRevision: fixture.workflow.revision,
      actualRevision: fixture.workflow.revision + 1,
    } satisfies Partial<StaleWorkflowRevisionError>)

    const persisted = await fixture.repository.getWorkflow(fixture.workflow.id)
    expect(persisted.nodes.find((node) => node.id === 'prompt-1')?.position).toEqual({ x: 1, y: 2 })
  })

  it('keeps persistence successful when a live observer throws', async () => {
    const fixture = await createRepository(
      vi.fn(() => {
        throw new Error('observer failed')
      }),
    )
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    await expect(
      fixture.repository.applyCanvasCommand({
        commandId: 'observer-command',
        workflowId: fixture.workflow.id,
        expectedGraphRevision: fixture.workflow.revision,
        operations: [{ type: 'move_nodes', positions: { 'prompt-1': { x: 7, y: 8 } } }],
      }),
    ).resolves.toMatchObject({ duplicate: false })
    await expect(fixture.repository.getWorkflow(fixture.workflow.id)).resolves.toMatchObject({
      revision: fixture.workflow.revision + 1,
    })
    expect(error).toHaveBeenCalledOnce()
    error.mockRestore()
  })
})


it('persists a group color after a replace_groups command and repository restart', async () => {
  const fixture = await createRepository()
  const nodes = fixture.workflow.nodes.map(node => ({ ...node, groupId: 'colored-group' }))
  const first = await fixture.repository.applyCanvasCommand({ commandId: 'create-colored-group', workflowId: fixture.workflow.id,
    expectedGraphRevision: fixture.workflow.revision, operations: [{ type: 'replace_nodes', nodes },
      { type: 'replace_groups', groups: [{ id: 'colored-group', name: 'Colored', color: 'blue' }] }] })
  const changed = await fixture.repository.applyCanvasCommand({ commandId: 'change-group-color', workflowId: fixture.workflow.id,
    expectedGraphRevision: first.graphRevision, operations: [{ type: 'replace_groups', groups: [{ id: 'colored-group', name: 'Colored', color: 'purple' }] }] })
  expect(changed.workflow.nodes).toEqual(first.workflow.nodes)
  expect(changed.workflow.edges).toEqual(first.workflow.edges)
  const restarted = new WorkflowRepository({ dataDirectory: fixture.dataDirectory })
  expect((await restarted.getPrimaryWorkflow('canvas-command-project')).groups).toEqual([{ id: 'colored-group', name: 'Colored', color: 'purple' }])
})
