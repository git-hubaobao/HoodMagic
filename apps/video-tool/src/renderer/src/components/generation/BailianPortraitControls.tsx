import { BAILIAN_EMOJI_PRESETS, type VideoOperationParameters } from '@hoodmagic/video-core'
import type { VideoOperationParameterPolicy } from '../../../../shared/providerConfigurationV5Contracts'
import { FormSelect } from '../FormSelect'
type Options = NonNullable<VideoOperationParameters['bailian']>
const emojiLabels = [
  ['萌娃·开心', 'Child · Happy'],
  ['萌娃·瞪眼', 'Child · Wide-eyed'],
  ['萌娃·感动', 'Child · Touched'],
  ['萌娃·认真', 'Child · Serious'],
  ['萌娃·激动', 'Child · Excited'],
  ['萌娃·困倦', 'Child · Sleepy'],
  ['萌娃·狡黠', 'Child · Playful'],
  ['打工·开心', 'Work · Happy'],
  ['打工·仰望', 'Work · Looking up'],
  ['打工·困惑', 'Work · Confused'],
  ['打工·抓狂', 'Work · Frustrated'],
  ['打工·无奈', 'Work · Resigned'],
  ['打工·微笑', 'Work · Smiling'],
  ['打工·感激', 'Work · Grateful'],
  ['经典·调皮', 'Classic · Mischievous'],
  ['经典·得意', 'Classic · Proud'],
  ['经典·期待', 'Classic · Expectant'],
  ['经典·懒惰', 'Classic · Lazy'],
  ['经典·嫌弃', 'Classic · Disdain'],
  ['经典·累', 'Classic · Tired'],
] as const
/** Only confirmed service controls; detection remains a Main generation stage, never a panel side effect. */
export function BailianPortraitControls({
  value = {},
  allowed,
  onChange,
  chinese,
  disabled = false,
}: Readonly<{
  value?: Options | undefined
  allowed: NonNullable<VideoOperationParameterPolicy['bailianParameters']>
  onChange(value: Options): void
  chinese: boolean
  disabled?: boolean
}>) {
  const t = (zh: string, en: string) => (chinese ? zh : en)
  const patch = <K extends keyof Options>(key: K, next: Options[K]) => {
    const updated = { ...value }
    if (next === undefined) delete updated[key]
    else updated[key] = next
    onChange(updated)
  }
  const live = value.livePortrait ?? {}
  const patchLive = <K extends keyof typeof live>(key: K, next: (typeof live)[K]) => {
    const updated = { ...live }
    if (next === undefined) delete updated[key]
    else updated[key] = next
    patch('livePortrait', updated)
  }
  const style = (
    name: string,
    current: string | undefined,
    change: (next: 'normal' | 'calm' | 'active' | undefined) => void,
  ) => (
    <label>
      {name}
      <FormSelect
        aria-label={name}
        value={current ?? ''}
        disabled={disabled}
        onChange={(event) =>
          change(
            event.currentTarget.value === '' ? undefined : (event.currentTarget.value as 'normal' | 'calm' | 'active'),
          )
        }
      >
        <option value="">{t('服务默认', 'Service default')}</option>
        <option value="normal">{t('自然', 'Natural')}</option>
        <option value="calm">{t('平静', 'Calm')}</option>
        <option value="active">{t('活跃', 'Active')}</option>
      </FormSelect>
    </label>
  )
  return (
    <div className="video-service-parameter-controls">
      {allowed.includes('emojiPreset') ? (
        <label>
          {t('表情模板', 'Expression preset')}
          <FormSelect
            aria-label={t('表情模板', 'Expression preset')}
            value={value.emojiPreset ?? ''}
            disabled={disabled}
            onChange={(event) => patch('emojiPreset', event.currentTarget.value)}
          >
            <option value="" disabled>
              {t('请选择必填模板', 'Choose required preset')}
            </option>
            {BAILIAN_EMOJI_PRESETS.map((id, index) => (
              <option key={id} value={id}>
                {emojiLabels[index]?.[chinese ? 0 : 1] ?? id}
              </option>
            ))}
          </FormSelect>
        </label>
      ) : null}
      {allowed.includes('emo')
        ? style(t('动作风格', 'Motion style'), value.emo?.styleLevel, (next) =>
            patch('emo', next === undefined ? {} : { styleLevel: next }),
          )
        : null}
      {allowed.includes('livePortrait') ? (
        <>
          {style(t('表演风格', 'Performance style'), live.template, (next) => patchLive('template', next))}
          {(
            [
              ['eyeMoveFrequency', '眼部运动频率', 'Eye movement frequency', 0, 1, 0.05],
              ['framesPerSecond', '每秒帧数', 'Frames per second', 15, 30, 1],
              ['mouthMoveStrength', '嘴部运动强度', 'Mouth movement strength', 0, 1.5, 0.05],
              ['headMoveStrength', '头部运动强度', 'Head movement strength', 0, 1, 0.05],
            ] as const
          ).map(([key, zh, en, min, max, step]) => (
            <label key={key}>
              {t(zh, en)}
              <input
                aria-label={t(zh, en)}
                type="number"
                min={min}
                max={max}
                step={step}
                value={live[key] ?? ''}
                disabled={disabled}
                onChange={(event) => patchLive(key, event.target.value === '' ? undefined : Number(event.target.value))}
              />
            </label>
          ))}
          <label>
            {t('合成回原图', 'Composite onto original')}
            <FormSelect
              aria-label={t('合成回原图', 'Composite onto original')}
              value={live.pasteBack === undefined ? '' : String(live.pasteBack)}
              disabled={disabled}
              onChange={(event) =>
                patchLive(
                  'pasteBack',
                  event.currentTarget.value === '' ? undefined : event.currentTarget.value === 'true',
                )
              }
            >
              <option value="">{t('服务默认', 'Service default')}</option>
              <option value="true">{t('启用', 'Enabled')}</option>
              <option value="false">{t('关闭', 'Disabled')}</option>
            </FormSelect>
          </label>
        </>
      ) : null}
      <p>
        {t(
          '仅在点击生成后检查人物图并提交生成，打开参数不会调用检测。',
          'The portrait is checked only after Generate. Opening this panel never calls detection.',
        )}
      </p>
    </div>
  )
}
