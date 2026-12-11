import { useEffect, useRef, useState } from 'react'
import type { CreativeApi, CreativeArtifactPresentation, CreativeArtifactRef, CreativeTarget } from '../../../../shared/creative/contracts'

export const CREATIVE_ARTIFACT_REFRESH_MS = 1500
const REVALIDATION_THROTTLE_MS = 300
const MAX_CONSECUTIVE_FAILURES = 3
type Projection = Readonly<{ owner: string; card?: CreativeArtifactPresentation; error?: unknown }>

/** Only visible processing cards poll. Every refresh is a serialized read-only
 * Main projection; terminal/unknown results wait for focus or visibility. */
export function useCreativeArtifactPresentation(api: CreativeApi, projectId: string, target: CreativeTarget) {
  const element = useRef<HTMLElement>(null)
  const parentId = 'parentId' in target && typeof target.parentId === 'string' ? target.parentId : undefined
  const owner = JSON.stringify([projectId, target.kind, target.id, target.revision, parentId])
  const [projection, setProjection] = useState<Projection>({ owner })
  // An IPC read cannot be aborted. Preserve the tail across target changes so a
  // new owner waits for an older read instead of opening a second concurrent one.
  const tail = useRef<Promise<void>>(Promise.resolve())
  useEffect(() => {
    let live = true, reading = false, requested = false, processing = false, failures = 0, lastStarted = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const node = element.current
    const bounds = node?.getBoundingClientRect()
    let visible = !!bounds && bounds.width > 0 && bounds.height > 0 && bounds.bottom > 0 && bounds.right > 0 && bounds.top < window.innerHeight && bounds.left < window.innerWidth
    const foreground = () => visible && document.visibilityState !== 'hidden'
    const clear = () => { if (timer !== undefined) clearTimeout(timer); timer = undefined }
    const kind: CreativeArtifactRef['kind'] = target.kind === 'storyboard_book' ? 'storyboard' : target.kind === 'project_document' ? 'document' : target.kind as CreativeArtifactRef['kind']
    const refs: readonly CreativeArtifactRef[] = [{ kind, id: target.id, ...(target.revision !== undefined ? { revision: target.revision } : {}), ...(parentId ? { parentId } : {}) }]
    setProjection({ owner })
    const schedule = (delay: number) => {
      clear()
      if (live && foreground()) timer = setTimeout(() => { timer = undefined; void read() }, delay)
    }
    const read = async (initial = false) => {
      if (!live || !initial && !foreground()) return
      if (reading) { requested = true; return }
      reading = true; clear()
      const pending = tail.current.catch(() => {}).then(async () => {
        if (!live || !initial && !foreground()) return
        lastStarted = Date.now()
        try {
          const response = await api.creative({ type: 'artifactPresentation', projectId, refs })
          if (!live) return
          if (response.error) throw response.error
          const card = (response.result as readonly CreativeArtifactPresentation[] | undefined)?.[0]
          if (!card || card.ref.id !== target.id || card.ref.kind !== kind || card.ref.revision !== target.revision
            || ('parentId' in card.ref ? card.ref.parentId : undefined) !== parentId) throw new Error('creative_artifact_projection_unavailable')
          processing = card.state === 'processing'; failures = 0
          setProjection({ owner, card })
        } catch (error) {
          if (!live) return
          failures++
          setProjection(previous => ({ owner, ...(previous.owner === owner && previous.card ? { card: previous.card } : {}), error }))
        }
      })
      tail.current = pending.catch(() => {})
      try { await pending } finally {
        reading = false
        if (!live) return
        if (requested && foreground()) { requested = false; schedule(Math.max(0, REVALIDATION_THROTTLE_MS - (Date.now() - lastStarted))) }
        else if (processing && failures < MAX_CONSECUTIVE_FAILURES) schedule(Math.min(6000, CREATIVE_ARTIFACT_REFRESH_MS * 2 ** failures))
      }
    }
    const revalidate = () => {
      if (!live || !foreground()) { clear(); return }
      failures = 0
      if (reading) { requested = true; return }
      schedule(Math.max(0, REVALIDATION_THROTTLE_MS - (Date.now() - lastStarted)))
    }
    const visibility = () => { if (document.visibilityState === 'hidden') { clear(); requested = false } else revalidate() }
    const observer = typeof IntersectionObserver === 'undefined' ? undefined : new IntersectionObserver(entries => {
      const entry = entries.find(entry => entry.target === node)
      if (!entry) return
      const next = entry.isIntersecting && entry.intersectionRatio > 0
      if (next === visible) return
      visible = next
      if (visible) revalidate(); else { clear(); requested = false }
    })
    if (node) observer?.observe(node)
    window.addEventListener('focus', revalidate)
    document.addEventListener('visibilitychange', visibility)
    // Preserve one initial projection for each mounted ref. Repeated history
    // refresh is restricted by viewport visibility and processing state above.
    void read(true)
    return () => { live = false; requested = false; clear(); observer?.disconnect(); window.removeEventListener('focus', revalidate); document.removeEventListener('visibilitychange', visibility) }
  }, [api, projectId, target.kind, target.id, target.revision, parentId, owner])
  return { element, ...(projection.owner === owner ? { card: projection.card, error: projection.error } : {}) }
}
