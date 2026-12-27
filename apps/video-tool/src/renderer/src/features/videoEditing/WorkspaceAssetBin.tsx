import { AudioLines, Film, Image, Plus, Upload } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { LibraryOriginalSelection } from '../../../../shared/workbench/libraryContracts'
import { SelectMenu } from '../../components/SelectMenu'
import { EditingThumbnail, type ReadThumbnail } from './EditingThumbnail'
import { assetDragType, formatTime } from './workspaceTimelineModel'

export type WorkspaceAsset = Readonly<{
  id: string; name: string; kind: 'image' | 'video' | 'audio'; url?: string; thumbnail?: string; durationMs?: number; missing?: boolean; selection?: LibraryOriginalSelection
}>
type Props = Readonly<{
  language: 'en' | 'zh'; items: readonly WorkspaceAsset[]; library: readonly WorkspaceAsset[]; activeId?: string;
  readThumbnail?: ReadThumbnail | undefined; canvas?: ReactNode; disabled: boolean; importing: boolean;
  onDragAsset?(asset: WorkspaceAsset | undefined): void
  onImport(files?: readonly File[]): void; onPreview(asset: WorkspaceAsset): void; onPlace(asset: WorkspaceAsset): void;
  onLibraryOpen?(): void; onMoreLibrary?(): void; onReference?(item: WorkspaceAsset): void; onRemove?(id: string): void; onRelink?(id: string): void
}>
export function WorkspaceAssetBin({ language, items, library, activeId, canvas, disabled, importing, readThumbnail, onImport, onDragAsset, onPreview, onPlace, onLibraryOpen, onMoreLibrary, onReference, onRemove, onRelink }: Props) {
  const t = (en: string, zh: string) => language === 'zh' ? zh : en
  const [tab, setTab] = useState<'project' | 'library' | 'canvas'>('project')
  const [filter, setFilter] = useState('all')
  const [drop, setDrop] = useState(false)
  const emptyProject = tab === 'project' && !items.length
  const referenceOnly = tab === 'library' && Boolean(onReference)
  const visible = (tab === 'library' ? library : items).filter(item => filter === 'all' || item.kind === filter)
  return <section className={`ve-bin${drop ? ' ve-bin--drop' : ''}`} aria-label={t('Asset bin', '素材箱')}
    onDragOver={event => {
      if (!event.dataTransfer.types.includes('Files')) return
      event.preventDefault(); event.dataTransfer.dropEffect = disabled || importing ? 'none' : 'copy'; setDrop(!disabled && !importing)
    }} onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDrop(false) }}
    onDrop={event => { setDrop(false); if (!event.dataTransfer.files.length) return; event.preventDefault(); if (!disabled && !importing) { setTab('project'); setFilter('all'); onImport(Array.from(event.dataTransfer.files)) } }}>
    <div className="ve-bin-tabs" role="group" aria-label={t('Media source', '素材来源')}>
      <button type="button" className="ghost-button ve-compact-action" aria-pressed={tab === 'project'} onClick={() => setTab('project')}><span className="selection-label">{t('Project media', '工程素材')}</span></button>
      <button type="button" className="ghost-button ve-compact-action" aria-pressed={tab === 'library'} onClick={() => { setTab('library'); onLibraryOpen?.() }}><span className="selection-label">{t('Local media', '本地素材')}</span></button>
      {canvas && <button type="button" className="ghost-button ve-compact-action" aria-pressed={tab === 'canvas'} onClick={() => setTab('canvas')}><span className="selection-label">{t('Canvas media', '画布素材')}</span></button>}
    </div>
    {tab === 'canvas' ? <div className="ve-bin-scroll">{canvas}</div> : <>
      <div className="ve-bin-tools">
        <button type="button" className={emptyProject ? 've-primary' : undefined} disabled={disabled || importing} onClick={() => { setTab('project'); setFilter('all'); onImport() }}>
          <Upload size={14} aria-hidden="true" />{importing ? t('Importing…', '正在导入…') : t('Import media', '导入素材')}
        </button>
        {!emptyProject && <SelectMenu menuSize="compact" ariaLabel={t('Media type', '素材类型')} value={filter} onChange={setFilter}
          options={[{ value: 'all', label: t('All types', '所有类型') }, { value: 'video', label: t('Video', '视频') },
            { value: 'image', label: t('Images', '图片') }, { value: 'audio', label: t('Audio', '音频') }]} />}
      </div>
      <div className="ve-bin-scroll">
        {!visible.length && <p className="ve-hint">{emptyProject ? t('Choose files or drop videos, images, and audio here.', '可把视频、图片或音频文件拖到这里。') : t('No matching media.', '没有符合条件的素材。')}</p>}
        <ul className="ve-assets">{visible.map(asset => {
          const Icon = asset.kind === 'audio' ? AudioLines : asset.kind === 'image' ? Image : Film
          return <li key={asset.id} data-active={asset.id === activeId}>
            <button className="ve-asset-preview" type="button" title={asset.name} aria-label={`${t('Preview', '预览')} ${asset.name}`}
              draggable={!disabled && !asset.missing && !referenceOnly} onDragEnd={() => onDragAsset?.(undefined)} onDragStart={event => { onDragAsset?.(asset); event.dataTransfer.setData(assetDragType, asset.id); event.dataTransfer.effectAllowed = 'copy' }}
              onClick={() => onPreview(asset)}>
              <EditingThumbnail className="ve-asset-thumb" assetId={asset.id}
                read={tab === 'project' && asset.kind === 'video' && !asset.missing && !asset.thumbnail ? readThumbnail : undefined} fallback={asset.thumbnail ? <img src={asset.thumbnail} alt="" draggable={false} loading="lazy" /> : <Icon size={17} aria-hidden="true" />} />
              <span className="ve-asset-label"><strong>{asset.name}</strong><small>{asset.missing ? t('Original missing', '原件缺失') : asset.kind !== 'image' && asset.durationMs ? formatTime(asset.durationMs) : t(asset.kind, { video: '视频', image: '图片', audio: '音频' }[asset.kind])}</small></span>
            </button>
            {asset.missing && onRelink && <button type="button" disabled={disabled} onClick={() => onRelink(asset.id)}>{t('Relink', '重连')}</button>}
            {!asset.missing && !referenceOnly && <button type="button" disabled={disabled} aria-label={`${t('Add to timeline', '加入时间线')}: ${asset.name}`} title={t('Add to timeline', '加入时间线')}
              onClick={() => onPlace(asset)}><Plus size={16} aria-hidden="true" /></button>}
            {tab === 'library' && onReference && <button type="button" disabled={disabled || asset.missing} onClick={() => { onReference(asset); setTab('project') }}>{t('Reference', '引用')}</button>}
            {tab === 'project' && onRemove && <button type="button" disabled={disabled} aria-label={`${t('Remove reference', '移除引用')}: ${asset.name}`} onClick={() => onRemove(asset.id)}>×</button>}
          </li>
        })}</ul>
        {tab === 'library' && onMoreLibrary && <button type="button" onClick={onMoreLibrary}>{t('More media', '更多素材')}</button>}
      </div>
    </>}
  </section>
}
