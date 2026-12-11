import { readFileSync } from 'node:fs'
import { encodeWorkflowMaterialMention, type VideoAnnotationPrompt, type VideoTask } from '@hoodmagic/video-core'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { getVideoFrameAspectRatio, getVideoFrameMaxWidth, VideoTaskMessage } from './VideoTaskMessage'

const capturedMenus = vi.hoisted(
  () =>
    [] as Array<{
      label: string
      items: Array<{ id: string; label: string; disabled?: boolean | undefined; onSelect(): void }>
    }>,
)
const mediaWindowBridge = vi.hoisted(() => ({ openChatMediaWindow: vi.fn() }))
vi.mock('../../api', () => ({ getVideoToolApi: () => mediaWindowBridge }))
vi.mock('../ActionMenu', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../ActionMenu')>()
  return {
    ...actual,
    ActionMenu: (props: Parameters<typeof actual.ActionMenu>[0]) => {
      capturedMenus.push({ label: props.label, items: [...props.items] })
      return <actual.ActionMenu {...props} />
    },
  }
})
const menuItem = (label: string, id: string) =>
  [...capturedMenus]
    .reverse()
    .find((menu) => menu.label === label)
    ?.items.find((item) => item.id === id)

const source = readFileSync(new URL('./VideoTaskMessage.tsx', import.meta.url), 'utf8')

const task = (status: VideoTask['status'], overrides: Partial<VideoTask> = {}): VideoTask => ({
  id: 'video-message',
  provider: 'hoodmagic',
  status,
  model: 'seedance-legacy',
  upstreamModel: 'seedance-1-5-pro',
  prompt: 'A complete cinematic prompt that must remain readable.',
  request: {
    provider: 'hoodmagic',
    model: 'seedance-1-5-pro',
    prompt: 'A complete cinematic prompt that must remain readable.',
    mode: 'text_only',
    content: [],
    resolution: '720p',
    ratio: '16:9',
    duration: 5,
    generateAudio: true,
  },
  videoUrl: 'https://media.example/result.mp4',
  createdAt: '2026-07-22T08:00:00.000Z',
  updatedAt: '2026-07-22T08:00:05.000Z',
  ...overrides,
})

const callbacks = () => ({
  onCopy: vi.fn(async () => undefined),
  onDownload: vi.fn(async () => undefined),
  onCancel: vi.fn(async () => undefined),
  onDelete: vi.fn(async () => undefined),
  onError: vi.fn(),
})

const requestOf = (value: VideoTask) => {
  if (!value.request) throw new Error('Missing fixture video request')
  return value.request
}

const renderMessage = (status: VideoTask['status']): string =>
  renderToStaticMarkup(<VideoTaskMessage language="en" task={task(status)} {...callbacks()} />)

const visibleText = (markup: string): string => markup.replace(/<[^>]*>/gu, '')

const buttonMarkup = (markup: string, label: string): string =>
  markup.match(/<button[\s\S]*?<\/button>/gu)?.find((button) => visibleText(button).includes(label)) ?? ''

