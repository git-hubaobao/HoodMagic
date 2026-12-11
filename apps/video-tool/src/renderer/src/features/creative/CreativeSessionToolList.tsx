import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { BookOpen, Film, ScanLine, Sparkles, Video } from 'lucide-react'
import type { CreativeApi, CreativeTarget } from '../../../../shared/creative/contracts'
import type { CreativeSessionTool } from '../../../../shared/creative/sessionTools'
import type { CreativeObjectOpener } from './creativeObjectNavigation'

const icons = { canvas: ScanLine, storyboard: BookOpen, director: Video, animation: Sparkles, 'video-editing': Film }
const labels = { canvas: ['画布', 'Canvas'], storyboard: ['分镜本', 'Storyboard'], director: ['导演台', 'Director'], animation: ['动画', 'Animation'], 'video-editing': ['视频剪辑', 'Video editing'] }

/** Mount per session; neither unresolved reads nor clicks can cross selections. */
export function CreativeSessionToolList({ api, projectId, sessionId, sequence, language, onOpen }: {
  api: CreativeApi
  projectId: string
  sessionId: string
  sequence: string
  language: 'zh' | 'en'
  onOpen: CreativeObjectOpener
}) {
  const [rows, setRows] = useState<readonly CreativeSessionTool[]>([])
  const [feedback, setFeedback] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [loaded, setLoaded] = useState(false)
  const alive = useRef(false)
  const click = useRef(0)
  const c = (zh: string, en: string) => language === 'zh' ? zh : en
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; click.current++ } }, [])
  useEffect(() => {
    let active = true
    void api.creative({ type: 'sessionTools', projectId, sessionId }).then(({ result }) => {
      if (active) { setRows(Array.isArray(result) ? result as CreativeSessionTool[] : []); setLoaded(true) }
    }).catch(() => { if (active) { setRows([]); setLoaded(true) } })
    return () => { active = false }
  }, [api, projectId, sessionId, sequence, refresh])
  const open = async ({ kind, id }: CreativeSessionTool) => {
    const intent = ++click.current
    setFeedback('')
    try {
      const { result } = await api.creative({ type: 'sessionToolTarget', projectId, sessionId, kind, id })
      if (!alive.current || intent !== click.current) return
      const target = result as CreativeTarget | null
      if (target) { onOpen(target.kind, target.id, projectId, target); return }
    } catch { /* The original row may have been removed or moved. */ }
    if (!alive.current || intent !== click.current) return
    // Removing the unavailable row must not leave keyboard focus on the body.
    const focused = document.activeElement
    if (focused instanceof HTMLElement && focused.dataset.objectId === id) focused.closest('aside')?.querySelector<HTMLButtonElement>('.creative-context-header button')?.focus({ preventScroll: true })
    setFeedback(c('这件作品目前无法打开。','This work can no longer be opened.'))
    setRefresh(value => value + 1)
  }
  return <div className="creative-context-body creative-session-tool-body">
    <ul className="creative-session-tools" aria-label={c('本会话的工具作品','Tool works in this chat')}>
      {rows.map(row => { const Icon = icons[row.kind]; return <li key={`${row.kind}:${row.id}`}>
        <button type="button" onClick={() => { void open(row) }} aria-label={`${labels[row.kind][language === 'zh' ? 0 : 1]} · ${row.title}`} data-object-id={row.id}>
          <Icon size={16} aria-hidden="true" /><span title={row.title}>{row.title}</span>
        </button>
      </li> })}
    </ul>
    {loaded && !rows.length ? <span className="sr-only">{c('本会话尚未操作工具作品。','No tool works have been operated on in this chat.')}</span> : null}
    {feedback ? <p className="creative-session-tool-feedback" role="status" tabIndex={-1}>{feedback}</p> : null}
  </div>
}
