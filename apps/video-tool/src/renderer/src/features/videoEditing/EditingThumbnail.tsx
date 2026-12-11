import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { EditProjectIpcApi } from '../../../../shared/ipc/editProjects'

export type ReadThumbnail = (target: { assetId: string } | { clipId: string; timesMs: number[] }) => Promise<readonly (string | undefined)[]>

export function useEditingThumbnailQueue(api: EditProjectIpcApi, editProjectId: string, expectedRevision: number): ReadThumbnail | undefined {
  type Result = readonly (string | undefined)[]
  const queue = useRef<(() => void)[]>([])
  const active = useRef(0)
  const current = useRef({ api, editProjectId, expectedRevision }); current.current = { api, editProjectId, expectedRevision }
  const request = useCallback<ReadThumbnail>(target => new Promise<Result>((resolve) => {
    const revision = expectedRevision
    const drain = () => {
      const next = queue.current.shift()
      if (next) next()
      else active.current--
    }
    const run = () => {
      const latest = current.current
      if (latest.expectedRevision !== revision || latest.editProjectId !== editProjectId || !latest.api.getEditProjectThumbnails) { resolve([]); queueMicrotask(drain); return }
      void latest.api.getEditProjectThumbnails({ editProjectId, expectedRevision: revision, ...target }).then(resolve, () => resolve([])).finally(drain)
    }
    if (active.current >= 2) {
      if (queue.current.length >= 72) { resolve([]); return }
      queue.current.push(run)
    } else { active.current++; run() }
  }), [editProjectId, expectedRevision])
  return api.getEditProjectThumbnails ? request : undefined
}

/** Cosmetic frames only. Time and source facts remain owned by Main. */
export function EditingThumbnail({ read, assetId, clipId, timesMs, className, fallback }: {
  read?: ReadThumbnail | undefined; assetId?: string; clipId?: string; timesMs?: readonly number[]; className: string; fallback?: ReactNode
}) {
  const holder = useRef<HTMLSpanElement>(null)
  const [visible, setVisible] = useState(false)
  const [images, setImages] = useState<readonly (string | undefined)[]>([])
  const timesKey = timesMs?.join(',')
  useEffect(() => {
    if (!holder.current || !read) return
    const observer = new IntersectionObserver(([entry]) => setVisible(Boolean(entry?.isIntersecting)))
    observer.observe(holder.current)
    return () => observer.disconnect()
  }, [read])
  useEffect(() => {
    if (!read || !visible) return
    let active = true
    const target = assetId ? { assetId } : clipId && timesKey ? { clipId, timesMs: timesKey.split(',').map(Number) } : undefined
    if (target) void read(target).then(result => { if (active) setImages(result) })
    return () => { active = false }
  }, [read, visible, assetId, clipId, timesKey])
  return <span ref={holder} aria-hidden="true" className={className}>{read && images.some(Boolean)
    ? images.map((src, index) => src && <img key={index} src={src} alt="" draggable={false} />) : fallback}</span>
}
