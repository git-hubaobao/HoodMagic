import type { WorkflowNodeRun } from '@hoodmagic/video-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import type { NodeRunActions } from '../../../components/workflow/WorkflowNodeComponents'
import { nodeRunActionSucceeded } from '../../../components/workflow/WorkflowNodeComponents'
import { useCanvasVideoNodeCardActions } from './useCanvasVideoNodeCardActions'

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

const actions = (overrides: Partial<NodeRunActions> = {}): NodeRunActions => ({
  run: vi.fn(async () => nodeRunActionSucceeded()),
  cancel: vi.fn(async () => nodeRunActionSucceeded()),
  retry: vi.fn(async () => nodeRunActionSucceeded()),
  selectOutput: vi.fn(async () => nodeRunActionSucceeded()),
  createResultNode: vi.fn(async () => nodeRunActionSucceeded()),
  downloadArtifact: vi.fn(async () => nodeRunActionSucceeded()),
  revealArtifact: vi.fn(async () => nodeRunActionSucceeded()),
  ...overrides,
})

describe('useCanvasVideoNodeCardActions', () => {
  it('routes card intents through the shared run command actions', async () => {
    const nodeRunActions = actions()
    const getRetryDisabledReason = vi.fn(() => 'Retry blocked.')
    const onError = vi.fn()
    const cardActions = mountHook(() =>
      useCanvasVideoNodeCardActions({ getRetryDisabledReason, nodeRunActions, onError }),
    )

    await cardActions.onCancelVideoRun?.('run-active')
    await cardActions.onRetryVideoRun?.('run-failed')
    await cardActions.onSelectVideoRun?.('video-1', 'run-version-2')

    expect(nodeRunActions.cancel).toHaveBeenCalledExactlyOnceWith('run-active')
    expect(nodeRunActions.retry).toHaveBeenCalledExactlyOnceWith('run-failed')
    expect(nodeRunActions.selectOutput).toHaveBeenCalledExactlyOnceWith({
      nodeId: 'video-1',
      runId: 'run-version-2',
    })
    expect(cardActions.getVideoRetryDisabledReason?.({ id: 'run-failed' } as WorkflowNodeRun)).toBe('Retry blocked.')
    expect(onError).not.toHaveBeenCalled()
  })

  it('forwards stale run lookup failures to the visible error channel', async () => {
    const failure = { ok: false as const, error: { code: 'run_not_found', message: 'Run no longer exists.' } }
    const nodeRunActions = actions({ cancel: vi.fn(async () => failure) })
    const onError = vi.fn()
    const cardActions = mountHook(() =>
      useCanvasVideoNodeCardActions({
        getRetryDisabledReason: () => undefined,
        nodeRunActions,
        onError,
      }),
    )

    await cardActions.onCancelVideoRun?.('run-active')

    expect(onError).toHaveBeenCalledExactlyOnceWith('Run no longer exists.')
  })
})
