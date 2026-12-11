import type { VideoAnnotationSaveRequest } from '@hoodmagic/video-core'
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatMediaWindowApi, ChatMediaWindowSession } from '../../../../shared/ipc/chatMediaWindow'
import { ImageMaskEditor } from '../../components/generation/ImageMaskEditor'
import { MediaViewerContent } from '../../components/generation/MediaViewerContent'
import { VideoAdvancedEditor, type VideoAdvancedEditorProps } from '../../components/generation/VideoAdvancedEditor'
import { MediaWindowApp } from './MediaWindowApp'

// Node-only regression of the host's actual callbacks and feedback JSX.
// Schedule hooks without mounting child editors or starting a competing Electron.
const hooks = vi.hoisted(() => ({
  cursor: 0,
  slots: [] as Array<{ value?: unknown; deps?: readonly unknown[] | undefined; cleanup?: (() => void) | undefined }>,
  effects: [] as Array<() => void>,
}))
vi.mock('react', async (original) => {
  const actual = await original<typeof import('react')>()
  const slot = () => {
    const index = hooks.cursor++
    hooks.slots[index] ??= {}
    return hooks.slots[index]
  }
  const changed = (left: readonly unknown[] | undefined, right: readonly unknown[] | undefined) =>
    !left || !right || left.length !== right.length || left.some((value, index) => !Object.is(value, right[index]))
  const memo = (create: () => unknown, deps: readonly unknown[]) => {
    const current = slot()
    if (changed(current.deps, deps)) {
      current.value = create()
      current.deps = deps
    }
    return current.value
  }
  return {
    ...actual,
    useState: (initial: unknown) => {
      const current = slot()
      if (!Object.hasOwn(current, 'value')) current.value = typeof initial === 'function' ? initial() : initial
      return [
        current.value,
        (value: unknown) => {
          current.value = typeof value === 'function' ? value(current.value) : value
        },
      ]
    },
    useRef: (initial: unknown) => {
      const current = slot()
      current.value ??= { current: initial }
      return current.value
    },
    useEffect: (effect: () => undefined | (() => void), deps?: readonly unknown[]) => {
      const current = slot()
      if (changed(current.deps, deps)) {
        current.deps = deps
        hooks.effects.push(() => {
          current.cleanup?.()
          current.cleanup = effect()
        })
      }
    },
    useMemo: memo,
    useCallback: (callback: unknown, deps: readonly unknown[]) => memo(() => callback, deps),
  }
})
vi.mock('../../hooks/useModalFocus', () => ({ useModalFocus: () => {} }))
vi.mock('../../components/generation/ImageMaskEditor', () => ({ ImageMaskEditor: () => null }))
vi.mock('../../components/generation/MediaViewerContent', () => ({ MediaViewerContent: () => null }))
vi.mock('../../components/generation/VideoAdvancedEditor', () => ({ VideoAdvancedEditor: () => null }))

