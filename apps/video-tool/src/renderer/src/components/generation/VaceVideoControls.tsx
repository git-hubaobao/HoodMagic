import type { VideoGenerationMode, VideoOperationParameters } from '@hoodmagic/video-core'
import { FormSelect } from '../FormSelect'
export type VideoServiceInputLabel = Readonly<{ kind: 'image' | 'video' | 'audio'; label: string }>
type Vace = NonNullable<NonNullable<VideoOperationParameters['bailian']>['vace']>
type FunctionName = Vace['function']
const fields: Record<FunctionName, readonly (keyof Vace)[]> = {
  image_reference: ['imageRoles'],
  video_repainting: ['controlCondition', 'strength'],
  video_edit: ['mask', 'controlCondition', 'maskType', 'expandRatio', 'expandMode'],
  video_extension: ['extensionMedia', 'extensionFrames', 'controlCondition'],
  video_outpainting: ['outpaint'],
}
const names: Record<FunctionName, readonly [string, string]> = {
  image_reference: ['参考图生成', 'Reference images'],
  video_repainting: ['视频重绘', 'Video repainting'],
  video_edit: ['局部编辑', 'Local video edit'],
  video_extension: ['片段延长', 'Clip extension'],
  video_outpainting: ['扩展画面', 'Video outpainting'],
}
export function VaceVideoControls({
  value,
  mode,
  references = [],
  onChange,
  chinese,
  disabled = false,
}: Readonly<{
  value?: Vace | undefined
  mode: VideoGenerationMode
  references?: readonly VideoServiceInputLabel[] | undefined
  onChange(value: Vace): void
  chinese: boolean
  disabled?: boolean
}>) {
  const t = (zh: string, en: string) => (chinese ? zh : en)
  const images = references.filter((item) => item.kind === 'image'),
    videos = references.filter((item) => item.kind === 'video')
  const functions: readonly FunctionName[] =
    mode === 'reference'
      ? ['image_reference']
      : ['extend', 'first_frame', 'last_frame', 'first_last_frame'].includes(mode)
        ? ['video_extension']
        : mode === 'edit'
          ? ['video_repainting', 'video_edit', 'video_outpainting']
          : []
  const fn = value?.function
  const patch = <K extends keyof Vace>(key: K, next: Vace[K] | undefined) => {
    if (!value) return
    const updated = { ...value }
    if (next === undefined) {
      if (key !== 'function') delete updated[key]
    } else updated[key] = next
    onChange(updated)
  }
  const number = (key: 'strength' | 'expandRatio', name: string, min: number, max: number) => (
    <label>
      {name}
      <input
        aria-label={name}
        type="number"
        min={min}
        max={max}
        step="0.05"
        disabled={disabled}
        value={value?.[key] ?? ''}
        onChange={(event) => patch(key, event.target.value === '' ? undefined : Number(event.target.value))}
      />
    </label>
  )
  const fieldAllowed = (key: string) => {
    if (!value || key === 'function') return true
    if (!fields[value.function].includes(key as keyof Vace)) return false
    if (['maskType', 'expandRatio', 'expandMode'].includes(key) && value.mask?.kind !== 'image') return false
    if (['expandRatio', 'expandMode'].includes(key) && value.maskType === 'fixed') return false
    if (key === 'extensionFrames' && mode !== 'extend') return false
    return true
  }
  const incompatibleControl =
    !!value?.controlCondition &&
    value.function !== 'video_repainting' &&
    !['posebodyface', 'depth'].includes(value.controlCondition)
  const incompatible =
    !!value &&
    (!functions.includes(value.function) || Object.keys(value).some((key) => !fieldAllowed(key)) || incompatibleControl)
  const controlKinds =
    fn === 'video_repainting' ? ['posebodyface', 'posebody', 'depth', 'scribble'] : ['posebodyface', 'depth']
  const needsControl =
    fn === 'video_repainting' ||
    (fn === 'video_extension' && value?.extensionMedia?.some((item) => item.kind === 'control_video'))
  return (
    <div className="video-vace-controls">
      <label>
        {t('视频处理功能', 'Video processing function')}
        <FormSelect
          aria-label={t('视频处理功能', 'Video processing function')}
          value={fn ?? ''}
          disabled={disabled}
          onChange={(event) => onChange({ ...value, function: event.currentTarget.value as FunctionName })}
        >
          <option value="" disabled>
            {t('请选择功能', 'Choose a function')}
          </option>
          {fn && !functions.includes(fn) ? (
            <option value={fn} disabled>
              {names[fn][chinese ? 0 : 1]}
            </option>
          ) : null}
          {functions.map((item) => (
            <option key={item} value={item}>
              {names[item][chinese ? 0 : 1]}
            </option>
          ))}
        </FormSelect>
      </label>
      {!references.length ? (
        <p>
          {t(
            '先在现有素材入口添加输入，再分配其角色。',
            'Add inputs using the existing material picker, then assign their roles.',
          )}
        </p>
      ) : null}
      {fn === 'image_reference' ? (
        <label>
          {t('图片角色', 'Image roles')}
          <FormSelect
            aria-label={t('图片角色', 'Image roles')}
            disabled={disabled || images.length === 0}
            value={
              value?.imageRoles?.length === images.length
                ? value.imageRoles.includes('bg')
                  ? String(value.imageRoles.indexOf('bg'))
                  : 'subjects'
                : ''
            }
            onChange={(event) =>
              patch(
                'imageRoles',
                images.map((_, index) => (event.currentTarget.value === String(index) ? 'bg' : 'obj')),
              )
            }
          >
            <option value="" disabled>
              {t('明确选择所有图片角色', 'Assign all image roles explicitly')}
            </option>
            <option value="subjects">{t('全部为主体', 'All images are subjects')}</option>
            {images.map((item, index) => (
              <option key={index} value={index}>
                {t('背景：', 'Background: ')}
                {item.label}
              </option>
            ))}
          </FormSelect>
        </label>
      ) : null}
      {fn === 'video_repainting' || fn === 'video_edit' || fn === 'video_extension' ? (
        <label>
          {t('控制条件', 'Control condition')}
          {needsControl ? ' *' : ''}
          <FormSelect
            aria-label={t('控制条件', 'Control condition')}
            value={value?.controlCondition ?? ''}
            disabled={disabled}
            onChange={(event) =>
              patch(
                'controlCondition',
                event.currentTarget.value === '' ? undefined : (event.currentTarget.value as Vace['controlCondition']),
              )
            }
          >
            <option value="">
              {needsControl ? t('请选择必填控制条件', 'Choose required control') : t('不使用', 'Not used')}
            </option>
            {controlKinds.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </FormSelect>
        </label>
      ) : null}
      {fn === 'video_repainting' ? number('strength', t('控制强度', 'Control strength'), 0, 1) : null}
      {fn === 'video_edit' ? (
        <>
          <label>
            {t('蒙版素材', 'Mask input')}
            <FormSelect
              aria-label={t('蒙版素材', 'Mask input')}
              value={value?.mask ? value.mask.kind + ':' + value.mask.referenceIndex : ''}
              disabled={disabled}
              onChange={(event) => {
                const [kind, index] = event.currentTarget.value.split(':')
                if (kind === 'image' || kind === 'video') patch('mask', { kind, referenceIndex: Number(index) })
              }}
            >
              <option value="" disabled>
                {t('请选择蒙版输入', 'Choose a mask input')}
              </option>
              {images.map((item, index) => (
                <option key={'i' + index} value={'image:' + index}>
                  {t('图片：', 'Image: ')}
                  {item.label}
                </option>
              ))}
              {videos.map((item, index) =>
                index === 0 ? null : (
                  <option key={'v' + index} value={'video:' + index}>
                    {t('视频：', 'Video: ')}
                    {item.label}
                  </option>
                ),
              )}
            </FormSelect>
          </label>
          {value?.mask?.kind === 'image' ? (
            <>
              <label>
                {t('蒙版帧编号', 'Mask frame number')}
                <input
                  aria-label={t('蒙版帧编号', 'Mask frame number')}
                  type="number"
                  min={1}
                  max={100000}
                  step={1}
                  disabled={disabled}
                  value={value.mask.frameId ?? ''}
                  onChange={(event) => {
                    const mask = { ...value.mask! }
                    if (event.target.value === '') delete mask.frameId
                    else mask.frameId = Number(event.target.value)
                    patch('mask', mask)
                  }}
                />
              </label>
              <label>
                {t('蒙版模式', 'Mask mode')}
                <FormSelect
                  aria-label={t('蒙版模式', 'Mask mode')}
                  value={value.maskType ?? ''}
                  disabled={disabled}
                  onChange={(event) =>
                    patch(
                      'maskType',
                      event.currentTarget.value === ''
                        ? undefined
                        : (event.currentTarget.value as 'tracking' | 'fixed'),
                    )
                  }
                >
                  <option value="">{t('服务默认（跟踪）', 'Service default (tracking)')}</option>
                  <option value="tracking">{t('跟踪', 'Tracking')}</option>
                  <option value="fixed">{t('固定', 'Fixed')}</option>
                </FormSelect>
              </label>
              {value.maskType !== 'fixed' ? (
                <>
                  {number('expandRatio', t('蒙版扩张比例', 'Mask expansion ratio'), 0, 1)}
                  <label>
                    {t('蒙版扩张方式', 'Mask expansion shape')}
                    <FormSelect
                      aria-label={t('蒙版扩张方式', 'Mask expansion shape')}
                      value={value.expandMode ?? ''}
                      disabled={disabled}
                      onChange={(event) =>
                        patch(
                          'expandMode',
                          event.currentTarget.value === ''
                            ? undefined
                            : (event.currentTarget.value as Vace['expandMode']),
                        )
                      }
                    >
                      <option value="">{t('服务默认', 'Service default')}</option>
                      {(['hull', 'bbox', 'original'] as const).map((item) => (
                        <option key={item} value={item}>
                          {item}
                        </option>
                      ))}
                    </FormSelect>
                  </label>
                </>
              ) : null}
            </>
          ) : null}
        </>
      ) : null}
      {fn === 'video_extension'
        ? videos.map((item, index) => (
            <label key={index}>
              {item.label}
              <FormSelect
                aria-label={t('视频角色 ', 'Video role ') + (index + 1)}
                value={value?.extensionMedia?.find((entry) => entry.referenceIndex === index)?.kind ?? ''}
                disabled={disabled}
                onChange={(event) => {
                  const remaining = value?.extensionMedia?.filter((entry) => entry.referenceIndex !== index) ?? []
                  onChange({
                    ...value!,
                    extensionMedia: [
                      ...remaining,
                      {
                        kind: event.currentTarget.value as 'first_clip' | 'last_clip' | 'control_video',
                        referenceIndex: index,
                      },
                    ].sort((a, b) => a.referenceIndex - b.referenceIndex),
                  })
                }}
              >
                <option value="" disabled>
                  {t('明确选择片段角色', 'Assign clip role explicitly')}
                </option>
                {(['first_clip', 'last_clip', 'control_video'] as const).map((kind) => (
                  <option
                    key={kind}
                    value={kind}
                    disabled={value?.extensionMedia?.some(
                      (entry) => entry.kind === kind && entry.referenceIndex !== index,
                    )}
                  >
                    {kind}
                  </option>
                ))}
              </FormSelect>
            </label>
          ))
        : null}
      {fn === 'video_extension' && mode === 'extend'
        ? images.map((item, index) => (
            <label key={'frame' + index}>
              {item.label}
              <FormSelect
                aria-label={t('图片帧角色 ', 'Image frame role ') + (index + 1)}
                value={value?.extensionFrames?.find((entry) => entry.referenceIndex === index)?.kind ?? ''}
                disabled={disabled}
                onChange={(event) => {
                  const remaining = value?.extensionFrames?.filter((entry) => entry.referenceIndex !== index) ?? []
                  onChange({
                    ...value!,
                    extensionFrames: [
                      ...remaining,
                      { kind: event.currentTarget.value as 'first_frame' | 'last_frame', referenceIndex: index },
                    ].sort((a, b) => a.referenceIndex - b.referenceIndex),
                  })
                }}
              >
                <option value="" disabled>
                  {t('明确选择图片帧角色', 'Assign frame role explicitly')}
                </option>
                {(['first_frame', 'last_frame'] as const).map((kind) => (
                  <option
                    key={kind}
                    value={kind}
                    disabled={value?.extensionFrames?.some(
                      (entry) => entry.kind === kind && entry.referenceIndex !== index,
                    )}
                  >
                    {kind}
                  </option>
                ))}
              </FormSelect>
            </label>
          ))
        : null}
      {fn === 'video_extension' && mode !== 'extend' ? (
        <p>
          {t(
            '输入图片沿用当前首帧/尾帧模式，不会将其当作普通参考图。',
            'Images use the current first/last-frame roles, not generic reference roles.',
          )}
        </p>
      ) : null}
      {fn === 'video_outpainting'
        ? (['top', 'bottom', 'left', 'right'] as const).map((side) => (
            <label key={side}>
              {t({ top: '上', bottom: '下', left: '左', right: '右' }[side], side)}
              <input
                aria-label={t('扩展 ', 'Expand ') + side}
                type="number"
                min={1}
                max={2}
                step="0.05"
                disabled={disabled}
                value={value?.outpaint?.[side] ?? ''}
                onChange={(event) => {
                  const outpaint = { ...value?.outpaint }
                  if (event.target.value === '') delete outpaint[side]
                  else outpaint[side] = Number(event.target.value)
                  patch('outpaint', outpaint)
                }}
              />
            </label>
          ))
        : null}
      {incompatible ? (
        <p role="status">
          {t(
            '已保留其他功能的字段，请确认后清除不兼容选项。',
            'Settings from another function are retained. Remove incompatible fields explicitly.',
          )}
          <button
            disabled={disabled}
            type="button"
            onClick={() => {
              if (value)
                onChange(
                  Object.fromEntries(
                    Object.entries(value).filter(
                      ([key]) => fieldAllowed(key) && !(key === 'controlCondition' && incompatibleControl),
                    ),
                  ) as Vace,
                )
            }}
          >
            {t('清除不兼容字段', 'Remove incompatible fields')}
          </button>
        </p>
      ) : null}
    </div>
  )
}
