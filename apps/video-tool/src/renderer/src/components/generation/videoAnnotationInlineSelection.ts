/** Selection edits use stable entry IDs. Frame/image data stay in the owner's original entry objects. */
export type VideoAnnotationInlineSlice = {
  entryId: string
  tag: boolean
  from: number
  to: number
}
export type VideoAnnotationInlineCaret =
  | { entryId: string; offset: number; draft?: false }
  | { draft: true; offset: number; entryId?: never }
type Options<T> = {
  root(): HTMLElement | null
  entries(): readonly T[]
  entryId(entry: T): string
  description(entry: T): string
  withDescription(entry: T, text: string): T
  label(entry: T): string
  /** Must replace the whole entry array in ONE owner history transaction, including restored entries. */
  replaceEntries(entries: readonly T[]): void | Promise<void>
  /** Session-only text. It is NOT a keyframe and never goes through replaceEntries. */
  pendingDraft?: { read(): string; write(text: string): void | Promise<void> }
  changed?(): void
}
type Snapshot<T> = { entries: readonly T[]; draft: string; caret: VideoAnnotationInlineCaret | undefined }

export function editVideoAnnotationInlineSelection<T>(
  entries: readonly T[],
  slices: readonly VideoAnnotationInlineSlice[],
  options: Pick<Options<T>, 'entryId' | 'description' | 'withDescription'>,
  insertedText = '',
): { entries: readonly T[]; caret: VideoAnnotationInlineCaret | undefined } {
  const removed = new Set(slices.filter((slice) => slice.tag).map((slice) => slice.entryId))
  const texts = new Map(slices.map((slice) => [slice.entryId, slice]))
  let caret: VideoAnnotationInlineCaret | undefined
  let inserted = false
  const next = entries.flatMap((entry) => {
    const entryId = options.entryId(entry)
    if (removed.has(entryId)) return []
    const slice = texts.get(entryId)
    if (!slice) return [entry]
    const text = options.description(entry)
    const from = Math.max(0, Math.min(text.length, slice.from))
    const to = Math.max(from, Math.min(text.length, slice.to))
    const insert = inserted ? '' : insertedText.replace(/\r\n?/g, '\n')
    inserted = true
    caret ??= { entryId, offset: from + insert.length }
    return [options.withDescription(entry, text.slice(0, from) + insert + text.slice(to))]
  })
  // A selection may contain tags only. Plaintext still belongs to a surviving description.
  const firstRemaining = next[0]
  if (!inserted && insertedText && firstRemaining) {
    const entry = firstRemaining
    next[0] = options.withDescription(entry, insertedText + options.description(entry))
    caret = { entryId: options.entryId(entry), offset: insertedText.length }
  }
  return { entries: next, caret }
}

const plain = (element: HTMLElement) => element.innerText.replace(/\r\n?/g, '\n')
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const deletionRange = (text: string, offset: number, backward: boolean) => {
  const position = backward ? offset - 1 : offset
  if (position < 0 || position >= text.length) return undefined
  for (const { index, segment } of graphemes.segment(text)) {
    if (position >= index && position < index + segment.length) return { from: index, to: index + segment.length }
  }
  return undefined
}
const compare = (a: Node, offsetA: number, b: Node, offsetB: number) => {
  const first = document.createRange()
  first.setStart(a, offsetA)
  first.collapse(true)
  const second = document.createRange()
  second.setStart(b, offsetB)
  second.collapse(true)
  return first.compareBoundaryPoints(Range.START_TO_START, second)
}
const intersects = (range: Range, node: Node) => {
  const bounds = document.createRange()
  bounds.selectNode(node)
  return (
    compare(range.startContainer, range.startOffset, bounds.endContainer, bounds.endOffset) < 0 &&
    compare(range.endContainer, range.endOffset, bounds.startContainer, bounds.startOffset) > 0
  )
}
const offsetIn = (element: HTMLElement, node: Node, offset: number) => {
  const prefix = document.createRange()
  prefix.selectNodeContents(element)
  if (compare(node, offset, element, 0) <= 0) return 0
  if (compare(node, offset, element, element.childNodes.length) >= 0) return plain(element).length
  prefix.setEnd(node, offset)
  return prefix.toString().replace(/\r\n?/g, '\n').length
}

/** One native editing host with immutable tags and inherited-editing description spans.
 * DOM contract: data-entry-id on segments, data-annotation-tag=id on tags (contentEditable=false),
 * and data-annotation-description=id on descriptions. Display labels are never used as identity.
 */
