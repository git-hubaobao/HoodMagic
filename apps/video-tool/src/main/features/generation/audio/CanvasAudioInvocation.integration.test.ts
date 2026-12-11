import { createAcceptedGenerationRun } from '@hoodmagic/generation-core'
import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { expect, it } from 'vitest'
import {
  audioCapabilityDiagnostic,
  resolveCanvasAudioExecutionConfiguration,
} from '../canvas/CanvasAudioGenerationPreflight'
import { CanvasGenerationCommandFactory } from '../canvas/CanvasGenerationCommandFactory'
import { AudioGenerationInvocationCompiler } from './AudioGenerationInvocation'
import { audioAdapterModelFromRuntimeBinding } from './AudioProviderAdapter'
import { publishVoiceResources } from './VoiceResourceCatalog'

it.each(['speech-2.8-hd', 'speech-2.8-turbo', 'seed-audio-1.0'])(
  'compiles a real Canvas command for %s without network',
  async (upstreamModel) => {
    const seed = upstreamModel === 'seed-audio-1.0'
    const schemaId = seed ? 'volcengine_seed_audio_v1' : 'minimax_speech_v1'
    const binding = {
      modelConfigId: 'speech-model',
      providerProfileId: seed ? 'seed-audio-profile' : 'minimax-profile',
      providerConnectionId: `speech-account-${upstreamModel}`,
      adapterId: seed ? 'volcengine.seed-audio' : 'minimax.speech',
      contractVersion: 1,
      mediaKind: 'audio',
      upstreamModel,
      endpointSchemaId: seed ? 'endpoint.volcengine-seed-audio-url.v1' : 'endpoint.minimax-h3.v1',
      endpointConfig: { baseUrl: seed ? 'https://openspeech.bytedance.com' : 'https://api.minimax.cn' },
      credentials: { apiKey: 'synthetic-unused' },
      capabilitySchemaId: seed ? 'capability.volcengine.seed-audio.v1' : 'capability.minimax.speech.v1',
      capabilityValues: {
        operation: 'audio_generation',
        maxInputChars: seed ? 3000 : 9999,
        maxOutputDurationSeconds: seed ? 120 : 1800,
        maxImageReferences: seed ? 1 : 0,
        maxAudioReferences: seed ? 3 : 0,
        allowsMixedReferences: false,
      },
    } as const
    const capability = {
      providerId: binding.providerProfileId,
      modelId: upstreamModel,
      modelConfigId: binding.modelConfigId,
      outputMediaKind: 'audio',
      acceptedInputMediaKinds: [],
      executionConfiguration: {
        modelConfigId: binding.modelConfigId,
        providerConnectionId: binding.providerConnectionId,
        adapterId: binding.adapterId,
        contractVersion: 1,
        upstreamModel,
        capabilities: binding.capabilityValues,
      },
    } as const
    const node = {
      id: 'audio-node',
      type: 'audio_generation',
      position: { x: 0, y: 0 },
      data: {
        label: 'Audio',
        prompt: '大家好，我是一只可爱的黑色柴犬。',
        providerId: binding.providerProfileId,
        modelConfigId: binding.modelConfigId,
        model: upstreamModel,
        parameterState: { schemaId, values: {} },
      },
    } as const
    const snapshot = {
      workflowId: 'workflow-audio',
      workflowRevision: 1,
      targetNodeId: node.id,
      outputMediaKind: 'audio',
      model: { providerId: binding.providerProfileId, modelId: upstreamModel, modelConfigId: binding.modelConfigId },
      prompt: { sourceNodeId: node.id, contentIdentity: 'inline:1:audio-node', text: node.data.prompt },
      references: [],
      invocationInputs: [],
      configuration: {},
    } as const
    expect(audioCapabilityDiagnostic(node, capability, snapshot)).toBeUndefined()
    const canvas = resolveCanvasAudioExecutionConfiguration(capability)
    if (canvas.state !== 'active') throw new Error('Expected active Canvas model')
    const runtime = audioAdapterModelFromRuntimeBinding(binding)
    expect(canvas.model.capabilities).toEqual(runtime.capabilities)
    expect(runtime.capabilities.referencePolicy.maxByMedia).toEqual({ image: seed ? 1 : 0, audio: seed ? 3 : 0 })
    const command = new CanvasGenerationCommandFactory().create({
      identity: {
        commandId: 'repro-command',
        workflowId: snapshot.workflowId,
        nodeId: node.id,
        expectedWorkflowRevision: 1,
      },
      workflow: {
        ...createPrimaryWorkflow('audio-project', '2026-09-21T00:00:00.000Z'),
        id: snapshot.workflowId,
        revision: 1,
        nodes: [node],
        edges: [],
      },
      node,
      snapshot,
      capability,
    })
    const run = createAcceptedGenerationRun(command, 1, {
      clock: { now: () => '2026-09-21T00:00:00.000Z' },
      ids: { nextId: () => 'repro-run' },
    })
    const compiler = new AudioGenerationInvocationCompiler({ resolveRuntimeBinding: async () => binding })
    await expect(compiler.compile(run)).resolves.toMatchObject({ prompt: node.data.prompt, model: { upstreamModel } })
    if (seed) {
      const old = { ...run, inputSnapshot: { ...run.inputSnapshot, creation: { intent: 'sound' } } }
      const persisted = JSON.stringify(old)
      await expect(compiler.compile(old)).resolves.toMatchObject({ creation: { intent: 'speech' } })
      expect(JSON.stringify(old)).toBe(persisted)
    }
    expect(() =>
      audioAdapterModelFromRuntimeBinding({
        ...binding,
        capabilityValues: { ...binding.capabilityValues, unknown: true },
      }),
    ).toThrow('unknown field')
    const changedCapabilities = new AudioGenerationInvocationCompiler({
      resolveRuntimeBinding: async () => ({
        ...binding,
        capabilityValues: { ...binding.capabilityValues, maxInputChars: 100 },
      }),
    })
    await expect(changedCapabilities.compile(run)).rejects.toThrow('capabilities do not match')
    const changedConnection = new AudioGenerationInvocationCompiler({
      resolveRuntimeBinding: async () => ({
        ...binding,
        providerConnectionId: 'other-account',
      }),
    })
    await expect(changedConnection.compile(run)).rejects.toThrow('binding does not match')
    await expect(
      compiler.compile({
        ...run,
        configurationSnapshot: {
          ...run.configurationSnapshot,
          capabilities: { ...runtime.capabilities, unexpected: true },
        },
      }),
    ).rejects.toThrow('fingerprint')
    await expect(
      compiler.compile({
        ...run,
        inputSnapshot: {
          ...run.inputSnapshot,
          parameterState: { schemaId, values: { illegalParameter: 1 } },
        },
      }),
    ).rejects.toMatchObject({ code: 'audio_parameters_invalid' })
    if (!seed) {
      publishVoiceResources(binding.providerConnectionId, [])
      expect(audioCapabilityDiagnostic(node, capability, snapshot)).toMatchObject({
        code: 'audio_parameter_schema_mismatch',
      })
      expect(audioCapabilityDiagnostic({ ...node, data: { ...node.data, parameterState: {
        schemaId, values: { voiceId: '__voice_unavailable__' },
      } } }, capability, snapshot)).toMatchObject({ code: 'audio_parameter_schema_mismatch' })
      await expect(compiler.compile(run)).rejects.toMatchObject({ code: 'audio_parameters_invalid' })
    }
  },
)
