import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { getVideoToolApi } from '../../api'
import { ImageStreamingPreviewStore, type ImagePreviewSelector } from '../../image/imageStreamingPreviewStore'
const previews = new ImageStreamingPreviewStore()
let consumers = 0
let detach: (() => void) | undefined
let timer: ReturnType<typeof setInterval> | undefined
const acquire = () => {
  if (++consumers === 1) {
    detach = getVideoToolApi()?.onImageTaskEvent(previews.accept)
    timer = setInterval(previews.expire, 30_000)
  }
  return () => {
    if (--consumers === 0) { detach?.(); detach = undefined; clearInterval(timer); timer = undefined; previews.clear() }
  }
}
/** No save, drag, reference, media-window or Canvas promotion actions are attached to a preview. */
export function ImageStreamingPreview({ selector, chinese = true, compact = false }: {
  selector: ImagePreviewSelector; chinese?: boolean; compact?: boolean
}) {
  useEffect(acquire, [])
  const key = 'taskId' in selector ? selector.taskId : [selector.workflowId, selector.nodeId, selector.runId].join('\u0000')
  const getSnapshot = useCallback(() => previews.get(selector), [key])
  const preview = useSyncExternalStore(previews.subscribe, getSnapshot, () => undefined)
  if (!preview) return null
  const label = chinese ? '临时流式预览，不是最终产物' : 'Temporary streaming preview, not a final output'
  return <figure data-image-stream-preview="" style={compact ? { position: 'absolute', inset: 0, zIndex: 1, margin: 0, pointerEvents: 'none', overflow: 'hidden', background: 'var(--color-bg, #17191d)' } : { margin: '12px 0', maxWidth: 512 }} onContextMenu={event => event.preventDefault()}>
    <img alt={label} src={preview.dataUrl} width={preview.width} height={preview.height} draggable={false} style={{ display: 'block', width: '100%', height: compact ? '100%' : 'auto', objectFit: 'contain' }} />
    <figcaption style={compact ? { position: 'absolute', bottom: 0, left: 0, right: 0, padding: 6, fontSize: 10, background: '#111d', color: '#fff' } : { fontSize: 12, opacity: .75 }}>{label} · {preview.outputIndex + 1}</figcaption>
  </figure>
}
