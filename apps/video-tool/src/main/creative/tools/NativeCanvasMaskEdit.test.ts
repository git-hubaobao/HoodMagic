import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import sharp from 'sharp'
import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import { ManagedImageInputStore } from '../../features/generation/image/ManagedImageInputStore'
import type { ResolvedCanvasMedia } from '../../media/windows/CanvasMediaWindowService'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { NativeCanvasMaskEdit, type NativeCanvasMaskEditRequest } from './NativeCanvasMaskEdit'
import { createNativeCanvasNodes } from './NativeCanvasCreation'

async function fixture() {
  const directory = resolve(import.meta.dirname, '../../../../../..', 'tmp/native-mask-edit', randomUUID())
  const repository = new WorkflowRepository({ dataDirectory: directory, generationRuntimeV2: true })
  const originalGraph = await repository.getPrimaryWorkflow('owner', createCanvasPrimaryWorkflow)
  const seeded = await repository.applyCanvasCommand({ commandId: 'seed', workflowId: originalGraph.id, expectedGraphRevision: 0, operations: [{ type: 'add_nodes', nodes: createNativeCanvasNodes({ schemaVersion: 1, models: [], defaults: {}, retiredModels: [] }, [
    { key: 'source', kind: 'image_slot', position: { x: 10, y: 20 } },
    { key: 'mask', kind: 'image_slot', position: { x: 10, y: 220 } },
  ]) }] })
  const store = new ManagedImageInputStore(directory)
  const image = async (background: string): Promise<ResolvedCanvasMedia> => {
    const bytes = await sharp({ create: { width: 8, height: 12, channels: 4, background } }).png().toBuffer()
    const descriptor = await store.put(bytes)
    return { kind: 'image', revision: descriptor.contentHash, bytes, mimeType: 'image/png', width: 8, height: 12, title: '', availability: 'available', mediaUrl: '', workflowRevision: 1 }
  }
  const source = await image('#123456'), mask = await image('#ffffff')
  const sourceNodeId = seeded.nodeIdentityAssignments.find(item => item.draftNodeId === 'source')!.permanentNodeId
  const maskNodeId = seeded.nodeIdentityAssignments.find(item => item.draftNodeId === 'mask')!.permanentNodeId
  const persistInput = vi.fn(async (input: { bytes: Uint8Array; expectedMimeType: string }) => ({ kind: 'managed_input' as const, ...await store.put(input.bytes, { expectedMimeType: input.expectedMimeType }) }))
  const apply = vi.fn(async (input: Parameters<NativeCanvasMaskEdit['prepare']>[0] & any) => repository.applyCanvasCommand(input))
  const catalog = { schemaVersion: 1, defaults: { image: 'edit-model' }, retiredModels: [], models: [{ modelConfigId: 'edit-model', mediaKind: 'image', display: { groupLabel: 'Fixture', modelLabel: 'Editor' }, readiness: 'ready', surfaces: { canvas: 'ready', chat: 'ready' }, capabilities: { textToImage: true, referenceImage: true, maskedEdit: true, maxReferenceImages: 1, maxOutputCount: 1, defaultSize2k: '1024x1024', supportedSizes: ['1024x1024'], supportedQualities: ['auto'], supportedFormats: ['png'] } }] }
  const core = { getVideoToolDataDir: () => directory, getImageGenerationRuntime: () => ({ persistInput }), getMediaConfigurationV5Service: () => ({ listRendererGenerationRuntimeCatalog: async () => catalog }) } as unknown as MainCoreRuntime
  const workflows = { getWorkflowRepository: () => repository, getGenerationRuntimeHost: () => ({ queries: {} }) } as unknown as MainWorkflowRuntime
  const service = new NativeCanvasMaskEdit({ core, workflows, history: { apply }, resolveSource: async request => request.nodeId === sourceNodeId ? source : mask })
  const input: NativeCanvasMaskEditRequest = { workspaceItemId: 'canvas', workflowId: seeded.workflow.id, expectedGraphRevision: seeded.graphRevision, sourceNodeId, source: { kind: 'asset', assetId: 'source-asset' }, expectedSourceHash: source.revision, maskNodeId, maskSource: { kind: 'asset', assetId: 'mask-asset' }, expectedMaskHash: mask.revision, modelConfigId: 'edit-model', prompt: 'Replace only the selected pixels', commandId: 'mask-command', scope: { projectId: 'project', sessionId: 'session', operationId: 'mask-command' } }
  return { service, input, source, mask, persistInput, apply, repository, catalog }
}

describe('native Canvas explicit mask preparation', () => {
  it('retains exact original and real mask and creates an editable native node with permanent identity', async () => {
    const f = await fixture(), result = await f.service.prepare(f.input)
    const editor = result.workflow.nodes.find(node => node.id === result.nodeIdentityAssignments[0]!.permanentNodeId)!
    expect(editor).toMatchObject({ type: 'image_generation', data: { functionMode: 'image_editor', modelConfigId: 'edit-model', prompt: f.input.prompt, imageEditorSource: { sourceNodeId: editor.id }, invocationInputs: [{ kind: 'managed_input', inputId: f.source.revision, role: 'image', order: 0 }, { kind: 'managed_input', inputId: f.mask.revision, role: 'mask', order: 1 }] } })
    expect(f.persistInput).toHaveBeenCalledTimes(2)
    expect(result.workflow.nodes).toHaveLength(3)
    expect(result.graphRevision).toBe(f.input.expectedGraphRevision + 1)
  })
  it.each(['missing-mask', 'wrong-dimensions', 'changed-source', 'stale-graph', 'unsupported-model'] as const)('rejects %s before graph or input persistence', async reason => {
    const f = await fixture()
    if (reason === 'missing-mask') Object.assign(f.input, { maskSource: undefined })
    if (reason === 'wrong-dimensions') Object.assign(f.mask, { width: 9 })
    if (reason === 'changed-source') Object.assign(f.input, { expectedSourceHash: 'a'.repeat(64) })
    if (reason === 'stale-graph') Object.assign(f.input, { expectedGraphRevision: 0 })
    if (reason === 'unsupported-model') f.catalog.models[0]!.capabilities.maskedEdit = false
    const paths = { 'missing-mask': '$.maskSource', 'wrong-dimensions': '$.maskSource', 'changed-source': '$.expectedSourceHash', 'stale-graph': '$.expectedGraphRevision', 'unsupported-model': '$.modelConfigId' }
    await expect(f.service.prepare(f.input)).rejects.toMatchObject({ code: 'canvas_mask_edit_preflight_rejected', diagnostics: [{ path: paths[reason], effect: 'none' }] })
    expect(f.persistInput).not.toHaveBeenCalled(); expect(f.apply).not.toHaveBeenCalled()
  })
  it('does not classify persistence failures as known preflight refusals', async () => {
    const f = await fixture(), failure = new Error('receipt unavailable')
    f.persistInput.mockRejectedValue(failure)
    await expect(f.service.prepare(f.input)).rejects.toBe(failure)
    expect(f.apply).not.toHaveBeenCalled()
  })
  it('keeps an untyped graph acknowledgement failure unknown after input retention', async () => {
    const f = await fixture(), failure = new Error('graph acknowledgement unavailable')
    f.apply.mockRejectedValue(failure)
    await expect(f.service.prepare(f.input)).rejects.toBe(failure)
    expect(f.persistInput).toHaveBeenCalledTimes(2)
  })
})
