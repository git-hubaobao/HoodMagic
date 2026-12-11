import { sanitizeLocalMediaRecipe, type LocalMediaRecipe } from '@hoodmagic/video-core'
import { useId, useState, type RefObject } from 'react'
import { FormSelect } from '../../../components/FormSelect'
import { ModalSurface } from '../../../components/ModalSurface'

type Props = Readonly<{
  recipe: LocalMediaRecipe
  language: 'zh' | 'en'
  disabled: boolean
  opener: RefObject<HTMLButtonElement | null>
  close(): void
  save(recipe: LocalMediaRecipe): boolean
}>

export function LocalMediaRecipeSettings({ recipe, language, disabled, opener, close, save }: Props) {
  const [draft, setDraft] = useState(recipe)
  const [rejected, setRejected] = useState(false)
  const titleId = useId()
  const t = (en: string, zh: string) => language === 'zh' ? zh : en
  const number = (label: string, value: number, min: number, max: number, set: (value: number) => void) => <label className="field">
    <span>{label}</span><input type="number" min={min} max={max} step={1} value={Number.isNaN(value) ? '' : value}
      onChange={event => set(event.currentTarget.valueAsNumber)} required />
  </label>
  return <ModalSurface open portal labelledBy={titleId} onClose={close} openerRef={opener}
    backdropClassName="canvas-asset-local-media-backdrop" surfaceClassName="canvas-asset-local-media-dialog">
    <header><h2 id={titleId}>{t('Recipe settings', '配方参数')}</h2></header>
    <form onSubmit={event => {
      event.preventDefault()
      const checked = sanitizeLocalMediaRecipe(draft)
      if (!disabled && checked && save(checked)) close()
      else setRejected(true)
    }}>
      <fieldset disabled={disabled}>
        {draft.kind === 'separate_av' && <>
          {number(t('Audio track number', '音轨编号'), (draft.audioStreamIndex ?? 0) + 1, 1, Number.MAX_SAFE_INTEGER, track =>
            setDraft(track === 1 ? { kind: 'separate_av' } : { kind: 'separate_av', audioStreamIndex: track - 1 }))}
          <small>{t('Numbered from 1 among audio tracks only. Track 1 is the default (audio stream index 0).',
            '仅对音轨从 1 开始编号。默认第 1 条音轨（音频流索引 0）。')}</small>
        </>}
        {draft.kind === 'extract_frame' && <>
          <label className="field"><span>{t('Frame', '帧位置')}</span><FormSelect aria-label={t('Frame', '帧位置')} value={draft.frame.mode}
            onChange={event => {
              const mode = event.currentTarget.value
              if (mode === 'at' || mode === 'first' || mode === 'last') setDraft({ ...draft, frame: mode === 'at' ? { mode, atMs: 0 } : { mode } })
            }}>
            <option value="first">{t('First frame', '首帧')}</option><option value="last">{t('Last frame', '尾帧')}</option>
            <option value="at">{t('Timestamp', '指定位置')}</option>
          </FormSelect></label>
          {draft.frame.mode === 'at' && number(t('Timestamp (ms)', '时间点（毫秒）'), draft.frame.atMs, 0, Number.MAX_SAFE_INTEGER,
            atMs => setDraft({ ...draft, frame: { mode: 'at', atMs } }))}
        </>}
        {(draft.kind === 'render_sequence' || draft.kind === 'crop_resize') && <div className="canvas-asset-local-media-fields">
          {number(t('Width (px)', '宽度（像素）'), draft.width, 1, 8192, width => setDraft({ ...draft, width }))}
          {number(t('Height (px)', '高度（像素）'), draft.height, 1, 8192, height => setDraft({ ...draft, height }))}
        </div>}
        {draft.kind === 'render_sequence' && <div className="canvas-asset-local-media-fields">
          {number(t('Frame rate numerator', '帧率分子'), draft.frameRate.numerator, 1, 100000, numerator => setDraft({ ...draft, frameRate: { ...draft.frameRate, numerator } }))}
          {number(t('Frame rate denominator', '帧率分母'), draft.frameRate.denominator, 1, 100000, denominator => setDraft({ ...draft, frameRate: { ...draft.frameRate, denominator } }))}
        </div>}
        {draft.kind === 'render_sequence' && <small>{t('Use even dimensions and a frame rate from 1 to 120 fps.', '宽高须为偶数，帧率范围为 1 至 120 fps。')}</small>}
        {draft.kind === 'crop_resize' && <>
          <label className="canvas-asset-local-media-region"><input type="checkbox" checked={draft.crop !== undefined} onChange={event => {
            const { crop: _crop, ...resize } = draft
            setDraft(event.currentTarget.checked ? { ...resize, crop: { x: 0, y: 0, width: 1, height: 1 } } : resize)
          }} />{t('Use a source crop region', '指定源素材裁切区域')}</label>
          {draft.crop && <div className="canvas-asset-local-media-fields">
            {([
              ['x', t('Left (px)', '左边距（像素）'), 0, Number.MAX_SAFE_INTEGER], ['y', t('Top (px)', '上边距（像素）'), 0, Number.MAX_SAFE_INTEGER],
              ['width', t('Crop width (px)', '裁切宽度（像素）'), 1, 8192], ['height', t('Crop height (px)', '裁切高度（像素）'), 1, 8192],
            ] as const).map(([key, label, min, max]) => <div key={key}>
              {number(label, draft.crop![key], min, max, value => setDraft({ ...draft, crop: { ...draft.crop!, [key]: value } }))}
            </div>)}
          </div>}
        </>}
      </fieldset>
      {rejected && <p role="alert">{t('Settings were not saved. Check the values and the Canvas revision, then reopen the settings.', '没有保存。请检查参数与画板版本，再重新打开参数窗口。')}</p>}
      <footer><button type="button" className="secondary-button" onClick={close}>{t('Cancel', '取消')}</button>
        <button type="submit" className="primary-button compact-primary" disabled={disabled}>{t('Save recipe', '保存配方')}</button></footer>
    </form>
  </ModalSurface>
}
