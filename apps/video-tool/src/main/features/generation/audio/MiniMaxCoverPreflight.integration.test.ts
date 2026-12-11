import { createPrimaryWorkflow, type WorkflowAudioGenerationNode, type WorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import { CanvasGenerationBindingResolver } from '../canvas/CanvasGenerationBindingResolver'
import { CanvasGenerationPreflightService } from '../canvas/CanvasGenerationPreflightService'
import { audioAdapterModelFromRuntimeBinding } from './AudioProviderAdapter'
import { execution, fakeClient } from './AudioProtocolTestFixtures'
import { MiniMaxCoverCommand } from './MiniMaxCoverCommand'
import { MiniMaxCoverSession } from './MiniMaxCoverSession'

const setup = () => {
  const binding = execution('minimax.music', 'music-cover', 'minimax_music_v1', {}).binding
  const model = audioAdapterModelFromRuntimeBinding(binding)
  const node: WorkflowAudioGenerationNode = {
    id: 'audio-1', type: 'audio_generation', position: { x: 0, y: 0 },
    data: {
      label: 'Cover', prompt: '', providerId: 'minimax', model: 'music-cover', modelConfigId: model.id,
      audioIntent: 'music', parameterState: { schemaId: 'minimax_music_v1', values: { format: 'mp3' } },
      audioContent: { lyrics: '', instrumental: false, musicInputMode: 'lyrics' },
      sourceAsset: { assetId: 'ref1', assetUrl: 'hoodmagic-media://asset/ref1', name: 'Audio', status: 'Active', namespace: 'hoodmagic' },
    },
  }
  const workflow: WorkflowDocument = { ...createPrimaryWorkflow('project', '2026-09-24T00:00:00.000Z'), revision: 8, nodes: [node], edges: [] }
  const fixture = fakeClient({ base_resp: { status_code: 0 }, cover_feature_id: 'a'.repeat(32), formatted_lyrics: '[Verse] A gentle morning song' })
  const preflight = new CanvasGenerationPreflightService({
    getWorkflow: async () => workflow,
    bindings: new CanvasGenerationBindingResolver({ queries: { getRun: vi.fn(), getArtifacts: vi.fn(), getSelection: vi.fn() } }),
    resolveStaticAssetContentIdentity: async () => `sha256:${'a'.repeat(64)}`,
    resolveCatalogCapability: async () => ({
      providerId: 'minimax', modelId: node.data.model, modelConfigId: model.id, outputMediaKind: 'audio', acceptedInputMediaKinds: ['audio'],
      executionConfiguration: { modelConfigId: model.id, providerConnectionId: model.providerConnectionId,
        adapterId: model.adapterId, upstreamModel: node.data.model, contractVersion: 1,
        capabilities: binding.capabilityValues },
    }),
  })
  const command = new MiniMaxCoverCommand({
    preflight: (identity, purpose) => preflight.preflight(identity, purpose),
    resolveRuntimeBinding: async () => binding,
    resolveReferences: async () => [{ id: 'ref1', mediaKind: 'audio', format: 'mp3', mimeType: 'audio/mpeg', durationMs: 12_000, sizeBytes: 5000, transport: { kind: 'base64', data: 'AA==' } }],
    httpClient: fixture.httpClient, sessions: new MiniMaxCoverSession(),
  })
  const identity = { workflowId: workflow.id, nodeId: node.id, expectedWorkflowRevision: workflow.revision }
  return { node, workflow, command, preflight, fixture, identity }
}

describe('cover authoring through the real Main preflight', () => {
  it('preprocesses audio without prompt or lyrics, then requires valid generation content for confirmation', async () => {
    const { node, command, preflight, fixture, identity } = setup()
    expect((await preflight.preflight(identity)).ok).toBe(false)
    const preparation = await preflight.preflight(identity, 'minimax_cover_preprocess')
    expect(preparation.ok, JSON.stringify(preparation.diagnostics)).toBe(true)
    expect(await command.execute({ ...identity, action: 'preprocess' })).toMatchObject({ ok: true, action: 'preprocess', lyrics: '[Verse] A gentle morning song' })
    expect(fixture.requests).toHaveLength(1)
    const body = JSON.parse(fixture.requests[0]!.body as string)
    expect(body).toEqual({ model: 'music-cover', audio_base64: 'AA==' })
    expect(await command.execute({ ...identity, action: 'confirm' })).toEqual({ ok: false, code: 'unavailable' })
    node.data.prompt = 'A gentle acoustic arrangement'
    node.data.audioContent!.lyrics = '[Verse] A gentle morning song'
    expect((await preflight.preflight(identity)).ok).toBe(true)
    expect(await command.execute({ ...identity, action: 'confirm' })).toMatchObject({ ok: true, action: 'confirm' })
    expect(fixture.requests).toHaveLength(1)
  })

  it('blocks missing/inactive reference, wrong model, instrumental mode and stale revision before HTTP', async () => {
    const { node, command, fixture, identity } = setup()
    expect(await command.execute({ ...identity, expectedWorkflowRevision: 7, action: 'preprocess' })).toMatchObject({ ok: false })
    node.data.audioContent!.instrumental = true
    expect(await command.execute({ ...identity, action: 'preprocess' })).toMatchObject({ ok: false })
    node.data.audioContent!.instrumental = false
    node.data.model = 'music-3.0'
    expect(await command.execute({ ...identity, action: 'preprocess' })).toMatchObject({ ok: false })
    node.data.model = 'music-cover'
    node.data.sourceAsset!.assetId = ''
    expect(await command.execute({ ...identity, action: 'preprocess' })).toMatchObject({ ok: false })
    delete node.data.sourceAsset
    expect(await command.execute({ ...identity, action: 'preprocess' })).toMatchObject({ ok: false })
    expect(fixture.requests).toHaveLength(0)
  })
})
