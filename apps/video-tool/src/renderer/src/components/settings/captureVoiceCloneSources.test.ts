import { expect, it, vi } from 'vitest'
import { createPrimaryWorkflow, type WorkflowAudioGenerationNode, type WorkflowDocument } from '@hoodmagic/video-core'
import type { VideoToolApi } from '../../../../shared/video'
import { captureCanvasVoiceSources } from './captureVoiceCloneSources'

it('captures graph and retained audio proof without paths, uploads, or future selection following', async () => {
  const node: WorkflowAudioGenerationNode = { id: 'target', type: 'audio_generation', position: { x: 0, y: 0 }, data: { label: 'Audio', prompt: '', providerId: '', model: '', audioReferenceAssets: [{ assetId: 'managed', assetUrl: 'asset://managed', name: 'Old clip', namespace: 'hoodmagic', status: 'Active', mediaType: 'Audio' }] } }
  const workflow = { ...createPrimaryWorkflow('voice-source'), nodes: [node, { id: 'generated', type: 'audio_generation', position: { x: 0, y: 0 }, data: { label: 'Generated voice', providerId: '', model: '', prompt: '' } }, { id: 'pinned', type: 'audio_result', position: { x: 0, y: 0 }, data: { name: 'Pinned original', binding: { mode: 'pinned', sourceNodeId: 'origin', runId: 'old-run', artifactId: 'old-artifact' } } }], edges: ['generated', 'pinned'].map(id => ({ id, sourceNodeId: id, sourceHandle: 'audio', targetNodeId: node.id, targetHandle: 'referenceAudios', order: 0 })) } as WorkflowDocument
  const getAsset = vi.fn(async () => ({ id: 'managed', name: 'Captured clip', assetType: 'Audio', contentHash: 'a'.repeat(64), localFilePath: 'C:/not-exposed.wav' }))
  const getAudioGenerationNodeView = vi.fn(async () => ({ activeArtifact: { id: 'current-artifact', nodeId: 'generated', runId: 'current-run', workflowId: workflow.id, mediaKind: 'audio', availability: 'available' } }))
  const api = { getAsset, getAudioGenerationNodeView } as unknown as VideoToolApi
  const result = await captureCanvasVoiceSources(api, workflow, node)
  expect(result.map(item => item.source)).toEqual([
    { kind: 'generation_artifact', workflowId: workflow.id, nodeId: 'generated', runId: 'current-run', artifactId: 'current-artifact' },
    { kind: 'generation_artifact', workflowId: workflow.id, nodeId: 'origin', runId: 'old-run', artifactId: 'old-artifact' },
    { kind: 'asset', assetId: 'managed', contentHash: 'a'.repeat(64) },
  ])
  expect(JSON.stringify(result)).not.toContain('not-exposed')
  expect(getAsset).toHaveBeenCalledTimes(1)
  expect(getAudioGenerationNodeView).toHaveBeenCalledTimes(1)
})

it('does not offer unverified asset bytes as a clone source', async () => {
  const node = { id: 'target', type: 'audio_generation', position: { x: 0, y: 0 }, data: { label: 'Audio', prompt: '', providerId: '', model: '', audioReferenceAssets: [{ assetId: 'remote', assetUrl: 'https://example.invalid/source.wav', name: 'Remote', namespace: 'public', status: 'Active', mediaType: 'Audio' }] } } as WorkflowAudioGenerationNode
  const workflow = { ...createPrimaryWorkflow('voice-source'), nodes: [node] }
  const api = { getAsset: async () => ({ id: 'remote', name: 'Remote', assetType: 'Audio' }) } as unknown as VideoToolApi
  expect(await captureCanvasVoiceSources(api, workflow, node)).toEqual([])
})
