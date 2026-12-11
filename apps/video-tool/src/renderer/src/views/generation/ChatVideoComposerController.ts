import type { VideoPrimarySourceIdentity } from '@hoodmagic/video-core'
import { useEffect, useRef, useState } from 'react'
import type { SharedOperationDraft } from '../../components/generation/SharedOperationDraft'
import type { VideoOperationOpenRequest } from '../../components/generation/videoOperationModel'

const requestedSources = new Map<string, VideoPrimarySourceIdentity>()
export const requestedChatOperationSource = (conversationId: string, operation: 'edit' | 'extend') =>
  pendingOperations.get(conversationId)?.request.operation === operation
    ? pendingOperations.get(conversationId)?.request.primarySource
    : requestedSources.get(`${conversationId}:${operation}`)
export const rememberChatOperationSource = (
  conversationId: string,
  operation: 'edit' | 'extend',
  source: VideoPrimarySourceIdentity | undefined,
) => {
  const key = `${conversationId}:${operation}`
  if (source) {
    if (JSON.stringify(requestedSources.get(key)) !== JSON.stringify(source)) requestedSources.set(key, source)
  } else requestedSources.delete(key)
}
const eventName = 'hoodmagic-chat-video-composer'
type PendingOperation = { request: VideoOperationOpenRequest; sourceChanged: boolean }
const pendingOperations = new Map<string, PendingOperation>()

/** A saved source survives an unmounted Chat; only its owner consumes the intent. */
export const queueChatVideoOperation = (request: VideoOperationOpenRequest): void => {
  if (request.context.surface !== 'chat') return
  const id = request.context.conversationId
  const previous = pendingOperations.get(id)
  const sourceChanged =
    (JSON.stringify(previous?.request.primarySource) === JSON.stringify(request.primarySource) &&
      previous?.sourceChanged) ||
    JSON.stringify(requestedSources.get(`${id}:${request.operation}`)) !== JSON.stringify(request.primarySource)
  pendingOperations.set(id, { request, sourceChanged })
  if (request.primarySource) rememberChatOperationSource(id, request.operation, request.primarySource)
}
export const consumeChatVideoOperation = (conversationId: string): PendingOperation | undefined => {
  const pending = pendingOperations.get(conversationId)
  pendingOperations.delete(conversationId)
  if (pending?.request.primarySource)
    rememberChatOperationSource(conversationId, pending.request.operation, pending.request.primarySource)
  return pending
}
export const loadChatVideoOperation = (request: VideoOperationOpenRequest): void => {
  if (request.context.surface !== 'chat') return
  queueChatVideoOperation(request)
  window.dispatchEvent(new CustomEvent(eventName, { detail: { conversationId: request.context.conversationId } }))
}
export const chatOperationDraftKey = (conversationId: string, operation: 'edit' | 'extend') =>
  `hoodmagic-chat-video-operation:${conversationId}:${operation}`
export function readChatOperationDraft(
  conversationId: string,
  operation: 'edit' | 'extend',
  modelConfigId: string,
  source?: VideoPrimarySourceIdentity,
): SharedOperationDraft {
  const fallback: SharedOperationDraft = {
    prompt: '',
    modelConfigId,
    duration: 5,
    resolution: '720p',
    outputFormat: 'mp4',
    direction: 'forward',
    aspectRatio: 'adaptive',
  }
  try {
    const key = chatOperationDraftKey(conversationId, operation)
    const saved = source ? localStorage.getItem(`${key}:${JSON.stringify(source)}`) : localStorage.getItem(key)
    const legacy = localStorage.getItem(
      `hoodmagic-video-draft:chat:${conversationId}:${operation}:${JSON.stringify(source ?? '')}`,
    )
    const value = JSON.parse(saved ?? legacy ?? 'null') as Partial<SharedOperationDraft> | null
    const restored = { ...fallback, ...value }
    return source && JSON.stringify(source) !== JSON.stringify(restored.source)
      ? { ...fallback, source }
      : { ...restored, ...(source ? { source } : {}) }
  } catch {
    return { ...fallback, ...(source ? { source } : {}) }
  }
}
export function useChatVideoComposerController({
  conversationId,
  modelConfigId,
  setMode,
  setMediaKind,
}: {
  conversationId: string
  modelConfigId: string
  setMode(mode: 'edit' | 'extend'): void
  setMediaKind(kind: 'video'): void
}) {
  const callbacks = useRef({ setMode, setMediaKind, modelConfigId })
  callbacks.current = { setMode, setMediaKind, modelConfigId }
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    let live = true
    let focusFrame = 0
    const receive = (initial = false) => {
      const pending = consumeChatVideoOperation(conversationId)
      if (!pending) return
      const { request, sourceChanged } = pending
      const draft = readChatOperationDraft(
        conversationId,
        request.operation,
        request.modelConfigId ?? callbacks.current.modelConfigId,
        request.primarySource,
      )
      if (request.operation === 'extend') {
        try {
          localStorage.setItem(chatOperationDraftKey(conversationId, request.operation), JSON.stringify(draft))
        } catch {
          return
        }
      }
      callbacks.current.setMediaKind('video')
      callbacks.current.setMode(request.operation)
      // Same-source annotation receipts must not remount a freshly typed prompt.
      if (!initial && (sourceChanged || request.operation === 'extend')) setRevision((value) => value + 1)
      cancelAnimationFrame(focusFrame)
      focusFrame = requestAnimationFrame(() => {
        focusFrame = requestAnimationFrame(() => {
          if (!live) return
          const input = document.querySelector<HTMLTextAreaElement>('.dream-composer-dock textarea')
          if (input && !input.closest('[inert], [hidden]')) input.focus({ preventScroll: true })
        })
      })
    }
    const listener = (event: Event) => {
      if ((event as CustomEvent<{ conversationId: string }>).detail?.conversationId === conversationId) receive()
    }
    window.addEventListener(eventName, listener)
    receive(true)
    return () => {
      live = false
      cancelAnimationFrame(focusFrame)
      window.removeEventListener(eventName, listener)
    }
  }, [conversationId])
  return { revision }
}
