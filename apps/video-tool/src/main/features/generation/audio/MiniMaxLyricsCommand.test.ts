import { createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import { execution, fakeClient } from './AudioProtocolTestFixtures'
import { MiniMaxLyricsCommand } from './MiniMaxLyricsCommand'

const persisted = (): WorkflowDocument => ({
  ...createPrimaryWorkflow('project-lyrics', '2026-09-23T00:00:00.000Z'),
  revision: 7,
  nodes: [{
    id: 'audio-1', type: 'audio_generation', position: { x: 0, y: 0 },
    data: {
      label: 'Music', prompt: 'A folk song about sunrise',
      providerId: 'minimax', model: 'music-3.0', modelConfigId: 'audio-model',
      audioIntent: 'music',
      audioContent: { lyrics: 'An older verse', instrumental: false, musicInputMode: 'lyrics' },
    },
  }],
  edges: [],
})
const command = { workflowId: persisted().id, nodeId: 'audio-1',
  expectedWorkflowRevision: 7, mode: 'write_full_song' as const }
const binding = () => execution('minimax.music', 'music-3.0', 'minimax_music_v1',
  { prompt: '', creation: { intent: 'music' } }).binding

describe('explicit MiniMax lyrics Main command', () => {
  it('reports a denied account without exposing the provider response', async () => {
    const fixture = fakeClient({ message: 'private provider details' }, 403)
    const service = new MiniMaxLyricsCommand({
      getWorkflow: async () => persisted(), resolveRuntimeBinding: async () => binding(), httpClient: fixture.httpClient,
    })
    expect(await service.execute(command)).toEqual({ ok: false, code: 'permission_denied' })
  })
  it('reads current Main modelConfigId and draft; sends no Renderer-supplied provider data', async () => {
    const fixture = fakeClient({
      base_resp: { status_code: 0 }, lyrics: '[Verse]\nNew sunrise',
    })
    const resolveRuntimeBinding = vi.fn(async () => binding())
    const service = new MiniMaxLyricsCommand({
      getWorkflow: async () => persisted(),
      resolveRuntimeBinding, httpClient: fixture.httpClient,
    })
    const result = await service.execute(command)
    expect(resolveRuntimeBinding).toHaveBeenCalledWith('audio-model')
    expect(JSON.parse(fixture.requests[0]?.body as string)).toEqual({
      mode: 'write_full_song', prompt: 'A folk song about sunrise',
    })
    expect(result).toEqual({
      ok: true, lyrics: '[Verse]\nNew sunrise', workflowId: command.workflowId,
      nodeId: 'audio-1', workflowRevision: 7, modelConfigId: 'audio-model',
    })
  })

  it('rejects stale revision, wrong model and invalid edit without a paid call', async () => {
    const fixture = fakeClient({ base_resp: { status_code: 0 }, lyrics: 'Result' })
    let current = persisted()
    const service = new MiniMaxLyricsCommand({
      getWorkflow: async () => current,
      resolveRuntimeBinding: async () => binding(), httpClient: fixture.httpClient,
    })
    expect(await service.execute({ ...command, expectedWorkflowRevision: 6 })).toEqual({
      ok: false, code: 'stale',
    })
    current = { ...current, nodes: current.nodes.map(node => node.type === 'audio_generation'
      ? { ...node, data: { ...node.data, modelConfigId: 'other-model' } } : node) }
    expect(await service.execute(command)).toEqual({ ok: false, code: 'unavailable' })
    current = { ...persisted(), nodes: persisted().nodes.map(node => node.type === 'audio_generation'
      ? { ...node, data: { ...node.data, audioContent: {
        lyrics: '', instrumental: false, musicInputMode: 'lyrics' as const,
      } } } : node) }
    expect(await service.execute({ ...command, mode: 'edit' })).toEqual({
      ok: false, code: 'unavailable',
    })
    expect(fixture.requests).toHaveLength(0)
  })

  it('does not return lyrics when the saved draft changes during provider I/O; guards double-click', async () => {
    let current = persisted()
    let release: () => void = () => undefined
    const pending = new Promise<void>(resolve => { release = resolve })
    const fixture = fakeClient({ base_resp: { status_code: 0 }, lyrics: 'A result' })
    const service = new MiniMaxLyricsCommand({
      getWorkflow: async () => current,
      resolveRuntimeBinding: async () => binding(),
      httpClient: { request: async req => { await pending; return fixture.httpClient.request(req) } },
    })
    const first = service.execute(command)
    expect(await service.execute(command)).toEqual({ ok: false, code: 'busy' })
    current = { ...current, revision: 8 }
    release()
    expect(await first).toEqual({ ok: false, code: 'stale' })
    expect(fixture.requests).toHaveLength(1)
  })

  it('never reflects provider secret or raw response on failure', async () => {
    const fixture = fakeClient({ base_resp: { status_code: 1004, status_msg: 'SECRET-KEY' } })
    const service = new MiniMaxLyricsCommand({
      getWorkflow: async () => persisted(),
      resolveRuntimeBinding: async () => binding(), httpClient: fixture.httpClient,
    })
    expect(await service.execute(command)).toEqual({ ok: false, code: 'provider_failure' })
  })
})
