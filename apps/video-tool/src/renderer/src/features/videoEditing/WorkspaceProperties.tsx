import { useState, type FormEvent } from 'react'
import { DEFAULT_EDIT_CUE_STYLE, DEFAULT_EDIT_SETTINGS, DEFAULT_EDIT_TRANSFORM, type EditSequence, type EditSequenceSettings, type EditTimelineIntent } from '@hoodmagic/video-core'
import { SelectMenu } from '../../components/SelectMenu'
import type { TimelineItem } from './WorkspaceTimeline'

const readNumber = (form: FormData, name: string) => Number(form.get(name))
const sizes = [
  { aspect: '16:9', values: [[1280, 720], [1920, 1080], [3840, 2160]] },
  { aspect: '9:16', values: [[720, 1280], [1080, 1920], [2160, 3840]] },
  { aspect: '1:1', values: [[720, 720], [1080, 1080], [2160, 2160]] },
  { aspect: '4:5', values: [[720, 900], [1080, 1350], [2160, 2700]] },
] as const
const rates = ['24000/1001', '24/1', '25/1', '30000/1001', '30/1', '50/1', '60000/1001', '60/1']
type SettingsProps = Readonly<{ sequence: EditSequence; language: 'en' | 'zh'; disabled: boolean; apply(settings: EditSequenceSettings): Promise<boolean> }>
export function WorkspaceSettings(props: SettingsProps) {
  const settings = props.sequence.settings ?? DEFAULT_EDIT_SETTINGS
  return <SettingsForm key={JSON.stringify(settings)} {...props} settings={settings}/>
}
function SettingsForm({ settings, language, disabled, apply }: SettingsProps & { settings: EditSequenceSettings }) {
  const t = (en: string, zh: string) => language === 'zh' ? zh : en
  const initial = sizes.find(item => item.values.some(([w,h]) => w === settings.width && h === settings.height))
  const [aspect, setAspect] = useState<string>(initial?.aspect ?? '')
  const [index, setIndex] = useState(initial?.values.findIndex(([w,h]) => w === settings.width && h === settings.height) ?? 1)
  const values = sizes.find(item => item.aspect === aspect)?.values
  const [rate, setRate] = useState(() => rates.find(value => value === settings.frameRate.numerator + '/' + settings.frameRate.denominator) ?? '')
  const [invalid, setInvalid] = useState(false)
  const custom = { value: '', label: t('Custom','自定义') }
  return <details className="ve-settings" onKeyDown={event => {
    if (event.key !== 'Escape' || event.defaultPrevented || !event.currentTarget.open || event.nativeEvent.isComposing) return
    event.preventDefault(); event.stopPropagation(); event.currentTarget.open = false; event.currentTarget.querySelector('summary')?.focus()
  }}><summary>{t('Project settings', '工程设置')}</summary>
    <form className="ve-popover" onSubmit={event => {
      event.preventDefault()
      const form = new FormData(event.currentTarget)
      const details = event.currentTarget.closest('details')
      const [width, height] = values?.[index] ?? [readNumber(form, 'width'), readNumber(form, 'height')]
      const [numerator = 0, denominator = 0] = rate ? rate.split('/').map(Number) : [readNumber(form, 'numerator'), readNumber(form, 'denominator')]
      if (numerator < denominator || numerator > 120 * denominator) { setInvalid(true); return }
      setInvalid(false)
      void apply({ width, height, frameRate: { numerator, denominator } }).then(saved => {
        if (!saved || !details?.isConnected) return
        details.open = false
        details.querySelector('summary')?.focus({ preventScroll: true })
      })
    }}>
      <h3>{t('Project picture', '工程画幅')}</h3>
      <div className="ve-setting-row">{t('Aspect', '画幅')}<SelectMenu ariaLabel={t('Aspect preset','画幅预设')} value={aspect}
        onChange={setAspect} options={[...sizes.map(item => ({ value: item.aspect, label: item.aspect })), custom]}/></div>
      {values ? <div className="ve-setting-row">{t('Resolution','分辨率')}<SelectMenu ariaLabel={t('Resolution','分辨率')} value={String(index)}
        onChange={value => setIndex(Number(value))} options={values.map(([w,h], i) => ({ value: String(i), label: w + ' × ' + h }))}/></div> : <>
        <label>{t('Width (px)', '宽度（像素）')} <input name="width" type="number" required min={2} max={8192} step={2} defaultValue={settings.width} /></label>
        <label>{t('Height (px)', '高度（像素）')} <input name="height" type="number" required min={2} max={8192} step={2} defaultValue={settings.height} /></label>
      </>}
      <div className="ve-setting-row">{t('Frame rate','帧率')}<SelectMenu ariaLabel={t('Frame rate','帧率')} value={rate} onChange={value => { setRate(value); setInvalid(false) }}
        options={[...rates.map(value => { const [n,d] = value.split('/'); return { value, label: Number((Number(n)/Number(d)).toFixed(3)) + ' fps' } }), custom]}/></div>
      {!rate && <>
        <label>{t('Frame-rate numerator', '帧率分子')} <input name="numerator" type="number" required min={1} max={100000} defaultValue={settings.frameRate.numerator} /></label>
        <label>{t('Frame-rate denominator', '帧率分母')} <input name="denominator" type="number" required min={1} max={100000} defaultValue={settings.frameRate.denominator} /></label>
        {invalid && <span role="alert">{t('Frame rate must be 1–120 fps.', '帧率应在 1 至 120 fps 之间。')}</span>}
      </>}
      <button type="submit" className="ve-primary" disabled={disabled}>{t('Save project settings', '保存工程设置')}</button>
    </form>
  </details>
}

