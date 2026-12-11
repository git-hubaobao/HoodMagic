import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { createDefaultVideoToolData } from '@hoodmagic/storage/repository'
import { CanonicalUsageService } from '../../../usage/CanonicalUsageService'
import { createPrimaryWorkflow, type ProviderHttpClient, type WorkflowDocument } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CanonicalUsageReceiptJournal } from '../../../usage/CanonicalUsageReceiptJournal'
import { SqliteGenerationRepository } from '../sqlite/SqliteGenerationRepository'
import type { CanvasGenerationPreflight } from '../canvas/CanvasGenerationPreflightService'
import { execution } from './AudioProtocolTestFixtures'
import { MiniMaxLyricsCommand } from './MiniMaxLyricsCommand'
import { MiniMaxCoverCommand } from './MiniMaxCoverCommand'
import { MiniMaxCoverSession } from './MiniMaxCoverSession'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => { for (const close of cleanups.splice(0).reverse()) await close() })
const response = (body: unknown, status = 200) => ({ status, headers: {}, elapsedMs: 1, body: Buffer.from(JSON.stringify(body)) })
const featureId = 'private_cover_feature_1234567890'
const reference = { source: { kind: 'asset', assetId: 'ref' }, origin: 'uploaded_asset', mediaKind: 'audio', order: 0, contentHash: 'a'.repeat(64), contentIdentity: `sha256:${'a'.repeat(64)}` }

async function fixture(kind: 'lyrics' | 'cover') {
  const base = join(process.cwd(), '..', '..', 'tmp'); await mkdir(base, { recursive: true })
  const root = await mkdtemp(join(base, 'canvas-auxiliary-usage-'))
  cleanups.push(() => rm(root, { recursive: true, force: true }))
  const store = new SqliteGenerationRepository(join(root, 'generation.sqlite'))
  cleanups.push(() => store.close())
  const model = kind === 'lyrics' ? 'music-3.0' : 'music-cover'
  let workflow: WorkflowDocument = { ...createPrimaryWorkflow('canvas-project', '2026-10-01T00:00:00.000Z'), revision: 5,
    nodes: [{ id: 'audio-node', type: 'audio_generation', position: { x: 0, y: 0 }, data: {
      label: 'Music', prompt: 'A quiet morning song', providerId: 'minimax', model, modelConfigId: 'audio-model', audioIntent: 'music',
      audioContent: { lyrics: '', instrumental: false, musicInputMode: 'description' },
    } }], edges: [],
  }
  const identity = { workflowId: workflow.id, nodeId: 'audio-node', expectedWorkflowRevision: 5 }
  const owner = { kind: 'canvas' as const, workspaceItemId: 'workspace-not-project-id', workflowId: workflow.id, nodeId: 'audio-node' }
  const usage = { dataDirectory: root, resolveOwner: vi.fn(async () => owner) }
  const request = vi.fn<ProviderHttpClient['request']>(async () => response(kind === 'lyrics'
    ? { base_resp: { status_code: 0 }, lyrics: 'Private generated lyrics' }
    : { base_resp: { status_code: 0 }, cover_feature_id: featureId, audio_duration: 7, extra_info: { music_duration: 999999 } }))
  const common = { usage, httpClient: { request }, resolveRuntimeBinding: async () => execution('minimax.music', model, 'minimax_music_v1', {}).binding }
  const lyrics = new MiniMaxLyricsCommand({ ...common, getWorkflow: async () => workflow })
  const cover = new MiniMaxCoverCommand({ ...common, sessions: new MiniMaxCoverSession(),
    preflight: async () => ({ ok: true, workflowId: workflow.id, nodeId: identity.nodeId, workflowRevision: workflow.revision,
      diagnostics: [], workflow, node: workflow.nodes[0], snapshot: { references: [reference] },
    }) as unknown as CanvasGenerationPreflight,
    resolveReferences: async () => [{ id: 'ref', mediaKind: 'audio', format: 'mp3', mimeType: 'audio/mpeg', durationMs: 7000, sizeBytes: 5000, transport: { kind: 'base64', data: 'AA==' } }],
  })
  const invoke = () => kind === 'lyrics' ? lyrics.execute({ ...identity, mode: 'write_full_song' }) : cover.execute({ ...identity, action: 'preprocess' })
  const journal = new CanonicalUsageReceiptJournal(root, store)
  const page = async () => { await journal.reconcile(); return store.canonicalUsage({ type: 'query', input: { timezone: 'UTC' } }) }
  return { root, store, request, invoke, page, cover, lyrics, identity, owner, usage,
    getWorkflow: async () => workflow,
    removeNode: () => { workflow = { ...workflow, nodes: [] } },
    change: () => { workflow = { ...workflow, revision: workflow.revision + 1 } },
  }
}

