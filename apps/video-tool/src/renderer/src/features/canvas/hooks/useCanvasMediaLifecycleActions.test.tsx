import type { GenerationRun, GenerationSelection } from '@hoodmagic/generation-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ImageGenerationNodeViewDto, TextGenerationNodeViewDto } from '../../../../../shared/video'
import { useCanvasImageLifecycleActions } from './useCanvasImageLifecycleActions'
import { useCanvasTextLifecycleActions } from './useCanvasTextLifecycleActions'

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

const run = (id: string, status: GenerationRun['status']): GenerationRun => ({ id, status }) as unknown as GenerationRun

const imageView = (runs: readonly GenerationRun[], selectionRevision = 7): ImageGenerationNodeViewDto =>
  ({
    runtimeV2Enabled: true,
    runs,
    artifacts: [],
    selection: { revision: selectionRevision },
  }) as unknown as ImageGenerationNodeViewDto

const textView = (
  runs: readonly GenerationRun[],
  activeText = 'Artifact-backed text',
  selectionRevision = 11,
): TextGenerationNodeViewDto =>
  ({
    runtimeV2Enabled: true,
    runs,
    artifacts: [],
    activeText,
    selection: { revision: selectionRevision },
  }) as unknown as TextGenerationNodeViewDto

const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')

afterEach(() => {
  vi.restoreAllMocks()
  if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator)
  else Reflect.deleteProperty(globalThis, 'navigator')
})

describe('useCanvasImageLifecycleActions', () => {
  it('targets the eligible node run, sends a unique command, and refreshes after success', async () => {
    const order: string[] = []
    const cancelImageGeneration = vi.fn(async () => {
      order.push('cancel')
      return {} as GenerationRun
    })
    const retryImageGeneration = vi.fn(async () => {
      order.push('retry')
      return {} as GenerationRun
    })
    const loadRuns = vi.fn(async () => {
      order.push('refresh')
    })
    const actions = mountHook(() =>
      useCanvasImageLifecycleActions({
        api: {
          cancelImageGeneration,
          retryImageGeneration,
          pinImageArtifact: vi.fn(),
          resumeImageAutoSelection: vi.fn(),
        },
        imageGenerationViews: new Map([
          [
            'image-1',
            imageView([
              run('completed-run', 'succeeded'),
              run('active-run', 'running'),
              run('retryable-run', 'submission_unknown'),
            ]),
          ],
        ]),
        languageRef: { current: 'en' },
        loadRuns,
        onError: vi.fn(),
        workflowId: 'workflow-1',
      }),
    )

    await actions.cancelImageGeneration('image-1')
    expect(cancelImageGeneration).toHaveBeenCalledExactlyOnceWith({
      runId: 'active-run',
      commandId: expect.any(String),
    })
    expect(order).toEqual(['cancel', 'refresh'])

    order.length = 0
    await actions.retryImageGeneration('image-1')
    expect(retryImageGeneration).toHaveBeenCalledExactlyOnceWith({
      sourceRunId: 'retryable-run',
      commandId: expect.any(String),
    })
    expect(order).toEqual(['retry', 'refresh'])
  })

  it('keeps node lifecycle actions silent when no run is eligible', async () => {
    const cancelImageGeneration = vi.fn()
    const retryImageGeneration = vi.fn()
    const loadRuns = vi.fn()
    const actions = mountHook(() =>
      useCanvasImageLifecycleActions({
        api: {
          cancelImageGeneration,
          retryImageGeneration,
          pinImageArtifact: vi.fn(),
          resumeImageAutoSelection: vi.fn(),
        },
        imageGenerationViews: new Map([['image-1', imageView([run('completed-run', 'succeeded')])]]),
        languageRef: { current: 'en' },
        loadRuns,
        onError: vi.fn(),
        workflowId: 'workflow-1',
      }),
    )

    await actions.cancelImageGeneration('missing-node')
    await actions.cancelImageGeneration('image-1')
    await actions.retryImageGeneration('missing-node')
    await actions.retryImageGeneration('image-1')

    expect(cancelImageGeneration).not.toHaveBeenCalled()
    expect(retryImageGeneration).not.toHaveBeenCalled()
    expect(loadRuns).not.toHaveBeenCalled()
  })

  it('pins and resumes against the current selection revision before refreshing', async () => {
    const order: string[] = []
    const pinImageArtifact = vi.fn(async () => {
      order.push('pin')
      return {} as GenerationSelection
    })
    const resumeImageAutoSelection = vi.fn(async () => {
      order.push('resume')
      return {} as GenerationSelection
    })
    const loadRuns = vi.fn(async () => {
      order.push('refresh')
    })
    const actions = mountHook(() =>
      useCanvasImageLifecycleActions({
        api: {
          cancelImageGeneration: vi.fn(),
          retryImageGeneration: vi.fn(),
          pinImageArtifact,
          resumeImageAutoSelection,
        },
        imageGenerationViews: new Map([['image-1', imageView([], 23)]]),
        languageRef: { current: 'en' },
        loadRuns,
        onError: vi.fn(),
        workflowId: 'workflow-1',
      }),
    )

    await actions.pinImageGenerationArtifact('image-1', 'run-1', 'artifact-1')
    expect(pinImageArtifact).toHaveBeenCalledExactlyOnceWith({
      commandId: expect.any(String),
      workflowId: 'workflow-1',
      nodeId: 'image-1',
      runId: 'run-1',
      artifactId: 'artifact-1',
      expectedSelectionRevision: 23,
    })
    expect(order).toEqual(['pin', 'refresh'])

    order.length = 0
    await actions.resumeImageAutoSelection('image-1')
    expect(resumeImageAutoSelection).toHaveBeenCalledExactlyOnceWith({
      commandId: expect.any(String),
      workflowId: 'workflow-1',
      nodeId: 'image-1',
      expectedSelectionRevision: 23,
    })
    expect(order).toEqual(['resume', 'refresh'])
    expect(loadRuns).toHaveBeenCalledTimes(2)
  })

  it('reports API and missing-selection failures without refreshing', async () => {
    const cancelImageGeneration = vi.fn(async () => {
      throw new Error('cancel rejected')
    })
    const pinImageArtifact = vi.fn()
    const loadRuns = vi.fn()
    const onError = vi.fn()
    const actions = mountHook(() =>
      useCanvasImageLifecycleActions({
        api: {
          cancelImageGeneration,
          retryImageGeneration: vi.fn(),
          pinImageArtifact,
          resumeImageAutoSelection: vi.fn(),
        },
        imageGenerationViews: new Map([
          ['image-active', imageView([run('active-run', 'running')])],
          [
            'image-without-selection',
            { runtimeV2Enabled: true, runs: [], artifacts: [] } satisfies ImageGenerationNodeViewDto,
          ],
        ]),
        languageRef: { current: 'en' },
        loadRuns,
        onError,
        workflowId: 'workflow-1',
      }),
    )

    await actions.cancelImageGeneration('image-active')
    await actions.pinImageGenerationArtifact('image-without-selection', 'run-1', 'artifact-1')

    expect(onError).toHaveBeenCalledTimes(2)
    expect(onError.mock.calls.every(([message]) => typeof message === 'string' && message.length > 0)).toBe(true)
    expect(pinImageArtifact).not.toHaveBeenCalled()
    expect(loadRuns).not.toHaveBeenCalled()
  })
})

