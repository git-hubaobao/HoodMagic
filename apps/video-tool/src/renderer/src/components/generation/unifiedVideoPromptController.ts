import { encodeWorkflowMaterialMention } from '@hoodmagic/video-core'
import {
  getPromptMentionSerializedSelection,
  serializePromptMentionEditor,
  setPromptMentionSerializedCaret,
} from '../workflow/promptMentionEditorDom'
import {
  parseVideoPromptMaterialMentionSegments,
  videoPromptMaterialDeletionRange,
  videoPromptMaterialQuery,
} from '../workflow/videoPromptMaterialMentionModel'
import type { UnifiedVideoPromptEditorHandle, UnifiedVideoPromptEditorProps } from './UnifiedVideoPromptEditor'
import {
  decodeUnifiedVideoPromptClipboard,
  encodeUnifiedVideoPromptClipboard,
  removeUnifiedVideoPromptReference,
  UNIFIED_VIDEO_PROMPT_CLIPBOARD_TYPE,
  type UnifiedVideoPromptChangeReason,
  type UnifiedVideoPromptSelection,
  type UnifiedVideoPromptSnapshot,
  unifiedVideoPromptAtomicSelection,
  unifiedVideoPromptExternalText,
  unifiedVideoPromptLabel,
  unifiedVideoPromptMetadataEqual,
  unifiedVideoPromptReadableText,
} from './unifiedVideoPromptModel'
import { formatVideoAnnotationLabelTime } from './videoAnnotationTimeLabel'

type Options = { root(): HTMLDivElement | null; props(): UnifiedVideoPromptEditorProps }
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const abort = () => new DOMException('Video prompt input was cancelled or its source changed.', 'AbortError')

