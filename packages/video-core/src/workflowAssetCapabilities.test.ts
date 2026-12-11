import { describe, expect, it } from 'vitest'
import { createPrimaryWorkflow } from './workflow'
import type { WorkflowNode } from './shared/types/workflow'
import { canReplaceWorkflowNodeMaterial } from './workflowAssetCapabilities'

describe('user material conversion capabilities', () => {
  const video = createPrimaryWorkflow('capabilities').nodes.find(node => node.type === 'video_generation')!
  it.each(['edit', 'extend'] as const)('rejects historical derived mode %s without functionMode', generationMode => {
    expect(canReplaceWorkflowNodeMaterial({...video, data: {...video.data, generationMode}})).toBe(false)
  })
  it('retains ordinary generation and restored material capabilities', () => {
    expect(canReplaceWorkflowNodeMaterial(video)).toBe(true)
    expect(canReplaceWorkflowNodeMaterial({ id: 'material', type: 'video_asset', position: {x: 0, y: 0}, data: {assetId: 'A', assetUrl: 'asset://A', name: 'A', namespace: 'hoodmagic', status: 'Active'}, materialOrigin: {node: {...video, data: {...video.data, generationMode: 'edit'}}, incomingEdges: []} })).toBe(true)
    expect(canReplaceWorkflowNodeMaterial(undefined)).toBe(false)
    expect(canReplaceWorkflowNodeMaterial({ ...video, type: 'prompt'} as unknown as WorkflowNode)).toBe(false)
  })
  it.each(['image_generation', 'video_generation', 'audio_generation'] as const)(
    'preserves %s output history independently of its currently selected version',
    type => {
      const node = { ...video, type, data: { ...video.data } } as WorkflowNode
      for (const history of [
        { runs: [{ status: 'succeeded', purpose: 'generation' }] },
        { runs: [{ status: 'failed', artifactIds: ['partial-output'] }] },
        { runs: [{ status: 'failed', output: { videoUrl: 'retained-original' } }] },
        { artifacts: [{ origin: 'provider_generation' }] },
        { artifacts: [{ origin: 'transferred_generation' }] },
      ]) expect(canReplaceWorkflowNodeMaterial(node, history)).toBe(false)
      expect(canReplaceWorkflowNodeMaterial(node, {
        runs: [{ status: 'succeeded', purpose: 'asset_adoption', artifactIds: ['uploaded'] }],
        artifacts: [{ origin: 'uploaded_asset' }],
      })).toBe(true)
    },
  )
  it('rejects graph-persisted output identities and imported selections, including missing originals', () => {
    expect(canReplaceWorkflowNodeMaterial({ ...video, data: { ...video.data, selectedRunId: 'legacy-run' } })).toBe(false)
    expect(canReplaceWorkflowNodeMaterial({ ...video, data: { ...video.data, selection: {
      policy: 'pinned', runId: 'run', artifactId: 'missing-original', availability: 'missing', hasNewerVersion: false,
    } } })).toBe(false)
    expect(canReplaceWorkflowNodeMaterial({ ...video, importedSelection: {
      mode: 'pinned', snapshotId: 'archive', outputId: 'missing-original',
    } })).toBe(false)
  })
})
