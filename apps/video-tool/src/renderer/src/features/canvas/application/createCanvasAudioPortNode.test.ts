import { createPrimaryWorkflow, sanitizeWorkflowDocument, type WorkflowNode } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import type { ProviderRuntimeCatalogPublicDto, RendererGenerationRuntimeModelDto } from '../../../../../shared/video'
import { portCreateOptionsFor } from '../../../workflow/canvasCommandModel'
import { commitHistory, createHistory, redoHistory, undoHistory } from '../../../workflow/history'
import { canvasVideoDefaults } from '../CanvasVideoDefaults'
import { createCanvasPortNode } from './createCanvasPortNode'
import { audioPortDestinationModel } from '../../../workflow/canvasAudioPortPolicy'

const audioModel = (
  id: string,
  accepted: ('image' | 'audio')[],
): Extract<RendererGenerationRuntimeModelDto, { mediaKind: 'audio' }> => ({
  modelConfigId: id,
  mediaKind: 'audio',
  display: { groupLabel: 'Fixture', modelLabel: id },
  readiness: 'ready',
  surfaces: { canvas: 'ready', chat: 'not_applicable' },
  capabilities: {
    audioIntent: 'speech',
    maxInputChars: 3000,
    referencePolicy: { acceptedMedia: accepted, maxByMedia: { image: 1, audio: 3 }, allowsMixedMedia: false },
    parameterSchema: {
      modelConfigId: id,
      schemaId: 'volcengine_seed_audio_v1',
      controls: [],
      legacyDisplayBindings: [],
    },
  },
})
const catalog: ProviderRuntimeCatalogPublicDto = {
  schemaVersion: 1,
  defaults: { audio: 'speech' },
  retiredModels: [],
  models: [audioModel('speech', []), audioModel('seed', ['image', 'audio']), audioModel('qwen', ['audio'])],
}
const node = (modelConfigId = 'seed'): WorkflowNode => ({
  id: 'audio-target',
  type: 'audio_generation',
  position: { x: 0, y: 0 },
  data: { label: 'Audio', prompt: 'Rain', modelConfigId, providerId: '', model: '' },
})
const workflowFor = (origin: WorkflowNode) => ({
  ...createPrimaryWorkflow('audio-ports', '2026-09-23T00:00:00.000Z'),
  nodes: [origin],
  edges: [],
})
const create = (origin: WorkflowNode, handleType: 'source' | 'target', kind: 'image' | 'audio') =>
  createCanvasPortNode({
    workflow: workflowFor(origin),
    providerRuntimeCatalog: catalog,
    kind,
    intent: { originNodeId: origin.id, handleType, flowPoint: { x: 400, y: 300 } },
    historicalRunNodeIds: new Set(),
    language: 'en',
    audioDefaults: undefined,
    videoDefaults: canvasVideoDefaults,
  })

describe('model-aware audio port creation', () => {
  it('projects each selected model policy and fails closed for missing or conflicting intent', () => {
    expect(portCreateOptionsFor(node(), 'target', { catalog })).toEqual(['text', 'audio', 'image'])
    expect(portCreateOptionsFor(node('qwen'), 'target', { catalog })).toEqual(['text', 'audio'])
    expect(portCreateOptionsFor(node('speech'), 'target', { catalog })).toEqual(['text'])
    expect(portCreateOptionsFor(node('missing'), 'target', { catalog })).toEqual(['text'])
    const switched = node()
    if (switched.type === 'audio_generation') switched.data.audioIntent = 'music'
    expect(portCreateOptionsFor(switched, 'target', { catalog })).toEqual(['text'])
  })

  it.each(['image', 'audio'] as const)(
    'creates an upstream %s with correct direction and stable undo/reopen',
    (kind) => {
      const origin = node()
      const result = create(origin, 'target', kind)!
      expect(result).toBeDefined()
      const edge = result.workflow.edges[0]!
      expect(edge).toMatchObject({
        sourceNodeId: result.createdNodeId,
        targetNodeId: origin.id,
        sourceHandle: kind,
        targetHandle: kind === 'image' ? 'referenceImages' : 'referenceAudios',
      })
      const history = commitHistory(createHistory(workflowFor(origin)), result.workflow)
      expect(undoHistory(history).present.edges).toHaveLength(0)
      const reopened = sanitizeWorkflowDocument(JSON.parse(JSON.stringify(redoHistory(undoHistory(history)).present)))!
      expect(reopened.edges).toEqual(result.workflow.edges)
      expect(reopened.nodes.map((item) => item.id)).toContain(result.createdNodeId)
    },
  )

  it.each(['image', 'audio'] as const)(
    'keeps the requested audio-output menu policy for a %s source',
    (kind) => {
      const origin: WorkflowNode =
        kind === 'audio'
          ? node('speech')
          : {
              id: 'image-source',
              type: 'image_generation',
              position: { x: 0, y: 0 },
              data: {
                label: 'Image',
                prompt: '',
                providerProfileId: '',
                modelConfigId: '',
                size: '1024x1024',
                aspectRatio: 'smart',
                resolutionTier: '2k',
                quality: 'auto',
                outputFormat: 'png',
                count: 1,
              },
            }
      if (kind === 'image') {
        expect(portCreateOptionsFor(origin, 'source', { catalog })).toEqual(['image', 'image_editor', 'video', 'text'])
        expect(create(origin, 'source', 'audio')).toBeUndefined()
        return
      }
      expect(portCreateOptionsFor(origin, 'source', { catalog })).toContain('audio')
      const result = create(origin, 'source', 'audio')!
      expect(result.workflow.nodes.at(-1)).toMatchObject({ type: 'audio_generation', data: { modelConfigId: 'seed' } })
      expect(result.workflow.edges[0]).toMatchObject({
        sourceNodeId: origin.id,
        targetNodeId: result.createdNodeId,
        sourceHandle: kind,
        targetHandle: 'referenceAudios',
      })
      const speechOnly = { ...catalog, models: [audioModel('speech', [])] }
      expect(portCreateOptionsFor(origin, 'source', { catalog: speechOnly })).not.toContain('audio')
    },
  )

  it('enforces mutual exclusion and reference counts before creating another draft', () => {
    const origin = node()
    const result = create(origin, 'target', 'image')!
    expect(portCreateOptionsFor(origin, 'target', { catalog, workflow: result.workflow })).toEqual(['text'])
    const audioResult = create(origin, 'target', 'audio')!
    const full = {
      ...audioResult.workflow,
      edges: [0, 1, 2].map((order) => ({ ...audioResult.workflow.edges[0]!, id: `edge-${order}`, order })),
    }
    expect(portCreateOptionsFor(origin, 'target', { catalog, workflow: full })).toEqual(['text'])
    expect(create(node('speech'), 'target', 'image')).toBeUndefined()
  })
})

it('chooses a reference-capable speech default and never falls back to Music Cover', () => {
  const cover = audioModel('cover', ['audio'])
  const music = { ...cover, capabilities: { ...cover.capabilities, audioIntent: 'music' as const } }
  expect(
    audioPortDestinationModel({ catalog: { ...catalog, defaults: { speech: 'qwen', audio: 'seed' } } }, 'audio')
      ?.modelConfigId,
  ).toBe('qwen')
  expect(
    audioPortDestinationModel(
      { catalog: { ...catalog, models: [music], defaults: { audio: 'cover', music: 'cover' } } },
      'audio',
    ),
  ).toBeUndefined()
})
