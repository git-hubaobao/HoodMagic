import { Children, isValidElement, type ReactElement, type ReactNode, type RefObject } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cloneOperationDraft, type SharedOperationDraft } from './SharedOperationDraft'
import {
  VideoExtensionEditor as VideoAdvancedEditor,
  type VideoAdvancedEditorApi,
  type VideoAdvancedEditorProps,
} from './VideoExtensionEditor'

type EffectSlot = { deps: readonly unknown[] | undefined; cleanup: (() => void) | undefined }
const hooks = vi.hoisted(() => ({
  cursor: 0,
  slots: [] as unknown[],
  pending: [] as Array<() => void>,
  changed: false,
  writes: 0,
  keyframes: [] as Array<{ frame: { id: string; timestamp: number }; objects: object[] }>,
  annotationSave: vi.fn(async () => undefined),
  fallback: vi.fn(),
}))

// Execute the real component's event closures, state and effects in Node.
// Only DOM focus/portals and annotation persistence (not under test) are stubbed.
// These assertions do not claim native picker or Chromium interaction evidence.
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return {
    ...actual,
    useId: () => 'document-import-editor',
    useRef: <T,>(initial: T) => {
      const index = hooks.cursor++
      if (!(index in hooks.slots)) hooks.slots[index] = { current: initial }
      return hooks.slots[index] as RefObject<T>
    },
    useState: <T,>(initial?: T | (() => T)) => {
      const index = hooks.cursor++
      if (!(index in hooks.slots)) hooks.slots[index] = typeof initial === 'function' ? (initial as () => T)() : initial
      return [
        hooks.slots[index],
        (next: T | ((previous: T) => T)) => {
          const value = typeof next === 'function' ? (next as (previous: T) => T)(hooks.slots[index] as T) : next
          hooks.writes++
          hooks.changed ||= !Object.is(value, hooks.slots[index])
          hooks.slots[index] = value
        },
      ]
    },
    useEffect: (effect: () => undefined | (() => void), deps?: readonly unknown[]) => {
      const index = hooks.cursor++
      const previous = hooks.slots[index] as EffectSlot | undefined
      if (
        previous &&
        deps &&
        previous.deps &&
        deps.length === previous.deps.length &&
        deps.every((value, i) => Object.is(value, previous.deps?.[i]))
      )
        return
      const slot: EffectSlot = { deps, cleanup: undefined }
      hooks.slots[index] = slot
      hooks.pending.push(() => {
        previous?.cleanup?.()
        slot.cleanup = effect()
      })
    },
  }
})
vi.mock('react-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-dom')>()),
  createPortal: (content: ReactNode) => content,
}))
vi.mock('../../api', () => ({ getVideoToolApi: hooks.fallback }))
vi.mock('../../hooks/useModalFocus', () => ({ useModalFocus: () => undefined }))
vi.mock('./useVideoAnnotations', () => ({
  useVideoAnnotations: () => ({
    history: { past: [], present: hooks.keyframes, future: [] },
    frame: undefined,
    busy: false,
    dirty: false,
    loadFailed: false,
    save: hooks.annotationSave,
  }),
}))

type ElementProps = {
  children?: ReactNode
  'aria-label'?: string
  role?: string
  disabled?: boolean
  value?: string
  onClick?: () => void | Promise<void>
  onChange?: (event: { target: { value: string } }) => void
  'data-focus-surface'?: string
  'aria-describedby'?: string
  tabIndex?: number
  id?: string
}
const text = (node: ReactNode): string =>
  Children.toArray(node)
    .map((child) => (isValidElement<ElementProps>(child) ? text(child.props.children) : String(child)))
    .join('')
