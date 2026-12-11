import { describe, expect, it, vi } from 'vitest'
import type { CanvasMediaSource } from '../../../../shared/ipc/canvasMediaWindow'
import { canvasMediaIdentifier } from '../../../../shared/ipc/canvasMediaWindow'
import { formatCanvasVideoTime } from './CanvasNodeVideoPlayer'
import { canvasNodeVideoIdentity, isolateCanvasPlaybackControl, isolateCanvasPreviewKeyboard } from './canvasNodeVideoPlayback'

const original = {
  projectId: 'canvas-project',
  workflowId: 'canvas-workflow',
  nodeId: 'canvas-node',
  source: { kind: 'imported_result', snapshotId: 'snapshot-1', outputId: 'video-1' } as CanvasMediaSource,
  url: 'hoodmagic-media://artifact/shared-original',
}

describe('Canvas node decoder ownership', () => {
  it.each([
    { projectId: 'other-project' },
    { workflowId: 'other-workflow' },
    { nodeId: 'other-node' },
    { source: { kind: 'imported_result', snapshotId: 'snapshot-2', outputId: 'video-1' } as CanvasMediaSource },
    { source: { kind: 'imported_result', snapshotId: 'snapshot-1', outputId: 'video-2' } as CanvasMediaSource },
    { playbackIdentity: 'another-legacy-run' },
    { url: 'hoodmagic-media://artifact/recovered-original' },
  ])('requires a new decoder when ownership changes: %j', (change) => {
    expect(canvasNodeVideoIdentity({ ...original, ...change })).not.toBe(canvasNodeVideoIdentity(original))
  })

  it('uses durable source fields, not reference object identity or property order', () => {
    const reversed: CanvasMediaSource = { outputId: 'video-1', snapshotId: 'snapshot-1', kind: 'imported_result' }
    expect(canvasNodeVideoIdentity({ ...original, source: reversed })).toBe(canvasNodeVideoIdentity(original))
  })

  it.each([
    [
      { kind: 'generation_artifact', artifactId: 'a1', runId: 'r1' },
      { kind: 'generation_artifact', artifactId: 'a1', runId: 'r2' },
    ],
    [
      { kind: 'asset', assetId: 'a1' },
      { kind: 'asset', assetId: 'a2' },
    ],
    [
      { kind: 'managed_input', inputId: 'i1' },
      { kind: 'managed_input', inputId: 'i2' },
    ],
    [
      { kind: 'video_task', taskId: 't1' },
      { kind: 'video_task', taskId: 't2' },
    ],
  ] satisfies readonly (readonly [CanvasMediaSource, CanvasMediaSource])[])(
    'keeps source generations distinct even when URL is unchanged',
    (first, second) => {
      expect(canvasNodeVideoIdentity({ ...original, source: first })).not.toBe(
        canvasNodeVideoIdentity({ ...original, source: second }),
      )
    },
  )

  it.each(['ctrlKey', 'metaKey', 'shiftKey'] as const)('preserves original %s selection gestures', (modifier) => {
    const stopPropagation = vi.fn()
    isolateCanvasPlaybackControl({ [modifier]: true, stopPropagation })
    expect(stopPropagation).not.toHaveBeenCalled()
  })

  it('stops ordinary bubbling without consuming a child handler in capture', () => {
    const stopPropagation = vi.fn()
    isolateCanvasPlaybackControl({ stopPropagation })
    expect(stopPropagation).toHaveBeenCalledOnce()
  })
  it('lets Canvas deletion and history pass through preview controls while retaining local activation', () => {
    for (const event of [
      { key: 'Delete' }, { key: 'Backspace' }, { key: 'z', ctrlKey: true }, { key: 'Z', metaKey: true }, { key: 'y', ctrlKey: true },
    ]) {
      const stopPropagation = vi.fn()
      isolateCanvasPreviewKeyboard({ ...event, stopPropagation })
      expect(stopPropagation).not.toHaveBeenCalled()
    }
    for (const key of ['Enter', ' ', 'ArrowRight']) {
      const stopPropagation = vi.fn()
      isolateCanvasPreviewKeyboard({ key, stopPropagation })
      expect(stopPropagation).toHaveBeenCalledOnce()
    }
  })

  it('keeps playback ids inside the unchanged Main contract and displays only factual time', () => {
    expect(canvasMediaIdentifier('canvas-node-video:_r_12')).toBe(true)
    expect(formatCanvasVideoTime(Number.NaN)).toBe('--:--')
    expect(formatCanvasVideoTime(-1)).toBe('--:--')
    expect(formatCanvasVideoTime(63.9)).toBe('1:03')
  })
})
