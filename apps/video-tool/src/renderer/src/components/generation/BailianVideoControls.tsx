import './video-service-parameters.css'
import { AnimateAnyoneTemplatePicker } from './AnimateAnyoneTemplatePicker'
import { BailianPortraitControls } from './BailianPortraitControls'
import { WanReferenceControls } from './WanReferenceControls'
import { VaceVideoControls, type VideoServiceInputLabel } from './VaceVideoControls'
import type { VideoGenerationMode, VideoOperationParameters } from '@hoodmagic/video-core'
import type { VideoOperationParameterPolicy } from '../../../../shared/providerConfigurationV5Contracts'
import { FormSelect } from '../FormSelect'
type Options = NonNullable<VideoOperationParameters['bailian']>
const styleLabels = [
  ['日式漫画', 'Japanese manga'],
  ['美式漫画', 'American comic'],
  ['清新漫画', 'Fresh comic'],
  ['3D卡通', '3D cartoon'],
  ['国风卡通', 'Chinese cartoon'],
  ['纸艺', 'Paper art'],
  ['简笔插画', 'Simple illustration'],
  ['水墨', 'Chinese ink wash'],
] as const

/** Main-reviewed operation fields only. Opening does not apply provider defaults or call an API. */
export function BailianVideoControls({
  value = {},
  allowed,
  mode = 'reference',
  inputReferences = [],
  modelConfigId,
  onChange,
  chinese,
  disabled = false,
}: Readonly<{
  modelConfigId?: string | undefined
  value?: VideoOperationParameters['bailian']
  mode?: VideoGenerationMode
  inputReferences?: readonly VideoServiceInputLabel[] | undefined
  allowed: NonNullable<VideoOperationParameterPolicy['bailianParameters']>
  onChange(value: Options): void
  chinese: boolean
  disabled?: boolean
}>) {
  const label = (zh: string, en: string) => (chinese ? zh : en)
  const supports = (key: keyof Options) => allowed.includes(key)
  const patch = <K extends keyof Options>(key: K, next: Options[K]) => {
    const updated = { ...value }
    if (next === undefined) delete updated[key]
    else updated[key] = next
    onChange(updated)
  }
  const booleanSelect = (name: string, current: boolean | undefined, change: (next: boolean | undefined) => void) => (
    <label>
      {name}
      <FormSelect
        aria-label={name}
        value={current === undefined ? '' : String(current)}
        disabled={disabled}
        onChange={(event) =>
          change(event.currentTarget.value === '' ? undefined : event.currentTarget.value === 'true')
        }
      >
        <option value="">{label('服务默认', 'Service default')}</option>
        <option value="true">{label('启用', 'Enabled')}</option>
        <option value="false">{label('关闭', 'Disabled')}</option>
      </FormSelect>
    </label>
  )
  const style = value.style
  const patchStyle = (
    key: 'framesPerSecond' | 'animateEmotion' | 'superResolution',
    next: number | boolean | undefined,
  ) => {
    const updated = { id: style?.id ?? 0, ...style }
    if (next === undefined) delete updated[key]
    else if (key === 'framesPerSecond' && typeof next === 'number') updated.framesPerSecond = next
    else if (key !== 'framesPerSecond' && typeof next === 'boolean') updated[key] = next
    patch('style', updated)
  }
  const unsupported = Object.keys(value).some((key) => !allowed.includes(key as keyof Options))
  if (!allowed.length && !unsupported) return null
  return (
    <div className="video-service-parameter-controls">
      {supports('animateAnyone') ? <AnimateAnyoneTemplatePicker modelConfigId={modelConfigId} value={value.animateAnyone?.templateReceiptId} onChange={templateReceiptId => patch('animateAnyone', templateReceiptId ? { templateReceiptId } : undefined)} chinese={chinese} disabled={disabled} /> : null}
      {allowed.some((key) => ['emojiPreset', 'emo', 'livePortrait'].includes(key)) ? (
        <BailianPortraitControls
          value={value}
          allowed={allowed}
          onChange={onChange}
          chinese={chinese}
          disabled={disabled}
        />
      ) : null}
      {supports('promptExtend')
        ? booleanSelect(label('扩写提示词', 'Extend prompt'), value.promptExtend, (next) => patch('promptExtend', next))
        : null}
      {supports('negativePrompt') ? (
        <label>
          {label('反向提示词', 'Negative prompt')}
          <input
            aria-label={label('反向提示词', 'Negative prompt')}
            disabled={disabled}
            maxLength={500}
            value={value.negativePrompt ?? ''}
            onChange={(event) => patch('negativePrompt', event.target.value || undefined)}
          />
        </label>
      ) : null}
      {supports('shotType') ? (
        <label>
          {label('镜头类型', 'Shot type')}
          <FormSelect
            aria-label={label('镜头类型', 'Shot type')}
            value={value.shotType ?? ''}
            disabled={disabled}
            onChange={(event) =>
              patch(
                'shotType',
                event.currentTarget.value === '' ? undefined : (event.currentTarget.value as 'single' | 'multi'),
              )
            }
          >
            <option value="">{label('服务默认', 'Service default')}</option>
            <option value="single">{label('单镜头', 'Single shot')}</option>
            <option value="multi">{label('多镜头', 'Multiple shots')}</option>
          </FormSelect>
        </label>
      ) : null}
      {supports('audioSetting') ? (
        <label>
          {label('声音处理', 'Audio handling')}
          <FormSelect
            aria-label={label('声音处理', 'Audio handling')}
            value={value.audioSetting ?? ''}
            disabled={disabled}
            onChange={(event) =>
              patch(
                'audioSetting',
                event.currentTarget.value === '' ? undefined : (event.currentTarget.value as 'auto' | 'origin'),
              )
            }
          >
            <option value="">{label('服务默认', 'Service default')}</option>
            <option value="auto">{label('自动生成', 'Generate automatically')}</option>
            <option value="origin">{label('保留原音', 'Keep original audio')}</option>
          </FormSelect>
        </label>
      ) : null}
      {supports('style') ? (
        <>
          <label>
            {label('视频风格', 'Video style')}
            <FormSelect
              aria-label={label('视频风格', 'Video style')}
              value={style?.id === undefined ? '' : String(style.id)}
              disabled={disabled}
              onChange={(event) =>
                patch(
                  'style',
                  event.currentTarget.value === '' ? undefined : { ...style, id: Number(event.currentTarget.value) },
                )
              }
            >
              <option value="">{label('服务默认（日式漫画）', 'Service default (Japanese manga)')}</option>
              {styleLabels.map((pair, id) => (
                <option key={id} value={id}>
                  {pair[chinese ? 0 : 1]}
                </option>
              ))}
            </FormSelect>
          </label>
          <label>
            {label('每秒帧数', 'Frames per second')}
            <input
              type="number"
              aria-label={label('每秒帧数', 'Frames per second')}
              min={15}
              max={25}
              step={1}
              disabled={disabled}
              value={style?.framesPerSecond ?? ''}
              placeholder="15"
              onChange={(event) =>
                patchStyle('framesPerSecond', event.target.value === '' ? undefined : Number(event.target.value))
              }
            />
          </label>
          {booleanSelect(label('表情动画', 'Animate expression'), style?.animateEmotion, (next) =>
            patchStyle('animateEmotion', next),
          )}
          {booleanSelect(label('超分辨率', 'Super resolution'), style?.superResolution, (next) =>
            patchStyle('superResolution', next),
          )}
        </>
      ) : null}
      {supports('retalk') ? (
        <>
          <p>
            {label(
              '可选一张人物参考图以选择说话者；未选择时使用视频中最大的人脸。不会调用人脸检测接口。',
              'Optionally add one face reference image to select the speaker. Otherwise the largest face is used. No face-detection API is called.',
            )}
          </p>
          {booleanSelect(label('按音频延长视频', 'Extend video to audio'), value.retalk?.extendVideo, (next) => {
            const retalk = { ...value.retalk }
            if (next === undefined) delete retalk.extendVideo
            else retalk.extendVideo = next
            patch('retalk', retalk)
          })}
          <label>
            {label('人脸匹配阈值', 'Face match threshold')}
            <input
              type="number"
              aria-label={label('人脸匹配阈值', 'Face match threshold')}
              min={120}
              max={200}
              step={1}
              disabled={disabled}
              value={value.retalk?.faceMatchThreshold ?? ''}
              placeholder="170"
              onChange={(event) => {
                const retalk = { ...value.retalk }
                if (event.target.value === '') delete retalk.faceMatchThreshold
                else retalk.faceMatchThreshold = Number(event.target.value)
                patch('retalk', retalk)
              }}
            />
          </label>
        </>
      ) : null}
      {supports('reference') ? (
        <WanReferenceControls
          value={value.reference}
          references={inputReferences}
          onChange={(next) => patch('reference', next)}
          chinese={chinese}
          disabled={disabled}
        />
      ) : null}
      {supports('vace') ? (
        <VaceVideoControls
          value={value.vace}
          mode={mode}
          references={inputReferences}
          onChange={(next) => patch('vace', next)}
          chinese={chinese}
          disabled={disabled}
        />
      ) : null}
      {unsupported ? (
        <p role="status">
          {label(
            '已保留原型号参数；当前操作不支持，提交前请明确移除。',
            'Previous model parameters are retained but unsupported. Remove them explicitly before submitting.',
          )}
          <button
            type="button"
            disabled={disabled}
            onClick={() =>
              onChange(
                Object.fromEntries(
                  Object.entries(value).filter(([key]) => allowed.includes(key as keyof Options)),
                ) as Options,
              )
            }
          >
            {label('移除不支持的服务参数', 'Remove unsupported service parameters')}
          </button>
        </p>
      ) : null}
    </div>
  )
}
