import type { GenerationRun } from '@hoodmagic/generation-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { VideoToolApi } from '../../../../shared/video'
import type { ChatAudioMessageView } from '../../../../shared/workbench/chatAudio'
import { ChatAudioMessageCard, chatAudioPlayableUrl } from './ChatAudioMessageCard'

const makeItem = (status: GenerationRun['status'] = 'succeeded'): ChatAudioMessageView =>
  ({
    message: {
      id: 'audio-message',
      workspaceItemId: 'chat-a',
      firstRunId: 'run-a',
      latestRunId: 'run-a',
      prompt: 'Read this once',
      lyrics: 'A lyric available through More',
      mode: 'speech',
      createdAt: '2026-10-04T00:00:00Z',
      attemptCount: 1,
    },
    generation: {
      runtimeV2Enabled: true,
      runs: [
        {
          id: 'run-a',
          mediaKind: 'audio',
          status,
          submissionSequence: 1,
          inputSnapshot: { parameterState: { values: { speed: 1.25 } } },
          configurationSnapshot: { upstreamModel: 'Fixture speech' },
          artifactIds: ['audio-a'],
          acceptedAt: '2026-10-04T00:00:00Z',
          ...(status === 'failed' ? { error: { code: 'audio_result_save_failed', recoveryAvailable: true } } : {}),
        },
      ],
      artifacts: [
        {
          id: 'audio-a',
          runId: 'run-a',
          mediaKind: 'audio',
          availability: 'available',
          locator: { kind: 'controlled_local', url: 'hoodmagic-media://artifact/audio-a' },
        },
      ],
    },
  }) as unknown as ChatAudioMessageView

const render = (item = makeItem()): string =>
  renderToStaticMarkup(
    createElement(ChatAudioMessageCard, {
      api: {} as VideoToolApi,
      item,
      models: [],
      language: 'en',
      onAction: () => {},
      onRefresh: async () => {},
      onLoadOlder: async () => {},
      loadingOlder: false,
      highlight: 0,
    }),
  )

describe('Chat audio compact message contract', () => {
  it('shows the accepted prompt once and removes permanent submitted-input and single-version sections', () => {
    const markup = render()
    expect(markup.match(/Read this once/gu)).toHaveLength(2) // Prompt plus the player accessible name.
    expect(markup).not.toContain('chat-audio-input-details')
    expect(markup).not.toContain('chat-audio-version-details')
    expect(markup).not.toContain('Submitted input')
    expect(markup).not.toContain('A lyric available through More')
  })

  it('uses the bounded Chat player variant and omits redundant successful status and time', () => {
    const markup = render()
    expect(markup).toContain('data-variant="chat"')
    expect(markup).not.toContain('status-succeeded')
    expect(markup).not.toContain('<time')
    expect(markup).toContain('More audio actions')
  })

  it('retains an explicit local-original saving error and recovery action without another generation', () => {
    const markup = render(makeItem('failed'))
    expect(markup).toContain('Audio was received but could not be saved')
    expect(markup).toContain('Recover saving')
  })

  it('keeps unavailable artifact identity visible instead of silently dropping that result', () => {
    const item = makeItem()
    const missing = {
      ...item,
      generation: {
        ...item.generation,
        artifacts: item.generation.artifacts.map((artifact) => ({ ...artifact, availability: 'missing' as const })),
      },
    }
    expect(render(missing)).toContain('data-audio-artifact-id="audio-a"')
  })

  it('plays only this artifact through its controlled identity, not foreign, signed or stale locators', () => {
    const artifact = makeItem().generation.artifacts[0]
    if (!artifact) throw new Error('The test fixture requires one durable audio artifact.')
    expect(chatAudioPlayableUrl(artifact)).toBe('hoodmagic-media://artifact/audio-a')
    for (const url of [
      'hoodmagic-media://artifact/audio-b',
      'hoodmagic-media://artifact/audio-a?token=private',
      'hoodmagic-media://artifact/audio-a#other',
      'https://provider.example/audio-a',
      'file:///C:/private/audio-a.wav',
    ])
      expect(chatAudioPlayableUrl({ ...artifact, locator: { kind: 'controlled_local', url } })).toBeUndefined()
    expect(chatAudioPlayableUrl({ ...artifact, availability: 'missing' })).toBeUndefined()
  })
})
