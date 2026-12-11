import { Boxes, MessageSquareText, RefreshCw, X } from 'lucide-react'
import { type DragEventHandler, type ReactNode, useLayoutEffect, useRef } from 'react'
import { AssetThumbnail, type AssetThumbnailProps } from './AssetThumbnail'
import './asset-selection-content.css'

export type AssetSelectionItem = Readonly<{
  id: string
  name: string
  description: string
  thumbnail?: AssetThumbnailProps | undefined
  text?: boolean | undefined
  disabled?: boolean | undefined
  selected?: boolean | undefined
  title?: string | undefined
  reason?: string | undefined
  draggable?: boolean | undefined
  onSelect(): void
  onActive?(): void
  onDragStart?: DragEventHandler<HTMLButtonElement> | undefined
}>

export type AssetSelectionFilter = Readonly<{
  id: string; label: string; count?: string | undefined; selected: boolean; disabled?: boolean | undefined
  onSelect(): void
}>

/** Shared list contents. Each host owns its query, selection identity and mutation lifecycle. */
export function AssetSelectionContent({ title, titleId, subtitle, closeLabel, language,
  search, searchLabel, searchPlaceholder, searchDisabled, refreshLabel, refreshing,
  queryError, loadingLabel, emptyLabel, filters, items, footer, details,
  onClose, onSearchChange, onRefresh,
}: Readonly<{
  title: string; titleId?: string | undefined; subtitle?: string | undefined; closeLabel: string
  language: 'zh' | 'en'; search: string; searchLabel: string; searchPlaceholder: string
  searchDisabled?: boolean | undefined; refreshLabel: string; refreshing: boolean
  queryError?: string | undefined; loadingLabel: string; emptyLabel: string
  filters?: readonly AssetSelectionFilter[] | undefined; items: readonly AssetSelectionItem[]
  footer?: ReactNode; details?: ReactNode
  onClose(): void; onSearchChange(value: string): void; onRefresh(): void
}>) {
  const content = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const backdrop = content.current?.closest<HTMLElement>('.modal-surface-backdrop:is(.asset-selection-backdrop,.storyboard-reference-backdrop)')
    if (!backdrop) return
    const canvas = backdrop.classList.contains('asset-selection-backdrop') || backdrop.dataset.canvasComposerPortal === 'true'
    const elements = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(canvas ? '.desktop-window-titlebar,.canvas-workbench .canvas-toolbar' : '.desktop-window-titlebar')]
    const update = () => {
      const top = Math.max(0, ...elements().map(element => element.getBoundingClientRect()).filter(rect => rect.height > 0).map(rect => rect.bottom))
      if (backdrop.style.top !== `${top}px`) backdrop.style.top = `${top}px`
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(document.documentElement)
    for (const element of elements()) observer.observe(element)
    window.addEventListener('resize', update)
    return () => { observer.disconnect(); window.removeEventListener('resize', update) }
  }, [])
  return <div ref={content} className="asset-selection-content">
    <header className="asset-selection-content__header">
      <div><strong id={titleId}>{title}</strong>{subtitle ? <span>{subtitle}</span> : null}</div>
      <button aria-label={closeLabel} onClick={onClose} type="button"><X aria-hidden size={15} /></button>
    </header>
    <div className="asset-selection-content__tools canvas-asset-tools">
      <input aria-label={searchLabel} placeholder={searchPlaceholder} value={search} disabled={searchDisabled}
        onChange={event => onSearchChange(event.currentTarget.value)} />
      <button aria-busy={refreshing} aria-label={refreshLabel} title={refreshLabel}
        disabled={refreshing || searchDisabled} onClick={onRefresh} type="button"><RefreshCw aria-hidden size={14} /></button>
    </div>
    {filters?.length ? <fieldset aria-label={title} className="asset-selection-content__filters canvas-asset-filters">
      {filters.map(filter => <button type="button" key={filter.id} aria-pressed={filter.selected}
        disabled={filter.disabled} onClick={filter.onSelect}><span>{filter.label}</span>
        {filter.count !== undefined ? <small className="canvas-asset-filter-count">{filter.count}</small> : null}</button>)}
    </fieldset> : null}
    {queryError ? <p className="asset-selection-content__error canvas-assets-query-error" role="alert">{queryError}</p> : null}
    {refreshing ? <output className="asset-selection-content__status canvas-assets-status">{loadingLabel}</output> : null}
    <div className="asset-selection-content__list canvas-asset-list" aria-busy={refreshing}>
      {items.length ? items.map(item => <button type="button" key={item.id} data-selection-id={item.id}
        className={`asset-selection-content__item canvas-asset-item${item.text ? ' canvas-asset-item--text' : ''}`}
        aria-label={item.name} aria-pressed={item.selected} title={item.reason ?? item.title ?? item.name}
        disabled={item.disabled} draggable={item.draggable} onClick={item.onSelect}
        onFocus={item.onActive} onPointerMove={item.onActive} onDragStart={item.onDragStart}>
        {item.thumbnail ? <AssetThumbnail {...item.thumbnail} language={language} /> : <span className="asset-selection-content__text-thumbnail"><MessageSquareText aria-hidden size={20} /></span>}
        <span className="asset-selection-content__copy canvas-asset-item-copy"><strong>{item.name}</strong>
          <small>{item.description}</small>{item.reason ? <small>{item.reason}</small> : null}</span>
      </button>) : !queryError && !refreshing ? <div className="asset-selection-content__empty canvas-asset-empty">
        <Boxes aria-hidden size={20} /><span>{emptyLabel}</span>
      </div> : null}
    </div>
    {/* Hosts with previews reserve the action slot before the first row becomes active. */}
    {details !== undefined ? <div className="asset-selection-content__details">{details}</div> : null}
    {footer ? <footer className="asset-selection-content__footer">{footer}</footer> : null}
  </div>
}