describe('VideoTaskMessage', () => {
  beforeEach(() => {
    capturedMenus.length = 0
    mediaWindowBridge.openChatMediaWindow.mockReset().mockResolvedValue({ sessionId: 'controlled-window' })
  })

  const annotationPrompt: VideoAnnotationPrompt = {
    schemaVersion: 1,
    bindings: [
      {
        bindingId: 'annotation-late',
        entryId: 'late',
        frameId: 'late-frame',
        sourceRevision: 'source-revision',
        timestamp: 5,
      },
      {
        bindingId: 'annotation-early',
        entryId: 'early',
        frameId: 'early-frame',
        sourceRevision: 'source-revision',
        timestamp: 1,
      },
    ],
  }
  const serializedPrompt = `保留开头，${encodeWorkflowMaterialMention('annotation-late')}修改后帧，${encodeWorkflowMaterialMention('annotation-early')}修改前帧，${encodeWorkflowMaterialMention('annotation-late')}保留末字`
  const readablePrompt = '保留开头，00:05修改后帧，00:01修改前帧，00:05保留末字'

  it.each(['zh', 'en'] as const)(
    'displays annotation references as time in authored order without mutating the request in %s',
    (language) => {
      const original = task('succeeded')
      original.request = { ...requestOf(original), prompt: serializedPrompt, annotationPrompt }
      const before = JSON.stringify(original)
      const markup = renderToStaticMarkup(<VideoTaskMessage language={language} task={original} {...callbacks()} />)
      expect(visibleText(markup)).toContain(readablePrompt)
      expect(markup).not.toContain('{{hoodmagic:')
      expect(markup).not.toContain('@图片')
      expect(markup).not.toContain('@Image')
      expect(JSON.stringify(original)).toBe(before)
    },
  )

  it.each(['request absent', 'request bindings absent'] as const)(
    'uses the matching accepted history snapshot with %s',
    (scenario) => {
      const historical = task('succeeded', {
        prompt: serializedPrompt,
        acceptedRecipe: {
          version: 1,
          inputSnapshot: { prompt: serializedPrompt, references: [] },
          configurationSnapshot: { annotationPrompt },
        },
      })
      if (scenario === 'request absent') delete historical.request
      else historical.request = { ...requestOf(historical), prompt: serializedPrompt }
      const before = JSON.stringify(historical)
      const markup = renderToStaticMarkup(<VideoTaskMessage language="en" task={historical} {...callbacks()} />)
      expect(visibleText(markup)).toContain(readablePrompt)
      expect(markup).not.toContain('{{hoodmagic:')
      expect(JSON.stringify(historical)).toBe(before)
    },
  )

  it.each(['unknown marker', 'malformed marker', 'invalid bindings', 'different history prompt'] as const)(
    'shows an unavailable material instead of guessing a time for %s',
    (scenario) => {
      const original = task('succeeded')
      const marker =
        scenario === 'malformed marker'
          ? '{{hoodmagic:material-ref:%ZZ}}'
          : encodeWorkflowMaterialMention(scenario === 'unknown marker' ? 'annotation-unknown' : 'annotation-late')
      const prompt = `before ${marker} after`
      original.request = {
        ...requestOf(original),
        prompt,
        ...(['unknown marker', 'malformed marker'].includes(scenario)
          ? { annotationPrompt }
          : scenario === 'invalid bindings'
            ? { annotationPrompt: { ...annotationPrompt, schemaVersion: 99 } as unknown as VideoAnnotationPrompt }
            : {}),
      }
      original.acceptedRecipe = {
        version: 1,
        inputSnapshot: { prompt: scenario === 'invalid bindings' ? prompt : serializedPrompt, references: [] },
        configurationSnapshot: { annotationPrompt },
      }
      const markup = renderToStaticMarkup(<VideoTaskMessage language="en" task={original} {...callbacks()} />)
      expect(visibleText(markup)).toContain('before @Material after')
      expect(markup).not.toContain('{{hoodmagic:')
      expect(markup).not.toContain('00:05')
    },
  )

  it('prefers explicit request bindings over a conflicting accepted history snapshot', () => {
    const original = task('succeeded')
    original.request = { ...requestOf(original), prompt: serializedPrompt, annotationPrompt }
    original.acceptedRecipe = {
      version: 1,
      inputSnapshot: { prompt: serializedPrompt, references: [] },
      configurationSnapshot: {
        annotationPrompt: {
          ...annotationPrompt,
          bindings: annotationPrompt.bindings.map((binding) => ({ ...binding, timestamp: 99 })),
        },
      },
    }
    const markup = renderToStaticMarkup(<VideoTaskMessage language="en" task={original} {...callbacks()} />)
    expect(visibleText(markup)).toContain(readablePrompt)
    expect(markup).not.toContain('01:39')
  })

  it('keeps an ordinary historical prompt verbatim even when a different accepted prompt exists', () => {
    const prompt = 'Keep @图片1, 00:05 and all ordinary historical text.\nSecond line.'
    const original = task('succeeded', {
      prompt,
      acceptedRecipe: {
        version: 1,
        inputSnapshot: { prompt: serializedPrompt, references: [] },
        configurationSnapshot: { annotationPrompt },
      },
    })
    delete original.request
    const markup = renderToStaticMarkup(<VideoTaskMessage language="en" task={original} {...callbacks()} />)
    expect(visibleText(markup)).toContain(prompt)
  })

  it.each(['zh', 'en'] as const)(
    'adds the clicked video to Canvas by exact task/project identity without changing edit actions in %s',
    (language) => {
      const onAddChatResultToCanvas = vi.fn()
      const clickedTask = task('succeeded', { id: 'clicked-video', conversationId: 'clicked-chat' })
      renderToStaticMarkup(
        <VideoTaskMessage
          language={language}
          task={task('succeeded', { id: 'other-video', conversationId: 'other-chat' })}
          onAddChatResultToCanvas={onAddChatResultToCanvas}
          {...callbacks()}
        />,
      )
      renderToStaticMarkup(
        <VideoTaskMessage
          language={language}
          task={clickedTask}
          onAddChatResultToCanvas={onAddChatResultToCanvas}
          {...callbacks()}
        />,
      )
      const menuLabel = language === 'zh' ? '视频更多操作' : 'More video actions'
      const resultMenu = [...capturedMenus].reverse().find((menu) => menu.label === menuLabel)
      expect(resultMenu?.items.map((item) => item.id)).toEqual(['edit', 'extend', 'canvas'])
      expect(resultMenu?.items.map((item) => item.label)).toEqual(
        language === 'zh' ? ['编辑视频', '延长视频', '添加到画板'] : ['Edit video', 'Extend video', 'Add to Canvas'],
      )
      expect(menuItem(menuLabel, 'copy')).toBeUndefined()
      const add = menuItem(menuLabel, 'canvas')
      expect(add?.label).toBe(language === 'zh' ? '添加到画板' : 'Add to Canvas')
      add?.onSelect()
      expect(onAddChatResultToCanvas).toHaveBeenCalledExactlyOnceWith({
        source: { kind: 'video_task', workspaceItemId: 'clicked-chat', taskId: 'clicked-video' },
        mediaKind: 'video',
        title: language === 'zh' ? '视频结果' : 'Video result',
      })
      expect(mediaWindowBridge.openChatMediaWindow).not.toHaveBeenCalled()
    },
  )

  it.each(['unbound project', 'missing result', 'unfinished task'] as const)(
    'does not offer Canvas transfer for %s',
    (scenario) => {
      const onAddChatResultToCanvas = vi.fn()
      const sourceTask = task(scenario === 'unfinished task' ? 'running' : 'succeeded', {
        conversationId: 'bound-chat',
      })
      if (scenario === 'unbound project') delete sourceTask.conversationId
      if (scenario === 'missing result') delete sourceTask.videoUrl
      renderToStaticMarkup(
        <VideoTaskMessage
          language="en"
          task={sourceTask}
          onAddChatResultToCanvas={onAddChatResultToCanvas}
          {...callbacks()}
        />,
      )
      expect(menuItem('More video actions', 'canvas')).toBeUndefined()
      expect(onAddChatResultToCanvas).not.toHaveBeenCalled()
    },
  )

  it('keeps edit and extend in order when no Canvas transfer handler is provided', () => {
    renderToStaticMarkup(
      <VideoTaskMessage language="en" task={task('succeeded', { conversationId: 'bound-chat' })} {...callbacks()} />,
    )
    const menu = [...capturedMenus].reverse().find((entry) => entry.label === 'More video actions')
    expect(menu?.items.map((item) => item.id)).toEqual(['edit', 'extend'])
  })

  it.each(['unbound project', 'running', 'failed', 'cancelled', 'unknown'] as const)(
    'hides the empty result menu for %s while retaining the video and download',
    (scenario) => {
      const result = task(scenario === 'unbound project' ? 'succeeded' : scenario, { conversationId: 'bound-chat' })
      if (scenario === 'unbound project') delete result.conversationId
      const markup = renderToStaticMarkup(
        <VideoTaskMessage language="en" task={result} onAddChatResultToCanvas={vi.fn()} {...callbacks()} />,
      )
      expect(markup).not.toContain('More video actions')
      expect(menuItem('More video actions', 'copy')).toBeUndefined()
      expect(markup).toContain('src="https://media.example/result.mp4"')
      expect(markup).toContain('generation-media-download')
    },
  )

  it('retains all available actions for a durable local result after its provider URL expires', () => {
    const localResult = task('succeeded', {
      conversationId: 'bound-chat',
      localFileUrl: 'file:///C:/results/saved-local-result.mp4',
      localSaveStatus: 'saved',
    })
    delete localResult.videoUrl
    renderToStaticMarkup(
      <VideoTaskMessage language="en" task={localResult} onAddChatResultToCanvas={vi.fn()} {...callbacks()} />,
    )
    const menu = [...capturedMenus].reverse().find((entry) => entry.label === 'More video actions')
    expect(menu?.items.map((item) => item.id)).toEqual(['edit', 'extend', 'canvas'])
  })

  it('opens edit by the exact task/project identity without mutating the main composer or generating', async () => {
    const actions = callbacks()
    renderToStaticMarkup(
      <VideoTaskMessage
        language="en"
        task={task('succeeded', { conversationId: 'bound-chat-project' })}
        {...actions}
      />,
    )
    menuItem('More video actions', 'edit')?.onSelect()
    await vi.waitFor(() => expect(mediaWindowBridge.openChatMediaWindow).toHaveBeenCalledTimes(1))
    expect(mediaWindowBridge.openChatMediaWindow).toHaveBeenCalledWith({
      workspaceItemId: 'bound-chat-project',
      source: { kind: 'video_task', taskId: 'video-message' },
      initialMode: 'edit',
    })
    expect(actions.onDownload).not.toHaveBeenCalled()
    expect(actions.onError).not.toHaveBeenCalled()
    expect(source).not.toContain("operation: 'edit'")
  })

  it('deduplicates an in-flight window opening and reports a failed opening without fallback source', async () => {
    let rejectOpen: ((reason: Error) => void) | undefined
    mediaWindowBridge.openChatMediaWindow.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectOpen = reject
        }),
    )
    const actions = callbacks()
    renderToStaticMarkup(
      <VideoTaskMessage
        language="en"
        task={task('succeeded', { conversationId: 'bound-chat-project' })}
        {...actions}
      />,
    )
    const edit = menuItem('More video actions', 'edit')
    expect(edit).toBeDefined()
    edit?.onSelect()
    edit?.onSelect()
    expect(mediaWindowBridge.openChatMediaWindow).toHaveBeenCalledTimes(1)
    rejectOpen?.(new Error('RAW_PRIVATE_URI'))
    await vi.waitFor(() => expect(actions.onError).toHaveBeenCalledTimes(1))
    expect(actions.onError).toHaveBeenCalledWith(
      'Could not open the media window. Check the original project and media in task history.',
    )
    expect(actions.onError.mock.calls.flat().join(' ')).not.toContain('RAW_PRIVATE_URI')
    expect(actions.onDownload).not.toHaveBeenCalled()
  })

  it('locates the exact task/project in history using an identity event', () => {
    const dispatchEvent = vi.fn()
    vi.stubGlobal('window', { dispatchEvent })
    try {
      renderToStaticMarkup(
        <VideoTaskMessage language="en" task={task('unknown', { conversationId: 'bound-chat' })} {...callbacks()} />,
      )
      menuItem('More message actions', 'history')?.onSelect()
      expect(dispatchEvent).toHaveBeenCalledTimes(1)
      const event = dispatchEvent.mock.calls[0]?.[0] as CustomEvent
      expect(event.type).toBe('hoodmagic:open-task-history')
      expect(event.detail).toEqual({ workspaceItemId: 'bound-chat', taskId: 'video-message' })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it.each(['succeeded', 'failed', 'cancelled', 'unknown'] as const)(
    'does not present a %s task with no video as an active pending result',
    (status) => {
      const missing = task(status)
      delete missing.videoUrl
      const markup = renderToStaticMarkup(<VideoTaskMessage language="en" task={missing} {...callbacks()} />)
      expect(markup).not.toContain('Queued or generating')
      expect(markup).not.toContain('<video')
      expect(markup).toContain(
        status === 'succeeded'
          ? 'original video is unavailable'
          : status === 'unknown'
            ? 'acceptance is unknown'
            : 'no available video result',
      )
      expect(markup).not.toContain('generation-media-download')
    },
  )

  it.each(['16:9', '9:16', '3:4'] as const)(
    'retains %s ratio in folded pending and original media previews',
    (ratio) => {
      const base = task('queued')
      const request = base.request
      if (!request) throw new Error('Missing fixture video request')
      const pendingTask = { ...base, request: { ...request, ratio } }
      delete pendingTask.videoUrl
      const pending = renderToStaticMarkup(<VideoTaskMessage language="en" task={pendingTask} {...callbacks()} />)
      expect(pending).toContain(`data-video-ratio="${ratio}"`)
      expect(pending).toContain('class="video-placeholder"')
      const completed = renderToStaticMarkup(
        <VideoTaskMessage
          language="en"
          task={{ ...base, status: 'succeeded', request: { ...request, ratio } }}
          {...callbacks()}
        />,
      )
      expect(completed).toContain(`data-video-ratio="${ratio}"`)
      expect(completed).toContain('class="video-preview result-video-card"')
      expect(completed).toContain('src="https://media.example/result.mp4"')
    },
  )
  it.each(['zh', 'en'] as const)('localizes third-party route failures without raw data in %s', (language) => {
    const markup = renderToStaticMarkup(
      <VideoTaskMessage
        task={task('failed', {
          error: { code: 'video_task_route_changed', message: 'RAW_SECRET https://private.example/' },
        })}
        language={language}
        {...callbacks()}
      />,
    )
    expect(markup).toContain(language === 'zh' ? '原连接' : 'original connection')
    expect(markup).not.toContain('RAW_SECRET')
    expect(markup).not.toContain('private.example')
  })
  it('renders full prompt and four concise parameters before the independent inline player', () => {
    const markup = renderMessage('succeeded')
    const promptIndex = markup.indexOf('generation-message-entry__prompt')
    const metadataIndex = markup.indexOf('generation-message-entry__metadata')
    const videoIndex = markup.indexOf('<video')

    expect(promptIndex).toBeGreaterThanOrEqual(0)
    expect(metadataIndex).toBeGreaterThan(promptIndex)
    expect(videoIndex).toBeGreaterThan(metadataIndex)
    expect(markup).toContain('A complete cinematic prompt that must remain readable.')
    expect(markup).toContain('seedance-1-5-pro')
    expect(markup).toContain('5s')
    expect(markup).toContain('16:9')
    expect(markup).toContain('720p')
    expect(markup).not.toContain('Audio on')
    expect(markup).toContain('class="chat-inline-video"')
    expect(markup).toContain('aria-label="Play video"')
    expect(markup).toContain('aria-label="Video playback position"')
    expect(markup).toContain('aria-label="Video volume"')
    expect(markup).toContain('aria-label="Open preview"')
    expect(markup).not.toContain('controls=""')
    expect(source).not.toContain('<MediaViewer')
    expect(source).toContain("source: { kind: 'video_task', taskId: task.id }")
    expect(markup).not.toContain('<details')
    expect(markup).not.toContain('<time')
  })

  it('shows delete only for terminal messages and cancel only while cancellable', () => {
    expect(renderMessage('succeeded')).toContain('More message actions')
    expect(menuItem('More message actions', 'delete')?.label).toBe('Delete message')
    expect(visibleText(renderMessage('succeeded'))).not.toContain('Cancel')
    expect(visibleText(renderMessage('running'))).toContain('Cancel')
    expect(visibleText(renderMessage('running'))).not.toContain('Delete message')
    expect(source).toContain('window.confirm(copy.generate.messageStream.confirmDelete)')
    expect(source).toContain('onDelete(task.id)')
  })

  it('hides stale errors after success and keeps safe terminal errors visible', () => {
    const stale = renderToStaticMarkup(
      <VideoTaskMessage
        language="en"
        task={task('succeeded', { error: { message: 'Stale safe error.' } })}
        {...callbacks()}
      />,
    )
    const failed = renderToStaticMarkup(
      <VideoTaskMessage
        language="en"
        task={task('failed', { error: { message: 'Current safe error.' } })}
        {...callbacks()}
      />,
    )
    expect(stale).not.toContain('Stale safe error.')
    expect(failed).toContain('Task submission failed.')
    expect(failed).not.toContain('Current safe error.')
  })

  it('announces while the provider result is being saved locally', () => {
    const markup = renderToStaticMarkup(
      <VideoTaskMessage language="en" task={task('succeeded', { localSaveStatus: 'pending' })} {...callbacks()} />,
    )

    expect(markup).toContain('<output')
    expect(markup).toContain('aria-live="polite"')
    expect(markup).toContain('Saving result locally…')
  })

  it('shows a safe retryable message when local saving fails', () => {
    const markup = renderToStaticMarkup(
      <VideoTaskMessage
        language="en"
        task={task('succeeded', {
          localSaveStatus: 'failed',
          localSaveError: { message: 'secret-token-from-provider-response' },
        })}
        {...callbacks()}
      />,
    )

    expect(markup).toContain('Local save failed. Retry while the provider result is available.')
    expect(markup).toContain('Retry local save')
    expect(markup).not.toContain('secret-token-from-provider-response')
    expect(buttonMarkup(markup, 'Retry local save')).not.toContain('disabled=""')
  })

  it('prefers the durable local file for preview', () => {
    const markup = renderToStaticMarkup(
      <VideoTaskMessage
        language="en"
        task={task('succeeded', {
          localFilePath: 'C:\\results\\saved-local-result.mp4',
          localFileUrl: 'file:///C:/results/saved-local-result.mp4',
          localSaveStatus: 'saved',
        })}
        {...callbacks()}
      />,
    )

    expect(markup).toContain('src="file:///C:/results/saved-local-result.mp4"')
    expect(markup).not.toContain('src="https://media.example/result.mp4"')
  })

  it('allows downloading a saved local file when the provider URL is gone', () => {
    const localOnlyTask = task('succeeded', {
      localFilePath: 'C:\\results\\saved-local-result.mp4',
      localFileUrl: 'file:///C:/results/saved-local-result.mp4',
      localSaveStatus: 'saved',
    })
    delete localOnlyTask.videoUrl
    const markup = renderToStaticMarkup(<VideoTaskMessage language="en" task={localOnlyTask} {...callbacks()} />)

    expect(markup).toMatch(/aria-label="Download"[^>]*title="Download"/u)
  })

  it.each([
    ['16:9', '16 / 9', 480],
    ['9:16', '9 / 16', 180],
    ['1:1', '1 / 1', 288],
    ['4:3', '4 / 3', 427],
    ['3:4', '3 / 4', 240],
    ['21:9', '21 / 9', 480],
  ] as const)('preserves %s media as %s within %dpx', (ratio, aspectRatio, maxWidth) => {
    expect(getVideoFrameAspectRatio(ratio)).toBe(aspectRatio)
    expect(getVideoFrameMaxWidth(ratio)).toBe(maxWidth)
  })

  it('uses adaptive output dimensions and falls back safely', () => {
    expect(getVideoFrameAspectRatio('adaptive', { width: 1080, height: 1920 })).toBe('1080 / 1920')
    expect(getVideoFrameMaxWidth('adaptive', { width: 1080, height: 1920 })).toBe(180)
    expect(getVideoFrameAspectRatio(undefined)).toBe('16 / 9')
    expect(getVideoFrameAspectRatio('16:9', { width: 1080, height: 1920 })).toBe('1080 / 1920')
  })
})
