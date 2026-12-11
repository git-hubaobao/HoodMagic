import { useId, useState } from 'react'
import { ArrowDown, ArrowUp, X } from 'lucide-react'
import type { StoryboardColumn, StoryboardViewPreferences } from '../../../../shared/workbench/storyboardContracts'
import { clampStoryboardColumnWidth, clampStoryboardRowHeight, storyboardDefaultColumnWidth } from '../../../../shared/workbench/storyboardLayout'
import { SelectMenu } from '../../components/SelectMenu'
import { ModalSurface } from '../../components/ModalSurface'
import { storyboardText, type StoryboardLanguage } from './storyboardUi'

export function StoryboardArrangementPanel({ columns, rowIds, selectedRows, preferences, language, onChange, onFit, onClose }: Readonly<{
  columns: readonly StoryboardColumn[]; rowIds: readonly string[]; selectedRows: readonly string[]; preferences: StoryboardViewPreferences; language: StoryboardLanguage;
  onChange(value: StoryboardViewPreferences): void; onFit(kind: 'column' | 'row', id: string): void; onClose(): void
}>) {
  const t = storyboardText(language), titleId = useId(), [scope, setScope] = useState('all'), [height, setHeight] = useState('126')
  const ordered = columns.map(column => preferences.columns.find(item => item.columnId === column.columnId) ?? { columnId: column.columnId, width: storyboardDefaultColumnWidth(column, 'main'), hidden: false }).sort((a, b) => {
    const ai = preferences.columns.findIndex(item => item.columnId === a.columnId), bi = preferences.columns.findIndex(item => item.columnId === b.columnId)
    return (ai < 0 ? 10000 + columns.findIndex(item => item.columnId === a.columnId) : ai) - (bi < 0 ? 10000 + columns.findIndex(item => item.columnId === b.columnId) : bi)
  })
  const affected = scope === 'selected' ? selectedRows : rowIds
  const changeRows = (reset: boolean) => {
    if (!reset && (!Number.isSafeInteger(Number(height)) || Number(height) < 48 || Number(height) > 1600)) return
    const rowHeights = { ...preferences.rowHeights }
    for (const id of affected) { if (reset) delete rowHeights[id]; else rowHeights[id] = clampStoryboardRowHeight(Number(height)) }
    onChange({ ...preferences, rowHeights })
  }
  return <ModalSurface open portal labelledBy={titleId} backdropClassName="modal-backdrop" surfaceClassName="storyboard-dialog storyboard-arrangement" onClose={onClose}>
    <header><h2 id={titleId}>{t('排列', 'Arrange')}</h2><button type="button" aria-label={t('关闭', 'Close')} onClick={onClose}><X size={18} /></button></header>
    <section className="storyboard-arrangement-rows">
      <div className="storyboard-arrangement-options">
        <label>{t('默认行高', 'Default row height')}<SelectMenu ariaLabel={t('默认行高', 'Default row height')} value={preferences.rowHeight} options={[{ value: 'compact', label: t('紧凑', 'Compact') }, { value: 'media', label: t('媒体', 'Media') }]} onChange={value => onChange({ ...preferences, rowHeight: value as 'compact' | 'media' })} /></label>
        <label>{t('排序', 'Sort')}<SelectMenu ariaLabel={t('镜头排序', 'Shot sorting')} value={preferences.sort} options={[{ value: 'manual', label: t('分镜本顺序', 'Storyboard order') }, { value: 'shot_ascending', label: t('镜号升序', 'Shot ascending') }, { value: 'shot_descending', label: t('镜号降序', 'Shot descending') }]} onChange={value => onChange({ ...preferences, sort: value as StoryboardViewPreferences['sort'] })} /></label>
      </div>
      <div className="storyboard-arrangement-height">
        <SelectMenu ariaLabel={t('行高应用范围', 'Row height scope')} value={scope} options={[{ value: 'all', label: t('全部镜头', 'All shots') }, { value: 'selected', label: t('已选镜头', 'Selected shots'), disabled: selectedRows.length === 0, disabledReason: t('请先选择镜头', 'Select shots first') }]} onChange={setScope} />
        <label>{t('行高', 'Row height')}<input type="number" aria-label={t('行高', 'Row height')} min={48} max={1600} value={height} onChange={event => setHeight(event.target.value)} /></label>
        <button type="button" disabled={affected.length === 0 || !Number.isSafeInteger(Number(height)) || Number(height) < 48 || Number(height) > 1600} onClick={() => changeRows(false)}>{t('应用', 'Apply')}</button>
        <button type="button" disabled={!affected.length} onClick={() => affected.forEach(id => onFit('row', id))}>{t('适应内容', 'Fit content')}</button><button type="button" onClick={() => changeRows(true)}>{t('恢复行高', 'Reset row heights')}</button>
      </div>
    </section>
    <section className="storyboard-arrangement-columns"><h3>{t('列', 'Columns')}</h3><div className="storyboard-arrangement-column-list">
      <div className="storyboard-arrangement-column-labels" aria-hidden="true"><span>{t('名称 / 显示', 'Name / visible')}</span><span>{t('宽度', 'Width')}</span><span>{t('顺序', 'Order')}</span><span>{t('内容', 'Content')}</span></div>
      {ordered.map((item, index) => {
        const column = columns.find(value => value.columnId === item.columnId)!
        const update = (value: typeof item) => onChange({ ...preferences, columns: ordered.map(saved => saved.columnId === item.columnId ? value : saved) })
        const move = (offset: number) => { const next = [...ordered], destination = index + offset; if (destination < 0 || destination >= next.length) return; [next[index], next[destination]] = [next[destination]!, next[index]!]; onChange({ ...preferences, columns: next }) }
        return <div key={item.columnId} className="storyboard-arrangement-column">
          <label title={column.title}><input type="checkbox" checked={!item.hidden} aria-label={column.title + t('显示', ' visible')} onChange={event => update({ ...item, hidden: !event.target.checked })} /><span>{column.title}</span></label>
          <input type="number" min={64} max={1000} aria-label={column.title + t('列宽', ' width')} value={item.width} onChange={event => { const width = Number(event.target.value); if (Number.isSafeInteger(width) && width >= 64 && width <= 1000) update({ ...item, width: clampStoryboardColumnWidth(width) }) }} />
          <div className="storyboard-inline"><button type="button" aria-label={column.title + t('左移', ' move left')} disabled={!index} onClick={() => move(-1)}><ArrowUp size={14} /></button><button type="button" aria-label={column.title + t('右移', ' move right')} disabled={index === ordered.length - 1} onClick={() => move(1)}><ArrowDown size={14} /></button></div>
          <button type="button" aria-label={column.title + t('适应内容', ' fit content')} onClick={() => onFit('column', column.columnId)}>{t('适应', 'Fit')}</button>
        </div>
      })}
      </div><div className="storyboard-inline"><button type="button" onClick={() => columns.forEach(column => onFit('column', column.columnId))}>{t('适应所有列', 'Fit all columns')}</button><button type="button" onClick={() => onChange({ ...preferences, columns: ordered.map(item => ({ ...item, width: storyboardDefaultColumnWidth(columns.find(column => column.columnId === item.columnId)!, 'main') })) })}>{t('恢复列宽', 'Reset column widths')}</button><button type="button" onClick={() => onChange({ ...preferences, rowHeights: {}, columns: ordered.map(item => ({ ...item, width: storyboardDefaultColumnWidth(columns.find(column => column.columnId === item.columnId)!, 'main') })) })}>{t('恢复全部尺寸', 'Reset all dimensions')}</button></div>
    </section>
  </ModalSurface>
}
