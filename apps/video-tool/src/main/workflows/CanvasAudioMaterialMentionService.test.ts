import {
  type CanvasCommandEnvelope,
  createPrimaryWorkflow,
  encodeWorkflowMaterialMention,
  type WorkflowDocument,
} from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

import { CANVAS_AUDIO_MATERIAL_MENTION_PLACEHOLDER } from '../../shared/ipc/canvasMaterialMention'
import { CanvasAudioMaterialMentionService } from './CanvasAudioMaterialMentionService'

const timestamp = '2026-09-03T00:00:00.000Z'

const fixture = () => {
  let workflow: WorkflowDocument = {
    ...createPrimaryWorkflow('audio-mention', timestamp),
    revision: 4,
    nodes: [
      {
        id: 'audio-target',
        type: 'audio_generation',
        position: { x: 0, y: 0 },
        data: {
          label: 'Audio target',
          prompt: 'Layer this ',
          providerId: 'provider-audio',
          model: 'seed-audio-1.0',
          sourceAsset: {
            assetId: 'asset-source',
            assetUrl: 'hoodmagic-media://asset/asset-source',
            name: 'source.mp3',
            status: 'Active',
            namespace: 'hoodmagic',
          },
        },
      },
    ],
  }
  const applyCanvasCommand = vi.fn(async (command: CanvasCommandEnvelope) => {
    const replacement = command.operations.find((operation) => operation.type === 'replace_nodes')
    if (!replacement || replacement.type !== 'replace_nodes') throw new Error('Expected audio mention replacement.')
    workflow = {
      ...workflow,
      revision: workflow.revision + 1,
      nodes: workflow.nodes.map((node) => replacement.nodes.find((candidate) => candidate.id === node.id) ?? node),
    }
    return {
      commandId: command.commandId,
      workflow,
      graphRevision: workflow.revision,
      changedNodeIds: ['audio-target'],
      changedEdgeIds: [],
      nodeIdentityAssignments: [],
      duplicate: false,
    }
  })
  const service = new CanvasAudioMaterialMentionService({
    getWorkflow: async () => workflow,
    applyCanvasCommand,
    getSelection: async () => undefined,
    resolveCatalogCapability: async () => ({
      providerId: 'provider-audio',
      modelId: 'seed-audio-1.0',
      modelConfigId: 'model-audio',
      outputMediaKind: 'audio',
      acceptedInputMediaKinds: ['audio'],
      promptMaterialMentionDialect: 'ordered_audio_mentions',
    }),
    resolveAssetMediaKind: async () => 'audio',
  })
  return { service, applyCanvasCommand, current: () => workflow }
}

