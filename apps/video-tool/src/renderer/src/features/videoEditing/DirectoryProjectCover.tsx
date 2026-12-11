import { Film, ImageOff, Music2, Scissors } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { EditProjectIpcApi } from '../../../../shared/ipc/editProjects'

type CoverRequest = { editProjectId: string; expectedRevision: number; clipId: string; timeMs: number }

export function createDirectoryCoverCache(api: EditProjectIpcApi) {
  const entries = new Map<string, { revision: number; frame: Promise<string | undefined> }>()
  return ({ editProjectId, expectedRevision, clipId, timeMs }: CoverRequest) => {
    const cached = entries.get(editProjectId)
    if (cached?.revision === expectedRevision) return cached.frame
    const frame = Promise.resolve().then(() => api.getEditProjectThumbnails?.({ editProjectId, expectedRevision, clipId, timesMs: [timeMs] }))
      .then(result => result?.[0], () => undefined)
    entries.set(editProjectId, { revision: expectedRevision, frame })
    return frame
  }
}

export type DirectoryCoverReader = ReturnType<typeof createDirectoryCoverCache>

type CoverProps = { active: boolean; read: DirectoryCoverReader; label: (en: string, zh: string) => string }
  & ({ kind: 'picture'; request: CoverRequest } | { kind: 'audio' | 'empty' | 'no-picture' })

export function DirectoryProjectCover(props: CoverProps) {
  if (props.kind === 'picture') return <PictureCover {...props} />
  return <span className="edit-directory-cover">
    {props.kind === 'audio' ? <Music2 size={25} aria-hidden="true" /> : props.kind === 'empty' ? <Scissors size={25} aria-hidden="true" /> : <ImageOff size={25} aria-hidden="true" />}
    <span>{props.kind === 'audio' ? props.label('Audio only', '纯音频') : props.kind === 'empty' ? props.label('Empty project', '空工程') : props.label('No visible picture', '无可见画面')}</span>
  </span>
}

function PictureCover({ active, read, request, label }: CoverProps & { request: CoverRequest }) {
  const holder = useRef<HTMLSpanElement>(null)
  const [result, setResult] = useState<{ src?: string | undefined }>()
  const { editProjectId, expectedRevision, clipId, timeMs } = request
  useEffect(() => {
    if (!active || !holder.current || result) return
    let live = true
    const observer = new IntersectionObserver(([entry]) => {
      if (!live || !entry?.isIntersecting || !entry.intersectionRatio) return
      observer.disconnect()
      void read({ editProjectId, expectedRevision, clipId, timeMs }).then(src => {
        if (live) setResult({ src })
      })
    })
    observer.observe(holder.current)
    return () => { live = false; observer.disconnect() }
  }, [active, read, result, editProjectId, expectedRevision, clipId, timeMs])

  return <span ref={holder} className="edit-directory-cover">
    {result?.src ? <>
      <img src={result.src} alt="" draggable={false} onError={() => setResult({})} />
      <span className="edit-directory-cover-label">{label('Source cover', '素材封面')}</span>
    </> : <>{result ? <ImageOff size={25} aria-hidden="true" /> : <Film size={25} aria-hidden="true" />}
      <span>{result ? label('Thumbnail unavailable', '缩略图不可用') : label('Source cover', '素材封面')}</span>
    </>}
  </span>
}
