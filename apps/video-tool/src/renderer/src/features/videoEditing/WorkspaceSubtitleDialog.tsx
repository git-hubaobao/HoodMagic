import { useId, useRef, useState, type RefObject } from 'react'
import { ModalSurface } from '../../components/ModalSurface'
import type { EditTimelineIntent } from '@hoodmagic/video-core'

type Cue = NonNullable<Extract<EditTimelineIntent, { kind: 'cue' }>['cue']>

export function WorkspaceSubtitleDialog({ language, at, disabled, close, save, opener }: Readonly<{
  language: 'en' | 'zh'; at: number; disabled: boolean; close(): void; save(cue: Cue): Promise<void>; opener: RefObject<HTMLElement | null>
}>) {
  const t = (en: string, zh: string) => language === 'zh' ? zh : en
  const title = useId()
  const text = useRef<HTMLTextAreaElement>(null)
  const submitted = useRef(false)
  const [error, setError] = useState('')
  return <ModalSurface open labelledBy={title} backdropClassName="ve-subtitle-backdrop" surfaceClassName="ve-subtitle-dialog"
    openerRef={opener} initialFocusRef={text} onClose={() => { if (!submitted.current) close() }}>
    <form onSubmit={event => {
      event.preventDefault(); if (disabled || submitted.current) return
      const data = new FormData(event.currentTarget)
      const startMs = Number(data.get('start')); const endMs = Number(data.get('end'))
      if (endMs <= startMs) { setError(t('The end must come after the start.', '终点必须晚于起点。')); return }
      submitted.current = true; setError('')
      void save({ startMs, endMs, text: String(data.get('text')) }).catch(reason => {
        setError(reason instanceof Error ? reason.message : String(reason))
      }).finally(() => { submitted.current = false })
    }}>
      <h3 id={title}>{t('Add subtitle', '添加字幕')}</h3>
      <label>{t('Subtitle text', '字幕正文')}<textarea name="text" ref={text} required /></label>
      <div className="ve-subtitle-times">
        <label>{t('Start (ms)', '起点（毫秒）')}<input type="number" min={0} name="start" defaultValue={at} required /></label>
        <label>{t('End (ms)', '终点（毫秒）')}<input type="number" min={1} name="end" defaultValue={at + 1500} required /></label>
      </div>
      {error && <p role="alert">{error}</p>}
      <footer><button type="button" disabled={submitted.current} onClick={() => { if (!submitted.current) close() }}>{t('Cancel', '取消')}</button>
        <button className="ve-primary" type="submit" disabled={disabled}>{t('Save subtitle', '保存字幕')}</button></footer>
    </form>
  </ModalSurface>
}
