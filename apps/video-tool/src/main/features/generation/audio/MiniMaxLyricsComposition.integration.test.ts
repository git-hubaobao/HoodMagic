import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { CanonicalUsageReceiptJournal } from '../../../usage/CanonicalUsageReceiptJournal'
import { SqliteGenerationRepository } from '../sqlite/SqliteGenerationRepository'
import { createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { ipcMain } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MINIMAX_LYRICS_IPC_CHANNEL } from '../../../../shared/ipc/minimaxLyrics'
import { execution, fakeClient } from './AudioProtocolTestFixtures'
import { createAudioGenerationComposition } from './audioGenerationComposition'

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn() }, net: { fetch: vi.fn() },
  dialog: { showSaveDialog: vi.fn() }, shell: { showItemInFolder: vi.fn() },
}))

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => { for (const close of cleanups.splice(0).reverse()) await close() })

describe('MiniMax lyrics composition path', () => {
  it('registers dedicated Main IPC and resolves the current persisted audio model', async () => {
    const base = join(process.cwd(), '..', '..', 'tmp')
    await mkdir(base, { recursive: true })
    const root = await mkdtemp(join(base, 'canvas-lyrics-composition-'))
    cleanups.push(() => rm(root, { recursive: true, force: true }))
    const fixture = fakeClient({ base_resp: { status_code: 0 }, lyrics: '[Verse]\nGenerated' })
    const initial = createPrimaryWorkflow('project-lyrics', '2026-09-23T00:00:00.000Z')
    const workflow: WorkflowDocument = {
      ...initial, revision: 8,
      nodes: [{ id: 'node-1', type: 'audio_generation', position: { x: 0, y: 0 },
        data: { label: 'Music', providerId: 'minimax', model: 'music-3.0',
          modelConfigId: 'audio-model', prompt: 'A gentle folk song', audioIntent: 'music',
          audioContent: { lyrics: '', instrumental: false, musicInputMode: 'auto_lyrics' } } }],
      edges: [],
    }
    const resolveRuntimeBinding = vi.fn(async () =>
      execution('minimax.music', 'music-3.0', 'minimax_music_v1', {
        prompt: '', creation: { intent: 'music' },
      }).binding)
    const host = { registerExecutor: vi.fn(), registerPreRecoveryHook: vi.fn() }
    const composition = createAudioGenerationComposition({
      dataDirectory: root,
      getHost: () => host as never,
      getWorkflow: async () => workflow,
      resolveActiveText: async () => undefined,
      resolveRuntimeBinding,
      providerHttpClient: fixture.httpClient,
      readLegacyMediaData: async () => ({ tasks: [], assetCache: { items: [] }, workspaceItems: [{ id: 'actual-canvas-workspace', kind: 'canvas', workflowOwnerId: workflow.projectId }] }),
    })
    composition.registerIpc()
    const handler = vi.mocked(ipcMain.handle).mock.calls.find(([channel]) =>
      channel === MINIMAX_LYRICS_IPC_CHANNEL)?.[1]
    expect(handler).toBeDefined()
    expect(await handler?.({} as Electron.IpcMainInvokeEvent, {
      workflowId: workflow.id, nodeId: 'node-1',
      expectedWorkflowRevision: 8, mode: 'write_full_song',
    })).toEqual({
      ok: true, lyrics: '[Verse]\nGenerated', workflowId: workflow.id,
      nodeId: 'node-1', workflowRevision: 8, modelConfigId: 'audio-model',
    })
    expect(resolveRuntimeBinding).toHaveBeenCalledExactlyOnceWith('audio-model')
    expect(fixture.requests[0]?.url.pathname).toBe('/v1/lyrics_generation')
    const store = new SqliteGenerationRepository(join(root, 'generation.sqlite'))
    cleanups.push(() => store.close())
    await new CanonicalUsageReceiptJournal(root, store).reconcile()
    const page = await store.canonicalUsage({ type: 'query', input: { timezone: 'UTC', sourceKind: 'canvas' } })
    expect(page.items).toHaveLength(1)
    expect(page.items[0]).toMatchObject({ operation: 'canvas_audio_lyrics', status: 'succeeded',
      owner: { kind: 'canvas', workspaceItemId: 'actual-canvas-workspace', workflowId: workflow.id, nodeId: 'node-1' },
    })
    expect(page.items[0]?.runId).toBeUndefined()
    expect(page.summary).toMatchObject({ totalAttempts: 1, unavailableAttempts: 1, confirmedTokens: 0 })
  })
})
