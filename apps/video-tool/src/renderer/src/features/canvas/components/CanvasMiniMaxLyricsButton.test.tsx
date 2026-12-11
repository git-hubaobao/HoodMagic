import { createPrimaryWorkflow, type WorkflowAudioGenerationNode, type WorkflowDocument } from '@hoodmagic/video-core'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { VideoToolApi } from '../../../../../shared/video'
import type { WorkflowAudioModelOption } from '../../../components/workflow/audioGenerationController'
import { CanvasMiniMaxLyricsButton, writeCanvasMiniMaxLyrics } from './CanvasMiniMaxLyricsButton'

const node = (): WorkflowAudioGenerationNode => ({
  id: 'audio-1', type: 'audio_generation', position: { x: 0, y: 0 },
  data: {
    label: 'Song', providerId: '', model: 'music-3.0', modelConfigId: 'music-model',
    prompt: 'A song about sunrise', audioIntent: 'music',
    audioContent: { lyrics: '', instrumental: false, musicInputMode: 'auto_lyrics' },
  },
})
const workflow = (audio = node()): WorkflowDocument => ({
  ...createPrimaryWorkflow('project-1', '2026-09-23T00:00:00.000Z'),
  revision: 5, nodes: [audio], edges: [],
})
const model: WorkflowAudioModelOption = {
  id: 'music-model', label: 'MiniMax Music', providerId: '', model: 'music-3.0',
  parameterSchemaId: 'minimax_music_v1', parameterControls: [], legacyDisplayBindings: [],
  maxInputChars: 2000, audioIntent: 'music', musicInputModes: ['lyrics', 'auto_lyrics'],
  legacyOpenAiSpeech: false,
}
const context = (audio = node()) => ({
  workflowId: workflow().id, node: audio, model, disabled: false,
})

describe('explicit Canvas MiniMax lyrics action', () => {
  it('renders a button without calling the paid endpoint, then applies lyrics only after explicit action', async () => {
    const writeMiniMaxLyrics = vi.fn(async () => ({
      ok: true as const, lyrics: '[Verse]\nSunrise', workflowId: workflow().id,
      nodeId: 'audio-1', workflowRevision: 5, modelConfigId: 'music-model',
    }))
    const api = { writeMiniMaxLyrics } as Pick<VideoToolApi, 'writeMiniMaxLyrics'>
    const html = renderToStaticMarkup(<CanvasMiniMaxLyricsButton
      api={api} workflow={workflow()} node={node()} modelOptions={[model]}
      disabled={false} language="en" flushWorkflow={async () => workflow()}
      onUpdate={() => undefined} onError={() => undefined}
    />)
    expect(html).toContain('Write lyrics')
    expect(html).toContain('audio-music-action')
    expect(html).not.toContain('manually')
    expect(html).toContain('aria-label="Write lyrics"')
    expect(html).not.toContain('disabled=')
    expect(writeMiniMaxLyrics).not.toHaveBeenCalled()
    const onUpdate = vi.fn()
    expect(await writeCanvasMiniMaxLyrics(context(), {
      api, flushWorkflow: async () => workflow(), latest: () => context(), onUpdate,
    })).toBe('applied')
    expect(writeMiniMaxLyrics).toHaveBeenCalledExactlyOnceWith({
      workflowId: workflow().id, nodeId: 'audio-1', expectedWorkflowRevision: 5,
      mode: 'write_full_song',
    })
    expect(onUpdate).toHaveBeenCalledWith('audio-1', {
      audioContent: { lyrics: '[Verse]\nSunrise', instrumental: false, musicInputMode: 'lyrics' },
    })
  })

  it('uses edit mode for existing lyrics and does not overwrite a changed local draft', async () => {
    const existing = node()
    existing.data.audioContent = { lyrics: 'An older verse', instrumental: false, musicInputMode: 'lyrics' }
    let latest = context(existing)
    const api = { writeMiniMaxLyrics: vi.fn(async () => {
      latest = context({ ...existing, data: { ...existing.data, prompt: 'Changed while waiting' } })
      return { ok: true as const, lyrics: 'New verse', workflowId: workflow().id,
        nodeId: 'audio-1', workflowRevision: 5, modelConfigId: 'music-model' }
    }) }
    const onUpdate = vi.fn()
    expect(await writeCanvasMiniMaxLyrics(context(existing), {
      api, flushWorkflow: async () => workflow(existing), latest: () => latest, onUpdate,
    })).toBe('stale')
    expect(api.writeMiniMaxLyrics).toHaveBeenCalledWith(expect.objectContaining({ mode: 'edit' }))
    expect(onUpdate).not.toHaveBeenCalled()
  })

  it('does not issue IPC if flush saw a different draft or the model is not MiniMax music', async () => {
    const api = { writeMiniMaxLyrics: vi.fn() }
    const onUpdate = vi.fn()
    expect(await writeCanvasMiniMaxLyrics(context(), {
      api, flushWorkflow: async () => workflow({
        ...node(), data: { ...node().data, prompt: 'Saved change' },
      }), latest: () => context(), onUpdate,
    })).toBe('stale')
    expect(await writeCanvasMiniMaxLyrics({
      ...context(), model: { ...model, parameterSchemaId: 'bailian_fun_music_v1' },
    }, {
      api, flushWorkflow: async () => workflow(), latest: () => context(), onUpdate,
    })).toBe('unavailable')
    expect(api.writeMiniMaxLyrics).not.toHaveBeenCalled()
    expect(onUpdate).not.toHaveBeenCalled()
  })
})
