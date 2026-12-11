import { createAcceptedGenerationRun, type JsonObject } from '@hoodmagic/generation-core'
import { describe, expect, it, vi } from 'vitest'
import { VideoGenerationRequestPreparer } from '../features/generation/video/VideoGenerationRequestPreparer'
import { ARK_DRAFT_MODELS } from './ArkAssetDraftService'

describe('local Ark notes never silently become prompt-only Main generation', () => {
  it.each(ARK_DRAFT_MODELS)('rejects local draft markers before runtime lookup for %s', async model => {
    const resolveRuntimeBinding = vi.fn(async () => { throw new Error('must not resolve credentials') })
    const resolve = vi.fn(async () => { throw new Error('must not resolve or promote media') })
    const preparer = new VideoGenerationRequestPreparer({
      resolveRuntimeBinding, references: { resolve },
      resolveMediaModel: async () => undefined, getMediaProviderCredential: async () => undefined,
    })
    const draft = { draftId: 'ark-draft-00000000-0000-4000-8000-000000000001',
      assetUri: 'asset://asset-synthetic', executionEligible: false }
    const config: JsonObject = { providerId: 'synthetic-profile', modelId: model, modelConfigId: 'synthetic-model',
      resolution: '720p', ratio: '16:9', duration: 5, generateAudio: false, enableWebSearch: false,
      watermark: false, returnLastFrame: false, generationMode: 'text_only' }
    for (const [input, configuration] of [
      [{ prompt: 'Synthetic prompt', references: [], arkAssetDraft: draft }, config],
      [{ prompt: 'Synthetic prompt', references: [] }, { ...config, arkAssetDraft: draft }],
      [{ prompt: 'Synthetic prompt', references: [{ kind: 'ark_asset_draft', ...draft }] }, config],
    ] as [JsonObject, JsonObject][]) {
      const run = createAcceptedGenerationRun({
        type: 'start_generation', commandId: 'synthetic-command', workflowId: 'synthetic-workflow',
        nodeId: 'synthetic-node', mediaKind: 'video', inputSnapshot: input, configurationSnapshot: configuration,
        submittedBy: 'user', expectedNodeRevision: 1,
      }, 1, { clock: { now: () => '2026-10-17T00:00:00.000Z' }, ids: { nextId: scope => 'synthetic-' + scope } })
      await expect(preparer.prepare(run)).rejects.toMatchObject({ code: 'video_generation_snapshot_invalid' })
    }
    expect(resolveRuntimeBinding).not.toHaveBeenCalled()
    expect(resolve).not.toHaveBeenCalled()
  })
})