export function createVideoAnnotationInlineSelection<T>(options: Options<T>) {
  let current = options.entries()
  let draft = options.pendingDraft?.read() ?? ''
  let lastDraftHost = draft
  let lastHost = ''
  const echoes = new Set<string>()
  const fingerprint = (entries: readonly T[]) =>
    JSON.stringify(entries.map((entry) => [options.entryId(entry), options.description(entry)]))
  lastHost = fingerprint(current)
  let past: Snapshot<T>[] = []
  let future: Snapshot<T>[] = []
  let composing = false
  let pending: Promise<void> | undefined
  let error: unknown
  let unwrittenEntries = false
  let unwrittenDraft = false
  let restoring: VideoAnnotationInlineCaret | undefined
  let tagSelected: string | undefined
  const fields = () => [...(options.root()?.querySelectorAll<HTMLElement>('[data-annotation-description]') ?? [])]
  const tags = () => [...(options.root()?.querySelectorAll<HTMLElement>('[data-annotation-tag]') ?? [])]
  const field = (id: string) => fields().find((element) => element.dataset.annotationDescription === id)
  const draftField = () => options.root()?.querySelector<HTMLElement>('[data-annotation-draft]')
  const selectionRange = () => {
    const root = options.root()
    const selection = window.getSelection()
    if (!root || !selection?.rangeCount) return undefined
    const range = selection.getRangeAt(0)
    return root.contains(range.startContainer) && root.contains(range.endContainer) ? range : undefined
  }
  const caret = (): VideoAnnotationInlineCaret | undefined => {
    const range = selectionRange()
    if (!range?.collapsed) return undefined
    const temporary = draftField()
    if (temporary && (!current.length || temporary.contains(range.startContainer)))
      return { draft: true, offset: offsetIn(temporary, range.startContainer, range.startOffset) }
    const input = fields().find((element) => element.contains(range.startContainer))
    if (input)
      return {
        entryId: input.dataset.annotationDescription ?? '',
        offset: offsetIn(input, range.startContainer, range.startOffset),
      }
    // Native arrows and clicks can land on a segment/root separator around an immutable tag.
    // Normalize such positions to a real description instead of letting unowned text enter the DOM.
    const element =
      range.startContainer instanceof HTMLElement ? range.startContainer : range.startContainer.parentElement
    const segmentId = element?.closest<HTMLElement>('[data-entry-id]')?.dataset.entryId
    const own = segmentId ? field(segmentId) : undefined
    if (own && segmentId)
      return {
        entryId: segmentId,
        offset: compare(range.startContainer, range.startOffset, own, 0) <= 0 ? 0 : plain(own).length,
      }
    const next = fields().find((item) => compare(range.startContainer, range.startOffset, item, 0) <= 0)
    const nearest = next ?? fields().at(-1)
    return nearest
      ? { entryId: nearest.dataset.annotationDescription ?? '', offset: next ? 0 : plain(nearest).length }
      : undefined
  }
  const slices = (): VideoAnnotationInlineSlice[] => {
    const range = selectionRange()
    if (!range || range.collapsed) return []
    return current.flatMap((entry) => {
      const id = options.entryId(entry)
      const input = field(id)
      const tag = tags().find((element) => element.dataset.annotationTag === id)
      const selectedTag = Boolean(tag && intersects(range, tag))
      if (!selectedTag && (!input || !intersects(range, input))) return []
      return [
        {
          entryId: id,
          tag: selectedTag,
          from: input ? offsetIn(input, range.startContainer, range.startOffset) : 0,
          to: input ? offsetIn(input, range.endContainer, range.endOffset) : 0,
        },
      ]
    })
  }
  const moveCaret = (position: VideoAnnotationInlineCaret) => {
    const input = position.draft ? draftField() : field(position.entryId)
    if (!input) return false
    // Only the outer editing host can accept native keyboard/composition input.
    // Focusing a tabbable inherited-editing span leaves Chromium on a textless
    // focus target; Selection alone must locate the entry inside the real host.
    options.root()?.focus({ preventScroll: true })
    const walker = document.createTreeWalker(input, NodeFilter.SHOW_TEXT)
    let remaining = position.offset
    let node: Node | null = walker.nextNode()
    const range = document.createRange()
    range.selectNodeContents(input)
    range.collapse(false)
    while (node) {
      if (remaining <= (node.textContent?.length ?? 0)) {
        range.setStart(node, remaining)
        range.collapse(true)
        break
      }
      remaining -= node.textContent?.length ?? 0
      node = walker.nextNode()
    }
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
    return true
  }
  const renderDescriptions = (force = false) => {
    if (composing) return
    const temporary = draftField()
    if (temporary && (force || plain(temporary) !== draft)) temporary.textContent = draft
    for (const entry of current) {
      const input = field(options.entryId(entry))
      const description = options.description(entry)
      if (input && (force || plain(input) !== description)) input.textContent = description
    }
    for (const tag of tags()) {
      if (tag.dataset.annotationTag === tagSelected) tag.dataset.selected = 'true'
      else delete tag.dataset.selected
    }
    if (restoring && moveCaret(restoring)) restoring = undefined
  }
  const enqueue = (writer: () => void | Promise<void>) => {
    const previous = pending
    if (previous) {
      pending = previous.catch(() => {}).then(writer)
    } else {
      try {
        const task = writer()
        pending = task ? Promise.resolve(task) : undefined
      } catch (failure) {
        error = failure
        pending = Promise.reject(failure)
      }
    }
    if (pending) {
      const operation = pending
      void operation
        .catch((failure: unknown) => {
          error = failure
          options.changed?.()
        })
        .finally(() => {
          if (pending === operation) pending = undefined
        })
    }
    options.changed?.()
  }
  const persistEntries = (next: readonly T[]) => {
    const acknowledge = () => {
      if (fingerprint(current) === fingerprint(next)) unwrittenEntries = false
      if (!unwrittenEntries && !unwrittenDraft) error = undefined
    }
    const task = options.replaceEntries(next)
    if (task) return Promise.resolve(task).then(acknowledge)
    acknowledge()
  }
  const persistDraft = (text: string) => {
    const acknowledge = () => {
      if (draft === text) unwrittenDraft = false
      if (!unwrittenEntries && !unwrittenDraft) error = undefined
    }
    const task = options.pendingDraft?.write(text)
    if (task) return Promise.resolve(task).then(acknowledge)
    acknowledge()
  }
  const write = (next: readonly T[]) => {
    current = next
    echoes.add(fingerprint(next))
    unwrittenEntries = true
    enqueue(() => persistEntries(next))
    renderDescriptions()
  }
  const snapshot = (): Snapshot<T> => ({ entries: current, draft, caret: caret() })
  const commit = (next: readonly T[], position: VideoAnnotationInlineCaret | undefined) => {
    if (fingerprint(next) === fingerprint(current)) return
    past = [...past, snapshot()].slice(-75)
    future = []
    tagSelected = undefined
    restoring = position
    write(next)
  }
  const commitDraft = (next: string, offset: number) => {
    if (!options.pendingDraft || next === draft) return
    past = [...past, snapshot()].slice(-75)
    future = []
    tagSelected = undefined
    draft = next
    unwrittenDraft = true
    restoring = { draft: true, offset }
    enqueue(() => persistDraft(next))
    renderDescriptions()
  }
  const draftSlice = () => {
    const input = draftField()
    const range = selectionRange()
    if (!options.pendingDraft || !input || !range || slices().length) return undefined
    if (current.length && !input.contains(range.startContainer) && !intersects(range, input)) return undefined
    return {
      from: offsetIn(input, range.startContainer, range.startOffset),
      to: offsetIn(input, range.endContainer, range.endOffset),
    }
  }
  const replaceSelection = (text: string) => {
    const temporary = draftSlice()
    if (temporary) {
      const normalized = text.replace(/\r\n?/g, '\n')
      commitDraft(
        draft.slice(0, temporary.from) + normalized + draft.slice(temporary.to),
        temporary.from + normalized.length,
      )
      return true
    }
    const selected = slices()
    const position = caret()
    if (!selected.length && position && !position.draft)
      selected.push({ entryId: position.entryId, tag: false, from: position.offset, to: position.offset })
    if (!selected.length) return false
    const result = editVideoAnnotationInlineSelection(current, selected, options, text)
    commit(
      result.entries,
      result.caret ?? (result.entries[0] ? { entryId: options.entryId(result.entries[0]), offset: 0 } : undefined),
    )
    return true
  }
  const selectTag = (id: string) => {
    const tag = tags().find((element) => element.dataset.annotationTag === id)
    if (!tag) return false
    const range = document.createRange()
    range.selectNode(tag)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
    tagSelected = id
    renderDescriptions()
    return true
  }
  const deleteText = (backward: boolean) => {
    if (slices().length) return replaceSelection('')
    const temporary = draftSlice()
    if (temporary && temporary.from !== temporary.to) return replaceSelection('')
    const position = caret()
    if (!position) return false
    if (position.draft) {
      const range = deletionRange(draft, position.offset, backward)
      if (!range) return true
      const { from, to } = range
      commitDraft(draft.slice(0, from) + draft.slice(to), from)
      return true
    }
    if (backward && position.offset === 0) return selectTag(position.entryId)
    const entry = current.find((item) => options.entryId(item) === position.entryId)
    if (!entry) return false
    const text = options.description(entry)
    // One visible character includes combining marks and joined emoji, not just surrogate pairs.
    const range = deletionRange(text, position.offset, backward)
    if (!range) return true
    const { from, to } = range
    const result = editVideoAnnotationInlineSelection(
      current,
      [{ entryId: position.entryId, tag: false, from, to }],
      options,
    )
    commit(result.entries, result.caret)
    return true
  }
  const undo = () => {
    const previous = past.at(-1)
    if (composing || !previous) return false
    past = past.slice(0, -1)
    future = [snapshot(), ...future]
    restoring = previous.caret
    tagSelected = undefined
    const draftChanged = draft !== previous.draft
    draft = previous.draft
    if (fingerprint(current) !== fingerprint(previous.entries)) write(previous.entries)
    if (draftChanged) {
      unwrittenDraft = true
      enqueue(() => persistDraft(previous.draft))
    }
    renderDescriptions()
    return true
  }
  const redo = () => {
    const next = future[0]
    if (composing || !next) return false
    future = future.slice(1)
    past = [...past, snapshot()]
    restoring = next.caret
    tagSelected = undefined
    const draftChanged = draft !== next.draft
    draft = next.draft
    if (fingerprint(current) !== fingerprint(next.entries)) write(next.entries)
    if (draftChanged) {
      unwrittenDraft = true
      enqueue(() => persistDraft(next.draft))
    }
    renderDescriptions()
    return true
  }
  const input = () => {
    if (composing) return
    const temporary = draftField()
    if (temporary && options.pendingDraft) commitDraft(plain(temporary), caret()?.offset ?? plain(temporary).length)
    const next = current.map((entry) => {
      const element = field(options.entryId(entry))
      return element ? options.withDescription(entry, plain(element)) : entry
    })
    commit(next, caret())
  }
  const keyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || composing || event.isComposing || event.keyCode === 229) event.stopPropagation()
    if (!options.root()?.isContentEditable || composing || event.isComposing || event.keyCode === 229) return
    const modified = event.ctrlKey || event.metaKey
    if (modified && (event.key.toLowerCase() === 'z' || event.key.toLowerCase() === 'y')) {
      event.preventDefault()
      if (event.shiftKey || event.key.toLowerCase() === 'y') redo()
      else undo()
      return
    }
    if (!modified && !event.altKey && (event.key === 'Backspace' || event.key === 'Delete')) {
      const target =
        event.target instanceof HTMLElement ? event.target.closest<HTMLElement>('[data-annotation-tag]') : null
      if (target?.dataset.annotationTag && !slices().length) selectTag(target.dataset.annotationTag)
      if (deleteText(event.key === 'Backspace')) event.preventDefault()
    } else if (!modified && !event.altKey && event.key === 'Enter') {
      if (replaceSelection('\n')) event.preventDefault()
    }
  }
  const beforeInput = (event: InputEvent) => {
    if (!options.root()?.isContentEditable || composing || event.isComposing || !event.cancelable) return
    let handled = false
    if (event.inputType === 'historyUndo') handled = undo()
    else if (event.inputType === 'historyRedo') handled = redo()
    else if (event.inputType.startsWith('delete')) handled = deleteText(event.inputType.endsWith('Backward'))
    else if (event.inputType === 'insertParagraph' || event.inputType === 'insertLineBreak')
      handled = replaceSelection('\n')
    else if (event.inputType === 'insertText' || event.inputType === 'insertReplacementText')
      handled = replaceSelection(event.data ?? '')
    // A session draft is a real text owner too. Unsupported insertion never produces unowned DOM text.
    if (handled || event.inputType.startsWith('insert') || event.inputType.startsWith('delete')) event.preventDefault()
  }
  const readableSelection = () => {
    const temporary = draftSlice()
    if (temporary) return draft.slice(temporary.from, temporary.to)
    return slices()
      .map((slice) => {
        const entry = current.find((item) => options.entryId(item) === slice.entryId)
        return entry
          ? `${slice.tag ? `${options.label(entry)} ` : ''}${options.description(entry).slice(slice.from, slice.to)}`
          : ''
      })
      .join('\n')
  }
  const copy = (event: ClipboardEvent) => {
    if ((!slices().length && !draftSlice()) || !event.clipboardData) return
    event.preventDefault()
    event.clipboardData.setData('text/plain', readableSelection())
    if (event.type === 'cut' && !composing && options.root()?.isContentEditable) replaceSelection('')
  }
  const paste = (event: ClipboardEvent) => {
    event.preventDefault()
    if (!composing && options.root()?.isContentEditable)
      replaceSelection(event.clipboardData?.getData('text/plain') ?? '')
  }
  const controller = {
    sync() {
      const incomingDraft = options.pendingDraft?.read() ?? ''
      if (incomingDraft !== lastDraftHost) {
        lastDraftHost = incomingDraft
        draft = incomingDraft
      }
      const incoming = options.entries()
      const key = fingerprint(incoming)
      if (key !== lastHost) {
        lastHost = key
        if (key === fingerprint(current)) current = incoming
        else if (!pending || !echoes.has(key)) {
          // Owner toolbar/history undo is authoritative even if its text appeared in an
          // earlier local echo. Only an outstanding async writer may deliver an older echo.
          current = incoming
          past = []
          future = []
          tagSelected = undefined
        }
      }
      // Metadata-only updates (re-edit + Add, refreshed previews) must never be discarded by
      // subsequent text edits or their undo. Removed entries retain their deletion preimage.
      const authoritative = new Map(incoming.map((entry) => [options.entryId(entry), entry]))
      const surviving = new Set(current.map(options.entryId))
      const merge = (entries: readonly T[]) =>
        entries.map((entry) => {
          const id = options.entryId(entry)
          const latest = surviving.has(id) ? authoritative.get(id) : undefined
          return latest ? options.withDescription(latest, options.description(entry)) : entry
        })
      current = merge(current)
      past = past.map((snapshot) => ({ ...snapshot, entries: merge(snapshot.entries) }))
      future = future.map((snapshot) => ({ ...snapshot, entries: merge(snapshot.entries) }))
      renderDescriptions()
    },
    input,
    keyDown,
    beforeInput,
    copy,
    paste,
    readableSelection,
    undo,
    redo,
    focus(position: VideoAnnotationInlineCaret) {
      restoring = position
      renderDescriptions()
    },
    compose(active: boolean) {
      if (active) {
        const position = caret()
        const range = selectionRange()
        if (
          position &&
          range &&
          !(position.draft ? draftField() : field(position.entryId))?.contains(range.startContainer)
        )
          moveCaret(position)
      }
      composing = active
      if (!active) input()
    },
    async flush() {
      input()
      const retryRequested = Boolean(error)
      // A newer full snapshot may already be queued after the failure. Drain it before deciding
      // to retry, so a successful latest write is not repeated by the Save boundary.
      while (pending) {
        const operation = pending
        try {
          await operation
        } catch (failure) {
          if (!retryRequested) throw failure
        }
        if (pending === operation) pending = undefined
      }
      if (error && retryRequested) {
        // Retry the latest retained snapshot, never the text captured by an earlier failed event.
        if (unwrittenEntries) enqueue(() => persistEntries(current))
        if (unwrittenDraft) enqueue(() => persistDraft(draft))
      }
      while (pending) {
        const operation = pending
        await operation
        if (pending === operation) pending = undefined
      }
      if (error) throw error
    },
    get pendingDescription() {
      return draft
    },
    get error() {
      return error
    },
    /** Native listeners work with Chromium's beforeinput as well as React adapters. */
    bind() {
      const root = options.root()
      if (!root) return () => {}
      const listeners = [
        ['keydown', keyDown],
        ['beforeinput', beforeInput],
        [
          'input',
          () => {
            if (options.root()?.isContentEditable) input()
          },
        ],
        ['copy', copy],
        ['cut', copy],
        ['paste', paste],
      ] as const
      for (const [type, listener] of listeners) root.addEventListener(type, listener as EventListener)
      return () => {
        for (const [type, listener] of listeners) root.removeEventListener(type, listener as EventListener)
      }
    },
  }
  return controller
}
