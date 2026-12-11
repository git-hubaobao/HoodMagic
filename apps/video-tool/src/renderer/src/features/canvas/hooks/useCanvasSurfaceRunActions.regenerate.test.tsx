import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { CanvasSurfaceRunActionsOptions } from '../canvasSurfaceRunTypes'
import { useCanvasSurfaceRunActions } from './useCanvasSurfaceRunActions'

const f = vi.hoisted(() => ({
  runNode: vi.fn(async (_nodeId: string) => true),
  retryTextGeneration: vi.fn(),
  retryTextRun: vi.fn(),
}))

vi.mock('./useCanvasSurfaceRunCommands', () => ({
  useCanvasSurfaceRunCommands: () => ({ runNode: f.runNode }),
}))
vi.mock('./canvasWorkbenchHooks', () => ({
  useCanvasMediaLifecycleActions: () => ({
    videoActions: {},
    retryTextGeneration: f.retryTextGeneration,
    retryTextRun: f.retryTextRun,
  }),
}))
vi.mock('./canvasWorkbenchInteractionHooks', () => ({
  useCanvasWorkflowNodeActions: (options: { retryTextGeneration: unknown }) => ({
    onRetryTextGeneration: options.retryTextGeneration,
  }),
}))

describe('text node regenerate versus history snapshot retry', () => {
  it('uses the fresh semantic Canvas run command after model edits, leaving history retry explicit', async () => {
    const options = {
      assetActions: {},
      props: { api: {}, initialWorkflow: { id: 'workflow-a' } },
      scopes: {
        foundation: {
          delivery: {},
          modelOptions: {},
          runtime: { audioGenerationState: {} },
          panels: {},
          selection: {},
          overlay: {},
        },
        runtimeModel: { derived: {} },
      },
    } as unknown as CanvasSurfaceRunActionsOptions
    let actions!: ReturnType<typeof useCanvasSurfaceRunActions>
    const Harness = () => {
      actions = useCanvasSurfaceRunActions(options)
      return null
    }
    renderToStaticMarkup(createElement(Harness))
    await actions.nodeActions.onRetryTextGeneration?.('text-node')
    // runNode owns flush -> persisted revision -> preflight -> current binding.
    // Reusing the previous run here silently sends GPT after selecting Seed.
    expect(f.runNode).toHaveBeenCalledExactlyOnceWith('text-node')
    expect(f.retryTextGeneration).not.toHaveBeenCalled()
    expect(f.retryTextRun).not.toHaveBeenCalled()
    await actions.retryTextRun('old-gpt-run')
    expect(f.retryTextRun).toHaveBeenCalledExactlyOnceWith('old-gpt-run')
  })
})