const settle = async () => {
  for (let index = 0; index < 8; ++index) await Promise.resolve()
}
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}
function element<T>(node: ReactNode, type: unknown): ReactElement<T> | undefined {
  if (!isValidElement<{ children?: ReactNode }>(node)) return undefined
  if (node.type === type) return node as ReactElement<T>
  return Children.toArray(node.props.children)
    .map((child) => element<T>(child, type))
    .find(Boolean)
}
function requiredElement<T>(node: ReactNode, type: unknown): ReactElement<T> {
  const result = element<T>(node, type)
  if (!result) throw Error('Required media-window element is missing')
  return result
}
type ViewerProps = {
  status: ReactNode
  onDownload(): void
  onEdit(): void
  onMediaError(): void
  onMediaLoaded(): void
  downloadBusy: boolean
}
type EditorProps = {
  onSaveDraft(value: { prompt: string }): Promise<void>
  onSubmit(value: { prompt: string }): Promise<void>
  onDirtyChanged(dirty: boolean): void
  onCancel(): void
}
function namedButton(node: ReactNode, name: string): ReactElement<{ onClick(): Promise<void> }> | undefined {
  if (!isValidElement<{ children?: ReactNode }>(node)) return undefined
  if (node.type === 'button' && node.props.children === name) return node as ReactElement<{ onClick(): Promise<void> }>
  return Children.toArray(node.props.children)
    .map((child) => namedButton(child, name))
    .find(Boolean)
}
function fixture(): ChatMediaWindowSession {
  return {
    sessionId: 'feedback-session-A',
    draftRevision: 0,
    workspaceItemId: 'original-chat',
    source: { kind: 'image_artifact', artifactId: 'original-image' },
    kind: 'image',
    title: 'Exact original image',
    mediaUrl: 'hoodmagic-image://artifact/original-image',
    language: 'en',
    theme: 'dark',
    mode: 'preview',
    availability: 'available',
    originalModelConfigId: 'image-edit',
    models: [
      {
        mediaKind: 'image',
        modelConfigId: 'image-edit',
        readiness: 'ready',
        surfaces: { chat: 'ready', canvas: 'ready' },
        display: { groupLabel: 'Original provider', modelLabel: 'Editing image model' },
        capabilities: {
          textToImage: true,
          referenceImage: true,
          maskedEdit: true,
          maxReferenceImages: 1,
          supportedSizes: ['auto'],
          supportedFormats: ['png'],
          supportedQualities: ['auto'],
          maxOutputCount: 1,
        },
      },
    ],
    submission: { status: 'idle' },
  }
}
function mount(overrides: Partial<ChatMediaWindowApi> = {}, initial = fixture()) {
  let session = structuredClone(initial)
  let listener: ((value: ChatMediaWindowSession) => void) | undefined
  const api = {
    readSession: vi.fn(async () => structuredClone(session)),
    listAssets: vi.fn(async () => []),
    onSessionChanged: vi.fn((callback) => {
      listener = callback
      return () => {
        listener = undefined
      }
    }),
    onPlaybackChanged: vi.fn(() => () => {}),
    notifyPlayback: vi.fn(async () => {}),
    markDraftChanged: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
    download: vi.fn(async () => ({ cancelled: true })),
    setMode: vi.fn(async ({ mode }) => {
      session = { ...session, mode }
      return structuredClone(session)
    }),
    saveDraft: vi.fn(async ({ draft }) => {
      session = { ...session, draft }
      return structuredClone(session)
    }),
    submit: vi.fn(async () => ({ status: 'accepted' as const, taskId: 'edit-task' })),
    ...overrides,
  } as ChatMediaWindowApi
  let tree: ReactNode
  const render = () => {
    hooks.cursor = 0
    tree = MediaWindowApp({ api })
    const effects = hooks.effects.splice(0)
    for (const effect of effects) effect()
    return tree
  }
  const viewer = () => requiredElement<ViewerProps>(tree, MediaViewerContent).props
  const editor = () => requiredElement<EditorProps>(tree, ImageMaskEditor).props
  const videoEditor = () => requiredElement<VideoAdvancedEditorProps>(tree, VideoAdvancedEditor).props
  const feedback = () => {
    render()
    const preview = element<ViewerProps>(tree, MediaViewerContent)
    if (preview) return renderToStaticMarkup(preview.props.status)
    const region = element<{ children?: ReactNode }>(tree, 'div')
    const find = (node: ReactNode): ReactNode => {
      if (!isValidElement<{ className?: string; children?: ReactNode }>(node)) return undefined
      if (node.props.className === 'media-window__feedback') return node.props.children
      return Children.toArray(node.props.children).map(find).find(Boolean)
    }
    return renderToStaticMarkup(find(region ?? tree))
  }
  const publish = (patch: Partial<ChatMediaWindowSession>) => {
    session = { ...session, ...patch }
    listener?.(structuredClone(session))
    render()
  }
  render()
  return { api, render, viewer, editor, videoEditor, feedback, publish, session: () => session }
}

beforeEach(() => {
  hooks.cursor = 0
  hooks.slots = []
  hooks.effects = []
  vi.stubGlobal('document', { documentElement: { dataset: {}, lang: '' }, title: '' })
  vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() })
})
afterEach(() => {
  for (const slot of hooks.slots) slot.cleanup?.()
  vi.unstubAllGlobals()
})

