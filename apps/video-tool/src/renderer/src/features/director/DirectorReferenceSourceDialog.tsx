import { useId, useState } from 'react'
import { X } from 'lucide-react'
import type { AssetItem } from '@hoodmagic/video-core'
import { ModalSurface } from '../../components/ModalSurface'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'
import { AvailableDirectorSourceActions, type DirectorSourceApi } from './DirectorSourceActions'
import { directorCode, directorError, directorText, type DirectorLanguage } from './directorUi'

export function DirectorReferenceSourceDialog({ asset, api, language, onClose }: Readonly<{ asset: AssetItem; api: Partial<DirectorSourceApi>; language: DirectorLanguage; onClose(): void }>) {
  const id = useId(), t = directorText(language), [error, setError] = useState<string>()
  const mediaUrl = /^hoodmagic-(?:image|media):\/\/artifact\//u.test(asset.assetUrl) ? asset.assetUrl : undefined
  const close = () => { void workspaceLeaveBarrier.prepare('navigation').then(onClose).catch((failure) => setError(directorCode(failure))) }
  return <ModalSurface open portal labelledBy={id} onClose={close} backdropClassName="director-modal-backdrop" surfaceClassName="director-dialog director-preview-dialog">
    <header className="director-dialog-header"><h2 id={id}>{asset.name}</h2><button type="button" className="icon-button" aria-label={t('关闭来源预览', 'Close source preview')} onClick={close}><X size={18} /></button></header>
    <div className="director-preview-body">{mediaUrl ? asset.assetType === 'Video' ? <video controls src={mediaUrl} preload="metadata" onError={() => setError('director_source_unavailable')} /> : <img src={mediaUrl} alt={asset.name} onError={() => setError('director_source_unavailable')} /> : <p>{t('原件预览暂时不可用，场景来源仍可打开。', 'The original preview is unavailable; its scene source can still be opened.')}</p>}</div>
    <footer className="director-dialog-footer">{asset.directorExportId ? <AvailableDirectorSourceActions api={api} exportId={asset.directorExportId} language={language} /> : null}</footer>
    {error ? <p role="alert" className="director-error">{directorError(error, language)}</p> : null}
  </ModalSurface>
}
