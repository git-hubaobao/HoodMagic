import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import { createPrimaryWorkflow, type WorkflowAudioGenerationNode, type WorkflowNodeRun } from '@hoodmagic/video-core'
import { ReactFlowProvider } from '@xyflow/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ProviderRuntimeCatalogPublicDto } from '../../../../shared/video'
import { AudioGenerationWorkflowNode, AudioWorkflowNodeActionsProvider } from './AudioWorkflowNodes'
import {
  applyAudioGenerationNodePatch,
  audioGenerationMutationsDisabled,
  audioModelOptionsFromCatalog,
  audioParameterValuesFor,
  audioViewNodeIds,
  createAudioActionSingleFlight,
  defaultAudioGenerationFromCatalog,
  generatedAudioReferencesFor,
  isAudioGenerationViewStale,
  type WorkflowAudioModelOption,
} from './audioGenerationController'
import { type WorkflowNodeActions, WorkflowNodeActionsProvider } from './WorkflowNodes'

describe('AudioGenerationWorkflowNode', () => {
  it('compares stale state against the selected audio Run snapshot only', () => {
    const node: WorkflowAudioGenerationNode = {
      id: 'audio-node',
      type: 'audio_generation',
      position: { x: 0, y: 0 },
      data: {
        label: 'Narration',
        prompt: 'Read this',
        providerId: 'speech-provider',
        model: 'tts-1',
        voice: 'nova',
        responseFormat: 'mp3',
        speed: 1.1,
      },
    }
    const selectedRun: GenerationRun = {
      id: 'audio-run-selected',
      commandId: 'audio-command-selected',
      commandFingerprint: 'audio-fingerprint-selected',
      workflowId: 'audio-workflow',
      nodeId: node.id,
      mediaKind: 'audio',
      status: 'succeeded',
      revision: 1,
      submissionSequence: 1,
      inputSnapshot: { text: 'Read this' },
      configurationSnapshot: {
        providerId: 'speech-provider',
        model: 'tts-1',
        protocol: 'openai-speech',
        voice: 'nova',
        format: 'mp3',
        capabilities: { maxInputChars: 4096 },
        speed: 1.1,
      },
      submittedBy: 'user',
      expectedNodeRevision: 0,
      artifactIds: ['audio-artifact-selected'],
      acceptedAt: '2026-07-29T00:00:00.000Z',
      updatedAt: '2026-07-29T00:00:01.000Z',
      completedAt: '2026-07-29T00:00:01.000Z',
    }
    const newerRun: GenerationRun = {
      ...selectedRun,
      id: 'audio-run-newer',
      commandId: 'audio-command-newer',
      commandFingerprint: 'audio-fingerprint-newer',
      submissionSequence: 2,
      inputSnapshot: { text: 'Different newer text' },
      artifactIds: ['audio-artifact-newer'],
    }
    const view = {
      runtimeV2Enabled: true,
      runs: [newerRun, selectedRun],
      artifacts: [],
      selection: {
        id: 'audio-selection',
        workflowId: selectedRun.workflowId,
        nodeId: node.id,
        policy: 'pinned' as const,
        availability: 'available' as const,
        revision: 1,
        hasNewerVersion: true,
        runId: selectedRun.id,
        artifactId: 'audio-artifact-selected',
        submissionSequence: selectedRun.submissionSequence,
        acceptedAt: selectedRun.acceptedAt,
        updatedAt: selectedRun.updatedAt,
      },
    }

    expect(isAudioGenerationViewStale(node, 'Read this', view)).toBe(false)
    expect(isAudioGenerationViewStale(node, 'Changed text', view)).toBe(true)
    expect(isAudioGenerationViewStale({ ...node, data: { ...node.data, model: 'tts-2' } }, 'Read this', view)).toBe(
      true,
    )
    expect(isAudioGenerationViewStale({ ...node, data: { ...node.data, voice: 'alloy' } }, 'Read this', view)).toBe(
      true,
    )
    expect(
      isAudioGenerationViewStale({ ...node, data: { ...node.data, responseFormat: 'wav' } }, 'Read this', view),
    ).toBe(true)
    expect(isAudioGenerationViewStale({ ...node, data: { ...node.data, speed: 1.2 } }, 'Read this', view)).toBe(true)
    const { selection: _selection, ...viewWithoutSelection } = view
    expect(isAudioGenerationViewStale(node, 'Read this', viewWithoutSelection)).toBe(false)
  })

  it('compares V3 music lyrics and current model identity without treating dormant drafts as a changed run', () => {
    const node: WorkflowAudioGenerationNode = {
      id: 'music-node', type: 'audio_generation', position: { x: 0, y: 0 },
      data: {
        label: 'Music', prompt: '', providerId: '', model: 'Fun-Music',
        modelConfigId: 'fun-1', audioIntent: 'music',
        parameterState: { schemaId: 'bailian_fun_music_v1', values: { format: 'mp3' } },
        audioContent: {
          lyrics: '[Verse]\nSing this', instrumental: false, musicInputMode: 'lyrics',
          modePrompts: { speech: 'old speech' },
        },
      },
    }
    const selectedRun = {
      id: 'run-music', inputSnapshot: {
        version: 3, prompt: '', creation: {
          intent: 'music', instrumental: false, musicInputMode: 'lyrics', lyrics: '[Verse]\nSing this',
        },
      },
      configurationSnapshot: {
        modelConfigId: 'fun-1',
        parameterState: { schemaId: 'bailian_fun_music_v1', values: { format: 'mp3' } },
      },
    } as unknown as GenerationRun
    const view = { runs: [selectedRun], artifacts: [],
      selection: { runId: selectedRun.id } } as never
    expect(isAudioGenerationViewStale(node, '', view)).toBe(false)
    expect(isAudioGenerationViewStale({
      ...node, data: { ...node.data,
        audioContent: { ...node.data.audioContent!, lyrics: '[Verse]\nChanged' } },
    }, '', view)).toBe(true)
    expect(isAudioGenerationViewStale({
      ...node, data: { ...node.data,
        audioContent: { ...node.data.audioContent!, modePrompts: { speech: 'new dormant draft' } } },
    }, '', view)).toBe(false)
  })

  it('coalesces repeated paid retry intent until the first request settles', async () => {
    let release: (() => void) | undefined
    const pending = new Promise<void>((resolve) => {
      release = resolve
    })
    const action = vi.fn(() => pending)
    const singleFlight = createAudioActionSingleFlight()

    const first = singleFlight.run('retry:audio-run-1', action)
    const duplicate = singleFlight.run('retry:audio-run-1', action)

    expect(duplicate).toBe(first)
    expect(singleFlight.isPending('retry:audio-run-1')).toBe(true)
    await Promise.resolve()
    expect(action).toHaveBeenCalledOnce()
    release?.()
    await first
    expect(singleFlight.isPending('retry:audio-run-1')).toBe(false)
  })

  it('fails closed for Inspector mutations when rollback or configuration availability is disabled', () => {
    expect(
      audioGenerationMutationsDisabled(
        false,
        { available: false, runtimeV2Enabled: true },
        { runtimeV2Enabled: true, runs: [], artifacts: [] },
      ),
    ).toBe(true)
    expect(
      audioGenerationMutationsDisabled(
        false,
        { available: true, runtimeV2Enabled: false },
        { runtimeV2Enabled: false, runs: [], artifacts: [] },
      ),
    ).toBe(true)
    expect(
      audioGenerationMutationsDisabled(
        false,
        { available: true, runtimeV2Enabled: true },
        { runtimeV2Enabled: true, runs: [], artifacts: [] },
      ),
    ).toBe(false)
  })

  it('removes a stale speed when switching to a model that does not support it', () => {
    const data: WorkflowAudioGenerationNode['data'] = {
      label: 'Narration',
      prompt: 'Read the scene',
      providerId: 'speech-provider',
      model: 'speed-model',
      voice: 'nova',
      responseFormat: 'wav',
      speed: 1.2,
    }

    expect(
      applyAudioGenerationNodePatch(data, {
        providerId: 'speech-provider',
        model: 'fixed-speed-model',
        voice: 'alloy',
        responseFormat: 'mp3',
        speed: null,
      }),
    ).toEqual({
      label: 'Narration',
      prompt: 'Read the scene',
      providerId: 'speech-provider',
      model: 'fixed-speed-model',
      voice: 'alloy',
      responseFormat: 'mp3',
    })
  })

  it('uses only a V5-ready audio default with its capability schema identity', () => {
    const catalog: ProviderRuntimeCatalogPublicDto = {
      schemaVersion: 1,
      models: [
        {
          modelConfigId: 'audio-model',
          mediaKind: 'audio',
          display: { groupLabel: 'Audio', modelLabel: 'Narrator' },
          capabilities: { maxInputChars: 4096, audioIntent: 'speech' },
          readiness: 'ready',
          surfaces: { chat: 'not_applicable', canvas: 'ready' },
        },
      ],
      retiredModels: [],
      defaults: { audio: 'audio-model' },
    }

    expect(defaultAudioGenerationFromCatalog(catalog)).toEqual({
      modelConfigId: 'audio-model',
      providerId: '',
      model: 'Narrator',
      parameterState: {
        schemaId: 'audio-model',
        values: {},
      },
    })
  })

  it('projects only V5-ready audio models through the capability projection', () => {
    const catalog = {
      version: 5 as const,
      providerProfiles: [{ id: 'audio-provider', providerDefinitionId: 'volcengine', name: 'Audio', enabled: true }],
      providerConnections: [
        {
          id: 'audio-connection',
          providerProfileId: 'audio-provider',
          slotId: 'audio-generation',
          enabled: true,
          endpoint: { status: 'configured' as const },
          credential: { fields: [], complete: true, usable: true },
          configurationStatus: { state: 'complete' as const },
        },
      ],
      mediaModelConfigs: [
        {
          id: 'generative-audio',
          providerConnectionId: 'audio-connection',
          mediaKind: 'audio' as const,
          label: 'Audio generation',
          upstreamModel: 'seed-audio-1.0',
          adapterId: 'volcengine.seed-audio',
          contractVersion: 1 as const,
          capabilitySchemaId: 'capability.volcengine.seed-audio.v1',
          capabilityValues: { maxInputChars: 3000 },
          enabled: true,
          buildStatus: { state: 'supported' as const },
          configurationStatus: { state: 'complete' as const },
          connectionTestSupport: { mode: 'unsupported' as const, reasonCode: 'not_required' },
          runtimeReadiness: { state: 'ready' as const },
          surfaceAvailability: {
            chat: { state: 'not_applicable' as const },
            canvas: { state: 'ready' as const },
          },
        },
      ],
      retiredModelBindings: [],
      providers: [
        {
          id: 'audio-provider',
          name: 'Audio provider',
          baseUrl: 'https://audio.example/v1',
          enabled: true,
          hasApiKey: true,
          modelConfigs: [
            {
              id: 'legacy-audio',
              providerId: 'audio-provider',
              mediaKind: 'audio',
              label: 'Legacy narration',
              upstreamModel: 'tts-1',
              protocol: 'openai-speech',
              enabled: true,
              capabilities: {
                operation: 'text_to_speech',
                voices: ['alloy'],
                formats: ['mp3'],
                supportsSpeed: true,
                speedRange: { min: 0.5, max: 2 },
                maxInputChars: 4096,
                supportsStreaming: true,
              },
            },
            {
              id: 'generative-audio',
              providerId: 'audio-provider',
              mediaKind: 'audio',
              label: 'Audio generation',
              upstreamModel: 'seed-audio-1.0',
              protocol: 'volcengine-audio-generation',
              enabled: true,
              capabilities: {
                operation: 'audio_generation',
                voices: [],
                formats: [],
                supportsSpeed: false,
                maxInputChars: 3000,
                supportsStreaming: false,
                maxOutputDurationSeconds: 120,
                parameterSchemaId: 'volcengine_seed_audio_v1',
                promptReferenceMode: 'ordered_audio_mentions',
                referencePolicy: {
                  acceptedMedia: ['image', 'audio'],
                  maxByMedia: { image: 1, audio: 3 },
                  maxBytesPerReference: 10 * 1024 * 1024,
                  maxAudioDurationSeconds: 30,
                  imageMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
                  audioFormats: ['mp3', 'wav', 'opus'],
                  allowsMixedMedia: false,
                },
              },
            },
          ],
        },
      ],
      defaults: { defaultAudioModelId: 'generative-audio' },
      audioParameterSchemas: [
        {
          modelConfigId: 'legacy-audio',
          schemaId: 'openai_speech_v1',
          legacyDisplayBindings: [
            { legacyField: 'voice', parameterKey: 'voice' },
            { legacyField: 'responseFormat', parameterKey: 'format' },
            { legacyField: 'speed', parameterKey: 'speed' },
          ],
          controls: [
            {
              key: 'voice',
              kind: 'select',
              label: 'audio.parameter.voice',
              defaultValue: 'alloy',
              options: [{ value: 'alloy', label: 'alloy' }],
            },
            {
              key: 'format',
              kind: 'select',
              label: 'audio.parameter.format',
              defaultValue: 'mp3',
              options: [{ value: 'mp3', label: 'mp3' }],
            },
            {
              key: 'speed',
              kind: 'slider',
              label: 'audio.parameter.speed',
              defaultValue: 1,
              min: 0.5,
              max: 2,
              step: 0.01,
            },
          ],
        },
        {
          modelConfigId: 'generative-audio',
          schemaId: 'volcengine_seed_audio_v1',
          legacyDisplayBindings: [],
          controls: [
            {
              key: 'format',
              kind: 'select',
              label: 'audio.parameter.format',
              defaultValue: 'mp3',
              options: [
                { value: 'mp3', label: 'mp3' },
                { value: 'wav', label: 'wav' },
                { value: 'opus', label: 'opus' },
              ],
            },
            {
              key: 'sampleRate',
              kind: 'select',
              label: 'audio.parameter.sampleRate',
              defaultValue: 44100,
              options: [{ value: 44100, label: '44100' }],
            },
            {
              key: 'speechRate',
              kind: 'slider',
              label: 'audio.parameter.speechRate',
              defaultValue: 0,
              min: -50,
              max: 100,
              step: 1,
            },
            {
              key: 'loudnessRate',
              kind: 'slider',
              label: 'audio.parameter.loudnessRate',
              defaultValue: 0,
              min: -50,
              max: 100,
              step: 1,
            },
            {
              key: 'pitchRate',
              kind: 'slider',
              label: 'audio.parameter.pitchRate',
              defaultValue: 0,
              min: -12,
              max: 12,
              step: 1,
            },
            {
              key: 'enableSubtitle',
              kind: 'toggle',
              label: 'audio.parameter.enableSubtitle',
              defaultValue: false,
            },
          ],
        },
      ],
    } as unknown as ProviderRuntimeCatalogPublicDto

    expect(catalog).toHaveProperty('audioParameterSchemas')
    const safeCatalog: ProviderRuntimeCatalogPublicDto = {
      schemaVersion: 1,
      models: [
        {
          modelConfigId: 'generative-audio',
          mediaKind: 'audio',
          display: { groupLabel: 'Audio', modelLabel: 'Audio generation' },
          capabilities: {
            maxInputChars: 3000,
            audioIntent: 'speech',
            promptReferenceMode: 'ordered_audio_mentions',
          },
          readiness: 'ready',
          surfaces: { chat: 'not_applicable', canvas: 'ready' },
        },
      ],
      retiredModels: [],
      defaults: { audio: 'generative-audio' },
    }
    const options = audioModelOptionsFromCatalog(safeCatalog)
    expect(options.map((option) => option.id)).toEqual(['generative-audio'])
    expect(options[0]).toMatchObject({
      parameterSchemaId: 'generative-audio',
      maxInputChars: 3000,
      promptReferenceMode: 'ordered_audio_mentions',
    })
    expect(options[0]?.parameterControls).toEqual([])
    expect(options[0]?.legacyDisplayBindings).toEqual([])
    expect(defaultAudioGenerationFromCatalog(safeCatalog)).toEqual({
      modelConfigId: 'generative-audio',
      providerId: '',
      model: 'Audio generation',
      parameterState: {
        schemaId: 'generative-audio',
        values: {},
      },
    })
  })

  it('normalizes legacy display values through Main-projected bindings without reconstructing a schema', () => {
    const node: WorkflowAudioGenerationNode = {
      id: 'legacy-audio',
      type: 'audio_generation',
      position: { x: 0, y: 0 },
      data: {
        label: 'Legacy narration',
        prompt: 'Read this',
        providerId: 'speech-provider',
        model: 'tts-1',
        responseFormat: 'wav',
      },
    }
    const option = {
      id: 'legacy-model',
      label: 'Legacy narration',
      providerId: 'speech-provider',
      model: 'tts-1',
      parameterSchemaId: 'openai_speech_v1',
      parameterControls: [
        {
          key: 'legacyFormat',
          kind: 'select' as const,
          label: 'audio.parameter.format',
          defaultValue: 'mp3',
          options: [
            { value: 'mp3', label: 'mp3' },
            { value: 'wav', label: 'wav' },
          ],
        },
      ],
      legacyDisplayBindings: [{ legacyField: 'responseFormat' as const, parameterKey: 'legacyFormat' }],
      maxInputChars: 4_096,
      legacyOpenAiSpeech: true,
    } satisfies WorkflowAudioModelOption

    expect(audioParameterValuesFor(node, option)).toEqual({ legacyFormat: 'wav' })
  })

  it('restores a pinned result and its downstream identity after the source node is deleted', () => {
    const workflow = createPrimaryWorkflow('audio-result-recovery', '2026-07-28T00:00:00.000Z')
    const target = workflow.nodes.find((node) => node.type === 'video_generation')
    if (!target) throw new Error('Video target fixture is missing.')
    const sourceNodeId = 'deleted-audio-generator'
    const resultNode = {
      id: 'audio-result-1',
      type: 'audio_result' as const,
      position: { x: 0, y: 0 },
      data: {
        name: 'Pinned narration',
        binding: {
          mode: 'pinned' as const,
          sourceNodeId,
          runId: 'audio-run-1',
          artifactId: 'audio-artifact-1',
        },
      },
    }
    const recovered = {
      ...workflow,
      nodes: [...workflow.nodes, resultNode],
      edges: [
        ...workflow.edges,
        {
          id: 'edge-audio-result',
          sourceNodeId: resultNode.id,
          sourceHandle: 'audio' as const,
          targetNodeId: target.id,
          targetHandle: 'referenceAudios' as const,
          order: 0,
        },
      ],
    }
    const run: GenerationRun = {
      id: resultNode.data.binding.runId,
      commandId: 'audio-command-1',
      commandFingerprint: 'audio-fingerprint-1',
      workflowId: recovered.id,
      nodeId: sourceNodeId,
      mediaKind: 'audio',
      status: 'succeeded',
      revision: 1,
      submissionSequence: 1,
      inputSnapshot: { text: 'Narrate.' },
      configurationSnapshot: { model: 'tts-1' },
      submittedBy: 'user',
      expectedNodeRevision: 1,
      artifactIds: [resultNode.data.binding.artifactId],
      acceptedAt: '2026-07-28T00:00:00.000Z',
      updatedAt: '2026-07-28T00:00:01.000Z',
      completedAt: '2026-07-28T00:00:01.000Z',
    }
    const artifact: GenerationArtifact = {
      id: resultNode.data.binding.artifactId,
      runId: run.id,
      workflowId: recovered.id,
      nodeId: sourceNodeId,
      mediaKind: 'audio',
      role: 'primary',
      outputIndex: 0,
      isPrimary: true,
      availability: 'available',
      locator: { kind: 'controlled_local', url: 'hoodmagic-media://artifact/audio-artifact-1' },
      contentIdentity: 'sha256:audio-artifact-1',
      metadata: { mimeType: 'audio/mpeg' },
      createdAt: '2026-07-28T00:00:01.000Z',
    }
    const views = new Map([
      [
        sourceNodeId,
        {
          runtimeV2Enabled: true,
          runs: [run],
          artifacts: [artifact],
          activeArtifact: artifact,
        },
      ],
    ])

    expect(audioViewNodeIds(recovered.nodes)).toContain(sourceNodeId)
    expect(generatedAudioReferencesFor(recovered, target.id, views).get('edge-audio-result')).toEqual({
      sourceNodeId: resultNode.id,
      workflowId: recovered.id,
      runId: run.id,
      artifactId: artifact.id,
      contentIdentity: artifact.contentIdentity,
      resolvedUrl: artifact.locator.kind === 'controlled_local' ? artifact.locator.url : '',
    })
  })

  it('renders a compact static audio preview without reviving configuration controls on the card', () => {
    const workflow = createPrimaryWorkflow('audio-capabilities', '2026-07-28T00:00:00.000Z')
    const nodeId = 'audio-generation'
    const data: WorkflowAudioGenerationNode['data'] = {
      label: 'Narration',
      prompt: 'Read the scene',
      providerId: 'speech-provider',
      model: 'tts-1',
      voice: 'nova',
      responseFormat: 'wav',
      speed: 1.2,
      outputUrl: 'https://private-media.example.test/legacy-audio.mp3?signature=secret',
    }
    const actions = {
      language: 'en' as const,
      workflow,
      runsByNodeId: new Map<string, readonly WorkflowNodeRun[]>(),
      runningNodeIds: new Set<string>(),
      modifiedNodeIds: new Set<string>(),
      mutationsDisabled: false,
      getMentionCandidates: () => [],
      hasMentionConsumers: () => false,
      onPromptChange: () => undefined,
      onPromptMentionSelect: () => false,
      onRunNode: () => undefined,
      getRunDisabledReason: () => undefined,
    } satisfies WorkflowNodeActions
    const modelOptions = [
      {
        id: 'speech-model',
        label: 'Narrator',
        providerId: 'speech-provider',
        model: 'tts-1',
        parameterSchemaId: 'openai_speech_v1',
        parameterControls: [
          {
            key: 'voice',
            kind: 'select',
            label: 'audio.parameter.voice',
            defaultValue: 'nova',
            options: [{ value: 'nova', label: 'nova' }],
          },
          {
            key: 'format',
            kind: 'select',
            label: 'audio.parameter.format',
            defaultValue: 'wav',
            options: [{ value: 'wav', label: 'wav' }],
          },
        ],
        legacyDisplayBindings: [
          { legacyField: 'voice', parameterKey: 'voice' },
          { legacyField: 'responseFormat', parameterKey: 'format' },
        ],
        maxInputChars: 2000,
        legacyOpenAiSpeech: true,
      },
    ] satisfies readonly WorkflowAudioModelOption[]

    const markup = renderToStaticMarkup(
      <ReactFlowProvider>
        <AudioWorkflowNodeActionsProvider
          value={{
            views: new Map(),
            enabled: true,
            modelOptions,
            onUpdate: () => undefined,
            onCancel: () => undefined,
            onRetry: () => undefined,
          }}
        >
          <WorkflowNodeActionsProvider value={actions}>
            <AudioGenerationWorkflowNode
              data={data}
              deletable
              draggable
              dragging={false}
              id={nodeId}
              isConnectable
              positionAbsoluteX={0}
              positionAbsoluteY={0}
              selected
              selectable
              type="audio_generation"
              zIndex={0}
            />
          </WorkflowNodeActionsProvider>
        </AudioWorkflowNodeActionsProvider>
      </ReactFlowProvider>,
    )

    expect(markup).toContain('data-audio-generation="enabled"')
    expect(markup).toContain('Narration')
    expect(markup).toContain('workflow-unified-preview-audio')
    expect(markup).toContain('data-preview-state="empty"')
    expect(markup).toContain('role="img"')
    expect(markup).toContain('<svg')
    expect(markup).not.toContain('Media unavailable')
    expect(markup).not.toContain('workflow-node-configuration')
    expect(markup).not.toContain('Narrator')
    expect(markup).not.toContain('nova')
    expect(markup).not.toContain('shimmer')
    expect(markup).not.toContain('wav')
    expect(markup).not.toContain('opus')
    expect(markup).not.toContain('type="number"')
    expect(markup).not.toContain('<textarea')
    expect(markup).not.toContain('<select')
    expect(markup).not.toContain('aria-label="Run"')
    expect(markup).not.toContain('private-media.example.test')
    expect(markup).not.toContain('signature=secret')
  })

  it('keeps a controlled artifact playable while the V2 rollback flag hides generation controls', () => {
    const workflow = createPrimaryWorkflow('audio-rollback', '2026-07-28T00:00:00.000Z')
    const nodeId = 'audio-rollback-node'
    const artifact: GenerationArtifact = {
      id: 'audio-artifact',
      runId: 'audio-run',
      workflowId: workflow.id,
      nodeId,
      mediaKind: 'audio',
      role: 'primary',
      outputIndex: 0,
      isPrimary: true,
      availability: 'available',
      locator: { kind: 'controlled_local', url: 'hoodmagic-media://generated-audio/audio-artifact' },
      contentIdentity: 'sha256:audio',
      metadata: { mimeType: 'audio/mpeg' },
      createdAt: '2026-07-28T00:00:01.000Z',
    }
    const actions = {
      language: 'en' as const,
      workflow,
      runsByNodeId: new Map<string, readonly WorkflowNodeRun[]>(),
      runningNodeIds: new Set<string>(),
      modifiedNodeIds: new Set<string>(),
      mutationsDisabled: false,
      getMentionCandidates: () => [],
      hasMentionConsumers: () => false,
      onPromptChange: () => undefined,
      onPromptMentionSelect: () => false,
      onRunNode: () => undefined,
      getRunDisabledReason: () => 'Audio generation is disabled.',
    } satisfies WorkflowNodeActions
    const markup = renderToStaticMarkup(
      <ReactFlowProvider>
        <AudioWorkflowNodeActionsProvider
          value={{
            views: new Map([
              [nodeId, { runtimeV2Enabled: false, runs: [], artifacts: [artifact], activeArtifact: artifact }],
            ]),
            enabled: true,
            modelOptions: [],
            onUpdate: () => undefined,
            onCancel: () => undefined,
            onRetry: () => undefined,
          }}
        >
          <WorkflowNodeActionsProvider value={actions}>
            <AudioGenerationWorkflowNode
              data={{
                label: 'Rollback audio',
                prompt: 'Do not run',
                providerId: 'speech-provider',
                model: 'tts-1',
                voice: 'nova',
                responseFormat: 'mp3',
              }}
              deletable
              draggable
              dragging={false}
              id={nodeId}
              isConnectable
              positionAbsoluteX={0}
              positionAbsoluteY={0}
              selected
              selectable
              type="audio_generation"
              zIndex={0}
            />
          </WorkflowNodeActionsProvider>
        </AudioWorkflowNodeActionsProvider>
      </ReactFlowProvider>,
    )

    expect(markup).toContain('compact-audio-player')
    expect(markup).toContain('aria-label="Play"')
    expect(markup).toContain('preload="metadata"')
    expect(markup).toContain('data-audio-generation="disabled"')
    expect(markup).not.toContain('workflow-node-composer-audio')
    expect(markup).not.toContain('aria-label="Run"')
  })
})
