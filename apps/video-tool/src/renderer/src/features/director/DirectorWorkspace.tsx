import { useEffect, useId, useRef, useState } from 'react'
import type { DirectorReferenceReceipt } from '../../../../shared/workbench/director'
import { ArrowUpRight, History, ListVideo, Plus, RefreshCw, Search, Trash2, X } from 'lucide-react'
import type { DirectorScene, DirectorSceneCreate, DirectorScenePage, DirectorSceneSummary } from '../../../../shared/workbench/director'
import type { VideoToolApi } from '../../../../shared/video'
import { ModalSurface } from '../../components/ModalSurface'
import { DirectorCameraIcon } from '../../components/DirectorCameraIcon'
import { DirectorEditor } from './DirectorEditor'
import { DirectorJobsPanel } from './DirectorJobsPanel'
import { directorCode, directorError, directorRequest, directorText, type DirectorLanguage } from './directorUi'
import { useDirectorMutation } from './useDirectorMutation'
import './director.css'

export type DirectorWorkspaceProps = Readonly<{ api: VideoToolApi; language: DirectorLanguage; sceneId?: string; onSelectScene(sceneId: string | undefined): Promise<void>; onPublished(receipt: DirectorReferenceReceipt): Promise<void>; onOpenTarget(workspaceItemId: string): Promise<void> }>
export function DirectorWorkspace(props: DirectorWorkspaceProps) {
  return props.sceneId ? <DirectorEditor key={props.sceneId} api={props.api} sceneId={props.sceneId} language={props.language} onBack={() => props.onSelectScene(undefined)} onOpenScene={(id) => props.onSelectScene(id)} onPublished={props.onPublished} onOpenTarget={props.onOpenTarget} /> : <DirectorSceneCatalog {...props} />
}
function DirectorSceneCatalog({ api, language, onSelectScene, onPublished, onOpenTarget }: DirectorWorkspaceProps) {
  const t = directorText(language), [search, setSearch] = useState(''), [trash, setTrash] = useState(false), [page, setPage] = useState<DirectorScenePage>()
  const [loading, setLoading] = useState(true), [error, setError] = useState<string>(), [jobs, setJobs] = useState(false), [selected, setSelected] = useState<DirectorSceneSummary>()
  const [created, setCreated] = useState<DirectorScene>(), [opening, setOpening] = useState(false)
  const life = useRef({ live: true, epoch: 0, opening: false }), loadRef = useRef<() => Promise<void>>(async () => {})
  const creating = useDirectorMutation((request: DirectorSceneCreate) => api.createDirectorScene(request), ['director_name_invalid', 'director_identity_invalid'])
  const load = async (more = false) => {
    if (more && (!page?.nextCursor || loading)) return
    const epoch = ++life.current.epoch; setLoading(true); setError(undefined)
    try {
      const next = await directorRequest(api.listDirectorScenes({ search, trash, limit: 60, ...(more && page?.nextCursor ? { cursor: page.nextCursor } : {}) }))
      if (life.current.live && epoch === life.current.epoch) setPage(more && page ? { ...next, items: [...page.items, ...next.items] } : next)
    } catch (failure) { if (life.current.live && epoch === life.current.epoch) setError(directorCode(failure)) }
    finally { if (life.current.live && epoch === life.current.epoch) setLoading(false) }
  }
  loadRef.current = () => load()
  // biome-ignore lint/correctness/useExhaustiveDependencies: Query changes reload through the latest request ref and cancel the prior catalog epoch.
  useEffect(() => {
    life.current.live = true
    // Opening the catalog is not a debounced text edit: load its current
    // scene identities immediately and expose readiness separately from the shell.
    void loadRef.current()
    let refresh: ReturnType<typeof setTimeout> | undefined
    const stop = api.onDirectorChanged(() => { if (!refresh) refresh = setTimeout(() => { refresh = undefined; void loadRef.current() }, 500) })
    return () => { life.current.live = false; life.current.epoch += 1; clearTimeout(refresh); stop() }
  }, [api, search, trash])
  const create = async () => {
    if (life.current.opening || creating.busy) return
    life.current.opening = true; setOpening(true)
    try {
      const scene = created ?? await creating.run(() => ({ operationId: crypto.randomUUID(), title: t('新场景', 'New scene') }))
      if (!life.current.live) return
      setCreated(scene); await onSelectScene(scene.id)
    } catch (failure) { if (life.current.live) setError(directorCode(failure)) }
    finally { life.current.opening = false; if (life.current.live) setOpening(false) }
  }
  const open = async (id: string) => {
    if (life.current.opening || creating.pending) return
    life.current.opening = true; setOpening(true)
    try { await onSelectScene(id) } catch (failure) { if (life.current.live) setError(directorCode(failure)) }
    finally { life.current.opening = false; if (life.current.live) setOpening(false) }
  }
  return <section className="director-workspace" aria-busy={loading} data-scope={trash ? 'trash' : 'active'}>
    <header className="director-catalog-header"><div className="director-catalog-heading workspace-page-heading"><DirectorCameraIcon aria-hidden="true" size={20} /><h1>{t('导演台', 'Director')}</h1></div><div className="director-inline-actions"><button type="button" disabled={creating.pending} onClick={() => setJobs(true)}><ListVideo size={15} />{t('本地导出任务', 'Local exports')}</button><button type="button" className="primary-button" disabled={creating.busy || opening} onClick={() => { void create() }}><span className="action-label"><Plus size={15} />{created ? t('打开已创建场景', 'Open created scene') : creating.pending ? t('重试创建场景', 'Retry same scene') : t('新建场景', 'New scene')}</span></button></div></header>
    <div className="director-catalog-toolbar"><div className="director-tabs"><button type="button" aria-pressed={!trash} disabled={creating.pending} onClick={() => { setTrash(false); setPage(undefined) }}><span className="selection-label">{t('全部场景', 'All scenes')}</span></button><button type="button" aria-pressed={trash} disabled={creating.pending} onClick={() => { setTrash(true); setPage(undefined) }}><Trash2 size={13} /><span className="selection-label">{t('回收站', 'Recycle bin')}</span></button></div><label className="director-search-wrap"><Search size={14} /><input aria-label={t('搜索场景', 'Search scenes')} placeholder={t('搜索场景', 'Search scenes')} value={search} maxLength={500} disabled={creating.pending} onChange={(event) => { setSearch(event.target.value); setPage(undefined) }} /></label><button type="button" aria-label={t('刷新场景', 'Refresh scenes')} onClick={() => { void load() }}><RefreshCw size={15} /></button></div>
    {error ?? creating.error ? <p role="alert" className="director-error">{directorError(error ?? creating.error, language)}</p> : null}
    {loading && !page ? <output className="director-empty">{t('正在读取场景…', 'Loading scenes…')}</output> : page?.items.length === 0 ? <div className="director-empty"><DirectorCameraIcon size={44} /><h2>{search ? t('没有匹配的场景', 'No matching scenes') : trash ? t('回收站为空', 'Recycle bin is empty') : t('从一个机位开始', 'Start with a camera')}</h2><p>{trash ? t('移入回收站的场景仍可恢复；已有导出原件不会删除。', 'Scenes can be restored here. Their export originals are never removed.') : t('摆放对象、预演构图，再输出可用于视频生成的运镜参考。', 'Arrange objects, rehearse the framing, then export a camera-move reference for video generation.')}</p>{!trash && !search ? <button type="button" className="primary-button" disabled={creating.busy || opening} onClick={() => { void create() }}><span className="action-label">{t('创建第一个场景', 'Create your first scene')}</span></button> : null}</div> : <div className="director-scene-grid">{page?.items.map((scene) => <article key={scene.id} className="director-scene-card" data-scene-id={scene.id}><button className="director-scene-open" data-focus-surface="content" type="button" disabled={trash || opening || creating.pending} onClick={() => { void open(scene.id) }}><div className="director-scene-art" aria-hidden="true">{scene.preview ? <img src={scene.preview.dataUrl} alt="" /> : <span>{t('尚无场景预览，打开并保存后生成', 'No preview yet. Open and save the scene.')}</span>}</div><h2>{scene.title}</h2><div className="director-scene-facts"><span>{scene.objectCount} {t('对象', 'objects')}</span><span>{scene.shotCount} {t('镜头', 'shots')}</span><span>{scene.durationSeconds.toFixed(2)} s</span></div><small>{new Date(scene.updatedAt).toLocaleString()} · r{scene.revision}</small></button><footer>{trash ? <span className="director-muted">{t('场景已移入回收站', 'Scene in recycle bin')}</span> : <button type="button" disabled={opening || creating.pending} onClick={() => { void open(scene.id) }}>{t('打开场景', 'Open scene')}<ArrowUpRight size={13} /></button>}<button type="button" disabled={creating.pending} aria-label={`${trash ? t('恢复场景', 'Restore scene') : t('移入回收站', 'Move to recycle bin')}: ${scene.title}`} onClick={() => setSelected(scene)}>{trash ? <History size={15} /> : <Trash2 size={14} />}</button></footer></article>)}</div>}
    {page?.nextCursor ? <footer className="director-catalog-more"><button type="button" disabled={loading || creating.pending} onClick={() => { void load(true) }}>{t('载入更多场景', 'Load more scenes')} · {page.items.length}/{page.total}</button></footer> : null}
    {selected ? <DirectorTrashDialog api={api} scene={selected} restore={trash} language={language} onClose={() => setSelected(undefined)} onDone={async () => { setSelected(undefined); await load() }} /> : null}
    {jobs ? <DirectorJobsPanel api={api} language={language} onClose={() => setJobs(false)} onPublished={onPublished} onOpenScene={(id) => onSelectScene(id)} onOpenTarget={onOpenTarget} /> : null}
  </section>
}
function DirectorTrashDialog({ api, scene, restore, language, onClose, onDone }: Readonly<{ api: VideoToolApi; scene: DirectorSceneSummary; restore: boolean; language: DirectorLanguage; onClose(): void; onDone(): Promise<void> }>) {
  const t = directorText(language), id = useId()
  const mutation = useDirectorMutation((request: Parameters<VideoToolApi['trashDirectorScene']>[0]) => api.trashDirectorScene(request), ['director_revision_conflict', 'director_scene_unavailable'])
  const submit = async () => { try { await mutation.run(() => ({ operationId: crypto.randomUUID(), sceneId: scene.id, expectedRevision: scene.revision, restore })); await onDone() } catch { /* Keep the captured mutation for a verified retry. */ } }
  return <ModalSurface open portal labelledBy={id} onClose={() => { if (mutation.canClose()) onClose() }} backdropClassName="director-modal-backdrop" surfaceClassName="director-dialog"><header className="director-dialog-header"><h2 id={id}>{restore ? t('恢复场景', 'Restore scene') : t('移入回收站', 'Move to recycle bin')}</h2><button className="icon-button" type="button" aria-label={t('关闭', 'Close')} disabled={mutation.busy || mutation.pending} onClick={onClose}><X size={18} /></button></header><div className="director-dialog-body"><strong>{scene.title}</strong><p>{restore ? t('恢复场景后可以继续编辑，原有导出记录保持不变。', 'The restored scene can be edited again. Its export history stays unchanged.') : t('场景可稍后恢复。已导出的视频、静帧、模板和画板引用不会删除。', 'You can restore the scene later. Exported videos, stills, templates and Canvas references are not deleted.')}</p>{mutation.error ? <p role="alert" className="director-error">{directorError(mutation.error, language)}</p> : null}</div><footer className="director-dialog-footer"><button type="button" disabled={mutation.busy || mutation.pending} onClick={onClose}>{t('取消', 'Cancel')}</button><button type="button" className="primary-button" disabled={mutation.busy} onClick={() => { void submit() }}><span className="action-label">{mutation.pending ? t('重试同一操作', 'Retry same action') : restore ? t('恢复场景', 'Restore scene') : t('确认移入回收站', 'Move to recycle bin')}</span></button></footer></ModalSurface>
}