const find = (
  tree: ReactNode,
  predicate: (element: ReactElement<ElementProps>) => boolean,
): ReactElement<ElementProps> => {
  let found: ReactElement<ElementProps> | undefined
  const walk = (node: ReactNode) => {
    Children.forEach(node, (child) => {
      if (!isValidElement<ElementProps>(child)) return
      if (predicate(child)) found ??= child
      if (!found) walk(child.props.children)
    })
  }
  walk(tree)
  if (!found) throw new Error('Required editor control is missing')
  return found
}
const deferred = <T,>() => {
  let resolve: (value: T) => void = () => undefined
  let reject: (error: Error) => void = () => undefined
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}
type DocumentResult = { cancelled: boolean; document?: { assetId: string; name: string } }
const imported: DocumentResult = {
  cancelled: false,
  document: { assetId: 'selected-document', name: 'Selected editing reference.pdf' },
}
const originalDraft = (): SharedOperationDraft => ({
  source: { kind: 'video_task', taskId: 'original-video' },
  modelConfigId: 'wan-edit-model',
  prompt: 'Original editing instructions',
  duration: 4,
  resolution: '720p',
  aspectRatio: '16:9',
  outputFormat: 'mp4',
  direction: 'forward',
  attachments: [{ kind: 'web_link', url: 'https://example.test/original-reference' }],
})
const drain = () => new Promise<void>((resolve) => setImmediate(resolve))
function cleanup() {
  for (const slot of hooks.slots) {
    if (slot && typeof slot === 'object' && 'cleanup' in slot) (slot as EffectSlot).cleanup?.()
  }
}
function editor(overrides: Partial<VideoAdvancedEditorProps> = {}, canvas = false) {
  const document = deferred<DocumentResult>()
  const calls = {
    importDocument: vi.fn(() => document.promise),
    importAssets: vi.fn(async () => ({ cancelled: true, items: [] })),
    save: vi.fn(async (_draft: SharedOperationDraft) => undefined),
    generate: vi.fn(async (_draft: SharedOperationDraft) => undefined),
    close: vi.fn(),
    changed: vi.fn(),
    dirty: vi.fn(),
  }
  const api: VideoAdvancedEditorApi = {
    captureVideoAnnotationFrame: vi.fn(),
    loadVideoAnnotationDocument: vi.fn(),
    saveVideoAnnotationDocument: vi.fn(),
    importVideoDocument: calls.importDocument,
    importLocalAssets: calls.importAssets,
  }
  let working = originalDraft()
  let update: (patch: Partial<SharedOperationDraft>) => void = () => undefined
  let props: VideoAdvancedEditorProps = {
    draft: originalDraft(),
    contextKey: 'original-chat-session',
    ...(canvas ? {} : { presentation: 'embedded' as const, onGenerate: calls.generate }),
    chinese: false,
    outputFormats: ['mp4', 'mov'],
    api,
    onSave: calls.save,
    onClose: calls.close,
    onDraftChanged: calls.changed,
    onDirtyChanged: calls.dirty,
    inputRules: {
      imageMax: 3,
      videoMax: 3,
      audioMax: 3,
      supportsDocumentAttachments: true,
      supportsWebAttachments: true,
    },
    parameterControls: (value, change) => {
      working = cloneOperationDraft(value)
      update = change
      return null
    },
    ...overrides,
  }
  let tree: ReactNode
  const render = (next: Partial<VideoAdvancedEditorProps> = {}) => {
    props = { ...props, ...next }
    for (let attempt = 0; attempt < 20; attempt++) {
      hooks.cursor = 0
      hooks.changed = false
      tree = VideoAdvancedEditor(props)
      for (const effect of hooks.pending.splice(0)) effect()
      if (!hooks.changed) return
    }
    throw new Error('Editor effects did not settle')
  }
  const control = (label: string) =>
    find(
      tree,
      (item) => item.props['aria-label'] === label || (item.type === 'button' && text(item.props.children) === label),
    )
  render()
  control(props.chinese ? '添加额外素材' : 'Add extra material').props.onClick?.()
  render()
  return {
    document,
    calls,
    render,
    control,
    get working() {
      return working
    },
    get tree() {
      return tree
    },
    update: (patch: Partial<SharedOperationDraft>) => update(patch),
    settle: async () => {
      await drain()
      render()
    },
  }
}