describe('CanvasAudioMaterialMentionService', () => {
  const libraryScenario = (adapterId: 'volcengine.seed-audio' | 'bailian.qwen-audio' = 'volcengine.seed-audio') => {
    const upstreamModel = adapterId === 'volcengine.seed-audio' ? 'seed-audio-1.0' : 'qwen-audio-3.1-tts-next'
    const record = (commandId: string, graphRevision: number, changedNodeIds: string[] = []) => ({
      commandId,
      graphRevision,
      changedNodeIds,
      changedEdgeIds: [],
      appliedAt: timestamp,
    })
    let workflow: WorkflowDocument = {
      ...createPrimaryWorkflow('audio-library-reference', timestamp),
      revision: 4,
      nodes: [
        {
          id: 'audio-target',
          type: 'audio_generation',
          position: { x: 0, y: 0 },
          data: {
            label: 'Target',
            prompt: 'Layer ',
            providerId: 'provider-audio',
            modelConfigId: 'model-audio',
            model: upstreamModel,
          },
        },
      ],
    }
    const created = vi.fn(async (request: { commandId: string; material: { kind: 'asset'; assetId: string } }) => {
      const source = {
        id: `source-${request.material.assetId}`,
        type: 'audio_generation' as const,
        position: { x: 200, y: 20 },
        data: {
          label: 'Audio source',
          prompt: '',
          providerId: '',
          model: '',
          sourceAsset: {
            assetId: request.material.assetId,
            assetUrl: `hoodmagic-media://asset/${request.material.assetId}`,
            name: 'source.wav',
            status: 'Active' as const,
            namespace: 'hoodmagic' as const,
          },
        },
      }
      const createRevision = workflow.revision + 1
      workflow = {
        ...workflow,
        revision: createRevision,
        nodes: [...workflow.nodes, source],
        appliedCanvasCommands: [
          ...(workflow.appliedCanvasCommands ?? []),
          record(request.commandId, createRevision, [source.id]),
        ],
      }
      const adoptRevision = workflow.revision + 1
      workflow = {
        ...workflow,
        revision: adoptRevision,
        appliedCanvasCommands: [
          ...(workflow.appliedCanvasCommands ?? []),
          record(`${request.commandId}:adopt`, adoptRevision, [source.id]),
        ],
      }
      return { workflow, nodeId: source.id }
    })
    const applyCanvasCommand = vi.fn(async (command: CanvasCommandEnvelope) => {
      let nodes = [...workflow.nodes]
      let edges = [...workflow.edges]
      for (const operation of command.operations) {
        if (operation.type === 'replace_nodes')
          nodes = nodes.map((node) => operation.nodes.find((replacement) => replacement.id === node.id) ?? node)
        if (operation.type === 'connect_edges') edges = [...edges, ...operation.edges]
        if (operation.type === 'remove_nodes') {
          nodes = nodes.filter((node) => !operation.nodeIds.includes(node.id))
          edges = edges.filter((edge) => !operation.nodeIds.includes(edge.sourceNodeId))
        }
      }
      const revision = workflow.revision + 1
      workflow = {
        ...workflow,
        revision,
        nodes,
        edges,
        appliedCanvasCommands: [...(workflow.appliedCanvasCommands ?? []), record(command.commandId, revision)],
      }
      return {
        commandId: command.commandId,
        workflow,
        graphRevision: workflow.revision,
        changedNodeIds: [],
        changedEdgeIds: [],
        nodeIdentityAssignments: [],
        duplicate: false,
      }
    })
    const mediaKind = vi.fn(async (input: { assetId: string }) =>
      input.assetId.startsWith('audio-')
        ? ('audio' as const)
        : input.assetId.startsWith('image-')
          ? ('image' as const)
          : ('video' as const),
    )
    const makeService = () =>
      new CanvasAudioMaterialMentionService({
        getWorkflow: async () => workflow,
        applyCanvasCommand,
        getSelection: async (_workflowId, nodeId) =>
          nodeId.startsWith('source-') &&
          workflow.appliedCanvasCommands?.some(
            (entry) => entry.commandId.endsWith(':create:adopt') && entry.changedNodeIds.includes(nodeId),
          )
            ? ({ availability: 'available', runId: 'adopted-run', artifactId: 'adopted-artifact' } as never)
            : undefined,
        resolveCatalogCapability: async () => ({
          providerId: 'provider-audio',
          modelId: upstreamModel,
          modelConfigId: 'model-audio',
          outputMediaKind: 'audio',
          acceptedInputMediaKinds: ['audio'],
          promptMaterialMentionDialect: 'ordered_audio_mentions',
          executionConfiguration: {
            modelConfigId: 'model-audio',
            providerConnectionId: 'audio-connection',
            adapterId,
            contractVersion: 1,
            upstreamModel,
            capabilities: {
              operation: 'audio_generation',
              maxInputChars: 3000,
              maxOutputDurationSeconds: 120,
              maxImageReferences: adapterId === 'volcengine.seed-audio' ? 1 : 0,
              maxAudioReferences: 3,
              allowsMixedReferences: false,
            },
          },
        }),
        resolveAssetMediaKind: mediaKind,
        createCanvasGenerationNodeFromMaterial: { create: created as never },
      })
    const choose = (assetId: string, commandId = `choose-${assetId}`) =>
      makeService().choose({
        commandId,
        workflowId: workflow.id,
        expectedWorkflowRevision: workflow.revision,
        targetAudioNodeId: 'audio-target',
        source: { kind: 'library_asset', assetId, position: { x: 200, y: 20 } },
        serializedPromptWithPlaceholder: `Layer ${CANVAS_AUDIO_MATERIAL_MENTION_PLACEHOLDER}`,
      })
    return {
      applyCanvasCommand,
      choose,
      created,
      makeService,
      mediaKind,
      current: () => workflow,
      update: (change: (current: WorkflowDocument) => WorkflowDocument) => {
        workflow = change(workflow)
      },
      reload: () => {
        workflow = JSON.parse(JSON.stringify(workflow)) as WorkflowDocument
      },
    }
  }

  it.each(['volcengine.seed-audio', 'bailian.qwen-audio'] as const)(
    'persists an audio-library selection as a stable edge and marker after serialized workflow reload (%s)',
    async (adapterId) => {
      const scenario = libraryScenario(adapterId)
      const selected = await scenario.choose('audio-1')
      expect(selected).toMatchObject({ ok: true, bindingId: expect.stringMatching(/^edge:audio-mention-/u) })
      if (!selected.ok) return
      expect(selected.workflow.edges).toContainEqual(
        expect.objectContaining({
          sourceNodeId: 'source-audio-1',
          targetHandle: 'referenceAudios',
          binding: { mode: 'follow_active', sourceNodeId: 'source-audio-1' },
        }),
      )
      expect(selected.serializedPrompt).toContain(encodeWorkflowMaterialMention(selected.bindingId))
      expect(selected.serializedPrompt).not.toContain('hoodmagic-media://')
      scenario.reload()
      const reloaded = await scenario.makeService().listCandidates({
        workflowId: scenario.current().id,
        targetAudioNodeId: 'audio-target',
      })
      expect(reloaded.candidates).toContainEqual(
        expect.objectContaining({
          bindingId: selected.bindingId,
          available: true,
          ordinal: 1,
        }),
      )
      expect(scenario.current().nodes.find((node) => node.id === 'audio-target')?.data).toMatchObject({
        prompt: selected.serializedPrompt,
      })
    },
  )

  it('rejects image/video identities and a fourth audio reference before creating a node', async () => {
    const scenario = libraryScenario()
    for (const id of ['image-1', 'video-1']) {
      expect(await scenario.choose(id)).toEqual({ ok: false, code: 'material_mention_unbound' })
    }
    expect(scenario.created).not.toHaveBeenCalled()
    for (const id of ['audio-1', 'audio-2', 'audio-3']) {
      expect(await scenario.choose(id)).toMatchObject({ ok: true })
    }
    expect(await scenario.choose('audio-4')).toEqual({ ok: false, code: 'material_mention_reference_limit' })
    expect(scenario.created).toHaveBeenCalledTimes(3)
    expect(scenario.current().edges.filter((edge) => edge.targetHandle === 'referenceAudios')).toHaveLength(3)
  })

  it('compensates an adopted source when connecting the reference fails', async () => {
    const scenario = libraryScenario()
    scenario.applyCanvasCommand.mockImplementationOnce(async () => {
      throw new Error('connection rejected')
    })
    expect(await scenario.choose('audio-1')).toEqual({ ok: false, code: 'material_mention_unbound' })
    expect(scenario.current().nodes.map((node) => node.id)).toEqual(['audio-target'])
    expect(scenario.current().edges.filter((edge) => edge.targetHandle === 'referenceAudios')).toHaveLength(0)
  })

  it('resumes a durable create and adoption after restart without creating a second source', async () => {
    const scenario = libraryScenario()
    const commandId = 'interrupted-after-adoption'
    await scenario.created({ commandId: `${commandId}:create`, material: { kind: 'asset', assetId: 'audio-1' } })
    scenario.reload()
    const result = await scenario.makeService().choose({
      commandId,
      workflowId: scenario.current().id,
      expectedWorkflowRevision: 4,
      targetAudioNodeId: 'audio-target',
      source: { kind: 'library_asset', assetId: 'audio-1', position: { x: 200, y: 20 } },
      serializedPromptWithPlaceholder: `Layer ${CANVAS_AUDIO_MATERIAL_MENTION_PLACEHOLDER}`,
    })
    expect(result).toMatchObject({ ok: true, sourceNodeId: 'source-audio-1' })
    expect(scenario.created).toHaveBeenCalledOnce()
    expect(scenario.current().nodes.filter((node) => node.id === 'source-audio-1')).toHaveLength(1)
    expect(scenario.current().edges.filter((edge) => edge.targetHandle === 'referenceAudios')).toHaveLength(1)
    expect(scenario.current().appliedCanvasCommands?.at(-1)?.commandId).toBe(`${commandId}:mention`)
  })

  it('compensates a lone unadopted create on replay, without connecting or duplicating it', async () => {
    const scenario = libraryScenario()
    const commandId = 'interrupted-before-adoption'
    await scenario.created({ commandId: `${commandId}:create`, material: { kind: 'asset', assetId: 'audio-1' } })
    scenario.update((current) => ({
      ...current,
      revision: 5,
      appliedCanvasCommands: (current.appliedCanvasCommands ?? []).filter(
        (entry) => entry.commandId !== `${commandId}:create:adopt`,
      ),
    }))
    scenario.reload()
    const result = await scenario.makeService().choose({
      commandId,
      workflowId: scenario.current().id,
      expectedWorkflowRevision: 4,
      targetAudioNodeId: 'audio-target',
      source: { kind: 'library_asset', assetId: 'audio-1', position: { x: 200, y: 20 } },
      serializedPromptWithPlaceholder: CANVAS_AUDIO_MATERIAL_MENTION_PLACEHOLDER,
    })
    expect(result).toEqual({ ok: false, code: 'workflow_revision_conflict' })
    expect(scenario.created).toHaveBeenCalledOnce()
    expect(scenario.current().nodes.map((node) => node.id)).toEqual(['audio-target'])
    expect(scenario.current().appliedCanvasCommands?.at(-1)?.commandId).toBe(`${commandId}:compensate`)
  })

  it('preserves a partially created source if another graph edit claimed it before replay', async () => {
    const scenario = libraryScenario()
    const commandId = 'interrupted-and-claimed'
    await scenario.created({ commandId: `${commandId}:create`, material: { kind: 'asset', assetId: 'audio-1' } })
    scenario.update((current) => ({
      ...current,
      revision: current.revision + 1,
      edges: [
        ...current.edges,
        {
          id: 'another-reference',
          sourceNodeId: 'source-audio-1',
          sourceHandle: 'audio',
          targetNodeId: 'audio-target',
          targetHandle: 'referenceAudios',
          order: 0,
          binding: { mode: 'follow_active', sourceNodeId: 'source-audio-1' },
        },
      ],
    }))
    scenario.reload()
    expect(
      await scenario.makeService().choose({
        commandId,
        workflowId: scenario.current().id,
        expectedWorkflowRevision: 4,
        targetAudioNodeId: 'audio-target',
        source: { kind: 'library_asset', assetId: 'audio-1', position: { x: 200, y: 20 } },
        serializedPromptWithPlaceholder: CANVAS_AUDIO_MATERIAL_MENTION_PLACEHOLDER,
      }),
    ).toEqual({ ok: false, code: 'workflow_revision_conflict' })
    expect(scenario.current().nodes.some((node) => node.id === 'source-audio-1')).toBe(true)
    expect(scenario.current().edges.some((edge) => edge.id === 'another-reference')).toBe(true)
    expect(scenario.applyCanvasCommand).not.toHaveBeenCalled()
  })

  it.each(['connected', 'modified'] as const)(
    'does not compensate a source independently %s after the mention fails',
    async (change) => {
      const scenario = libraryScenario()
      scenario.applyCanvasCommand.mockImplementationOnce(async () => {
        scenario.update((current) => ({
          ...current,
          revision: current.revision + 1,
          ...(change === 'connected'
            ? {
                edges: [
                  ...current.edges,
                  {
                    id: 'independent-edge',
                    sourceNodeId: 'source-audio-1',
                    sourceHandle: 'audio' as const,
                    targetNodeId: 'audio-target',
                    targetHandle: 'referenceAudios' as const,
                    order: 0,
                    binding: { mode: 'follow_active' as const, sourceNodeId: 'source-audio-1' },
                  },
                ],
              }
            : {
                nodes: current.nodes.map((node) =>
                  node.id === 'source-audio-1' && node.type === 'audio_generation'
                    ? { ...node, data: { ...node.data, label: 'Edited by user' } }
                    : node,
                ),
              }),
        }))
        throw new Error('mention revision conflict')
      })
      expect(await scenario.choose('audio-1')).toEqual({
        ok: false,
        code: 'material_mention_compensation_failed',
      })
      expect(scenario.current().nodes.some((node) => node.id === 'source-audio-1')).toBe(true)
      if (change === 'connected')
        expect(scenario.current().edges.some((edge) => edge.id === 'independent-edge')).toBe(true)
      else {
        const source = scenario.current().nodes.find((node) => node.id === 'source-audio-1')
        expect(source?.type === 'audio_generation' ? source.data.label : undefined).toBe('Edited by user')
      }
      expect(scenario.applyCanvasCommand).toHaveBeenCalledOnce()
    },
  )

  it('rejects a library asset already bound as the direct source before creating a duplicate edge', async () => {
    const scenario = libraryScenario()
    scenario.update((current) => ({
      ...current,
      nodes: current.nodes.map((node) =>
        node.id === 'audio-target' && node.type === 'audio_generation'
          ? {
              ...node,
              data: {
                ...node.data,
                sourceAsset: {
                  assetId: 'audio-1',
                  assetUrl: 'hoodmagic-media://asset/audio-1',
                  name: 'original.wav',
                  status: 'Active' as const,
                  namespace: 'hoodmagic' as const,
                },
                prompt: encodeWorkflowMaterialMention('direct:audio-target:asset:audio-1'),
              },
            }
          : node,
      ),
    }))
    expect(await scenario.choose('audio-1')).toEqual({ ok: false, code: 'material_mention_invalid' })
    expect(scenario.created).not.toHaveBeenCalled()
    expect(scenario.applyCanvasCommand).not.toHaveBeenCalled()
    const target = scenario.current().nodes.find((node) => node.id === 'audio-target')
    expect(target?.type === 'audio_generation' ? target.data.prompt : undefined).toBe(
      encodeWorkflowMaterialMention('direct:audio-target:asset:audio-1'),
    )
  })

  it('replays a committed library command without creating or deleting its adopted source', async () => {
    const scenario = libraryScenario()
    const commandId = 'stable-library-command'
    const first = await scenario.choose('audio-1', commandId)
    expect(first).toMatchObject({ ok: true })
    if (!first.ok) return
    scenario.reload()
    const replay = await scenario.makeService().choose({
      commandId,
      workflowId: scenario.current().id,
      expectedWorkflowRevision: 4,
      targetAudioNodeId: 'audio-target',
      source: { kind: 'library_asset', assetId: 'audio-1', position: { x: 200, y: 20 } },
      serializedPromptWithPlaceholder: `Layer ${CANVAS_AUDIO_MATERIAL_MENTION_PLACEHOLDER}`,
    })
    expect(replay).toMatchObject({ ok: true, bindingId: first.bindingId })
    expect(scenario.created).toHaveBeenCalledTimes(1)
    expect(scenario.current().nodes.some((node) => node.id === 'source-audio-1')).toBe(true)
    expect(scenario.current().edges.some((edge) => `edge:${edge.id}` === first.bindingId)).toBe(true)
  })

  it('does not compensate an already committed reference when the command response is lost', async () => {
    const scenario = libraryScenario()
    const persist = scenario.applyCanvasCommand.getMockImplementation()
    if (!persist) throw new Error('Expected transactional repository simulation.')
    scenario.applyCanvasCommand.mockImplementationOnce(async (command) => {
      await persist(command)
      throw new Error('response lost after commit')
    })
    expect(await scenario.choose('audio-1', 'lost-response')).toEqual({
      ok: false,
      code: 'workflow_revision_conflict',
    })
    expect(scenario.current().nodes.some((node) => node.id === 'source-audio-1')).toBe(true)
    expect(scenario.current().edges.filter((edge) => edge.targetHandle === 'referenceAudios')).toHaveLength(1)
    const replay = await scenario.choose('audio-1', 'lost-response')
    expect(replay).toMatchObject({ ok: true })
    expect(scenario.created).toHaveBeenCalledOnce()
  })

  it('numbers direct and connected references in edge order, not node labels or provider names', async () => {
    const test = fixture()
    const original = test.current()
    const sources = ['z-source', 'a-source', 'b-source'].map((id) => ({
      id,
      type: 'audio_generation' as const,
      position: { x: 0, y: 0 },
      data: { label: id, prompt: 'Tone', providerId: 'different-provider', model: 'elsewhere' },
    }))
    const workflow: WorkflowDocument = {
      ...original,
      nodes: [...original.nodes, ...sources],
      edges: sources.map((node, index) => ({
        id: `edge-${node.id}`,
        sourceNodeId: node.id,
        sourceHandle: 'audio',
        targetNodeId: 'audio-target',
        targetHandle: 'referenceAudios',
        order: 2 - index,
        binding: { mode: 'pinned', sourceNodeId: node.id, runId: `run-${index}`, artifactId: `artifact-${index}` },
      })),
    }
    const service = new CanvasAudioMaterialMentionService({
      getWorkflow: async () => workflow,
      applyCanvasCommand: test.applyCanvasCommand,
      getSelection: async () => undefined,
      resolveCatalogCapability: async () => ({
        providerId: 'other-provider',
        modelId: 'bailian-audio',
        outputMediaKind: 'audio',
        acceptedInputMediaKinds: ['audio'],
        promptMaterialMentionDialect: 'ordered_audio_mentions',
      }),
      resolveAssetMediaKind: async () => 'audio',
    })
    const { candidates } = await service.listCandidates({ workflowId: workflow.id, targetAudioNodeId: 'audio-target' })
    expect(
      candidates.map(({ bindingId, ordinal, available, disabledReason }) => ({
        bindingId,
        ordinal,
        available,
        disabledReason,
      })),
    ).toEqual([
      { bindingId: 'direct:audio-target:asset:asset-source', ordinal: 1, available: true, disabledReason: undefined },
      { bindingId: 'edge:edge-b-source', ordinal: 2, available: true, disabledReason: undefined },
      { bindingId: 'edge:edge-a-source', ordinal: 3, available: true, disabledReason: undefined },
      {
        bindingId: 'edge:edge-z-source',
        ordinal: 4,
        available: false,
        disabledReason: 'material_mention_reference_limit',
      },
    ])
    await expect(
      service.choose({
        commandId: 'over-limit',
        workflowId: workflow.id,
        expectedWorkflowRevision: workflow.revision,
        targetAudioNodeId: 'audio-target',
        source: { kind: 'connected_edge', edgeId: 'edge-z-source' },
        serializedPromptWithPlaceholder: CANVAS_AUDIO_MATERIAL_MENTION_PLACEHOLDER,
      }),
    ).resolves.toEqual({ ok: false, code: 'material_mention_reference_limit' })
  })

  it('rejects a removed reference marker rather than silently rebinding the remaining source', async () => {
    const test = fixture()
    const missing = encodeWorkflowMaterialMention('edge:removed-audio-edge')
    await expect(
      test.service.choose({
        commandId: 'removed-reference',
        workflowId: test.current().id,
        expectedWorkflowRevision: test.current().revision,
        targetAudioNodeId: 'audio-target',
        source: { kind: 'direct_source' },
        serializedPromptWithPlaceholder: `A ${missing} then ${CANVAS_AUDIO_MATERIAL_MENTION_PLACEHOLDER}`,
      }),
    ).resolves.toEqual({ ok: false, code: 'material_mention_unbound' })
    expect(test.applyCanvasCommand).not.toHaveBeenCalled()
  })

  it('rejects a direct marker after its bound source is removed', async () => {
    const test = fixture()
    const workflow: WorkflowDocument = {
      ...test.current(),
      nodes: test.current().nodes.map((node) =>
        node.type === 'audio_generation'
          ? {
              ...node,
              data: {
                label: node.data.label,
                prompt: `${encodeWorkflowMaterialMention('direct:audio-target')} follows the original recording`,
                providerId: node.data.providerId,
                model: node.data.model,
              },
            }
          : node,
      ),
    }
    const service = new CanvasAudioMaterialMentionService({
      getWorkflow: async () => workflow,
      applyCanvasCommand: test.applyCanvasCommand,
      getSelection: async () => undefined,
      resolveCatalogCapability: async () => ({
        providerId: 'provider-audio',
        modelId: 'seed-audio-1.0',
        outputMediaKind: 'audio',
        acceptedInputMediaKinds: ['audio'],
        promptMaterialMentionDialect: 'ordered_audio_mentions',
      }),
      resolveAssetMediaKind: async () => undefined,
    })
    await expect(
      service.listCandidates({ workflowId: workflow.id, targetAudioNodeId: 'audio-target' }),
    ).resolves.toMatchObject({ candidates: [] })
    await expect(
      service.choose({
        commandId: 'removed-direct-reference',
        workflowId: workflow.id,
        expectedWorkflowRevision: workflow.revision,
        targetAudioNodeId: 'audio-target',
        source: { kind: 'direct_source' },
        serializedPromptWithPlaceholder: CANVAS_AUDIO_MATERIAL_MENTION_PLACEHOLDER,
      }),
    ).resolves.toEqual({ ok: false, code: 'material_mention_unbound' })
    expect(test.applyCanvasCommand).not.toHaveBeenCalled()
  })

  it('does not expose a raw locator as a reference name', async () => {
    const test = fixture()
    const workflow = {
      ...test.current(),
      nodes: test.current().nodes.map((node) =>
        node.type === 'audio_generation' && node.data.sourceAsset
          ? {
              ...node,
              data: { ...node.data, sourceAsset: { ...node.data.sourceAsset, name: 'C:\\\\private\\\\source.mp3' } },
            }
          : node,
      ),
    } satisfies WorkflowDocument
    const service = new CanvasAudioMaterialMentionService({
      getWorkflow: async () => workflow,
      applyCanvasCommand: test.applyCanvasCommand,
      getSelection: async () => undefined,
      resolveCatalogCapability: async () => ({
        providerId: 'provider-audio',
        modelId: 'seed-audio-1.0',
        outputMediaKind: 'audio',
        acceptedInputMediaKinds: ['audio'],
        promptMaterialMentionDialect: 'ordered_audio_mentions',
      }),
      resolveAssetMediaKind: async () => 'audio',
    })
    const result = await service.listCandidates({ workflowId: workflow.id, targetAudioNodeId: 'audio-target' })
    expect(result.candidates[0]?.name).toBe('source.mp3')
    expect(JSON.stringify(result)).not.toContain('private')
  })

  it('projects an audio-only direct binding and persists only a Main-authored identity marker', async () => {
    const test = fixture()
    await expect(
      test.service.listCandidates({ workflowId: 'audio-mention', targetAudioNodeId: 'audio-target' }),
    ).resolves.toMatchObject({
      workflowRevision: 4,
      candidates: [
        {
          bindingId: 'direct:audio-target:asset:asset-source',
          mediaKind: 'audio',
          targetHandle: 'referenceAudios',
          bindingMode: 'direct',
          available: true,
        },
      ],
    })

    const result = await test.service.choose({
      commandId: 'audio-mention-command',
      workflowId: 'audio-mention',
      expectedWorkflowRevision: 4,
      targetAudioNodeId: 'audio-target',
      source: { kind: 'direct_source' },
      serializedPromptWithPlaceholder: `Layer this ${CANVAS_AUDIO_MATERIAL_MENTION_PLACEHOLDER}`,
    })

    expect(result).toMatchObject({
      ok: true,
      bindingId: 'direct:audio-target:asset:asset-source',
      serializedPrompt: 'Layer this {{hoodmagic:material-ref:direct%3Aaudio-target%3Aasset%3Aasset-source}}',
    })
    expect(test.applyCanvasCommand).toHaveBeenCalledOnce()
    const persisted = test.current().nodes.find((node) => node.id === 'audio-target')
    const persistedPrompt = persisted?.type === 'audio_generation' ? persisted.data.prompt : undefined
    expect(persistedPrompt).toBe('Layer this {{hoodmagic:material-ref:direct%3Aaudio-target%3Aasset%3Aasset-source}}')
    expect(persistedPrompt).not.toContain('https://')
    expect(persistedPrompt).not.toContain('@音频')
    expect(persistedPrompt).toContain('asset-source')
  })

  it('refuses a model that does not opt in to ordered audio mentions', async () => {
    const test = fixture()
    const blocked = new CanvasAudioMaterialMentionService({
      getWorkflow: async () => test.current(),
      applyCanvasCommand: test.applyCanvasCommand,
      getSelection: async () => undefined,
      resolveCatalogCapability: async () => ({
        providerId: 'provider-audio',
        modelId: 'legacy',
        outputMediaKind: 'audio',
        acceptedInputMediaKinds: ['audio'],
      }),
      resolveAssetMediaKind: async () => 'audio',
    })

    await expect(
      blocked.listCandidates({ workflowId: 'audio-mention', targetAudioNodeId: 'audio-target' }),
    ).rejects.toMatchObject({ code: 'material_mention_model_unsupported' })
  })

  it('refuses to persist a direct marker when Main cannot verify the source asset as audio', async () => {
    const test = fixture()
    const blocked = new CanvasAudioMaterialMentionService({
      getWorkflow: async () => test.current(),
      applyCanvasCommand: test.applyCanvasCommand,
      getSelection: async () => undefined,
      resolveCatalogCapability: async () => ({
        providerId: 'provider-audio',
        modelId: 'seed-audio-1.0',
        outputMediaKind: 'audio',
        acceptedInputMediaKinds: ['audio'],
        promptMaterialMentionDialect: 'ordered_audio_mentions',
      }),
      resolveAssetMediaKind: async () => 'image',
    })

    await expect(
      blocked.listCandidates({ workflowId: 'audio-mention', targetAudioNodeId: 'audio-target' }),
    ).resolves.toMatchObject({ candidates: [] })
    await expect(
      blocked.choose({
        commandId: 'audio-mention-image-source',
        workflowId: 'audio-mention',
        expectedWorkflowRevision: 4,
        targetAudioNodeId: 'audio-target',
        source: { kind: 'direct_source' },
        serializedPromptWithPlaceholder: `Layer this ${CANVAS_AUDIO_MATERIAL_MENTION_PLACEHOLDER}`,
      }),
    ).resolves.toEqual({ ok: false, code: 'material_mention_unbound' })
    expect(test.applyCanvasCommand).not.toHaveBeenCalled()
  })

  it('refuses to persist a connected marker when the current audio Selection is unavailable', async () => {
    const workflow: WorkflowDocument = {
      ...createPrimaryWorkflow('audio-connected-mention', timestamp),
      revision: 6,
      nodes: [
        {
          id: 'audio-source',
          type: 'audio_generation',
          position: { x: 0, y: 0 },
          data: {
            label: 'Audio source',
            prompt: 'Source prompt',
            providerId: 'provider-audio',
            model: 'seed-audio-1.0',
          },
        },
        {
          id: 'audio-target',
          type: 'audio_generation',
          position: { x: 300, y: 0 },
          data: {
            label: 'Audio target',
            prompt: 'Layer this ',
            providerId: 'provider-audio',
            model: 'seed-audio-1.0',
          },
        },
      ],
      edges: [
        {
          id: 'edge-audio-source-target',
          sourceNodeId: 'audio-source',
          sourceHandle: 'audio',
          targetNodeId: 'audio-target',
          targetHandle: 'referenceAudios',
          order: 0,
          binding: { mode: 'follow_active', sourceNodeId: 'audio-source' },
        },
      ],
    }
    const applyCanvasCommand = vi.fn()
    const service = new CanvasAudioMaterialMentionService({
      getWorkflow: async () => workflow,
      applyCanvasCommand,
      getSelection: async () => undefined,
      resolveCatalogCapability: async () => ({
        providerId: 'provider-audio',
        modelId: 'seed-audio-1.0',
        outputMediaKind: 'audio',
        acceptedInputMediaKinds: ['audio'],
        promptMaterialMentionDialect: 'ordered_audio_mentions',
      }),
      resolveAssetMediaKind: async () => undefined,
    })

    await expect(
      service.listCandidates({ workflowId: workflow.id, targetAudioNodeId: 'audio-target' }),
    ).resolves.toMatchObject({
      candidates: [
        {
          bindingId: 'edge:edge-audio-source-target',
          mediaKind: 'audio',
          available: false,
          disabledReason: 'material_mention_selection_missing',
        },
      ],
    })
    await expect(
      service.choose({
        commandId: 'audio-mention-selection-missing',
        workflowId: workflow.id,
        expectedWorkflowRevision: workflow.revision,
        targetAudioNodeId: 'audio-target',
        source: { kind: 'connected_edge', edgeId: 'edge-audio-source-target' },
        serializedPromptWithPlaceholder: `Layer this ${CANVAS_AUDIO_MATERIAL_MENTION_PLACEHOLDER}`,
      }),
    ).resolves.toEqual({ ok: false, code: 'material_mention_selection_missing' })
    expect(applyCanvasCommand).not.toHaveBeenCalled()
  })
})