describe('legacy Canvas helper actual API actions have independent canonical history', () => {
  it.each(['lyrics', 'cover'] as const)('journals %s with real Canvas owner, replays once and does not invent a final audio run', async kind => {
    const f = await fixture(kind)
    expect(await f.invoke()).toMatchObject({ ok: true })
    for (let replay = 0; replay < 3; replay++) {
      const page = await f.page()
      expect(page.items).toHaveLength(1)
      expect(page.items[0]).toMatchObject({ operation: `canvas_audio_${kind}`, owner: f.owner, status: 'succeeded', sourceAvailability: 'available' })
      expect(page.items[0]?.runId).toBeUndefined()
      expect(page.summary).toMatchObject({ totalAttempts: 1, confirmedTokens: 0, unavailableAttempts: 1 })
      expect(JSON.stringify(page)).not.toMatch(/Private generated lyrics|private_cover_feature|apiKey|endpointConfig|audio_base64|999999/)
      if (kind === 'cover') expect(page.items[0]?.metrics).toContainEqual(expect.objectContaining({ name: 'audio_duration_ms', value: 7000 }))
    }
    if (kind === 'cover') {
      expect(await f.cover.execute({ ...f.identity, action: 'confirm' })).toMatchObject({ ok: true })
      expect((await f.page()).summary.totalAttempts).toBe(1)
    }
    expect(f.request).toHaveBeenCalledOnce()
    expect(await f.invoke()).toMatchObject({ ok: true }) // A new explicit action, not a replay of one receipt.
    expect((await f.page()).summary.totalAttempts).toBe(2)
    await f.store.close()
    const reopened = new SqliteGenerationRepository(join(f.root, 'generation.sqlite'))
    cleanups.push(() => reopened.close())
    await new CanonicalUsageReceiptJournal(f.root, reopened).reconcile()
    expect((await reopened.canonicalUsage({ type: 'summary', input: { timezone: 'UTC' } })).totalAttempts).toBe(2)
    expect(f.request).toHaveBeenCalledTimes(2)
  })
  it('locates the actual Canvas node without a fake run and keeps history after node deletion', async () => {
    const f = await fixture('lyrics')
    await f.invoke()
    const record = (await f.page()).items[0]!
    const workflow = await f.getWorkflow()
    const data = createDefaultVideoToolData()
    data.workspaceItems = [{ id: f.owner.workspaceItemId, kind: 'canvas', workflowOwnerId: workflow.projectId,
      title: 'Original canvas', sortOrder: 0, createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z' }]
    const service = new CanonicalUsageService({ store: f.store, dataDirectory: f.root, dataPath: join(f.root, 'data.json'), readData: async () => data, getWorkflow: f.getWorkflow, getArtifacts: async () => [] })
    cleanups.push(() => service.dispose())
    await service.initialize()
    expect(await service.locate(record.attemptId)).toEqual({ available: true, owner: f.owner })
    f.removeNode()
    expect(await service.locate(record.attemptId)).toEqual({ available: false, reason: 'deleted' })
    expect((await service.query({ timezone: 'UTC' })).summary.totalAttempts).toBe(1)
  })
  it.each(['lyrics', 'cover'] as const)('keeps %s remote success when later source revision validation rejects applying it', async kind => {
    const f = await fixture(kind)
    f.request.mockImplementation(async () => { f.change(); return response({ base_resp: { status_code: 0 }, lyrics: 'Result', cover_feature_id: featureId, audio_duration: 7 }) })
    expect(await f.invoke()).toMatchObject({ ok: false, code: 'stale' })
    expect((await f.page()).items[0]).toMatchObject({ status: 'succeeded', owner: f.owner })
    expect(f.request).toHaveBeenCalledOnce()
  })
  it.each(['rejected', 'lost'] as const)('distinguishes definitive provider rejection from %s outcome and never auto-resubmits', async outcome => {
    const f = await fixture('lyrics')
    f.request.mockImplementation(async () => {
      const accepted = await f.page()
      expect(accepted.items[0]?.status).toBe('submission_unknown') // Durable before entering HTTP.
      if (outcome === 'lost') throw new Error('Synthetic lost response')
      return response({ base_resp: { status_code: 1004 } }, 403)
    })
    expect(await f.invoke()).toMatchObject({ ok: false })
    const page = await f.page()
    expect(page.items[0]?.status).toBe(outcome === 'lost' ? 'submission_unknown' : 'failed')
    expect(page.summary).toMatchObject({ totalAttempts: 1, unavailableAttempts: 1 })
    expect(f.request).toHaveBeenCalledOnce()
  })
  it('does not invent an API action for stale local input, and preserves Cover evidence before invalid result decoding', async () => {
    const f = await fixture('cover')
    expect(await f.cover.execute({ ...f.identity, expectedWorkflowRevision: 4, action: 'preprocess' })).toMatchObject({ ok: false, code: 'stale' })
    expect((await f.page()).items).toHaveLength(0)
    f.request.mockResolvedValue(response({ base_resp: { status_code: 0 }, cover_feature_id: 'invalid', audio_duration: 7 }))
    expect(await f.invoke()).toMatchObject({ ok: false })
    const row = (await f.page()).items[0]!
    expect(row.status).toBe('submission_unknown')
    expect(row.metrics).toContainEqual(expect.objectContaining({ name: 'audio_duration_ms', value: 7000 }))
    expect(f.request).toHaveBeenCalledOnce()
  })
})