describe('video editor document-import draft concurrency', () => {
  beforeEach(() => {
    hooks.cursor = 0
    hooks.slots.length = 0
    hooks.pending.length = 0
    hooks.changed = false
    hooks.writes = 0
    hooks.keyframes.length = 0
    hooks.annotationSave.mockReset()
    hooks.fallback.mockReset()
    hooks.fallback.mockImplementation(() => {
      throw new Error('Injected Chat editor must not access the full application bridge')
    })
    vi.stubGlobal('document', { body: {} })
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('blocks save/generate both before rerender and while the document is pending', async () => {
    const host = editor()
    const save = host.control('Save draft').props.onClick
    const generate = host.control('Generate').props.onClick
    host.control('Document attachment').props.onClick?.()
    save?.()
    generate?.()
    host.render()
    expect(host.control('Save draft').props.disabled).toBe(true)
    expect(host.control('Generate').props.disabled).toBe(true)
    await drain()
    expect(hooks.annotationSave).not.toHaveBeenCalled()
    expect(host.calls.save).not.toHaveBeenCalled()
    expect(host.calls.generate).not.toHaveBeenCalled()
    host.document.resolve(imported)
    await host.settle()
    expect(host.control('Save draft').props.disabled).toBe(false)
    expect(host.control('Generate').props.disabled).toBe(false)
  })

  it('locks web attachment input/removal and guards their already-captured callbacks', async () => {
    const host = editor()
    const write = host.control('Web attachment').props.onChange
    const remove = host.control('Remove attachment').props.onClick
    host.control('Document attachment').props.onClick?.()
    write?.({ target: { value: 'https://example.test/newer-web-reference' } })
    remove?.()
    host.render()
    expect(host.control('Web attachment').props.disabled).toBe(true)
    expect(host.control('Remove attachment').props.disabled).toBe(true)
    expect(host.working.attachments).toEqual(originalDraft().attachments)
    host.document.resolve(imported)
    await host.settle()
    expect(host.working.attachments).toEqual([{ kind: 'document_asset', assetId: 'selected-document' }])
    expect(host.control('Web attachment').props.disabled).toBe(false)
    expect(host.control('Remove attachment').props.disabled).toBe(false)
  })

  it('does not open a second document or media picker from rapid, stale callbacks', async () => {
    const host = editor()
    const importDocument = host.control('Document attachment').props.onClick
    const importImage = host.control('Import image').props.onClick
    importDocument?.()
    importDocument?.()
    importImage?.()
    host.render()
    expect(host.calls.importDocument).toHaveBeenCalledOnce()
    expect(host.calls.importAssets).not.toHaveBeenCalled()
    expect(host.control('Document attachment').props.disabled).toBe(true)
    expect(host.control('Import image').props.disabled).toBe(true)
    host.document.resolve({ cancelled: true })
    await host.settle()
  })

  it('does not start a document import while an already-dispatched save is pending', async () => {
    const pendingSave = deferred<void>()
    const save = vi.fn(() => pendingSave.promise)
    const host = editor({ onSave: save })
    const importDocument = host.control('Document attachment').props.onClick
    host.control('Save draft').props.onClick?.()
    importDocument?.()
    host.render()
    expect(host.control('Document attachment').props.disabled).toBe(true)
    expect(host.calls.importDocument).not.toHaveBeenCalled()
    await drain()
    expect(save).toHaveBeenCalledExactlyOnceWith(originalDraft())
    pendingSave.resolve()
    await host.settle()
    expect(host.control('Document attachment').props.disabled).toBe(false)
    expect(host.working).toEqual(originalDraft())
  })

  it('binds a completed document only to the unchanged draft, without saving or generating', async () => {
    const host = editor()
    host.control('Document attachment').props.onClick?.()
    host.document.resolve(imported)
    await host.settle()
    expect(host.working).toEqual({
      ...originalDraft(),
      attachments: [{ kind: 'document_asset', assetId: 'selected-document' }],
    })
    expect(host.calls.save).not.toHaveBeenCalled()
    expect(host.calls.generate).not.toHaveBeenCalled()
    expect(host.calls.dirty).toHaveBeenLastCalledWith(true)
    expect(hooks.fallback).not.toHaveBeenCalled()
    host.control('Generate').props.onClick?.()
    await host.settle()
    expect(host.calls.generate).toHaveBeenCalledExactlyOnceWith(host.working)
    expect(host.calls.save).not.toHaveBeenCalled()
  })

  it('preserves cancellation as a no-op and releases the pending barrier', async () => {
    const host = editor()
    host.control('Document attachment').props.onClick?.()
    host.document.resolve({ cancelled: true })
    await host.settle()
    expect(host.working).toEqual(originalDraft())
    expect(host.control('Document attachment').props.disabled).toBe(false)
    expect(host.control('Save draft').props.disabled).toBe(false)
    expect(host.control('Generate').props.disabled).toBe(false)
    expect(text(host.tree)).not.toContain('Document import failed')

    expect(host.calls.save).not.toHaveBeenCalled()
    expect(host.calls.generate).not.toHaveBeenCalled()
  })

  it.each([
    { chinese: false, message: 'Document import failed' },
    { chinese: true, message: '文件导入失败' },
  ])('shows a safe failure without replacing the draft, language=$chinese', async ({ chinese, message }) => {
    const host = editor({ chinese })
    host.control(chinese ? '文件附件' : 'Document attachment').props.onClick?.()
    host.document.reject(new Error('C:\\private\\supplier-secret.pdf raw provider diagnostic'))
    await host.settle()
    expect(host.working).toEqual(originalDraft())
    expect(text(host.tree)).toContain(message)
    expect(text(host.tree)).not.toContain('supplier-secret')
    expect(host.control(chinese ? '保存草稿' : 'Save draft').props.disabled).toBe(false)
    expect(host.control(chinese ? '生成' : 'Generate').props.disabled).toBe(false)
  })

  it('drops a late document after a same-session draft change, even before rerender', async () => {
    const host = editor()
    host.control('Document attachment').props.onClick?.()
    host.control('Advanced editing instructions').props.onChange?.({ target: { value: 'New explicit instructions' } })
    host.document.resolve(imported)
    await host.settle()
    expect(host.working.prompt).toBe('New explicit instructions')
    expect(host.working.attachments).toEqual(originalDraft().attachments)
    expect(host.calls.save).not.toHaveBeenCalled()
    expect(host.calls.generate).not.toHaveBeenCalled()
    expect(host.calls.changed).toHaveBeenLastCalledWith(host.working)
    expect(host.calls.changed).not.toHaveBeenCalledWith(
      expect.objectContaining({ attachments: [{ kind: 'document_asset', assetId: 'selected-document' }] }),
    )
  })

  it('does not apply a retired import when a draft change is later reverted', async () => {
    const host = editor()
    host.control('Document attachment').props.onClick?.()
    host.update({ prompt: 'An intervening user revision' })
    host.render()
    host.update({ prompt: originalDraft().prompt })
    host.render()
    host.document.resolve(imported)
    await host.settle()
    expect(host.working).toEqual(originalDraft())
    expect(host.calls.save).not.toHaveBeenCalled()
    expect(host.calls.generate).not.toHaveBeenCalled()
  })

  it('drops an import when a host draft revision changes without overwriting the working copy', async () => {
    const host = editor()
    host.control('Document attachment').props.onClick?.()
    host.render({ draft: { ...originalDraft(), prompt: 'Newer host revision' } })
    host.document.resolve(imported)
    await host.settle()
    expect(host.working).toEqual(originalDraft())
    expect(host.calls.save).not.toHaveBeenCalled()
    expect(host.calls.generate).not.toHaveBeenCalled()
  })

  it('does not attach an old document after the authored annotation draft changes', async () => {
    const host = editor()
    host.control('Document attachment').props.onClick?.()
    hooks.keyframes.push({ frame: { id: 'new-authored-frame', timestamp: 1 }, objects: [{ id: 'new-annotation' }] })
    host.render()
    host.document.resolve(imported)
    await host.settle()
    expect(host.working).toEqual(originalDraft())
    expect(hooks.keyframes[0]?.objects).toEqual([{ id: 'new-annotation' }])
    expect(host.calls.save).not.toHaveBeenCalled()
    expect(host.calls.generate).not.toHaveBeenCalled()
  })

  it.each([
    {
      label: 'source',
      changed: { draft: { ...originalDraft(), source: { kind: 'video_task' as const, taskId: 'other-video' } } },
    },
    { label: 'context', changed: { contextKey: 'other-chat-session' } },
  ])('keeps existing invalidation/close behavior and rejects a returned $label identity', async ({ changed }) => {
    const host = editor({}, true)
    host.control('Document attachment').props.onClick?.()
    host.render(changed)
    expect(host.calls.close).toHaveBeenCalledOnce()
    host.render({ contextKey: 'original-chat-session', draft: originalDraft() })
    host.document.resolve(imported)
    await host.settle()
    expect(host.working).toEqual(originalDraft())
    expect(host.calls.save).not.toHaveBeenCalled()
    expect(host.calls.generate).not.toHaveBeenCalled()
  })

  it('ignores a late failure after the user has revised the current draft', async () => {
    const host = editor()
    host.control('Document attachment').props.onClick?.()
    host.update({ outputFormat: 'mov', prompt: 'Preserve this new draft' })
    host.render()
    host.document.reject(new Error('Retired document operation failed'))
    await host.settle()
    expect(host.working.outputFormat).toBe('mov')
    expect(host.working.prompt).toBe('Preserve this new draft')
    expect(host.working.attachments).toEqual(originalDraft().attachments)
    expect(text(host.tree)).not.toContain('Document import failed')
    expect(host.control('Generate').props.disabled).toBe(false)
  })

  it.each(['success', 'failure'] as const)('makes no state or host writes after unmount: $0', async (outcome) => {
    const host = editor()
    host.control('Document attachment').props.onClick?.()
    host.render()
    cleanup()
    const writes = hooks.writes
    if (outcome === 'success') host.document.resolve(imported)
    else host.document.reject(new Error('Retired import error'))
    await drain()
    expect(hooks.writes).toBe(writes)
    expect(host.calls.save).not.toHaveBeenCalled()
    expect(host.calls.generate).not.toHaveBeenCalled()
  })

  it('retains default Canvas save-only semantics, full-bridge fallback and source identity', async () => {
    const nativeImport = vi.fn(async () => imported)
    hooks.fallback.mockReturnValue({ importVideoDocument: nativeImport })
    const host = editor({ api: undefined }, true)
    expect(find(host.tree, (item) => item.props.role === 'dialog').props['aria-label']).toBe('Advanced video editor')
    host.control('Document attachment').props.onClick?.()
    await host.settle()
    expect(nativeImport).toHaveBeenCalledOnce()
    expect(host.working.source).toEqual(originalDraft().source)
    host.control('Save').props.onClick?.()
    await host.settle()
    expect(host.calls.save).toHaveBeenCalledExactlyOnceWith(host.working)
    expect(host.calls.generate).not.toHaveBeenCalled()
    expect(host.calls.close).toHaveBeenCalledOnce()
  })

  it.each([false, true])(
    'keeps the editing prompt a content surface without changing save behavior; canvas=%s',
    async (canvas) => {
      const host = editor({}, canvas)
      const prompt = host.control('Advanced editing instructions')
      expect(prompt.props['data-focus-surface']).toBe('content')
      prompt.props.onChange?.({ target: { value: 'Authored editing prompt' } })
      host.render()
      expect(host.working.prompt).toBe('Authored editing prompt')
      expect(host.calls.generate).not.toHaveBeenCalled()
      host.control(canvas ? 'Save' : 'Save draft').props.onClick?.()
      await host.settle()
      expect(host.calls.save).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          prompt: 'Authored editing prompt',
          source: originalDraft().source,
        }),
      )
      expect(host.calls.generate).not.toHaveBeenCalled()
    },
  )

  it('provides a focusable short explanation for disabled Generate, not only a native title', () => {
    const host = editor({ generateDisabled: true, generateDisabledReason: 'Choose editing model.' })
    const reason = find(host.tree, (item) => text(item.props.children) === 'Choose editing model.')
    expect(reason.props.tabIndex).toBe(0)
    expect(reason.props['data-focus-surface']).toBe('content')
    expect(host.control('Generate').props['aria-describedby']).toBe(reason.props.id)
    host.control('Generate').props.onClick?.()
    expect(host.calls.generate).not.toHaveBeenCalled()
    expect(host.calls.save).not.toHaveBeenCalled()
  })

  it('associates prompt and format feedback with their controls without tinting the prompt as an invalid field', () => {
    const host = editor({
      fieldIssues: {
        prompt: { message: 'Describe the changes to the video.', severity: 'info' },
        outputFormat: { message: 'Choose a supported output format.', severity: 'error' },
      },
    })
    const prompt = host.control('Advanced editing instructions')
    const promptMessage = find(
      host.tree,
      (item) => item.type === 'p' && text(item.props.children) === 'Describe the changes to the video.',
    )
    expect(prompt.props['aria-describedby']).toBe(promptMessage.props.id)
    expect(prompt.props).not.toHaveProperty('aria-invalid')
    const formatMessage = find(
      host.tree,
      (item) => item.props.role === 'alert' && text(item.props.children) === 'Choose a supported output format.',
    )
    expect(host.control('Output format').props['aria-describedby']).toBe(formatMessage.props.id)
    expect(host.calls.save).not.toHaveBeenCalled()
    expect(host.calls.generate).not.toHaveBeenCalled()
  })

  it('lets the host show its save failure once while keeping the working draft dirty', async () => {
    const rejectedSave = vi.fn(async () => {
      throw Error('Private host details')
    })
    const host = editor({ actionErrorOwner: 'host', onSave: rejectedSave })
    host.control('Advanced editing instructions').props.onChange?.({ target: { value: 'Keep these unsaved edits' } })
    host.render()
    host.control('Save draft').props.onClick?.()
    await host.settle()
    expect(rejectedSave).toHaveBeenCalledOnce()
    expect(host.working).toEqual({ ...originalDraft(), prompt: 'Keep these unsaved edits' })
    expect(text(host.tree)).not.toContain('Save failed.')
    expect(text(host.tree)).not.toContain('Private host details')
    expect(host.calls.dirty).toHaveBeenLastCalledWith(true)
  })
  it('retains a successfully persisted annotation reference in the authored draft when host submission fails', async () => {
    const reference = { id: 'annotation-saved-before-submit', version: 2, sourceRevision: 'original-revision' }
    hooks.annotationSave.mockImplementationOnce(async () => reference as never)
    const generate = vi.fn(async (_draft: SharedOperationDraft) => {
      throw Error('Private upstream details')
    })
    const host = editor({ actionErrorOwner: 'host', onGenerate: generate })
    host.control('Generate').props.onClick?.()
    await host.settle()
    expect(generate).toHaveBeenCalledWith({ ...originalDraft(), annotationDocument: reference })
    expect(host.working).toEqual({ ...originalDraft(), annotationDocument: reference })
    expect(host.calls.changed).toHaveBeenLastCalledWith({ ...originalDraft(), annotationDocument: reference })
    expect(host.calls.dirty).toHaveBeenLastCalledWith(true)
    expect(text(host.tree)).not.toContain('Private upstream details')
    expect(host.control('Save draft').props.disabled).toBe(false)
  })

  it('does not suppress a real annotation-save failure before the host callback', async () => {
    hooks.annotationSave.mockRejectedValueOnce(Error('Private annotation details'))
    const host = editor({ actionErrorOwner: 'host' })
    host.control('Save draft').props.onClick?.()
    await host.settle()
    expect(text(host.tree)).toContain('Save failed. Your edits are preserved; please retry.')
    expect(text(host.tree)).not.toContain('Private annotation details')
    expect(host.calls.save).not.toHaveBeenCalled()
    expect(host.working).toEqual(originalDraft())
  })

  it.each([
    { label: 'missing-model', inputRules: undefined, annotationEnabled: false, modelConfigId: '' },
    { label: 'configured-model', inputRules: { imageMax: 2 }, annotationEnabled: true, modelConfigId: 'edit-model' },
  ])(
    'saves existing annotations and references beyond provider quota: $label',
    async ({ inputRules, annotationEnabled, modelConfigId }) => {
      const reference = { id: 'imported-annotations', version: 2, sourceRevision: 'fixed-original-revision' }
      hooks.keyframes.push(
        { frame: { id: 'imported-frame-1', timestamp: 1 }, objects: [{ id: 'mark-1' }] },
        { frame: { id: 'imported-frame-2', timestamp: 2 }, objects: [{ id: 'mark-2' }] },
      )
      hooks.annotationSave.mockResolvedValueOnce(reference as never)
      const authored = {
        ...originalDraft(),
        modelConfigId,
        annotationDocument: reference,
        referenceAssetIds: ['local-reference-image'],
        prompt: 'Keep this offline annotated draft',
      }
      const host = editor({
        draft: authored,
        inputRules,
        annotationEnabled,
        fieldIssues: {},
        generateDisabled: !modelConfigId,
        assets: [
          {
            id: 'local-reference-image',
            name: 'Existing reference',
            assetType: 'Image',
            assetUrl: 'hoodmagic-image://asset/local-reference-image',
            status: 'Active',
          },
        ],
      })
      host.control('Save draft').props.onClick?.()
      await host.settle()
      expect(hooks.annotationSave).toHaveBeenCalledOnce()
      expect(host.calls.save).toHaveBeenCalledExactlyOnceWith(authored)
      expect(host.working).toEqual(authored)
      expect(host.calls.generate).not.toHaveBeenCalled()
      expect(host.calls.dirty).toHaveBeenLastCalledWith(false)
      expect(text(host.tree)).not.toContain('Annotation frames and reference images exceed the model limit')
    },
  )

  it.each([
    { label: 'missing-input-rules', inputRules: undefined },
    { label: 'configured-model-quota', inputRules: { imageMax: 2 } },
  ])(
    'rejects generation beyond provider quota before annotation persistence or dispatch: $label',
    async ({ inputRules }) => {
      hooks.keyframes.push(
        { frame: { id: 'frame-1', timestamp: 1 }, objects: [{ id: 'mark-1' }] },
        { frame: { id: 'frame-2', timestamp: 2 }, objects: [{ id: 'mark-2' }] },
      )
      const host = editor({
        draft: { ...originalDraft(), referenceAssetIds: ['local-reference-image'] },
        inputRules,
        annotationEnabled: true,
        fieldIssues: {},
        assets: [
          {
            id: 'local-reference-image',
            name: 'Existing reference',
            assetType: 'Image',
            assetUrl: 'hoodmagic-image://asset/local-reference-image',
            status: 'Active',
          },
        ],
      })
      host.control('Generate').props.onClick?.()
      await host.settle()
      expect(text(host.tree)).toContain('Annotation frames and reference images exceed the model limit')
      expect(hooks.annotationSave).not.toHaveBeenCalled()
      expect(host.calls.generate).not.toHaveBeenCalled()
      expect(host.calls.save).not.toHaveBeenCalled()
    },
  )

  it('still rejects an invalid local edit range when saving offline annotations', async () => {
    hooks.keyframes.push({ frame: { id: 'frame-1', timestamp: 1 }, objects: [{ id: 'mark-1' }] })
    const host = editor({
      inputRules: undefined,
      fieldIssues: {},
      draft: { ...originalDraft(), editRange: { startSeconds: 2, endSeconds: 1 } },
    })
    host.control('Save draft').props.onClick?.()
    await host.settle()
    expect(text(host.tree)).toContain('Invalid edit range')
    expect(hooks.annotationSave).not.toHaveBeenCalled()
    expect(host.calls.save).not.toHaveBeenCalled()
    expect(host.calls.generate).not.toHaveBeenCalled()
  })

  it('still preserves an offline draft when local annotation persistence fails', async () => {
    hooks.keyframes.push({ frame: { id: 'frame-1', timestamp: 1 }, objects: [{ id: 'mark-1' }] })
    hooks.annotationSave.mockRejectedValueOnce(Error('Private local annotation failure'))
    const host = editor({ inputRules: undefined, fieldIssues: {}, actionErrorOwner: 'host' })
    host.control('Save draft').props.onClick?.()
    await host.settle()
    expect(text(host.tree)).toContain('Save failed. Your edits are preserved; please retry.')
    expect(host.working).toEqual(originalDraft())
    expect(host.calls.save).not.toHaveBeenCalled()
    expect(host.calls.generate).not.toHaveBeenCalled()
  })

  it.each([
    {
      label: 'source',
      change: { draft: { ...originalDraft(), source: { kind: 'video_task' as const, taskId: 'different-original' } } },
    },
    { label: 'context', change: { contextKey: 'different-editor-context' } },
  ])('still rejects a captured offline Save callback after its fixed $label changes', async ({ change }) => {
    hooks.keyframes.push({ frame: { id: 'frame-1', timestamp: 1 }, objects: [{ id: 'mark-1' }] })
    const host = editor({ inputRules: undefined, fieldIssues: {} })
    const save = host.control('Save draft').props.onClick
    host.render(change)
    save?.()
    await host.settle()
    expect(hooks.annotationSave).not.toHaveBeenCalled()
    expect(host.calls.save).not.toHaveBeenCalled()
    expect(host.calls.generate).not.toHaveBeenCalled()
  })

  it('keeps unsaved annotations and blocks Generate locally when the model cannot edit them', () => {
    const host = editor({ fieldIssues: {}, annotationEnabled: true })
    hooks.keyframes.push({ frame: { id: 'authored-frame', timestamp: 1 }, objects: [{ id: 'authored-mark' }] })
    host.render({ annotationEnabled: false })
    expect(host.control('Generate').props.disabled).toBe(true)
    expect(text(host.tree)).toContain('Choose a model supporting annotations.')
    host.control('Generate').props.onClick?.()
    expect(hooks.keyframes[0]?.objects).toEqual([{ id: 'authored-mark' }])
    expect(host.calls.generate).not.toHaveBeenCalled()
    expect(hooks.annotationSave).not.toHaveBeenCalled()
  })

  it('does not infer an output-format conflict from defaults when the host has not admitted a model', () => {
    const host = editor({
      draft: { ...originalDraft(), outputFormat: 'mov' },
      fieldIssues: {},
      generateDisabled: true,
      generateDisabledReason: 'Choose editing model.',
      outputFormats: undefined,
    })
    expect(text(host.tree)).not.toContain('Choose an output format supported')
    expect(host.working.outputFormat).toBe('mov')
    expect(host.control('Generate').props.disabled).toBe(true)
  })
})
