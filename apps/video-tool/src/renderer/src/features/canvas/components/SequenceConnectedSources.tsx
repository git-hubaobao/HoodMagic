import { useState } from 'react'
import type { EditSequence, EditSequenceInsertPatch, EditSequenceSource } from '@hoodmagic/video-core'
import { clipEnd } from '../application/sequenceEditorModel'

export type ConnectedSequenceSource = Readonly<{ id: string; label: string; kind: 'video' | 'audio' | 'image' }>

type Props = Readonly<{
  sources: readonly ConnectedSequenceSource[]
  sequence: EditSequence
  cursor: number
  language: 'en' | 'zh'
  disabled: boolean
  resolve: (nodeId: string) => Promise<EditSequenceSource>
  onInsert: (revision: number, patch: EditSequenceInsertPatch) => Promise<void>
}>

export function SequenceConnectedSources({ sources, sequence, cursor, language, disabled, resolve, onInsert }: Props) {
  const [selected, setSelected] = useState('')
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const t = (en: string, zh: string) => language === 'zh' ? zh : en
  const picked = sources.find(source => source.id === selected)
  const pictureClips = sequence.tracks.filter(track => track.kind === 'video').flatMap(track => track.clips)
  const availableUntil = pictureClips.reduce((end, clip) => {
    if (clip.startMs <= cursor && cursor < clipEnd(clip)) return cursor
    return clip.startMs > cursor ? Math.min(end, clip.startMs) : end
  }, 86_400_000)
  const blocked = picked?.kind !== 'audio' && availableUntil === cursor
  const add = async () => {
    if (!picked || pending || disabled || blocked) return
    setPending(true)
    setFailed(false)
    try {
      const source = await resolve(picked.id)
      const kind = picked.kind === 'audio' ? 'audio' : 'video'
      const track = sequence.tracks.find(track => track.kind === kind)
      const limit = kind === 'audio' ? 86_400_000 : availableUntil
      const outMs = Math.min(source.durationMs, limit - cursor, picked.kind === 'image' ? 3000 : source.durationMs)
      if (source.nodeId !== picked.id || outMs <= 0) throw new Error('sequence_source_invalid')
      await onInsert(sequence.revision, { trackId: track?.id ?? `track-${crypto.randomUUID()}`, trackKind: kind,
        insertClip: { id: `clip-${crypto.randomUUID()}`, source, startMs: cursor, inMs: 0, outMs, muted: false } })
    } catch { setFailed(true) }
    finally { setPending(false) }
  }
  if (!sources.length) return null
  return <div className="canvas-sequence-connected-sources">
    <label>{t('Connected material', '已连线素材')} <select aria-label={t('Connected material', '已连线素材')} value={picked?.id ?? ''} disabled={disabled || pending}
      onChange={event => { setSelected(event.currentTarget.value); setFailed(false) }}>
      <option value="">{t('Choose material', '选择素材')}</option>
      {sources.map(source => <option key={source.id} value={source.id}>{source.label}</option>)}
    </select></label>
    <button type="button" className="secondary-button" disabled={!picked || pending || disabled || blocked} onClick={() => void add()}>
      {t('Insert at playhead', '插入到播放头')}
    </button>
    {picked && blocked && <span>{t('Move the playhead to a gap in the picture track.', '请将播放头移到画面轨道的空白处。')}</span>}
    {failed && <span role="alert">{t('Could not insert the local original. Check the connection and saved revision.', '无法插入本地原件，请检查连线和已保存的版本。')}</span>}
  </div>
}