export function createUnifiedVideoPromptController(options: Options): UnifiedVideoPromptEditorHandle & {
  sync(): void
  bind(): () => void
} {
  const initial = options.props()
  const privateScope = `editor-${globalThis.crypto.randomUUID()}`
  let scope = initial.scopeKey ?? privateScope
  let current: UnifiedVideoPromptSnapshot = {
    value: initial.value,
    bindings: initial.bindings,
    materials: initial.materials ?? [],
    metadata: initial.historyMetadata,
    selection: undefined,
  }
  let lastExternalValue = initial.value
  let lastExternalMetadata = initial.historyMetadata
  let past: UnifiedVideoPromptSnapshot[] = []
  let future: UnifiedVideoPromptSnapshot[] = []
  let lastSelection: UnifiedVideoPromptSelection | undefined
  let beforeSelection: UnifiedVideoPromptSelection | undefined
  let composing = false
  let settling = false
  let lastQueryFingerprint = ''
  let generation = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const waiters = new Set<{ resolve(): void; reject(error: unknown): void }>()
  const root = () => options.root()
  const chinese = () => options.props().chinese !== false
  const candidates = () => options.props().mentionCandidates ?? []
  const mentionQuery = (selection: UnifiedVideoPromptSelection) => {
    if (composing || settling || selection.end > current.value.length) return
    const fingerprint = `${selection.start}:${selection.end}:${current.value}`
    if (lastQueryFingerprint === fingerprint) return
    lastQueryFingerprint = fingerprint
    options
      .props()
      .onMentionQuery?.(
        selection.start === selection.end ? videoPromptMaterialQuery(current.value, selection.end) : undefined,
        current.value,
        selection,
      )
  }
  const remember = () => {
    const host = root()
    const selection = host ? getPromptMentionSerializedSelection(host) : undefined
    if (selection) {
      lastSelection = selection
      mentionQuery(selection)
    }
    return selection
  }
  const capture = (): UnifiedVideoPromptSnapshot => ({ ...current, selection: lastSelection })
  const empty = () => {
    const host = root()
    if (host) host.dataset.empty = current.value.length === 0 ? 'true' : 'false'
  }
  const labelChip = (element: HTMLElement, bindingId: string | undefined) => {
    const label = unifiedVideoPromptLabel(bindingId, current.bindings, candidates(), chinese())
    const binding = current.bindings.find((item) => item.bindingId === bindingId)
    const text = binding ? formatVideoAnnotationLabelTime(binding.timestamp) : label.text
    // Updating reference presentation is independent of the surrounding native text nodes.
    if (element.textContent !== text) element.textContent = text
    element.title = label.title
    element.setAttribute('aria-label', label.title)
    if (label.entryId) {
      element.dataset.entryId = label.entryId
      element.dataset.videoFrameReference = 'true'
    } else {
      delete element.dataset.entryId
      delete element.dataset.videoFrameReference
    }
  }
  const fragment = (value: string): DocumentFragment => {
    const result = document.createDocumentFragment()
    for (const segment of parseVideoPromptMaterialMentionSegments(value)) {
      if (segment.type === 'text') {
        const lines = segment.text.split('\n')
        lines.forEach((line, index) => {
          if (index) result.append(document.createElement('br'))
          if (line) result.append(document.createTextNode(line))
        })
      } else {
        const chip = document.createElement('span')
        chip.className = 'unified-video-prompt-editor__reference'
        chip.contentEditable = 'false'
        chip.dataset.marker = segment.marker
        if (segment.bindingId) chip.dataset.bindingId = segment.bindingId
        labelChip(chip, segment.bindingId)
        result.append(chip)
      }
    }
    return result
  }
  const ensureTail = () => {
    const host = root()
    if (!host || composing || settling) return
    const tail = host.querySelector<HTMLElement>('[data-unified-prompt-tail]')
    if (!current.value.endsWith('\n')) {
      tail?.remove()
      return
    }
    if (tail && tail === host.lastChild) return
    tail?.remove()
    // Chromium needs a placeholder break to expose a caret on the final empty line.
    // The existing marker serializer treats this explicit empty sentinel as zero characters.
    const placeholder = document.createElement('br')
    placeholder.dataset.marker = ''
    placeholder.dataset.unifiedPromptTail = 'true'
    host.append(placeholder)
  }
  const placeCaret = (host: HTMLElement, offset: number) => {
    setPromptMentionSerializedCaret(host, offset)
    const tail = host.querySelector('[data-unified-prompt-tail]')
    if (tail && offset === current.value.length) {
      const range = document.createRange()
      range.setStartBefore(tail)
      range.collapse(true)
      window.getSelection()?.removeAllRanges()
      window.getSelection()?.addRange(range)
    }
  }
  const restoreSelection = (selection: UnifiedVideoPromptSelection) => {
    const host = root()
    if (!host || composing) return
    const normalized = unifiedVideoPromptAtomicSelection(current.value, selection)
    placeCaret(host, normalized.start)
    const start = window.getSelection()?.getRangeAt(0).cloneRange()
    placeCaret(host, normalized.end)
    const end = window.getSelection()?.getRangeAt(0)
    if (start && end) {
      start.setEnd(end.startContainer, end.startOffset)
      window.getSelection()?.removeAllRanges()
      window.getSelection()?.addRange(start)
    }
    lastSelection = normalized
  }
  const render = (selection?: UnifiedVideoPromptSelection, focus = false) => {
    const host = root()
    if (!host || composing || settling) return
    if (serializePromptMentionEditor(host) !== current.value) host.replaceChildren(fragment(current.value))
    else
      for (const chip of host.querySelectorAll<HTMLElement>('.unified-video-prompt-editor__reference[data-marker]'))
        labelChip(chip, chip.dataset.bindingId)
    ensureTail()
    empty()
    ensureTail()
    if (focus) {
      host.focus({ preventScroll: true })
      host.dataset.focused = 'true'
    }
    if (selection) restoreSelection(selection)
  }
  const notify = (reason: UnifiedVideoPromptChangeReason, restoreMetadata = false) => {
    const props = options.props()
    if (restoreMetadata) props.onRestoreMetadata?.(current.metadata)
    props.onChangeSnapshot?.(capture(), reason)
    props.onChange(current.value)
    if (lastSelection) mentionQuery(lastSelection)
  }
  const commit = (
    snapshot: UnifiedVideoPromptSnapshot,
    reason: UnifiedVideoPromptChangeReason,
    force = false,
    restoreMetadata = false,
  ) => {
    if (!force && snapshot.value === current.value && Object.is(snapshot.metadata, current.metadata)) return
    past = [...past, capture()].slice(-100)
    future = []
    current = snapshot
    lastSelection = snapshot.selection
    empty()
    ensureTail()
    notify(reason, restoreMetadata)
  }
  const input = () => {
    const host = root()
    if (!host || composing || settling) return
    const value = serializePromptMentionEditor(host)
    const selection = remember() ?? { start: value.length, end: value.length }
    if (value !== current.value) {
      const previousSelection = beforeSelection
      if (previousSelection) lastSelection = previousSelection
      commit({ ...current, value, selection }, 'input')
    }
    beforeSelection = undefined
    empty()
  }
  const replace = (
    selection: UnifiedVideoPromptSelection,
    inserted: string,
    reason: UnifiedVideoPromptChangeReason,
  ) => {
    const host = root()
    if (!host || composing || settling || options.props().disabled) return
    const selected = unifiedVideoPromptAtomicSelection(current.value, selection)
    const value = current.value.slice(0, selected.start) + inserted + current.value.slice(selected.end)
    if (value.length > 20_000) return
    restoreSelection(selected)
    const range = window.getSelection()?.getRangeAt(0)
    if (!range) return
    range.deleteContents()
    range.insertNode(fragment(inserted))
    const caret = selected.start + inserted.length
    lastSelection = selected
    commit({ ...current, value, selection: { start: caret, end: caret } }, reason)
    host.focus({ preventScroll: true })
    host.dataset.focused = 'true'
    restoreSelection({ start: caret, end: caret })
  }
  const undo = (redo = false) => {
    if (composing || settling || options.props().disabled) return
    const next = redo ? future.at(-1) : past.at(-1)
    if (!next) return
    if (redo) {
      future = future.slice(0, -1)
      past = [...past, capture()]
    } else {
      past = past.slice(0, -1)
      future = [...future, capture()]
    }
    current = next
    lastSelection = next.selection
    render(next.selection ?? { start: next.value.length, end: next.value.length }, true)
    notify(redo ? 'redo' : 'undo', true)
  }
  const deleteSelection = (backward: boolean) => {
    const selection = remember() ?? lastSelection
    if (!selection) return
    if (selection.start !== selection.end) {
      replace(selection, '', 'remove')
      return
    }
    const marker = videoPromptMaterialDeletionRange(current.value, selection, backward ? 'backward' : 'forward')
    if (marker) {
      replace(marker, '', 'remove')
      return
    }
    const position = backward ? selection.start - 1 : selection.end
    for (const { index, segment } of graphemes.segment(current.value)) {
      if (position >= index && position < index + segment.length) {
        replace({ start: index, end: index + segment.length }, '', 'input')
        return
      }
    }
  }
  const beforeInput = (event: InputEvent) => {
    beforeSelection = remember()
    event.stopPropagation()
    if (options.props().disabled) {
      if (event.cancelable) event.preventDefault()
      return
    }
    if (composing || settling || event.isComposing || !event.cancelable) return
    if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') {
      event.preventDefault()
      undo(event.inputType === 'historyRedo')
    } else if (['deleteContentBackward', 'deleteContentForward'].includes(event.inputType)) {
      event.preventDefault()
      deleteSelection(event.inputType === 'deleteContentBackward')
    } else if (event.inputType === 'insertParagraph' || event.inputType === 'insertLineBreak') {
      event.preventDefault()
      const selection = remember() ?? { start: current.value.length, end: current.value.length }
      replace(selection, '\n', 'input')
    } else if (current.value.length >= 20_000 && event.inputType.startsWith('insert')) event.preventDefault()
  }
  const keyDown = (event: KeyboardEvent) => {
    // Every key belongs to this native editing host, including player Space and Canvas Delete/undo.
    event.stopPropagation()
    if (composing || settling || event.isComposing || event.keyCode === 229 || options.props().disabled) return
    if (options.props().onMentionKeyDown?.(event)) {
      event.preventDefault()
      return
    }
    const modified = event.ctrlKey || event.metaKey
    const key = event.key.toLowerCase()
    if (modified && (key === 'z' || key === 'y')) {
      event.preventDefault()
      undo(key === 'y' || event.shiftKey)
    } else if (!modified && !event.altKey && (event.key === 'Backspace' || event.key === 'Delete')) {
      event.preventDefault()
      deleteSelection(event.key === 'Backspace')
    } else if (!modified && !event.altKey && event.key === 'Enter') {
      event.preventDefault()
      const selection = remember() ?? { start: current.value.length, end: current.value.length }
      replace(selection, '\n', 'input')
    }
  }
  const copy = (event: ClipboardEvent) => {
    const selection = remember()
    if (!selection || selection.start === selection.end || !event.clipboardData) return
    event.stopPropagation()
    event.preventDefault()
    const selected = unifiedVideoPromptAtomicSelection(current.value, selection)
    const value = current.value.slice(selected.start, selected.end)
    event.clipboardData.setData(
      'text/plain',
      unifiedVideoPromptReadableText(value, current.bindings, candidates(), chinese()),
    )
    event.clipboardData.setData(
      UNIFIED_VIDEO_PROMPT_CLIPBOARD_TYPE,
      encodeUnifiedVideoPromptClipboard(value, scope, current.bindings),
    )
    if (event.type === 'cut' && !options.props().disabled) replace(selected, '', 'cut')
  }
  const paste = (event: ClipboardEvent) => {
    event.stopPropagation()
    event.preventDefault()
    if (composing || settling || options.props().disabled) return
    const payload = event.clipboardData?.getData(UNIFIED_VIDEO_PROMPT_CLIPBOARD_TYPE) ?? ''
    const value =
      decodeUnifiedVideoPromptClipboard(payload, scope, current.bindings) ??
      unifiedVideoPromptExternalText(event.clipboardData?.getData('text/plain') ?? '')
    replace(remember() ?? { start: current.value.length, end: current.value.length }, value, 'paste')
  }
  const cancelFlush = () => {
    generation++
    for (const waiter of waiters) waiter.reject(abort())
    waiters.clear()
  }
  const cancelInputSession = () => {
    cancelFlush()
    if (timer) clearTimeout(timer)
    timer = undefined
    composing = settling = false
  }
  const composeStart = () => {
    if (options.props().disabled) return
    beforeSelection = remember()
    composing = true
    settling = false
    if (timer) clearTimeout(timer)
  }
  const composeEnd = () => {
    if (!composing) return
    composing = false
    settling = true
    timer = setTimeout(() => {
      settling = false
      input()
      for (const waiter of waiters) waiter.resolve()
      waiters.clear()
      timer = undefined
    }, 0)
  }
  const handle: UnifiedVideoPromptEditorHandle & { sync(): void; bind(): () => void } = {
    sync() {
      const props = options.props()
      const nextScope = props.scopeKey ?? privateScope
      if (nextScope !== scope) {
        cancelInputSession()
        scope = nextScope
        past = []
        future = []
        lastSelection = undefined
        current = {
          value: props.value,
          bindings: props.bindings,
          materials: props.materials ?? [],
          metadata: props.historyMetadata,
          selection: undefined,
        }
        lastExternalValue = props.value
        lastExternalMetadata = props.historyMetadata
      } else {
        const valueChanged = props.value !== lastExternalValue && props.value !== current.value
        const metadataChanged =
          !unifiedVideoPromptMetadataEqual(lastExternalMetadata, props.historyMetadata) &&
          !unifiedVideoPromptMetadataEqual(current.metadata, props.historyMetadata)
        lastExternalValue = props.value
        lastExternalMetadata = props.historyMetadata
        if (props.externalChangeAsTransaction && (valueChanged || metadataChanged)) {
          past = [...past, capture()].slice(-100)
          future = []
        } else if (valueChanged) {
          // Explicit owner restoration is a new baseline unless its adapter declares a user transaction.
          past = []
          future = []
        }
        if (valueChanged) current = { ...current, value: props.value }
        if (metadataChanged || unifiedVideoPromptMetadataEqual(current.metadata, props.historyMetadata))
          current = { ...current, metadata: props.historyMetadata }
        current = { ...current, bindings: props.bindings, materials: props.materials ?? [] }
      }
      render()
    },
    async flush() {
      const revision = generation
      if (composing || settling) await new Promise<void>((resolve, reject) => waiters.add({ resolve, reject }))
      // compositionend's final input can arrive after its event handler; never flush that intermediate DOM.
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
      if (revision !== generation || !root()) throw abort()
      input()
      return current.value
    },
    // Cancelling a Save waiter must leave the live IME candidate and its DOM
    // alone. Only a different owner scope or unmount ends the input session.
    cancelFlush,
    focus() {
      const host = root()
      if (!host || options.props().disabled || composing) return
      host.focus({ preventScroll: true })
      host.dataset.focused = 'true'
      restoreSelection(lastSelection ?? { start: current.value.length, end: current.value.length })
    },
    restoreSelection,
    getSelection: () => remember() ?? lastSelection,
    getElement: root,
    insertReference(bindingId, context) {
      if (composing || settling || options.props().disabled) return
      input()
      const bindings = context?.bindings ?? options.props().bindings
      if (!bindings.some((binding) => binding.bindingId === bindingId)) return
      const before = capture()
      const marker = encodeWorkflowMaterialMention(bindingId)
      const selection = unifiedVideoPromptAtomicSelection(
        current.value,
        lastSelection ?? { start: current.value.length, end: current.value.length },
      )
      const caret = selection.start + marker.length
      const next = {
        ...current,
        bindings,
        materials: context?.materials ?? options.props().materials ?? [],
        metadata: context && 'metadata' in context ? context.metadata : current.metadata,
        value: current.value.slice(0, selection.start) + marker + current.value.slice(selection.end),
        selection: { start: caret, end: caret },
      }
      // The reference insertion and newly confirmed owner assets are one transaction.
      current = before
      commit(next, 'insert', false, Boolean(context && 'metadata' in context))
      render(next.selection, true)
    },
    removeReference(bindingId) {
      if (composing || settling || options.props().disabled) return
      input()
      const value = removeUnifiedVideoPromptReference(current.value, bindingId)
      const caret = Math.min(lastSelection?.start ?? value.length, value.length)
      commit({ ...current, value, selection: { start: caret, end: caret } }, 'remove')
      render({ start: caret, end: caret }, true)
    },
    commitSnapshot(value, metadata) {
      if (composing || settling || options.props().disabled) return
      input()
      const next = {
        ...current,
        value,
        metadata: metadata === undefined ? current.metadata : metadata,
        bindings: options.props().bindings,
        materials: options.props().materials ?? [],
        selection: { start: value.length, end: value.length },
      }
      commit(next, 'transaction', true, metadata !== undefined)
      render(next.selection, true)
    },
    applySnapshot(snapshot) {
      if (composing || settling || options.props().disabled) return
      input()
      commit(snapshot, 'transaction', true, true)
      render(snapshot.selection, true)
    },
    bind() {
      const host = root()
      if (!host) return () => {}
      const stopKeyUp = (event: Event) => {
        event.stopPropagation()
        remember()
      }
      const inputEvent = (event: Event) => {
        event.stopPropagation()
        if (!options.props().disabled) input()
      }
      const pointerDown = (event: PointerEvent) => {
        if (
          event.target instanceof Element &&
          event.target.closest('.unified-video-prompt-editor__reference[data-marker]')
        ) {
          remember()
          event.preventDefault()
        }
      }
      const click = (event: MouseEvent) => {
        const chip =
          event.target instanceof Element
            ? event.target.closest<HTMLElement>('.unified-video-prompt-editor__reference[data-marker]')
            : null
        if (!chip?.dataset.entryId || options.props().disabled) return
        event.stopPropagation()
        options.props().onSelectEntry?.(chip.dataset.entryId)
      }
      const focus = () => {
        host.dataset.focused = 'true'
        remember()
      }
      const blur = () => {
        delete host.dataset.focused
        remember()
      }
      const listeners = [
        ['keydown', keyDown],
        ['keyup', stopKeyUp],
        ['beforeinput', beforeInput],
        ['input', inputEvent],
        ['compositionstart', composeStart],
        ['compositionend', composeEnd],
        ['copy', copy],
        ['cut', copy],
        ['paste', paste],
        ['pointerdown', pointerDown],
        ['pointerup', remember],
        ['focus', focus],
        ['blur', blur],
        ['click', click],
      ] as const
      for (const [type, listener] of listeners) host.addEventListener(type, listener as EventListener)
      document.addEventListener('selectionchange', remember)
      return () => {
        for (const [type, listener] of listeners) host.removeEventListener(type, listener as EventListener)
        document.removeEventListener('selectionchange', remember)
        cancelInputSession()
      }
    },
  }
  return handle
}
