import type { StoryboardCell, StoryboardColumn, StoryboardScalar } from '../../../../shared/workbench/storyboardContracts'
import type { ProviderRuntimeCatalogPublicDto } from '../../../../shared/providerConfigurationV5Contracts'
import { STORYBOARD_DURATION_CATALOG, STORYBOARD_RESOLUTION_CATALOG, VIDEO_RATIO_CATALOG, videoRatioLabel, videoResolutionLabel } from '../../../../shared/videoParameterCatalog'
import { SelectMenu, type SelectMenuOption } from '../../components/SelectMenu'
import type { StoryboardEditorController } from './StoryboardEditorController'
import { storyboardText, type StoryboardLanguage } from './storyboardUi'

export function storyboardParameterLabel(value: unknown, language: StoryboardLanguage): string {
  const t = storyboardText(language)
  if (value === false) return t('关闭', 'Off')
  if (value === true) return t('开启', 'On')
  if (value === -1) return t('自动时长', 'Automatic duration')
  if (value === null || value === undefined || value === '') return t('未设置', 'Unset')
  return value === 'adaptive' ? t('自动', 'Auto') : String(value)
}
export function storyboardParameterOptions(column: StoryboardColumn, language: StoryboardLanguage): readonly SelectMenuOption[] {
  const key = column.binding.kind === 'parameter' ? column.binding.parameterKey : undefined
  const encode = (value: StoryboardScalar) => JSON.stringify(value)
  if (column.kind === 'select') return column.options.map(value => ({ value: encode(value), label: value }))
  if (key === 'aspectRatio') return VIDEO_RATIO_CATALOG.map(value => ({ value: encode(value), label: videoRatioLabel(value, language === 'zh') }))
  if (key === 'resolution') return STORYBOARD_RESOLUTION_CATALOG.map(value => ({ value: encode(value), label: videoResolutionLabel(value) }))
  if (key === 'durationSeconds') return STORYBOARD_DURATION_CATALOG.map(value => ({ value: encode(value), label: value + (language === 'zh' ? ' 秒' : ' s') }))
  return []
}
/** Opening a menu never materializes defaults or repairs a historical value. */
export function StoryboardParameterCell({ cell, column, controller, language }: Readonly<{ cell: StoryboardCell; column: StoryboardColumn; controller: StoryboardEditorController; catalog?: ProviderRuntimeCatalogPublicDto; language: StoryboardLanguage }>) {
  const t = storyboardText(language)
  const value = cell.value.kind === 'scalar' ? cell.value.value : cell.value.kind === 'inherited' && cell.value.value.mode === 'value' ? cell.value.value.value : undefined
  const key = column.binding.kind === 'parameter' ? column.binding.parameterKey : undefined
  const inheritedValue = cell.value.kind === 'inherited' && cell.value.value.mode === 'inherit' && key ? controller.getDefaults()?.defaults.configuration[key] : undefined
  const actual = value ?? inheritedValue
  const current = actual === undefined || actual === null ? 'unset' : JSON.stringify(actual)
  const validOptions = storyboardParameterOptions(column, language)
  const invalid = current !== 'unset' && !validOptions.some(option => option.value === current)
  const options: SelectMenuOption[] = [{ value: 'unset', label: t('未设置', 'Unset') }, ...validOptions]
  if (invalid) options.push({ value: current, label: storyboardParameterLabel(actual, language) + t(' · 需调整', ' · Needs adjustment'), disabled: true })
  return <div className="storyboard-parameter-cell">
    <SelectMenu ariaLabel={column.title} value={current} options={options} onChange={choice => {
      if (choice === 'unset') controller.editValue(cell.cellId, { kind: 'empty' })
      else if (validOptions.some(option => option.value === choice)) controller.editValue(cell.cellId, { kind: 'scalar', value: JSON.parse(choice) as StoryboardScalar })
    }} />
    {invalid ? <small role="note">{t('原值已保留，请调整', 'Saved value retained; adjust before generation')}</small> : null}
  </div>
}