export function WorkspaceInspector({ item, sequence, language, disabled, title, onEdit, hasSound = true }: Readonly<{ item: TimelineItem; sequence: EditSequence; language: 'en' | 'zh'; disabled: boolean; title: string; hasSound?: boolean; onEdit(edit: EditTimelineIntent): void }>) {
  const t = (en: string, zh: string) => language === 'zh' ? zh : en
  const track = sequence.tracks.find(candidate => candidate.id === item.trackId)
  const isDisabled = disabled || Boolean(track?.locked)
  const clip = item.clip
  const cue = item.cue
  const numeric = (name: string, label: string, defaultValue: number, min: number, max: number, step = 1) => <label key={name}>{label}<input {...{ name, defaultValue, min, max, step }} required type="number" /></label>
  const submit = (event: FormEvent<HTMLFormElement>, read: (form: FormData) => EditTimelineIntent) => { event.preventDefault(); if (!isDisabled) onEdit(read(new FormData(event.currentTarget))) }
  const transform = clip?.transform ?? DEFAULT_EDIT_TRANSFORM
  const style = cue?.style ?? DEFAULT_EDIT_CUE_STYLE
  const audioTrack = sequence.tracks.find(candidate => candidate.kind === 'audio' && !candidate.locked)
  return <aside className="ve-inspector" aria-label={t('Selection properties', '选区属性')}>
    <h3 title={title}>{title}</h3>
    {clip && track?.kind === 'video' && !clip.audioOnly && <details>
      <summary>{t('Transform', '画面变换')}</summary>
      <form onSubmit={event => submit(event, read => ({ kind: 'clip', clipId: clip.id, transform: { x: readNumber(read, 'x'), y: readNumber(read, 'y'), scale: readNumber(read, 'scale'), rotation: readNumber(read, 'rotation'), opacity: readNumber(read, 'opacity'),
        crop: { left: readNumber(read, 'left'), top: readNumber(read, 'top'), right: readNumber(read, 'right'), bottom: readNumber(read, 'bottom') } } }))}>
        {numeric('x', t('Horizontal offset', '水平位移'), transform.x, -2, 2, .01)}{numeric('y', t('Vertical offset', '垂直位移'), transform.y, -2, 2, .01)}
        {numeric('scale', t('Scale', '缩放'), transform.scale, .05, 4, .01)}{numeric('rotation', t('Clockwise rotation', '顺时针旋转'), transform.rotation, -360, 360, .1)}
        {numeric('opacity', t('Opacity', '不透明度'), transform.opacity, 0, 1, .01)}
        {(['left','top','right','bottom'] as const).map((edge, index) => numeric(edge, t(`Crop ${edge}`, `裁切${['左','上','右','下'][index]}`), transform.crop[edge], 0, .95, .01))}
        <button type="submit" disabled={isDisabled}>{t('Apply transform', '应用变换')}</button>
      </form>
    </details>}
    {clip && hasSound && <details open={track?.kind === 'audio'}>
      <summary>{t('Sound', '声音')}</summary>
      <form onSubmit={event => submit(event, read => ({ kind: 'clip', clipId: clip.id, gain: readNumber(read, 'gain') / 100, fadeInMs: readNumber(read, 'fadeIn'), fadeOutMs: readNumber(read, 'fadeOut'), muted: read.get('mute') === 'on' }))}>
        {numeric('gain', t('Volume (%)', '音量（%）'), Math.round((clip.gain ?? 1) * 100), 0, 100)}
        {numeric('fadeIn', t('Fade in (ms)', '淡入（毫秒）'), clip.fadeInMs ?? 0, 0, clip.outMs - clip.inMs)}
        {numeric('fadeOut', t('Fade out (ms)', '淡出（毫秒）'), clip.fadeOutMs ?? 0, 0, clip.outMs - clip.inMs)}
        <label>{t('Mute clip', '片段静音')} <input name="mute" type="checkbox" defaultChecked={clip.muted} /></label>
        <button type="submit" disabled={isDisabled}>{t('Apply sound', '应用声音设置')}</button>
      </form>
      {track?.kind === 'video' && audioTrack && !clip.linkId && <button type="button" disabled={isDisabled} onClick={() => onEdit({ kind: 'detach', clipId: clip.id, trackId: audioTrack.id })}>{t('Detach audio', '分离原声')}</button>}
    </details>}
    {cue && <form onSubmit={event => submit(event, read => ({ kind: 'cue', trackId: item.trackId, cueId: cue.id, cue: { startMs: readNumber(read, 'start'), endMs: readNumber(read, 'end'), text: String(read.get('text')),
      style: { size: readNumber(read, 'size') / 100, color: String(read.get('color')), align: String(read.get('align')) as typeof style.align } } }))}>
      <label>{t('Subtitle text', '字幕正文')}<textarea required name="text" defaultValue={cue.text} /></label>
      {numeric('start', t('Start (ms)', '起点（毫秒）'), cue.startMs, 0, 86400000)}{numeric('end', t('End (ms)', '终点（毫秒）'), cue.endMs, 1, 86400000)}
      {numeric('size', t('Text size (% of height)', '字号（画面高度 %）'), style.size * 100, 2, 16, .1)}
      <label>{t('Text color', '字幕颜色')}<input name="color" type="color" defaultValue={style.color} /></label>
      <label>{t('Alignment', '对齐')}<select name="align" defaultValue={style.align}><option value="left">{t('Left','左')}</option><option value="center">{t('Center','中')}</option><option value="right">{t('Right','右')}</option></select></label>
      <button type="submit" disabled={isDisabled}>{t('Save subtitle', '保存字幕')}</button>
    </form>}
  </aside>
}
