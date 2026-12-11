import { describe, expect, it, vi } from 'vitest'
import type { CanvasGenerationPreflight } from '../canvas/CanvasGenerationPreflightService'
import { execution, fakeClient, minimaxResponse } from './AudioProtocolTestFixtures'
import { MiniMaxCoverCommand } from './MiniMaxCoverCommand'
import { MiniMaxCoverSession } from './MiniMaxCoverSession'
import { MiniMaxMusicAdapter } from './MiniMaxMusicAdapter'

const reference = {
  source: { kind: 'asset', assetId: 'ref1' },
  origin: 'uploaded_asset', mediaKind: 'audio', order: 0,
  contentHash: 'a'.repeat(64), contentIdentity: `sha256:${'a'.repeat(64)}`,
}
const identity = { workflowId: 'workflow-1', nodeId: 'node-1', expectedWorkflowRevision: 5 }
const coverRequest = () => ({
  ...execution('minimax.music', 'music-cover', 'minimax_music_v1', {
    prompt: 'Make a gentle acoustic arrangement',
    references: [reference],
    creation: { intent: 'music', instrumental: false, musicInputMode: 'lyrics',
      lyrics: '[Verse]\nOne long cover line' },
  }),
  nodeId: 'node-1',
  workflowRevision: 5,
})
const preflight = (revision = 5, refs = [reference]): CanvasGenerationPreflight => ({
  ok: true, workflowId: identity.workflowId, nodeId: identity.nodeId, workflowRevision: revision,
  diagnostics: [], node: {
    id: 'node-1', type: 'audio_generation', position: { x: 0, y: 0 },
    data: { label: 'Cover', prompt: 'Make a gentle acoustic arrangement',
      providerId: 'minimax', model: 'music-cover', modelConfigId: 'audio-model', audioIntent: 'music',
      audioContent: { lyrics: '', instrumental: false, musicInputMode: 'description' } },
  },
  snapshot: { references: refs },
}) as unknown as CanvasGenerationPreflight

