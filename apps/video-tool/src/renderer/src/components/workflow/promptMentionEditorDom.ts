import type { PromptEditorSerializationTree, PromptMentionSerializedSelection } from './promptMentionEditorContracts'
import { resolvePromptMentionMarkerEndpoint, serializePromptEditorTree } from './promptMentionEditorModel'

const markerForElement = (node: Node): string | undefined =>
  node instanceof HTMLElement ? node.dataset.marker : undefined

const domSerializationTree = (node: Node): PromptEditorSerializationTree => {
  if (node.nodeType === Node.TEXT_NODE) {
    return { type: 'text', text: node.textContent ?? '' }
  }
  const marker = markerForElement(node)
  if (marker !== undefined) return { type: 'marker', marker }
  if (node instanceof HTMLBRElement) return { type: 'break' }
  return {
    type: 'element',
    children: [...node.childNodes].map(domSerializationTree),
  }
}

const solePlaceholderBreak = (root: HTMLElement): Node | undefined => {
  const meaningfulNodes: Node[] = []
  const visit = (node: Node): void => {
    if (markerForElement(node) !== undefined) {
      meaningfulNodes.push(node)
      return
    }
    if (node.nodeType === Node.TEXT_NODE) {
      if ((node.textContent?.length ?? 0) > 0) meaningfulNodes.push(node)
      return
    }
    if (node instanceof HTMLBRElement) {
      meaningfulNodes.push(node)
      return
    }
    node.childNodes.forEach(visit)
  }
  visit(root)
  return meaningfulNodes.length === 1 && meaningfulNodes[0] instanceof HTMLBRElement ? meaningfulNodes[0] : undefined
}

const serializeNode = (node: Node, placeholderBreak?: Node): string => {
  if (node === placeholderBreak) return ''
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? ''
  const marker = markerForElement(node)
  if (marker !== undefined) return marker
  if (node instanceof HTMLBRElement) return '\n'
  return [...node.childNodes].map((child) => serializeNode(child, placeholderBreak)).join('')
}

const serializedNodeLength = (node: Node, placeholderBreak?: Node): number =>
  serializeNode(node, placeholderBreak).length

export const serializePromptMentionEditor = (editor: HTMLElement): string =>
  serializePromptEditorTree(domSerializationTree(editor))

const offsetForDomPoint = (
  root: HTMLElement,
  target: Node,
  targetOffset: number,
  boundary: 'caret' | 'selection-start' | 'selection-end' = 'caret',
): number | undefined => {
  let serializedOffset = 0
  let result: number | undefined
  const placeholderBreak = solePlaceholderBreak(root)
  const visit = (node: Node): boolean => {
    const marker = markerForElement(node)
    if (marker !== undefined && node instanceof HTMLElement && (node === target || node.contains(target))) {
      result = resolvePromptMentionMarkerEndpoint(
        serializedOffset,
        serializedOffset + marker.length,
        targetOffset,
        boundary,
      )
      return true
    }
    if (node === target) {
      if (node.nodeType === Node.TEXT_NODE) {
        result = serializedOffset + Math.min(targetOffset, node.textContent?.length ?? 0)
        return true
      }
      const children = [...node.childNodes]
      result =
        serializedOffset +
        children
          .slice(0, Math.min(targetOffset, children.length))
          .reduce((total, child) => total + serializedNodeLength(child, placeholderBreak), 0)
      return true
    }
    if (marker !== undefined) {
      serializedOffset += marker.length
      return false
    }
    if (node.nodeType === Node.TEXT_NODE) {
      serializedOffset += node.textContent?.length ?? 0
      return false
    }
    if (node instanceof HTMLBRElement) {
      serializedOffset += serializedNodeLength(node, placeholderBreak)
      return false
    }
    for (const child of node.childNodes) if (visit(child)) return true
    return false
  }
  if (!root.contains(target) && target !== root) return undefined
  visit(root)
  return result
}

export const getPromptMentionSerializedSelection = (
  root: HTMLElement,
): PromptMentionSerializedSelection | undefined => {
  const selection = window.getSelection()
  if (!selection || selection.rangeCount === 0) return undefined
  const range = selection.getRangeAt(0)
  const start = offsetForDomPoint(
    root,
    range.startContainer,
    range.startOffset,
    range.collapsed ? 'caret' : 'selection-start',
  )
  const end = offsetForDomPoint(root, range.endContainer, range.endOffset, range.collapsed ? 'caret' : 'selection-end')
  if (start === undefined || end === undefined) return undefined
  return { start: Math.min(start, end), end: Math.max(start, end) }
}

/** Returns the visible end of the current selection for a Portal menu anchor. */
export const promptMentionSelectionRect = (root: HTMLElement): DOMRect | undefined => {
  const selection = window.getSelection()
  if (!selection || selection.rangeCount === 0) return undefined
  const range = selection.getRangeAt(0)
  if (!root.contains(range.endContainer) && range.endContainer !== root) return undefined
  const collapsed = range.cloneRange()
  collapsed.collapse(false)
  const rect = collapsed.getBoundingClientRect()
  if (rect.width > 0 || rect.height > 0) return rect
  return [...collapsed.getClientRects()].find((candidate) => candidate.width > 0 || candidate.height > 0)
}

const siblingIndex = (node: Node): number =>
  node.parentNode ? [...node.parentNode.childNodes].indexOf(node as ChildNode) : 0

export const setPromptMentionSerializedCaret = (root: HTMLElement, requestedOffset: number): void => {
  const targetOffset = Math.max(0, Math.min(requestedOffset, serializePromptMentionEditor(root).length))
  let serializedOffset = 0
  let point: { node: Node; offset: number } | undefined
  const placeholderBreak = solePlaceholderBreak(root)
  const visit = (node: Node): boolean => {
    if (node.nodeType === Node.TEXT_NODE) {
      const length = node.textContent?.length ?? 0
      if (targetOffset <= serializedOffset + length) {
        point = { node, offset: targetOffset - serializedOffset }
        return true
      }
      serializedOffset += length
      return false
    }
    const marker = markerForElement(node)
    if (marker !== undefined) {
      const parent = node.parentNode
      if (!parent) return false
      if (targetOffset === serializedOffset) {
        point = { node: parent, offset: siblingIndex(node) }
        return true
      }
      if (targetOffset <= serializedOffset + marker.length) {
        point = { node: parent, offset: siblingIndex(node) + 1 }
        return true
      }
      serializedOffset += marker.length
      return false
    }
    if (node instanceof HTMLBRElement) {
      const parent = node.parentNode
      const length = serializedNodeLength(node, placeholderBreak)
      if (length > 0 && targetOffset <= serializedOffset + length && parent) {
        point = { node: parent, offset: siblingIndex(node) + 1 }
        return true
      }
      serializedOffset += length
      return false
    }
    for (const child of node.childNodes) if (visit(child)) return true
    return false
  }
  visit(root)
  const resolved = point ?? { node: root, offset: root.childNodes.length }
  const selection = window.getSelection()
  if (!selection) return
  const range = document.createRange()
  range.setStart(resolved.node, resolved.offset)
  range.collapse(true)
  selection.removeAllRanges()
  selection.addRange(range)
}
