import { AudioLines, Cloud, Download, File, FileText, Film, Image, ImageOff, FileWarning, RotateCcw, Trash2 } from 'lucide-react'
import { useState, type DragEvent, type MouseEvent } from 'react'
import type { LibraryCopy } from './libraryCopy'
import { libraryMetadataLine } from '../../../../shared/assetMetadata'
import { cardMenuEvents, LibraryMenu } from './LibraryMenu'
import { formatLibraryBytes, type LibraryRow } from './libraryPresentation'

export function LibraryCard({ row, selected, busy, t, language, onSelect, onPreview, onRename, onMove, onTrash, onRestore, onUpload, onCopy, onExport, onDrag, onPortrait }: Readonly<{
  row: LibraryRow; selected: boolean; busy: boolean; t: LibraryCopy; language: 'zh' | 'en'; onSelect(shift: boolean): void; onPreview(event: MouseEvent<HTMLButtonElement>): void
  onRename(): void; onMove(): void; onTrash(): void; onRestore(): void; onUpload(): void; onCopy(): void; onExport(): void; onDrag(event: DragEvent): void; onPortrait?(): void
}>) {
  const [imageState, setImageState] = useState<{ failedUrl?: string; loadedUrl?: string }>({})
  const { entry, placement } = row, cloud = placement.scope.kind === 'cloud', trash = Boolean(placement.deletedAt)
  const url = entry.thumbnailUrl ?? (entry.contentKind === 'image' ? entry.previewUrl : undefined)
  const missing = entry.availability === 'missing'
  const failed = Boolean(url && imageState.failedUrl === url) || entry.previewState === 'failed'
  const unreadable = entry.previewState === 'unreadable'
  const Icon = missing || failed ? ImageOff : unreadable ? FileWarning : entry.contentKind === 'text' ? FileText : entry.contentKind === 'image' ? Image : entry.contentKind === 'video' ? Film : entry.contentKind === 'audio' ? AudioLines : File
  const canThumbnail = ['image', 'video'].includes(entry.contentKind) && !missing && !unreadable && !failed && url && /^(hoodmagic-image|hoodmagic-workbench):/u.test(url)
  const loading = Boolean(canThumbnail && imageState.loadedUrl !== url)
  const status = missing ? t.missing : unreadable ? t.originalUnreadable : failed ? cloud ? t.remoteUnavailable : entry.availability === 'available' ? t.previewAvailable : t.previewUnverified : loading ? t.thumbnailLoading : cloud ? t.remote : entry.previewState === 'unsupported' ? t.unsupportedPreview : t[entry.availability]
  const needsStatus = missing || failed || unreadable || entry.availability === 'unknown'
  return <article {...cardMenuEvents} className={`library-card${selected ? ' is-selected' : ''}`} data-library-entry={entry.id} data-placement-id={placement.id} data-content-kind={entry.contentKind} data-preview-state={missing ? 'missing' : failed ? 'failed' : loading ? 'loading' : entry.previewState ?? 'unverified'}>
    <button type="button" className="library-card-preview" data-focus-surface="content" aria-label={`${t.preview}: ${entry.title}`} title={entry.previewState === 'unsupported' ? t.unsupportedPreview : undefined} disabled={trash} draggable={!trash} onDragStart={onDrag} onClick={onPreview}>
      {canThumbnail ? <img src={url} loading="lazy" decoding="async" alt="" draggable={false} onLoad={() => setImageState({ loadedUrl: url })} onError={() => setImageState({ failedUrl: url })} /> : <Icon aria-hidden="true" size={38} strokeWidth={1.3} />}
      {loading ? <output className="library-thumbnail-loading">{t.thumbnailLoading}</output> : null}
      <span className="library-card-kind">{t[entry.contentKind]}{cloud ? <Cloud size={12} aria-hidden="true" /> : null}</span>
    </button>
    <div className="library-card-body"><div className="library-card-title"><label className="library-select-checkbox"><input type="checkbox" checked={selected} aria-label={`${t.select}: ${entry.title}`} onChange={() => {}} onClick={(event) => onSelect(event.shiftKey)} /><span className="sr-only">{t.select}</span></label><strong title={entry.title}>{entry.title}</strong><LibraryMenu label={`${t.details}: ${entry.title}`} actions={trash ? [{ key: 'restore', label: t.restore, icon: <RotateCcw size={14} />, disabled: busy, run: onRestore }] : [
      ...(onPortrait ? [{ key: 'portrait', label: entry.categories?.includes('portrait') ? t.removePortrait : t.addPortrait, disabled: busy, run: onPortrait }] : []),
      { key: 'rename', label: t.rename, disabled: busy, run: onRename },
      { key: 'move', label: t.move, disabled: busy, run: onMove },
      { key: 'export', label: t.export, icon: <Download size={14} />, disabled: missing, run: onExport },
      ...(entry.contentKind === 'text' && !cloud ? [{ key: 'copy', label: t.copy, run: onCopy }] : cloud ? [{ key: 'copy', label: t.copyLink, run: onCopy }] : []),
      ...(!cloud ? [{ key: 'upload', label: t.upload, icon: <Cloud size={14} />, disabled: busy || missing, run: onUpload }] : []),
      { key: 'trash', label: t.remove, icon: <Trash2 size={14} />, disabled: busy, danger: true, run: onTrash },
    ]} /></div>{entry.legacyRegistrationUnavailable ? <small data-legacy-portrait-status>{language === 'zh' ? entry.availability === 'available' ? '旧注册已退役；原件可管理' : '旧注册已退役；原件待补充' : entry.availability === 'available' ? 'Legacy registration retired; original available' : 'Legacy registration retired; original required'}</small> : null}<small data-asset-metadata title={formatLibraryBytes(entry.sizeBytes)}>{libraryMetadataLine(row, language)}</small>{needsStatus ? <small className={missing || failed || unreadable ? 'library-danger' : ''} data-asset-status>{status}</small> : null}{(missing || failed || unreadable) && !trash ? <button className="library-text-button" type="button" onClick={(event) => { setImageState({}); onPreview(event) }}>{t.retry}</button> : null}</div>
  </article>
}