describe('two-step MiniMax cover Main routing', () => {
  it('rejects missing reference before HTTP and reports denied accounts separately', async () => {
    const fixture = fakeClient({ message: 'private provider details' }, 403)
    let hasReference = false
    const resolveReferences = vi.fn(async () => [{
      id: 'ref1', mediaKind: 'audio' as const, format: 'mp3' as const, mimeType: 'audio/mpeg' as const,
      durationMs: 12_000, sizeBytes: 5000, transport: { kind: 'base64' as const, data: 'AA==' },
    }])
    const command = new MiniMaxCoverCommand({
      preflight: async () => preflight(5, hasReference ? [reference] : []),
      resolveRuntimeBinding: async () => coverRequest().binding,
      resolveReferences, httpClient: fixture.httpClient, sessions: new MiniMaxCoverSession(),
    })
    expect(await command.execute({ ...identity, action: 'preprocess' })).toEqual({ ok: false, code: 'unavailable' })
    expect(fixture.requests).toHaveLength(0)
    expect(resolveReferences).not.toHaveBeenCalled()
    hasReference = true
    expect(await command.execute({ ...identity, action: 'preprocess' })).toEqual({ ok: false, code: 'permission_denied' })
  })
  it('preprocesses one verified reference, hides feature ID, confirms, then sends only feature + edited lyrics', async () => {
    const fixture = fakeClient({
      base_resp: { status_code: 0 }, cover_feature_id: 'a1b2c3d4e5f67890abcdef1234567890',
      formatted_lyrics: '[Verse]\nOne long cover line',
    })
    const music = fakeClient(minimaxResponse)
    const sessions = new MiniMaxCoverSession()
    const resolveReferences = vi.fn(async () => [{
      id: 'ref1', mediaKind: 'audio' as const, format: 'mp3' as const, mimeType: 'audio/mpeg' as const,
      durationMs: 12_000, sizeBytes: 5000, transport: { kind: 'base64' as const, data: 'AA==' },
    }])
    const command = new MiniMaxCoverCommand({
      preflight: async () => preflight(),
      resolveRuntimeBinding: async () => coverRequest().binding,
      resolveReferences, httpClient: fixture.httpClient, sessions,
    })
    const prepared = await command.execute({ ...identity, action: 'preprocess' })
    expect(prepared).toMatchObject({ ok: true, action: 'preprocess',
      lyrics: '[Verse]\nOne long cover line' })
    expect(JSON.stringify(prepared)).not.toContain('a1b2c3d4e5f67890abcdef1234567890')
    expect(fixture.requests).toHaveLength(1)
    expect(fixture.requests[0]?.url.pathname).toBe('/v1/music_cover_preprocess')
    const adapter = new MiniMaxMusicAdapter({
      httpClient: music.httpClient, resolveReferences, coverSessions: sessions,
    })
    await expect(adapter.execute(coverRequest())).rejects.toThrow(/confirmation/)
    expect(music.requests).toHaveLength(0)
    // A new explicit preprocess is required after an unconfirmed attempt.
    await command.execute({ ...identity, action: 'preprocess' })
    expect(await command.execute({ ...identity, action: 'confirm' }))
      .toEqual({ ok: true, action: 'confirm', workflowRevision: 5 })
    await adapter.execute(coverRequest())
    expect(JSON.parse(music.requests[0]?.body as string)).toMatchObject({
      model: 'music-cover', cover_feature_id: 'a1b2c3d4e5f67890abcdef1234567890',
      lyrics: '[Verse]\nOne long cover line',
    })
    expect(JSON.stringify(JSON.parse(music.requests[0]?.body as string))).not.toMatch(/audio_base64|audio_url/)
    expect(resolveReferences).toHaveBeenCalledTimes(2) // preprocess only
    await adapter.execute(coverRequest())
    expect(JSON.parse(music.requests[1]?.body as string)).toHaveProperty('audio_base64', 'AA==')
    expect(JSON.stringify(music.requests[1]?.body)).not.toContain('cover_feature_id')
  })

  it('rejects changed reference, expired feature, wrong model and stale workflow revision', async () => {
    let now = 0
    const sessions = new MiniMaxCoverSession(() => now)
    const model = coverRequest()
    const base = {
      workflowId: model.workflowId, nodeId: model.nodeId!, modelConfigId: model.model.id,
      providerConnectionId: model.model.providerConnectionId,
      reference: MiniMaxCoverSession.reference([reference])!,
    }
    sessions.save(base, 'a1b2c3d4e5f67890abcdef1234567890')
    expect(sessions.confirm({ ...base, reference: 'different' }, 5)).toBe('stale')
    expect(sessions.confirm(base, 5)).toBe('confirmed')
    expect(() => sessions.consume({ ...model, workflowRevision: 6 })).toThrow(/changed/)
    sessions.save(base, 'a1b2c3d4e5f67890abcdef1234567890')
    expect(sessions.confirm(base, 5)).toBe('confirmed')
    expect(() => sessions.consume({ ...model, input: { ...model.input,
      references: [{ ...reference, contentHash: 'b'.repeat(64) }] } })).toThrow(/changed/)
    sessions.save(base, 'a1b2c3d4e5f67890abcdef1234567890')
    now = 24 * 60 * 60 * 1000
    expect(sessions.confirm(base, 5)).toBe('expired')
    const fixture = fakeClient({})
    const command = new MiniMaxCoverCommand({
      preflight: async () => preflight(6),
      resolveRuntimeBinding: async () => model.binding,
      resolveReferences: async () => [], httpClient: fixture.httpClient, sessions,
    })
    expect(await command.execute({ ...identity, action: 'preprocess' }))
      .toEqual({ ok: false, code: 'stale' })
    expect(fixture.requests).toHaveLength(0)
    expect(sessions.consume({ ...model, model: { ...model.model, upstreamModel: 'music-3.0' } }))
      .toBeUndefined()
  })
})
