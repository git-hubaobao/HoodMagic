import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import { createAcceptedGenerationRun, type JsonObject } from '@hoodmagic/generation-core'
import { createPrimaryWorkflow, getReviewedVideoModelCapabilities } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import { createAssetPromotionMain, type AssetPromotionMainOptions } from '../../assets/assetPromotionMain'
import { resolveManagedGenerationArtifactMediaFacts } from '../../assets/ManagedGenerationArtifactMediaFacts'
import { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { createAuthoritativeVideoReferenceResolver } from '../../features/generation/video/authoritativeVideoReferenceResolver'
import { VideoGenerationRequestPreparer } from '../../features/generation/video/VideoGenerationRequestPreparer'
import { ManagedContentStore } from '../../workbench/library/ManagedContentStore'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { bundledVideoTranscoder } from '../../videos/videoPreviewProxy'

describe('retained transferred video through the production native host/promotion/preparation chain', () => {
  it('promotes only the exact verified workbench original into a real edit request and refuses forged owners or changed bytes', async () => {
    const directory = resolve(import.meta.dirname, '../../../../../..', 'tmp/canvas-transferred-video-dispatch', randomUUID())
    await mkdir(directory, { recursive: true })
    const original = resolve(directory, 'fixture.mp4')
    await promisify(execFile)(bundledVideoTranscoder(), ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=blue:s=1280x720:r=24:d=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', original], { windowsHide: true })
    const repository = new WorkflowRepository({ dataDirectory: directory, generationRuntimeV2: true })
    const workflow = await repository.getPrimaryWorkflow('canvas', (id, time) => ({ ...createPrimaryWorkflow(id, time), nodes: [], edges: [] }))
    const graph = await repository.applyCanvasCommand({ commandId: 'seed', workflowId: workflow.id, expectedGraphRevision: workflow.revision,
      operations: [{ type: 'add_nodes', nodes: [{ id: 'source', type: 'video_generation', position: { x: 0, y: 0 }, data: { label: 'Transferred video', modelConfigId: 'video-model', prompt: 'original', resolution: '720p', ratio: '16:9', duration: 4, generateAudio: false, watermark: false, enableWebSearch: false, returnLastFrame: false } }] }] })
    const nodeId = graph.nodeIdentityAssignments[0]!.permanentNodeId
    const database = new SqliteGenerationRepository(resolve(directory, 'generation.sqlite'))
    const managed = new ManagedContentStore(directory, database)
    const host = new GenerationRuntimeHost({ dataDirectory: directory, store: database, getWorkflow: id => repository.getWorkflow(id) })
    try {
      const { content } = await managed.importFile(original)
      const transferred = await host.registerTransferredResult({ commandId: 'transfer', workflowId: workflow.id, nodeId, mediaKind: 'video',
        inputSnapshot: { prompt: 'original' }, configurationSnapshot: { modelConfigId: 'original-model' },
        sourceCreatedAt: '2026-10-06T00:00:00.000Z', sourceIdentity: { kind: 'chat_video_task', taskId: 'original-task' },
        artifact: { role: 'video_output', locator: { kind: 'controlled_local', url: `hoodmagic-media://workbench/${content.id}` }, contentIdentity: `sha256:${content.sha256}`,
          metadata: { contentId: content.id, sha256: content.sha256, mimeType: 'video/mp4', sizeBytes: content.sizeBytes, durationMs: 4000 } } })
      let published = false
      const upload = vi.fn(async (input: Parameters<AssetPromotionMainOptions['objectStorageService']['uploadFile']>[0]) => {
        if (!input.objectKey) throw new Error('A verified promotion must provide an object key.')
        expect(await readFile(input.filePath)).toEqual(await readFile(original))
        published = true
        return { vendor: 'aliyun-oss' as const, bucket: 'fixture', key: input.objectKey, url: `https://fixture.example.test/${input.objectKey}`, publicUrl: `https://fixture.example.test/${input.objectKey}`, size: input.size, mimeType: input.mimeType }
      })
      const promotion = createAssetPromotionMain({
        host, objectStorageService: { headObject: vi.fn(async () => published ? { exists: true, size: content.sizeBytes, contentHash: content.sha256 } : { exists: false }), uploadFile: upload, deleteObject: vi.fn() },
        resolveObjectStorageConfig: async () => ({ enabled: true, vendor: 'aliyun-oss', authMode: 'sts', region: 'cn-test', endpoint: 'https://storage.example.test', bucket: 'fixture', publicDomain: 'https://fixture.example.test', credentialRefreshBeforeExpireSeconds: 60, generatePublicUrl: true, autoCreateSeedanceAsset: false, autoPollAssetActive: false }),
        resolveImageArtifact: vi.fn(), resolveNativeImageContent: vi.fn(), resolveMediaArtifact: vi.fn(), resolveLegacyVideoRun: vi.fn(),
        resolveWorkbenchContent: async (id: string) => { const resolved = await managed.resolve(id); return { filePath: resolved.filePath, mimeType: resolved.content.mimeType, sizeBytes: resolved.content.sizeBytes, contentHash: resolved.content.sha256 } },
        materializePromotedGenerationAsset: async asset => asset, persistAsset: async asset => asset,
      })
      const reference = { kind: 'generation_artifact' as const, origin: 'transferred_generation' as const, runId: transferred.runId, artifactId: transferred.artifactId, ownerNodeId: nodeId,
        contentIdentity: transferred.artifact.contentIdentity, contentHash: content.sha256, mediaKind: 'video' as const, role: 'reference_video' as const, order: 0 }
      const promote = vi.fn(async (input: any) => (await promotion.promote({ ...input, targetLibrary: 'public_url', name: 'Retained original' })).asset?.assetUrl)
      const references = createAuthoritativeVideoReferenceResolver({ queries: host.queries, readAsset: vi.fn(), promoteLocalAsset: vi.fn(), resolvePublicAsset: vi.fn(), promoteGenerationArtifact: promote,
        resolveGenerationArtifactMediaFacts: artifact => resolveManagedGenerationArtifactMediaFacts(artifact, managed),
      })
      const model = 'doubao-seedance-2-5-260628'
      const preparer = new VideoGenerationRequestPreparer({ references, resolveMediaModel: vi.fn(), getMediaProviderCredential: vi.fn(),
        resolveRuntimeBinding: async () => ({ modelConfigId: 'video-model', providerProfileId: 'profile', providerConnectionId: 'fixture-connection', providerDefinitionId: 'volcengine', adapterId: 'volcengine.seedance', contractVersion: 1, mediaKind: 'video', upstreamModel: model,
          endpointSchemaId: 'endpoint.volcengine-ark.v1', endpointConfig: { baseUrl: 'https://ark.cn-beijing.volces.com', region: 'cn-beijing' }, credentials: { apiKey: 'test-api-key' },
          capabilitySchemaId: 'capability.volcengine.seedance.v1', capabilityValues: getReviewedVideoModelCapabilities(model)! }),
      })
      const primarySource = { kind: 'generation_artifact', runId: transferred.runId, artifactId: transferred.artifactId }
      const configurationSnapshot = { providerId: 'profile', modelId: model, modelConfigId: 'video-model', generationMode: 'edit', primarySource, duration: -1, resolution: '720p', ratio: 'adaptive', outputFormat: 'mp4', generateAudio: false, enableWebSearch: false, watermark: false, returnLastFrame: false }
      const run = createAcceptedGenerationRun({ type: 'start_generation', commandId: 'edit', workflowId: workflow.id, nodeId: 'derived-editor', mediaKind: 'video', owner: { kind: 'canvas', workspaceItemId: 'canvas', workflowId: workflow.id, nodeId: 'derived-editor' },
        inputSnapshot: { prompt: 'Edit retained V1', references: [reference] } as unknown as JsonObject, configurationSnapshot: configurationSnapshot as JsonObject, submittedBy: 'user', expectedNodeRevision: graph.workflow.revision },
      0, { clock: { now: () => '2026-10-06T00:00:01.000Z' }, ids: { nextId: scope => `${scope}-${randomUUID()}` } })
      const prepared = await preparer.prepare(run)
      expect(prepared.request.mode).toBe('edit')
      expect(prepared.request.primarySource).toEqual(primarySource)
      expect(prepared.request.content).toContainEqual(expect.objectContaining({ type: 'video_url', video_url: { url: expect.stringMatching(/^https:\/\/fixture\.example\.test\//u) } }))
      expect(upload).toHaveBeenCalledTimes(1)
      await expect(references.resolve({ workflowId: workflow.id, providerId: 'profile', modelConfigId: 'video-model', reference: { ...reference, ownerNodeId: 'wrong-node' } })).resolves.toBeUndefined()
      expect(promote).toHaveBeenCalledTimes(1)
      await writeFile((await managed.resolve(content.id)).filePath, Buffer.alloc(content.sizeBytes + 1))
      await expect(preparer.prepare(run)).rejects.toMatchObject({ code: 'content_integrity_failed' })
      expect(upload).toHaveBeenCalledTimes(1)
    } finally { await host.dispose(); await database.close() }
  }, 20000)
})