function videoFixture(): ChatMediaWindowSession {
  const source = { kind: 'video_task' as const, taskId: 'exact-original-video' }
  return {
    ...fixture(),
    kind: 'video',
    source,
    primarySource: source,
    mediaUrl: 'hoodmagic-media://artifact/exact-original-video',
    mode: 'edit',
    originalModelConfigId: 'missing-model',
    models: [],
    durationSeconds: 4,
  }
}

const annotationReference = { id: 'saved-annotation', version: 1, sourceRevision: 'original-revision' }
function annotationRequest(): VideoAnnotationSaveRequest {
  return {
    source: { kind: 'video_task', taskId: 'exact-original-video' },
    keyframes: [
      { frameId: 'captured-frame', entryId: 'authored-frame', objects: [], description: 'Keep this frame description' },
    ],
  }
}

describe('video-window editing saves local annotations through its target boundary', () => {
  it.each(['en', 'zh'] as const)('opens with no model or generation controls in %s', async (language) => {
    const h = mount({}, { ...videoFixture(), language })
    await settle()
    const tree = h.render()
    expect(renderToStaticMarkup(tree)).not.toContain(language === 'zh' ? '主素材已绑定' : 'Primary source bound')
    expect(h.feedback()).toBe('')
    expect(h.videoEditor().onGenerate).toBeUndefined()
    expect(h.videoEditor().parameterControls).toBeUndefined()
    expect(h.videoEditor().fieldIssues).toBeUndefined()
    expect(h.videoEditor().saveDisabled).toBe(false)
    expect(h.videoEditor().draft.modelConfigId).toBe('')
    expect(h.api.submit).not.toHaveBeenCalled()
    expect(h.api.saveDraft).not.toHaveBeenCalled()
  })

  it('saves a description without a model and closes only after the pinned target acknowledges it', async () => {
    const saveTarget = vi.fn<ChatMediaWindowApi['saveVideoAnnotationTarget']>(async (request) => ({
      operationId: request.operationId,
      document: annotationReference,
      materials: [],
      targetRevision: 1,
    }))
    const h = mount({ saveVideoAnnotationTarget: saveTarget }, videoFixture())
    await settle()
    h.render()
    const editor = h.videoEditor()
    if (!editor.api) throw Error('Native annotation API missing')
    const request = annotationRequest()
    const reference = await editor.api.saveVideoAnnotationDocument(request)
    expect(saveTarget).toHaveBeenCalledOnce()
    expect(saveTarget).toHaveBeenCalledWith({
      operationId: expect.any(String),
      annotation: request,
    })
    expect(h.api.close).not.toHaveBeenCalled()
    await editor.onSave({ ...editor.draft, annotationDocument: reference })
    expect(h.api.markDraftChanged).toHaveBeenCalledWith({ dirty: false })
    expect(h.api.close).toHaveBeenCalledOnce()
    expect(h.api.saveDraft).not.toHaveBeenCalled()
    expect(h.api.submit).not.toHaveBeenCalled()
  })

  it('keeps authored content and retries a failed target save with the same operation and expected revision', async () => {
    const previous = { ...annotationReference, version: 7 }
    const original = videoFixture()
    const initial: ChatMediaWindowSession = {
      ...original,
      draft: {
        kind: 'video',
        operationDraft: {
          source: { kind: 'video_task', taskId: 'exact-original-video' },
          modelConfigId: '',
          prompt: 'Preserved parent prompt',
          duration: -1,
          resolution: '720p',
          aspectRatio: 'adaptive',
          outputFormat: 'mp4',
          direction: 'forward',
          annotationDocument: previous,
        },
      },
    }
    const saveTarget = vi
      .fn<ChatMediaWindowApi['saveVideoAnnotationTarget']>()
      .mockRejectedValueOnce(Error('Private target conflict'))
      .mockImplementationOnce(async (request) => ({
        operationId: request.operationId,
        document: { ...annotationReference, version: 8 },
        materials: [],
        targetRevision: 2,
      }))
    const h = mount({ saveVideoAnnotationTarget: saveTarget }, initial)
    await settle()
    h.render()
    const editor = h.videoEditor()
    if (!editor.api) throw Error('Native annotation API missing')
    const request = { ...annotationRequest(), previous }
    await expect(editor.api.saveVideoAnnotationDocument(request)).rejects.toThrow('Private target conflict')
    expect(h.api.close).not.toHaveBeenCalled()
    expect(h.session().draft).toEqual(initial.draft)
    expect(h.videoEditor().draft.prompt).toBe('Preserved parent prompt')
    const reference = await editor.api.saveVideoAnnotationDocument(request)
    expect(saveTarget.mock.calls[1]?.[0]).toEqual(saveTarget.mock.calls[0]?.[0])
    expect(saveTarget.mock.calls[0]?.[0].expectedAnnotationDocument).toEqual(previous)
    expect(saveTarget.mock.calls[0]?.[0].annotation.keyframes[0]?.description).toBe('Keep this frame description')
    await editor.onSave({ ...editor.draft, annotationDocument: reference })
    expect(h.api.close).toHaveBeenCalledOnce()
    expect(h.api.saveDraft).not.toHaveBeenCalled()
    expect(h.api.submit).not.toHaveBeenCalled()
  })

  it('keeps original recovery and acceptance-unknown status visible without exposing resubmission', async () => {
    const h = mount(
      {},
      {
        ...videoFixture(),
        availability: 'local_save_failed',
        submission: { status: 'acceptance_unknown', taskId: 'existing-uncertain-task' },
        savedDraftSourceChanged: true,
      },
    )
    await settle()
    h.render()
    expect(h.feedback()).toContain('Download can recover the original without generating again.')
    expect(h.feedback()).toContain('Acceptance unknown.')
    expect(h.feedback()).toContain('Your previous draft is preserved.')
    expect(h.videoEditor().onGenerate).toBeUndefined()
    expect(h.api.submit).not.toHaveBeenCalled()
    expect(h.api.saveDraft).not.toHaveBeenCalled()
    h.publish({ language: 'zh' })
    expect(h.feedback()).toContain('下载将尝试恢复原件，不会重新生成')
    expect(h.feedback()).toContain('受理未知')
  })

  it.each(['accepted', 'failed', 'acceptance_unknown'] as const)(
    'displays the legacy video task status once without a window-generation action: %s',
    async (status) => {
      const h = mount({}, { ...videoFixture(), submission: { status } })
      await settle()
      h.render()
      const feedback = h.feedback()
      expect(feedback.match(/<p /g)).toHaveLength(1)
      expect(feedback).toContain(
        status === 'accepted' ? 'Task accepted.' : status === 'failed' ? 'Submission failed.' : 'Acceptance unknown.',
      )
      expect(h.videoEditor().onGenerate).toBeUndefined()
      expect(h.api.submit).not.toHaveBeenCalled()
      expect(h.api.saveDraft).not.toHaveBeenCalled()
      h.publish({ language: 'zh' })
      expect(h.feedback().match(/<p /g)).toHaveLength(1)
    },
  )

  it('keeps source-invalid and preview-read failures actionable', async () => {
    const h = mount({}, { ...videoFixture(), mode: 'preview', availability: 'missing' })
    await settle()
    h.render()
    h.viewer().onMediaError()
    expect(h.feedback()).toContain('Original missing.')
    expect(h.feedback()).toContain('Preview could not be loaded.')
    h.publish({ availability: 'available', primarySource: { kind: 'video_task', taskId: 'changed-original' } })
    expect(h.feedback()).toContain('The primary video is unavailable. Reopen the original result.')
    expect(h.api.submit).not.toHaveBeenCalled()
  })
})

