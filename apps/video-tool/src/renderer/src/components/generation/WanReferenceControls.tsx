import type { VideoOperationParameters } from '@hoodmagic/video-core'
import { FormSelect } from '../FormSelect'
import type { VideoServiceInputLabel } from './videoServiceInputLabels'
type Reference = NonNullable<NonNullable<VideoOperationParameters['bailian']>['reference']>
/** Explicit frozen-input roles; opening never uploads or synthesizes audio. */
export function WanReferenceControls({
  value = {},
  references,
  onChange,
  chinese,
  disabled = false,
}: Readonly<{
  value?: Reference | undefined
  references: readonly VideoServiceInputLabel[]
  onChange(value: Reference): void
  chinese: boolean
  disabled?: boolean
}>) {
  const t = (zh: string, en: string) => (chinese ? zh : en)
  const images = references.filter((item) => item.kind === 'image'),
    videos = references.filter((item) => item.kind === 'video'),
    audios = references.filter((item) => item.kind === 'audio')
  const subjects = [
    ...images.map((item, index) => ({ ...item, index })),
    ...videos.map((item, index) => ({ ...item, index })),
  ]
  const stale =
    (value.firstFrameImageIndex !== undefined && !images[value.firstFrameImageIndex]) ||
    value.voices?.some(
      (voice) =>
        !audios[voice.audioIndex] ||
        !(voice.mediaKind === 'image' ? images : videos)[voice.referenceIndex] ||
        (voice.mediaKind === 'image' && voice.referenceIndex === value.firstFrameImageIndex),
    )
  return (
    <div className="video-service-parameter-controls">
      <label>
        {t('可选首帧', 'Optional first frame')}
        <FormSelect
          aria-label={t('可选首帧', 'Optional first frame')}
          disabled={disabled}
          value={value.firstFrameImageIndex === undefined ? '' : String(value.firstFrameImageIndex)}
          onChange={(event) => {
            const next = { ...value }
            if (event.currentTarget.value === '') delete next.firstFrameImageIndex
            else next.firstFrameImageIndex = Number(event.currentTarget.value)
            onChange(next)
          }}
        >
          <option value="">{t('不指定首帧', 'No first frame')}</option>
          {images.map((item, index) => (
            <option key={index} value={index}>
              {item.label}
            </option>
          ))}
        </FormSelect>
      </label>
      {value.firstFrameImageIndex !== undefined ? (
        <p>
          {t(
            '输出比例跟随首帧，已保存的比例偏好不变。首帧不能同时绑定参考音色。',
            'Output ratio follows the first frame; your saved ratio preference is unchanged. A first frame cannot also have a reference voice.',
          )}
        </p>
      ) : null}
      {audios.length ? (
        <p>
          {t(
            '将每段参考音频明确绑定到一个主体。仅支持 WAV/MP3、1–10 秒、最大 15 MB。',
            'Assign each reference audio to one subject. WAV/MP3 only, 1–10 seconds, up to 15 MB.',
          )}
        </p>
      ) : null}
      {audios.map((audio, audioIndex) => (
        <label key={audioIndex}>
          {audio.label}
          <FormSelect
            aria-label={t('音色主体 ', 'Voice subject ') + (audioIndex + 1)}
            disabled={disabled}
            value={(() => {
              const voice = value.voices?.find((item) => item.audioIndex === audioIndex)
              return voice ? voice.mediaKind + ':' + voice.referenceIndex : ''
            })()}
            onChange={(event) => {
              const voices = value.voices?.filter((item) => item.audioIndex !== audioIndex) ?? []
              if (event.currentTarget.value) {
                const [kind, index] = event.currentTarget.value.split(':')
                if (kind === 'image' || kind === 'video')
                  voices.push({ mediaKind: kind, referenceIndex: Number(index), audioIndex })
              }
              onChange({ ...value, voices: voices.sort((a, b) => a.audioIndex - b.audioIndex) })
            }}
          >
            <option value="">{t('请选择绑定主体', 'Choose a subject')}</option>
            {subjects.map((item) => (
              <option
                key={item.kind + item.index}
                value={item.kind + ':' + item.index}
                disabled={
                  (item.kind === 'image' && item.index === value.firstFrameImageIndex) ||
                  value.voices?.some(
                    (voice) =>
                      voice.audioIndex !== audioIndex &&
                      voice.mediaKind === item.kind &&
                      voice.referenceIndex === item.index,
                  )
                }
              >
                {item.label}
              </option>
            ))}
          </FormSelect>
        </label>
      ))}
      {stale ? (
        <p role="status">
          {t(
            '部分保存的角色不再匹配输入，请重新分配或明确清除。',
            'Some saved roles no longer match inputs. Reassign them or clear explicitly.',
          )}
          <button type="button" disabled={disabled} onClick={() => onChange({})}>
            {t('清除参考角色', 'Clear reference roles')}
          </button>
        </p>
      ) : null}
    </div>
  )
}
