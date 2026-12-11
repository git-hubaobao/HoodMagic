import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import { useCanvasNodeRunActions } from './useCanvasNodeRunActions'

const mountHook = <T,>(useHook: () => T): T => {
  let result: T | undefined
  const Harness = () => {
    result = useHook()
    return null
  }
  renderToStaticMarkup(createElement(Harness))
  if (result === undefined) throw new Error('Hook harness did not render.')
  return result
}

const createActions = (cancelled = false) => {
  const api = {
    downloadAudioArtifact: vi.fn(async () => ({ cancelled })),
    revealAudioArtifact: vi.fn(async () => undefined),
    revealImageArtifact: vi.fn(async () => undefined),
  }
  const actions = mountHook(() =>
    useCanvasNodeRunActions({
      api,
      cancelRun: vi.fn(async () => true),
      createImageResult: vi.fn(() => true),
      createResult: vi.fn(() => true),
      downloadImageArtifact: vi.fn(async () => true),
      downloadRun: vi.fn(async () => true),
      failureMessage: 'Action failed.',
      retryRun: vi.fn(async () => true),
      runNode: vi.fn(async () => true),
      runsRef: { current: [] },
      selectRun: vi.fn(async () => true),
    }),
  )
  return { actions, api }
}

describe('useCanvasNodeRunActions audio artifacts', () => {
  it('routes a V2 audio artifact through the dedicated download and reveal bridge', async () => {
    const { actions, api } = createActions()

    await expect(actions.downloadArtifact('audio-artifact-1')).resolves.toEqual({ ok: true })
    await expect(actions.revealArtifact('audio-artifact-1')).resolves.toEqual({ ok: true })
    expect(api.downloadAudioArtifact).toHaveBeenCalledExactlyOnceWith('audio-artifact-1')
    expect(api.revealAudioArtifact).toHaveBeenCalledExactlyOnceWith('audio-artifact-1')
    expect(api.revealImageArtifact).not.toHaveBeenCalled()
  })

  it('reports a cancelled save dialog as an explicit download failure', async () => {
    const { actions } = createActions(true)

    await expect(actions.downloadArtifact('audio-artifact-1')).resolves.toEqual({
      ok: false,
      error: { code: 'download_failed', message: 'Action failed.' },
    })
  })
})