describe('useCanvasTextLifecycleActions', () => {
  it('targets active and retryable node runs, then refreshes each successful mutation', async () => {
    const cancelTextGeneration = vi.fn(async () => ({}) as GenerationRun)
    const retryTextGeneration = vi.fn(async () => ({}) as GenerationRun)
    const loadRuns = vi.fn(async () => undefined)
    const actions = mountHook(() =>
      useCanvasTextLifecycleActions({
        api: {
          cancelTextGeneration,
          retryTextGeneration,
          pinTextArtifact: vi.fn(),
          resumeTextAutoSelection: vi.fn(),
        },
        languageRef: { current: 'en' },
        loadRuns,
        onError: vi.fn(),
        onToast: vi.fn(),
        textGenerationViews: new Map([
          [
            'text-1',
            textView([
              run('completed-run', 'cancelled'),
              run('active-run', 'submitting'),
              run('retryable-run', 'interrupted'),
            ]),
          ],
        ]),
        workflowId: 'workflow-1',
      }),
    )

    await actions.cancelTextGeneration('text-1')
    expect(cancelTextGeneration).toHaveBeenCalledExactlyOnceWith({
      runId: 'active-run',
      commandId: expect.any(String),
    })

    await actions.retryTextGeneration('text-1')
    expect(retryTextGeneration).toHaveBeenCalledExactlyOnceWith({
      sourceRunId: 'completed-run',
      commandId: expect.any(String),
    })
    expect(loadRuns).toHaveBeenCalledTimes(2)
  })

  it('pins and resumes text selection using the current revision', async () => {
    const order: string[] = []
    const pinTextArtifact = vi.fn(async () => {
      order.push('pin')
      return {} as GenerationSelection
    })
    const resumeTextAutoSelection = vi.fn(async () => {
      order.push('resume')
      return {} as GenerationSelection
    })
    const loadRuns = vi.fn(async () => {
      order.push('refresh')
    })
    const actions = mountHook(() =>
      useCanvasTextLifecycleActions({
        api: {
          cancelTextGeneration: vi.fn(),
          retryTextGeneration: vi.fn(),
          pinTextArtifact,
          resumeTextAutoSelection,
        },
        languageRef: { current: 'en' },
        loadRuns,
        onError: vi.fn(),
        onToast: vi.fn(),
        textGenerationViews: new Map([['text-1', textView([], 'Text', 31)]]),
        workflowId: 'workflow-1',
      }),
    )

    await actions.pinTextArtifact('text-1', 'run-1', 'artifact-1')
    expect(pinTextArtifact).toHaveBeenCalledExactlyOnceWith({
      commandId: expect.any(String),
      workflowId: 'workflow-1',
      nodeId: 'text-1',
      runId: 'run-1',
      artifactId: 'artifact-1',
      expectedSelectionRevision: 31,
    })
    expect(order).toEqual(['pin', 'refresh'])

    order.length = 0
    await actions.resumeTextAutoSelection('text-1')
    expect(resumeTextAutoSelection).toHaveBeenCalledExactlyOnceWith({
      commandId: expect.any(String),
      workflowId: 'workflow-1',
      nodeId: 'text-1',
      expectedSelectionRevision: 31,
    })
    expect(order).toEqual(['resume', 'refresh'])
    expect(loadRuns).toHaveBeenCalledTimes(2)
  })

  it('copies only non-empty active text and reports clipboard failures', async () => {
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { clipboard: { writeText } },
    })
    const onError = vi.fn()
    const onToast = vi.fn()
    const views = new Map<string, TextGenerationNodeViewDto>([
      ['text-1', textView([], 'Artifact-backed text')],
      ['text-empty', textView([], '')],
    ])
    const actions = mountHook(() =>
      useCanvasTextLifecycleActions({
        api: {
          cancelTextGeneration: vi.fn(),
          retryTextGeneration: vi.fn(),
          pinTextArtifact: vi.fn(),
          resumeTextAutoSelection: vi.fn(),
        },
        languageRef: { current: 'en' },
        loadRuns: vi.fn(),
        onError,
        onToast,
        textGenerationViews: views,
        workflowId: 'workflow-1',
      }),
    )

    await actions.copyTextGeneration('text-1')
    await actions.copyTextGeneration('text-empty')
    await actions.copyTextGeneration('missing-node')
    expect(writeText).toHaveBeenCalledExactlyOnceWith('Artifact-backed text')
    expect(onToast).toHaveBeenCalledExactlyOnceWith('Copied.', undefined, 'success')

    writeText.mockRejectedValueOnce(new Error('clipboard rejected'))
    await actions.copyTextGeneration('text-1')
    expect(onError).toHaveBeenCalledTimes(1)
    expect(onError.mock.calls[0]?.[0]).toEqual(expect.any(String))
  })

  it('reports direct run and missing-selection failures without refreshing', async () => {
    const retryTextGeneration = vi.fn(async () => {
      throw new Error('retry rejected')
    })
    const pinTextArtifact = vi.fn()
    const loadRuns = vi.fn()
    const onError = vi.fn()
    const actions = mountHook(() =>
      useCanvasTextLifecycleActions({
        api: {
          cancelTextGeneration: vi.fn(),
          retryTextGeneration,
          pinTextArtifact,
          resumeTextAutoSelection: vi.fn(),
        },
        languageRef: { current: 'en' },
        loadRuns,
        onError,
        onToast: vi.fn(),
        textGenerationViews: new Map([
          [
            'text-without-selection',
            {
              runtimeV2Enabled: true,
              runs: [],
              artifacts: [],
            } satisfies TextGenerationNodeViewDto,
          ],
        ]),
        workflowId: 'workflow-1',
      }),
    )

    await actions.retryTextRun('run-1')
    await actions.pinTextArtifact('text-without-selection', 'run-1', 'artifact-1')

    expect(retryTextGeneration).toHaveBeenCalledExactlyOnceWith({
      sourceRunId: 'run-1',
      commandId: expect.any(String),
    })
    expect(pinTextArtifact).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledTimes(2)
    expect(loadRuns).not.toHaveBeenCalled()
  })
})
