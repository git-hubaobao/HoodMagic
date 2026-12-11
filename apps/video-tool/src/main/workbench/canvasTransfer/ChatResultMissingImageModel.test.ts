import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createCanvasPrimaryWorkflow, validateWorkflowDocument } from '@hoodmagic/video-core'
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'
import { CanvasGenerationBindingResolver } from '../../features/generation/canvas/CanvasGenerationBindingResolver'
import { CanvasGenerationPreflightService } from '../../features/generation/canvas/CanvasGenerationPreflightService'
import { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { ManagedContentStore, managedContentUrl } from '../library/ManagedContentStore'
import { ChatResultRecipeMapper } from './ChatResultRecipeMapper'

describe('Main V1 from an image recipe with no recorded modelConfigId', () => {
  it('sanitizes, adds a standard node, retains real V1, and blocks preflight at the unknown model without choosing defaults', async () => {
    const recipe = ChatResultRecipeMapper.imageSnapshots({ prompt: 'Complete original prompt' }, {
      providerProfileId: 'historical-provider', size: '1024x1024', quality: 'high', outputFormat: 'png', count: 4,
    })
    expect(recipe.node.data).toMatchObject({
      providerProfileId: 'historical-provider', modelConfigId: '', count: 4,
      transferRecipe: { missingFields: ['modelConfigId'] },
    })
    expect(recipe.configurationSnapshot).not.toHaveProperty('modelConfigId')
    expect(recipe.node.data).not.toHaveProperty('sourceAsset')
    expect(validateWorkflowDocument({
      ...createCanvasPrimaryWorkflow('missing-image-model'), nodes: [recipe.node], edges: [],
    })).toMatchObject({ ok: true })

    const temporaryRoot = resolve(fileURLToPath(new URL('../../../../../../tmp/chat-result-transfer/', import.meta.url)))
    await mkdir(temporaryRoot, { recursive: true })
    const directory = await mkdtemp(join(temporaryRoot, 'missing-image-model-'))
    let host: GenerationRuntimeHost | undefined
    let store: SqliteGenerationRepository | undefined
    try {
      const workflowOptions = { dataDirectory: directory, onWorkflowUpdated: vi.fn() }
      const repository = new WorkflowRepository(workflowOptions)
      const originalWorkflow = await repository.getPrimaryWorkflow('missing-image-model', createCanvasPrimaryWorkflow)
      const added = await repository.applyCanvasCommand({
        commandId: 'add-missing-model-image',
        workflowId: originalWorkflow.id,
        expectedGraphRevision: originalWorkflow.revision,
        operations: [{ type: 'add_nodes', nodes: [recipe.node] }],
      })
      const nodeId = added.changedNodeIds[0]
      if (!nodeId) throw new Error('Main did not assign a permanent image node identity')
      const reopened = new WorkflowRepository(workflowOptions)
      const workflow = await reopened.getWorkflow(originalWorkflow.id)
      const node = workflow.nodes.find(item => item.id === nodeId)
      expect(node).toMatchObject({
        type: 'image_generation',
        data: { providerProfileId: 'historical-provider', modelConfigId: '', count: 4, transferRecipe: { missingFields: ['modelConfigId'] } },
      })
      expect(validateWorkflowDocument(workflow)).toMatchObject({ ok: true })

      store = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
      const managed = new ManagedContentStore(directory, store)
      const original = join(directory, 'clicked-second-original.png')
      await sharp({ create: { width: 20, height: 12, channels: 4, background: '#f08080' } }).png().toFile(original)
      const imported = await managed.importFile(original, { originalName: 'clicked-second-original.png' })
      const onExecutionStarted = vi.fn()
      host = new GenerationRuntimeHost({
        dataDirectory: directory,
        store,
        getWorkflow: id => reopened.getWorkflow(id),
        onExecutionStarted,
      })
      const v1 = await host.registerTransferredResult({
        commandId: 'missing-model-image-V1',
        workflowId: workflow.id,
        nodeId,
        mediaKind: 'image',
        expectedWorkflowRevision: workflow.revision,
        inputSnapshot: recipe.inputSnapshot,
        configurationSnapshot: recipe.configurationSnapshot,
        sourceCreatedAt: '2026-09-01T00:00:00.000Z',
        sourceIdentity: { kind: 'image_artifact', workspaceItemId: 'historical-chat', taskId: 'historical-image-task', artifactId: 'clicked-second-image' },
        artifact: {
          role: 'image_output',
          locator: { kind: 'controlled_local', url: managedContentUrl(imported.content.id) },
          contentIdentity: `sha256:${imported.content.sha256}`,
          metadata: {
            contentId: imported.content.id, sha256: imported.content.sha256,
            mimeType: imported.content.mimeType, sizeBytes: imported.content.sizeBytes,
            width: 20, height: 12, outputIndex: 1,
          },
        },
      })
      expect(v1.run).toMatchObject({
        purpose: 'result_transfer', status: 'succeeded',
        configurationSnapshot: { providerProfileId: 'historical-provider', count: 4 },
      })
      expect(v1.run.configurationSnapshot).not.toHaveProperty('modelConfigId')
      expect(v1.artifact).toMatchObject({ origin: 'transferred_generation', availability: 'available' })
      expect(await host.queries.getSelection(workflow.id, nodeId)).toMatchObject({ artifactId: v1.artifactId, policy: 'auto_latest_success' })
      expect((await host.queries.getArtifacts(v1.runId)).map(item => item.id)).toEqual([v1.artifactId])
      await managed.resolve(imported.content.id)

      // Even an available current catalog entry must not fill in the absent historical model.
      const resolveCatalogCapability = vi.fn(async () => ({
        providerId: 'new-default-provider', modelId: 'new-default-model', modelConfigId: 'new-default-config',
        outputMediaKind: 'image' as const, acceptedInputMediaKinds: [],
        imageSizing: { supportedSizes: ['1024x1024'], defaultSize2k: '1024x1024', defaultSize4k: '3840x3840' },
      }))
      const preflight = await new CanvasGenerationPreflightService({
        getWorkflow: id => reopened.getWorkflow(id),
        bindings: new CanvasGenerationBindingResolver({ queries: host.queries }),
        resolveCatalogCapability,
      }).preflight({ workflowId: workflow.id, nodeId, expectedWorkflowRevision: workflow.revision })
      expect(preflight.ok).toBe(false)
      expect(preflight.diagnostics).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: 'missing_input', portId: 'modelConfigId', path: `nodes.${nodeId}.data.modelConfigId` }),
      ]))
      expect(resolveCatalogCapability).toHaveBeenCalledTimes(1)
      expect(preflight).not.toHaveProperty('snapshot')
      expect(onExecutionStarted).not.toHaveBeenCalled()
      const unchanged = await reopened.getWorkflow(workflow.id)
      expect(unchanged.nodes.find(item => item.id === nodeId)).toEqual(node)
      const projection = await store.readAtomicProjection(workflow.id)
      expect(projection.runs).toHaveLength(1)
      expect(projection.artifacts).toHaveLength(1)
      expect(projection.selections).toHaveLength(1)
      expect(projection.artifacts[0]?.id).toBe(v1.artifactId)
    } finally {
      await host?.dispose()
      await store?.close()
      const ownedPath = relative(temporaryRoot, resolve(directory))
      if (!ownedPath || isAbsolute(ownedPath) || ownedPath.startsWith('..')) throw new Error('Unsafe missing-model fixture cleanup')
      await rm(directory, { recursive: true, force: true })
    }
  })
})
