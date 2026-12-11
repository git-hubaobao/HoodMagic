import { createPrimaryWorkflow, type WorkflowAudioGenerationNode, type WorkflowDocument } from '@hoodmagic/video-core'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { WorkflowAudioModelOption } from '../../../components/workflow/audioGenerationController'
import { CanvasMiniMaxCoverButton, confirmCanvasMiniMaxCover, preprocessCanvasMiniMaxCover } from './CanvasMiniMaxCoverButton'

const node = (lyrics = ''): WorkflowAudioGenerationNode => ({
  id: 'node-1', type: 'audio_generation', position: { x: 0, y: 0 },
  data: { label: 'Cover', prompt: 'A quiet folk arrangement',
    providerId: 'minimax', model: 'music-cover', modelConfigId: 'model-1',
    audioIntent: 'music', audioContent: { lyrics, instrumental: false,
      musicInputMode: lyrics ? 'lyrics' : 'description' } },
})
const workflow = (audio = node()): WorkflowDocument => ({
  ...createPrimaryWorkflow('workflow-1', '2026-09-23T00:00:00.000Z'),
  revision: 8, nodes: [audio], edges: [],
})
const model = { id: 'model-1', model: 'music-cover', parameterSchemaId: 'minimax_music_v1',
  label: 'Cover', providerId: 'minimax', parameterControls: [], legacyDisplayBindings: [],
  maxInputChars: 300, audioIntent: 'music', legacyOpenAiSpeech: false, supportsCoverPreprocess: true,
  musicInputModes: ['description', 'lyrics'] } as WorkflowAudioModelOption

describe('Canvas explicit two-step cover', () => {
  it('disables preprocessing and explains the prerequisite when no reference exists', async () => {
    const audio = node()
    const api = { miniMaxCover: vi.fn() }
    const flushWorkflow = vi.fn(async () => workflow(audio))
    const html = renderToStaticMarkup(<CanvasMiniMaxCoverButton
      api={api} workflow={workflow(audio)} node={audio} modelOptions={[model]}
      disabled={false} language="zh" flushWorkflow={flushWorkflow}
      onUpdate={() => undefined} onRun={() => undefined} onError={() => undefined}
      onPreparedChange={() => undefined}
    />)
    expect(html).toContain('disabled=""')
    expect(html).toContain('上传或连接一段参考音频')
    const context = { workflowId: workflow().id, node: audio, model, disabled: false }
    expect(await preprocessCanvasMiniMaxCover(context, {
      api, flushWorkflow, latest: () => context, onUpdate: vi.fn(),
    })).toBe('unavailable')
    expect(flushWorkflow).not.toHaveBeenCalled()
    expect(api.miniMaxCover).not.toHaveBeenCalled()
  })
  it('does not preprocess at render and only applies extracted lyrics after identity check', async () => {
    const audio = node()
    const api = { miniMaxCover: vi.fn(async () => ({ ok: true as const, action: 'preprocess' as const,
      lyrics: '[Verse]\nThe river flows', workflowRevision: 8 })) }
    const onUpdate = vi.fn()
    expect(renderToStaticMarkup(<CanvasMiniMaxCoverButton
      api={api} workflow={workflow(audio)} node={audio} modelOptions={[model]}
      disabled={false} language="en" flushWorkflow={async () => workflow(audio)}
      onUpdate={onUpdate} onRun={() => undefined} onError={() => undefined}
      onPreparedChange={() => undefined}
    />)).toContain('Preprocess song')
    expect(api.miniMaxCover).not.toHaveBeenCalled()
    const context = { workflowId: workflow().id, node: audio, model, disabled: false, referenceKey: 'asset:ref1' }
    expect(await preprocessCanvasMiniMaxCover(context, {
      api, flushWorkflow: async () => workflow(audio), latest: () => context, onUpdate,
    })).toBe('prepared')
    expect(api.miniMaxCover).toHaveBeenCalledWith({
      action: 'preprocess', workflowId: workflow().id, nodeId: 'node-1', expectedWorkflowRevision: 8,
    })
    expect(onUpdate).toHaveBeenCalledWith('node-1', { audioContent: {
      lyrics: '[Verse]\nThe river flows', instrumental: false, musicInputMode: 'lyrics',
    } })
  })

  it('requires explicit confirmation and blocks changed or invalid drafts before run', async () => {
    const audio = node('[Verse]\nThe river flows')
    const context = { workflowId: workflow().id, node: audio, model, disabled: false, referenceKey: 'asset:ref1' }
    const api = { miniMaxCover: vi.fn(async () => ({ ok: true as const, action: 'confirm' as const,
      workflowRevision: 8 })) }
    const onRun = vi.fn()
    expect(await confirmCanvasMiniMaxCover(context, {
      api, flushWorkflow: async () => workflow(audio),
      latest: () => ({ ...context, node: { ...audio, data: { ...audio.data, prompt: 'changed' } } }), onRun,
    })).toBe('stale')
    expect(onRun).not.toHaveBeenCalled()
    expect(await confirmCanvasMiniMaxCover({ ...context, node: node('short') }, {
      api, flushWorkflow: async () => workflow(audio), latest: () => context, onRun,
    })).toBe('unavailable')
    expect(await confirmCanvasMiniMaxCover(context, {
      api, flushWorkflow: async () => workflow(audio), latest: () => context, onRun,
    })).toBe('started')
    expect(onRun).toHaveBeenCalledOnce()
  })

  it('does not submit or apply a preprocessing result after the reference changes', async () => {
    const audio = node()
    const context = { workflowId: workflow().id, node: audio, model, disabled: false, referenceKey: 'asset:ref1' }
    let latest = context
    const api = { miniMaxCover: vi.fn(async () => {
      latest = { ...context, referenceKey: 'asset:ref2' }
      return { ok: true as const, action: 'preprocess' as const, lyrics: 'Stale lyrics', workflowRevision: 8 }
    }) }
    const onUpdate = vi.fn()
    expect(await preprocessCanvasMiniMaxCover(context, {
      api, flushWorkflow: async () => workflow(audio), latest: () => ({ ...context, referenceKey: undefined }), onUpdate,
    })).toBe('stale')
    expect(api.miniMaxCover).not.toHaveBeenCalled()
    expect(await preprocessCanvasMiniMaxCover(context, {
      api, flushWorkflow: async () => workflow(audio), latest: () => latest, onUpdate,
    })).toBe('stale')
    expect(onUpdate).not.toHaveBeenCalled()
  })
})