describe('media-window feedback follows current language without changing its source or operation', () => {
  it.each([true, false])('rerenders completed cancelled=%s download in both languages', async (cancelled) => {
    const h = mount({ download: vi.fn(async () => ({ cancelled })) })
    await settle()
    h.render()
    h.viewer().onDownload()
    await settle()
    expect(h.feedback()).toContain(cancelled ? 'Save cancelled.' : 'Original saved.')
    h.publish({ language: 'zh', theme: 'light' })
    expect(h.feedback()).toContain(cancelled ? '已取消保存。' : '原件已保存。')
    expect(h.feedback()).not.toContain(cancelled ? 'Save cancelled.' : 'Original saved.')
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(document.documentElement.lang).toBe('zh-CN')
    h.publish({ language: 'en', theme: 'dark' })
    expect(h.feedback()).toContain(cancelled ? 'Save cancelled.' : 'Original saved.')
    expect(h.api.download).toHaveBeenCalledTimes(1)
    expect(h.api.submit).not.toHaveBeenCalled()
  })

  it.each([true, false])(
    'a late cancelled=%s download uses the language at render, not at click',
    async (cancelled) => {
      const pending = deferred<{ cancelled: boolean }>()
      const h = mount({ download: vi.fn(() => pending.promise) })
      await settle()
      h.render()
      h.viewer().onDownload()
      h.publish({ language: 'zh', theme: 'light' })
      expect(h.viewer().downloadBusy).toBe(true)
      pending.resolve({ cancelled })
      await settle()
      expect(h.feedback()).toContain(cancelled ? '已取消保存。' : '原件已保存。')
      expect(h.feedback()).not.toContain(cancelled ? 'Save cancelled.' : 'Original saved.')
      expect(h.viewer().downloadBusy).toBe(false)
      expect(h.api.download).toHaveBeenCalledTimes(1)
    },
  )

  it('download errors and media decode errors relocalize, including late rejection', async () => {
    const pending = deferred<{ cancelled: boolean }>()
    const h = mount({ download: vi.fn(() => pending.promise) })
    await settle()
    h.render()
    h.viewer().onMediaError()
    expect(h.feedback()).toContain('Preview could not be loaded.')
    h.viewer().onDownload()
    h.publish({ language: 'zh' })
    pending.reject(Error('DO NOT SHOW raw provider/path detail'))
    await settle()
    expect(h.feedback()).toContain('下载或本地保存恢复失败')
    expect(h.feedback()).toContain('预览读取失败')
    expect(h.feedback()).not.toContain('DO NOT SHOW')
    h.publish({ language: 'en' })
    expect(h.feedback()).toContain('Download or local-save recovery failed.')
    expect(h.feedback()).toContain('Preview could not be loaded.')
    h.viewer().onMediaLoaded()
    expect(h.feedback()).not.toContain('Preview could not be loaded.')
    expect(h.feedback()).toContain('Download or local-save recovery failed.')
  })

  it('a late mode failure remains the same semantic error after language switches', async () => {
    const pending = deferred<ChatMediaWindowSession>()
    const h = mount({ setMode: vi.fn(() => pending.promise) })
    await settle()
    h.render()
    h.viewer().onEdit()
    h.publish({ language: 'zh' })
    pending.reject(Error('private Main error'))
    await settle()
    expect(h.feedback()).toContain('当前来源不可编辑')
    h.publish({ language: 'en' })
    expect(h.feedback()).toContain('This source cannot be edited.')
    expect(h.feedback()).not.toContain('private Main error')
  })

  it('saved drafts and accepted submission notices rerender without saving or generating again', async () => {
    const h = mount({}, { ...fixture(), mode: 'edit' })
    await settle()
    h.render()
    await h.editor().onSaveDraft({ prompt: 'Authored changes' })
    expect(h.feedback()).toContain('Draft saved. No task was generated.')
    h.publish({ language: 'zh' })
    expect(h.feedback()).toContain('草稿已保存，未生成新任务。')
    expect(h.api.saveDraft).toHaveBeenCalledTimes(1)
    expect(h.api.submit).not.toHaveBeenCalled()
    await h.editor().onSubmit({ prompt: 'Authored changes' })
    expect(h.feedback()).toContain('编辑任务已提交')
    h.publish({ language: 'en' })
    expect(h.feedback()).toContain('Edit submitted.')
    expect(h.feedback()).not.toContain('编辑任务已提交')
    expect(h.api.submit).toHaveBeenCalledTimes(1)
  })

  it('a late save response cannot revert a newer language/theme event or its saved feedback', async () => {
    const initial = { ...fixture(), mode: 'edit' as const }
    const pending = deferred<ChatMediaWindowSession>()
    const h = mount({ saveDraft: vi.fn(() => pending.promise) }, initial)
    await settle()
    h.render()
    const operation = h.editor().onSaveDraft({ prompt: 'Keep authored changes' })
    h.publish({ language: 'zh', theme: 'light' })
    pending.resolve({
      ...initial,
      draft: {
        kind: 'image',
        modelConfigId: 'image-edit',
        prompt: 'Keep authored changes',
        size: 'auto',
        quality: 'auto',
        outputFormat: 'png',
      },
    })
    await operation
    expect(h.feedback()).toContain('草稿已保存，未生成新任务。')
    expect(document.documentElement.lang).toBe('zh-CN')
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(h.api.saveDraft).toHaveBeenCalledTimes(1)
    expect(h.api.submit).not.toHaveBeenCalled()
  })

  it('a late mode response cannot revert a newer language/theme event', async () => {
    const initial = fixture()
    const pending = deferred<ChatMediaWindowSession>()
    const h = mount({ setMode: vi.fn(() => pending.promise) }, initial)
    await settle()
    h.render()
    h.viewer().onEdit()
    h.publish({ language: 'zh', theme: 'light' })
    pending.resolve({ ...initial, mode: 'edit' })
    await settle()
    h.render()
    expect(document.documentElement.lang).toBe('zh-CN')
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(h.api.setMode).toHaveBeenCalledTimes(1)
  })

  it('a late draft save rejection keeps current-language host feedback and still rejects the editor operation', async () => {
    const pending = deferred<ChatMediaWindowSession>()
    const h = mount({ saveDraft: vi.fn(() => pending.promise) }, { ...fixture(), mode: 'edit' })
    await settle()
    h.render()
    const operation = h.editor().onSaveDraft({ prompt: 'Keep rejected changes' })
    const rejection = expect(operation).rejects.toThrow('host save rejected')
    h.publish({ language: 'zh' })
    pending.reject(Error('host save rejected'))
    await rejection
    expect(h.feedback()).toContain('草稿保存失败，编辑内容已保留')
    h.publish({ language: 'en' })
    expect(h.feedback()).toContain('Draft save failed. Your edits are preserved;')
    expect(h.feedback()).not.toContain('host save rejected')
    expect(h.api.submit).not.toHaveBeenCalled()
  })

  it('preflight validation is reprojected in the current language without calling save or submit', async () => {
    const original = fixture()
    const initial = {
      ...original,
      mode: 'edit' as const,
      draft: {
        kind: 'image' as const,
        modelConfigId: 'image-edit',
        prompt: 'Valid text',
        size: 'unsupported-size',
        quality: 'auto' as const,
        outputFormat: 'png' as const,
      },
    }
    const h = mount({}, initial)
    await settle()
    h.render()
    await expect(h.editor().onSubmit({ prompt: 'Valid text' })).rejects.toThrow('Choose image parameters')
    expect(h.feedback()).toContain('Choose image parameters supported by this model.')
    h.publish({ language: 'zh' })
    expect(h.feedback()).toContain('图片参数与当前模型冲突')
    expect(h.feedback()).not.toContain('Choose image parameters supported by this model.')
    expect(h.api.saveDraft).not.toHaveBeenCalled()
    expect(h.api.submit).not.toHaveBeenCalled()
  })

  it.each(['failed', 'acceptance_unknown'] as const)(
    'submission %s feedback follows current language without resubmission',
    async (status) => {
      const pending = deferred<{ status: typeof status }>()
      const h = mount({ submit: vi.fn(() => pending.promise) }, { ...fixture(), mode: 'edit' })
      await settle()
      h.render()
      const operation = h.editor().onSubmit({ prompt: 'Authored changes' })
      await settle()
      h.publish({ language: 'zh' })
      pending.resolve({ status })
      await operation
      expect(h.feedback()).toContain(status === 'failed' ? '提交失败，草稿已保留' : '受理状态未知')
      h.publish({ language: 'en' })
      expect(h.feedback()).toContain(
        status === 'failed' ? 'Submission failed; your draft is preserved.' : 'Acceptance is unknown.',
      )
      expect(h.feedback()).not.toContain(status === 'failed' ? '提交失败，草稿已保留' : '受理状态未知')
      expect(h.api.submit).toHaveBeenCalledTimes(1)
    },
  )

  it('a failed reference list and dirty protection use current-language safe feedback', async () => {
    const h = mount(
      {
        listAssets: vi.fn(async () => {
          throw Error('raw asset paths')
        }),
        markDraftChanged: vi.fn(async () => {
          throw Error('raw draft protection error')
        }),
      },
      { ...fixture(), mode: 'edit' },
    )
    await settle()
    h.render()
    expect(h.feedback()).toContain('The reference list is unavailable.')
    expect(h.feedback()).not.toContain('参考素材列表')
    h.editor().onDirtyChanged(true)
    await settle()
    h.publish({ language: 'zh' })
    expect(h.feedback()).toContain('参考素材列表暂不可用')
    expect(h.feedback()).toContain('无法更新草稿保护状态')
    expect(h.feedback()).not.toContain('raw ')
  })

  it('a rejected source change does not change ownership or choose its untrusted language for feedback', async () => {
    const initial = fixture()
    const h = mount({}, initial)
    await settle()
    h.render()
    h.publish({ source: { kind: 'image_artifact', artifactId: 'other-image' }, language: 'zh' })
    expect(h.feedback()).toContain('The window source changed.')
    expect(h.feedback()).not.toContain('窗口来源已改变')
    h.publish({ source: initial.source, language: 'zh' })
    expect(h.feedback()).toContain('窗口来源已改变')
    expect(h.api.download).not.toHaveBeenCalled()
    expect(h.api.submit).not.toHaveBeenCalled()
  })

  it('session read failure renders a safe localized code rather than a permanent bilingual/raw error', async () => {
    const pending = deferred<ChatMediaWindowSession>()
    const h = mount({ readSession: vi.fn(() => pending.promise) })
    h.publish(fixture())
    pending.reject(Error('private session/credential response'))
    await settle()
    expect(h.feedback()).toContain('Could not read the media window session.')
    expect(h.feedback()).not.toContain('无法读取媒体窗口会话')
    h.publish({ language: 'zh' })
    expect(h.feedback()).toContain('无法读取媒体窗口会话')
    expect(h.feedback()).not.toContain('private session')
  })

  it('a late discard rejection keeps unsaved edits and localizes feedback without changing modes', async () => {
    const pending = deferred<void>()
    const h = mount({}, { ...fixture(), mode: 'edit' })
    await settle()
    h.render()
    h.editor().onDirtyChanged(true)
    await settle()
    h.render()
    h.editor().onCancel()
    vi.mocked(h.api.markDraftChanged).mockImplementationOnce(() => pending.promise)
    const discardButton = namedButton(h.render(), 'Discard unsaved edits')
    if (!discardButton) throw Error('Discard action missing')
    const discard = discardButton.props.onClick()
    h.publish({ language: 'zh' })
    pending.reject(Error('private discard reason'))
    await discard
    expect(h.feedback()).toContain('无法放弃编辑，草稿已保留')
    h.publish({ language: 'en' })
    expect(h.feedback()).toContain('Could not discard edits. Your draft is preserved; please retry.')
    expect(h.api.setMode).not.toHaveBeenCalled()
    expect(h.api.submit).not.toHaveBeenCalled()
  })

  it('an old download cannot add feedback after a different session replaces the window', async () => {
    const pending = deferred<{ cancelled: boolean }>()
    const h = mount({ download: vi.fn(() => pending.promise) })
    await settle()
    h.render()
    h.viewer().onDownload()
    h.publish({ sessionId: 'feedback-session-B', source: { kind: 'image_artifact', artifactId: 'image-B' } })
    pending.resolve({ cancelled: false })
    await settle()
    expect(h.feedback()).not.toContain('Original saved.')
    expect(h.viewer().downloadBusy).toBe(false)
    expect(h.api.submit).not.toHaveBeenCalled()
  })
})
