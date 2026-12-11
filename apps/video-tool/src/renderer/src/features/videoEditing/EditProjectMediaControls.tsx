import { Download, Plus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { AssetItem } from '@hoodmagic/video-core'
import type { EditProject, EditProjectIpcApi } from '../../../../shared/ipc/editProjects'
import { parseManagedContentLocator } from '../../../../shared/workbench/managedContentLocator'
import { SelectMenu } from '../../components/SelectMenu'
import { controlledSequencePlaybackSources } from '../canvas/components/sequencePlaybackModel'

const text = (error: unknown) => error instanceof Error ? error.message : String(error)
export const editingAssetAvailable = (asset: AssetItem) => asset.libraryKind === 'local' &&
  asset.originalAvailability !== 'missing' && asset.status === 'Active' && asset.sourceType !== 'remote' &&
  asset.libraryOrigin !== 'cloud' && asset.librarySelection?.origin !== 'cloud' &&
  Boolean(parseManagedContentLocator(asset.assetUrl) ?? (asset.url && parseManagedContentLocator(asset.url)))

export function useEditProjectPlayback(api: EditProjectIpcApi, project: EditProject | undefined) {
  const [resolved, setResolved] = useState<{ project: EditProject; sources?: ReadonlyMap<string, string>; error?: string }>()
  useEffect(() => {
    if (!project) return
    let live = true
    void api.getEditProjectPlayback({ editProjectId: project.id, expectedRevision: project.revision }).then(({ sources }) => {
      if (live) setResolved({ project, sources: controlledSequencePlaybackSources(project.sequence, sources) })
    }).catch(error => { if (live) setResolved({ project, error: text(error) }) })
    return () => { live = false }
  }, [api, project])
  return resolved?.project === project ? resolved : undefined
}

export function EditProjectMediaControls({ api, project, assets, disabled, language, append }: Readonly<{
  api: EditProjectIpcApi
  project: EditProject
  assets: readonly AssetItem[]
  disabled: boolean
  language: 'en' | 'zh'
  append: (assetId: string) => Promise<void>
}>) {
  const t = (en: string, zh: string) => language === 'zh' ? zh : en
  const [assetId, setAssetId] = useState('')
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const operation = useRef(false)
  const run = async (perform: () => Promise<void>) => {
    if (operation.current || disabled) return
    operation.current = true
    setBusy(true); setStatus(''); setError('')
    try { await perform() }
    catch (failure) { setError(text(failure)) }
    finally { operation.current = false; setBusy(false) }
  }
  const options = assets.filter(editingAssetAvailable).map(asset => ({ value: asset.id, label: asset.name,
    group: asset.assetType === 'Image' ? t('Images', '图片') : asset.assetType === 'Audio' ? t('Audio', '音频') : t('Video', '视频') }))
  const hasVideo = project.sequence.tracks.some(track => track.kind === 'video' && track.clips.length > 0)
  const frozenRevision = project.revision
  return <div className="video-editing-media" aria-label={t('Assets and export', '素材与导出')}>
    <SelectMenu value={assetId} options={options} onChange={setAssetId} searchLabel={t('Search local assets', '搜索本地素材')}
      ariaLabel={t('Choose a local asset', '选择本地素材')} displayValue={options.find(item => item.value === assetId)?.label ?? t('Local assets', '本地素材')}
      disabled={!options.length || disabled || busy} />
    <button type="button" disabled={disabled || busy || !options.some(item => item.value === assetId)} onClick={() => { void run(async () => {
      await append(assetId); setAssetId('')
    }) }}><Plus size={16} aria-hidden="true" />{t('Add to timeline', '加入时间轴')}</button>
    <button type="button" disabled={disabled || busy || !hasVideo} onClick={() => { void run(async () => {
      const result = await api.exportEditProject({ editProjectId: project.id, expectedRevision: frozenRevision, width: 1280, height: 720,
        frameRate: { numerator: 30, denominator: 1 } })
      if (result.cancelled) return
      if (result.revision !== frozenRevision) throw Error('edit_project_export_revision_mismatch')
      setStatus(t(`Exported ${result.fileName}`, `已导出 ${result.fileName}`))
    }) }}><Download size={16} aria-hidden="true" />{t('Export MP4', '导出 MP4')}</button>
    {!options.length && <span>{t('Add local media in Assets to use it here.', '请先在素材库导入本地素材。')}</span>}
    {busy && <span role="status">{t('Working…', '正在处理…')}</span>}
    {status && <span role="status">{status}</span>}
    {error && <span role="alert">{error}</span>}
  </div>
}
