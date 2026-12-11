import { useState } from 'react'
import type { RendererGenerationRuntimeModelDto } from '../../../../shared/providerConfigurationV5Contracts'
import { suggestedStoryboardContext } from './storyboardSuggestedContext'
import type { StoryboardCell, StoryboardDocument } from '../../../../shared/workbench/storyboardContracts'
import { type StoryboardLanguage, storyboardText } from './storyboardUi'

export function StoryboardContextPicker({
  cell,
  document,
  language,
  model,
  onChange,
}: Readonly<{
  cell: StoryboardCell
  document: StoryboardDocument
  language: StoryboardLanguage
  model?: RendererGenerationRuntimeModelDto | undefined
  onChange(draft: StoryboardCell['draft']): void
}>) {
  const t = storyboardText(language)
  const suggested = suggestedStoryboardContext(cell, document, model)
  const canAddSuggestions = suggested.contextSelections.some(id => !cell.draft.contextSelections.includes(id)) ||
    suggested.mediaSelections.some(id => !cell.draft.mediaSelections.includes(id))
  const [requestedRowId, setRequestedRowId] = useState(cell.rowId)
  const roleLabels = {
    first_frame: t('首帧', 'First frame'),
    last_frame: t('尾帧', 'Last frame'),
    reference_image: t('参考图', 'Reference image'),
    subject: t('主体', 'Subject'),
    scene: t('场景', 'Scene'),
    style: t('风格', 'Style'),
    reference_video: t('参考视频', 'Reference video'),
    reference_audio: t('参考音频', 'Reference audio'),
    postproduction: t('后期素材', 'Post-production'),
  }
  const rows = document.rows
    .filter((row) => !row.deletedAt)
    .slice()
    .sort((a, b) => a.orderKey - b.orderKey)
  const rowId = rows.some((row) => row.rowId === requestedRowId) ? requestedRowId : cell.rowId
  const available = (source: StoryboardCell) =>
    rows.some((row) => row.rowId === source.rowId) &&
    document.columns.some((column) => column.columnId === source.columnId && !column.deletedAt)
  const rowLabel = (sourceRowId: string) => {
    const row = document.rows.find((item) => item.rowId === sourceRowId)
    return row
      ? t('镜头 ', 'Shot ') + row.shotNumber + (row.title ? ' · ' + row.title : '')
      : t('镜头不可用', 'Unavailable shot')
  }
  const sourceLabel = (source: StoryboardCell) =>
    rowLabel(source.rowId) +
    ' · ' +
    (document.columns.find((column) => column.columnId === source.columnId)?.title ??
      t('列不可用', 'Unavailable column'))
  const textSources = document.cells.filter(
    (source) =>
      (source.value.kind === 'text' || source.value.kind === 'motion') &&
      ((source.cellId !== cell.cellId && source.rowId === rowId && available(source)) ||
        cell.draft.contextSelections.includes(source.cellId)),
  )
  const mediaSources = document.cells.flatMap((source) =>
    source.value.kind === 'media' || source.value.kind === 'motion'
      ? source.value.slots
          .filter(
            (slot) =>
              (source.cellId !== cell.cellId && source.rowId === rowId && available(source)) ||
              cell.draft.mediaSelections.includes(slot.slotId),
          )
          .map((slot) => ({ source, slot }))
      : [],
  )
  const missingText = cell.draft.contextSelections.filter((id) => !textSources.some((source) => source.cellId === id))
  const missingMedia = cell.draft.mediaSelections.filter((id) => !mediaSources.some(({ slot }) => slot.slotId === id))
  const setText = (id: string, checked: boolean) =>
    onChange({
      ...cell.draft,
      contextSelections: checked
        ? [...cell.draft.contextSelections.filter((value) => value !== id), id]
        : cell.draft.contextSelections.filter((value) => value !== id),
    })
  const setMedia = (id: string, checked: boolean) =>
    onChange({
      ...cell.draft,
      mediaSelections: checked
        ? [...cell.draft.mediaSelections.filter((value) => value !== id), id]
        : cell.draft.mediaSelections.filter((value) => value !== id),
    })
  return (
    <>
      <p className="storyboard-muted">{t('明确选择需要的文字和媒体，或加入本行建议；选择不会改变单元格正文。', 'Choose the required text and media, or add the shot suggestions. Selections never change the cell contents.')}</p>
      <button type="button" disabled={!canAddSuggestions} onClick={() => onChange({
        ...cell.draft,
        contextSelections: [...new Set([...cell.draft.contextSelections, ...suggested.contextSelections])],
        mediaSelections: [...new Set([...cell.draft.mediaSelections, ...suggested.mediaSelections])],
      })}>{t('加入本行建议上下文', 'Add suggested context from this shot')}</button>
      <label>
        {t('上下文来源镜头', 'Context source shot')}
        <select
          aria-label={t('上下文来源镜头', 'Context source shot')}
          value={rowId}
          onChange={(event) => setRequestedRowId(event.target.value)}
        >
          {rows.map((row) => (
            <option key={row.rowId} value={row.rowId}>
              {rowLabel(row.rowId)}
            </option>
          ))}
        </select>
      </label>
      <fieldset>
        <legend>{t('明确选择已采用文字', 'Choose adopted text explicitly')}</legend>
        {textSources.map((source) => {
          const checked = cell.draft.contextSelections.includes(source.cellId)
          const usable =
            available(source) &&
            (source.value.kind === 'text' || source.value.kind === 'motion') &&
            Boolean(source.value.text.trim())
          return (
            <label key={source.cellId}>
              <input
                type="checkbox"
                checked={checked}
                disabled={!usable && !checked}
                onChange={(event) => setText(source.cellId, event.target.checked)}
              />
              {sourceLabel(source)}
              {!usable ? ' · ' + t('来源不可用', 'Source unavailable') : ''}
            </label>
          )
        })}
        {missingText.map((id, index) => (
          <label key={id}>
            <input type="checkbox" checked onChange={() => setText(id, false)} />
            {t('已选文字来源不可用 ', 'Selected text source unavailable ') + (index + 1)}
          </label>
        ))}
      </fieldset>
      <fieldset>
        <legend>{t('明确选择已采用媒体', 'Choose adopted media explicitly')}</legend>
        {mediaSources.map(({ source, slot }) => {
          const checked = cell.draft.mediaSelections.includes(slot.slotId)
          const usable = available(source) && Boolean(slot.selectedVersionId)
          return (
            <label key={slot.slotId}>
              <input
                type="checkbox"
                checked={checked}
                disabled={!usable && !checked}
                onChange={(event) => setMedia(slot.slotId, event.target.checked)}
              />
              {sourceLabel(source)} · {roleLabels[slot.role]} · {slot.order + 1}
              {!usable ? ' · ' + t('来源不可用', 'Source unavailable') : ''}
            </label>
          )
        })}
        {missingMedia.map((id, index) => (
          <label key={id}>
            <input type="checkbox" checked onChange={() => setMedia(id, false)} />
            {t('已选媒体来源不可用 ', 'Selected media source unavailable ') + (index + 1)}
          </label>
        ))}
      </fieldset>
    </>
  )
}
