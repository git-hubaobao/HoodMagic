import { useEffect, useRef, useState } from 'react'
import type { EditSequenceClip } from '@hoodmagic/video-core'

export type ReadWaveform = (clipId: string) => Promise<{ peaks: readonly number[] }>

/** Keep the request queue scoped to visible items, without aborting/restarting Main decodes on every scroll. */
export function useTimelineWaveforms(revision: number, visibleIds: readonly string[], read?: ReadWaveform) {
  const [data, update] = useState<ReadonlyMap<string, readonly number[]>>(new Map())
  const pending = useRef(new Set<string>())
  const attempted = useRef(new Set<string>())
  const disposed = useRef(false)
  const latest = useRef({ visibleIds, revision, read })
  latest.current = { visibleIds, revision, read }
  const key = (rev: number, id: string) => `${rev}:${id}`
  function pump() {
    const { visibleIds, revision, read } = latest.current
    if (disposed.current || !read) return
    for (const id of visibleIds) {
      if (pending.current.size >= 3) break
      const token = key(revision, id)
      if (attempted.current.has(token)) continue
      attempted.current.add(token); pending.current.add(token)
      void Promise.resolve().then(() => read(id)).then(({ peaks }) => {
        if (!disposed.current && latest.current.revision === revision && peaks.length) update(previous => {
          const entries = new Map(previous.size < 256 ? previous : [...previous].slice(-128))
          entries.set(token, peaks); return entries
        })
      }).catch(() => {}).finally(() => { pending.current.delete(token); pump() })
    }
  }
  useEffect(() => { disposed.current = false; return () => { disposed.current = true } }, [])
  const visibleKey = JSON.stringify(visibleIds)
  useEffect(() => { pump() }, [visibleKey, revision, read])
  useEffect(() => {
    const prefix = `${revision}:`
    attempted.current = new Set([...attempted.current].filter(key => key.startsWith(prefix)))
    update(previous => new Map([...previous].filter(([key]) => key.startsWith(prefix))))
  }, [revision])
  return (id: string) => data.get(key(revision, id))
}

export function trimmedWaveform(peaks: readonly number[], clip: Pick<EditSequenceClip, 'inMs' | 'outMs' | 'source'>, max = 196) {
  const duration = clip.source.durationMs
  if (!peaks.length || duration <= 0 || clip.inMs >= clip.outMs) return []
  const from = Math.max(0, Math.floor(clip.inMs / duration * peaks.length))
  const to = Math.min(peaks.length, Math.ceil(clip.outMs / duration * peaks.length))
  const count = Math.max(0, Math.min(max, to - from))
  return Array.from({ length: count }, (_, index) => {
    const first = from + Math.floor(index * (to - from) / count)
    const last = from + Math.floor((index + 1) * (to - from) / count)
    let peak = 0
    for (let bin = first; bin < last; bin++) {
      const amplitude = peaks[bin]
      if (amplitude !== undefined && Number.isFinite(amplitude)) peak = Math.max(peak, amplitude)
    }
    return Math.min(1, peak)
  })
}

export function TimelineWaveform({ peaks, clip, pixels }: { peaks: readonly number[]; clip: EditSequenceClip; pixels: number }) {
  const bins = trimmedWaveform(peaks, clip, Math.max(1, Math.min(196, Math.floor(pixels / 2))))
  if (!bins.some(Boolean)) return null
  return <svg className="ve-waveform" viewBox={`0 0 ${bins.length} 24`} preserveAspectRatio="none" aria-hidden="true">
    <path fill="none" stroke="currentColor" strokeWidth=".64" d={bins.map((value, index) => `M${index + .5} ${12 - 12 * value}V${12 + 12 * value}`).join('')} />
  </svg>
}
