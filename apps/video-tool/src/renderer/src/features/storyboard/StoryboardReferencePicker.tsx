import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { VideoToolApi } from '../../../../shared/video'
import type { DirectorExport } from '../../../../shared/workbench/director'
import type { LibraryPage } from '../../../../shared/workbench/libraryContracts'
import type { StoryboardCell, StoryboardReferenceRole } from '../../../../shared/workbench/storyboardContracts'
import { flushStoryboardBookHosts, registerStoryboardHost, storyboardCellSession } from './storyboardHostSessions'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'
import { ModalSurface } from '../../components/ModalSurface'
import { AssetSelectionContent, type AssetSelectionItem } from '../../components/assets/AssetSelectionContent'
import { directorMetadataLine, libraryMetadataLine } from '../../../../shared/assetMetadata'
import { assetTypeLabel } from '../../i18n'
import type { StoryboardEditorController } from './StoryboardEditorController'
import { OpenDirectorForShot } from './StoryboardDirectorBrief'
import { type StoryboardLanguage, storyboardError, storyboardText } from './storyboardUi'
import './storyboard-reference-picker.css'
import { librarySelectionCatalogWarning, loadLibrarySelectionCatalog } from '../library/librarySelectionCatalog'
import { LibrarySelectionPreview } from '../library/LibrarySelectionPreview'

type Selection = { kind: 'library'; item: LibraryPage['items'][number] } | { kind: 'director'; item: DirectorExport }
type MediaFilter = 'all' | 'text' | 'image' | 'video' | 'audio'

export function StoryboardReferencePicker({
  api,
  cell,
  role,
  kind,
  controller,
  language,
  onClose,
  hostId='storyboard-main',
  slotId,
  destination = 'body',
  acceptedMedia,
}: Readonly<{
  api: VideoToolApi
  cell: StoryboardCell
  role: StoryboardReferenceRole
  kind: 'library' | 'portrait' | 'director'
  controller: StoryboardEditorController
  language: StoryboardLanguage
  onClose(): void
  hostId?:string
  slotId?:string|undefined
  destination?: 'body' | 'draft'
  acceptedMedia?: readonly ('text' | 'image' | 'video' | 'audio')[]
}>) {
  const session=useMemo(()=>storyboardCellSession(cell.bookId,hostId+':'+controller.clientId,cell.cellId+':reference:'+destination+':'+kind,()=>{const value={pending:{current:undefined as (()=>Promise<unknown>)|undefined},completed:{current:false},busy:false,error:undefined as string|undefined,releases:new Set<()=>void>(),listeners:new Set<()=>void>(),prepare:async()=>{}};value.prepare=async()=>{if(value.busy||(value.pending.current&&!value.completed.current))throw new Error('storyboard_reference_unconfirmed')};Object.assign(value.prepare,{getRevision:()=>JSON.stringify([value.busy,Boolean(value.pending.current),value.completed.current])});return value}),[cell.bookId,cell.cellId,controller.clientId,hostId,kind,destination])
  const activeSession = useRef(session)
  activeSession.current = session
  const t = storyboardText(language),
    titleId = useId(),
    [search, setSearch] = useState(''),
    [filter, setFilter] = useState<MediaFilter>('all'),
    [activeTextId,setActiveTextId]=useState<string>(),
    [items, setItems] = useState<readonly LibraryPage['items'][number][]>([]),
    [exports, setExports] = useState<readonly DirectorExport[]>([])
  const [error, setError] = useState<string|undefined>(session.error),
    [busy, setBusy] = useState(session.busy),
    [loading, setLoading] = useState(true)
  const life = useRef({ live: true, epoch: 0, busy: false }),
    pending = session.pending,
    completed = session.completed
  const notifySession=useCallback(()=>{for(const listener of session.listeners)listener()},[session])
  useEffect(()=>{const refresh=()=>{setBusy(session.busy);setError(session.error)};session.listeners.add(refresh);refresh();return()=>{session.listeners.delete(refresh)}},[session])
  const load = useCallback(
    async () => {
      const epoch = ++life.current.epoch
      setLoading(true)
      try {
        if (kind !== 'director') {
          const values = await loadLibrarySelectionCatalog(api, kind === 'portrait' ? { search, category: 'image', collection: 'portrait' } : { search })
          if (life.current.live && activeSession.current === session && epoch === life.current.epoch) {
            setItems(values.items)
            setError(librarySelectionCatalogWarning(values, language))
          }
        } else {
          const values = await api.listDirectorExports()
          if (life.current.live && activeSession.current === session && epoch === life.current.epoch) setExports(values)
        }
      } catch (failure) {
        if (life.current.live && activeSession.current === session && epoch === life.current.epoch) setError(storyboardError(failure, language))
      } finally {
        if (life.current.live && activeSession.current === session && epoch === life.current.epoch) setLoading(false)
      }
    },
    [api, kind, search, language, session],
  )
  const prepareHost=session.prepare
  useEffect(() => {
    life.current.live = true
    void load()
    const unregister=workspaceLeaveBarrier.register({id:'storyboard-reference:'+cell.bookId+':'+hostId+':'+cell.cellId+':'+crypto.randomUUID(),prepare:prepareHost})
    const unregisterHost=registerStoryboardHost(cell.bookId,hostId,prepareHost)
    const release=()=>{unregister();unregisterHost()}
    return () => {
      life.current.live = false
      life.current.epoch++
      if(session.busy||(session.pending.current&&!session.completed.current))session.releases.add(release);else release()
    }
  }, [load, cell.cellId,cell.bookId,hostId,session,prepareHost])
  const choose = async (selection?: Selection) => {
    if (session.busy) return
    session.busy=true
    life.current.busy = true
    setBusy(true)
    session.error=undefined
    setError(undefined)
    notifySession()
    try {
      await flushStoryboardBookHosts(cell.bookId,new Set([prepareHost]))
      await controller.load()
      await controller.flush()
      if (!pending.current) {
        completed.current = false
        if (!selection) throw new Error('storyboard_reference_missing')
        const saved = controller.state.document?.cells.find((c) => c.cellId === cell.cellId)
        if (!saved) throw new Error('storyboard_cell_unavailable')
        const base = {
          commandId: crypto.randomUUID(),
          target: { bookId: cell.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId },
          expectedValueRevision: saved.valueRevision,
          role,
          ...(slotId?{slotId}:{}),
        }
        if (selection.kind === 'library') {
          const request = {
            ...base,
            entryId: selection.item.entry.id,
            placementId: selection.item.placement.id,
            expectedEntryRevision: selection.item.entry.revision,
            expectedPlacementRevision: selection.item.placement.revision,
          }
          pending.current = destination === 'draft' ? () => api.attachStoryboardDraftLibrarySelection({ commandId: request.commandId, target: request.target, expectedDraftRevision: saved.draftRevision, entryId: request.entryId, placementId: request.placementId, expectedEntryRevision: request.expectedEntryRevision, expectedPlacementRevision: request.expectedPlacementRevision }) : () => api.attachStoryboardLibrarySelection(request)
        } else {
          const request = { ...base, exportId: selection.item.id }
          pending.current = () => api.attachStoryboardDirectorExport(request)
        }
      }
      if (!completed.current) {
        await pending.current()
        completed.current = true
      }
      await controller.load()
      pending.current = undefined
      if (life.current.live && activeSession.current === session) onClose()
    } catch (failure) {
      session.error=storyboardError(failure, language)
      if (life.current.live && activeSession.current === session) setError(session.error)
    } finally {
      life.current.busy = false
      session.busy=false
      notifySession()
      if(!pending.current||completed.current){for(const release of session.releases)release();session.releases.clear()}
      if (life.current.live && activeSession.current === session) setBusy(false)
    }
  }
  const close = () => { onClose() }
  const column=controller.state.document?.columns?.find(item=>item.columnId===cell.columnId)
  const accepted=column?.kind==='motion'?'video':column&&['image','audio','video'].includes(column.kind)?column.kind:undefined
  const acceptedKinds:readonly string[]=destination==='draft'&&(column?.kind==='text'||column?.kind==='motion')
    ? [...new Set([...(acceptedMedia??['image','video','audio']),'text'])]
    : destination==='body'&&accepted?[accepted]:acceptedMedia??['image','video','audio']
  const eligible = items.filter(
    (item) =>
      !item.placement.deletedAt &&
      (kind !== 'portrait' || item.placement.scope.kind === 'local' && item.entry.categories?.includes('portrait') && item.entry.contentKind === 'image') &&
      (item.entry.availability === 'available' || item.placement.scope.kind === 'cloud' && item.entry.availability === 'remote') &&
      acceptedKinds.some(kind=>kind===item.entry.contentKind),
  )
  const jobs = exports.filter(
    (job) => destination==='body' && job.state === 'completed' && acceptedKinds.includes(job.kind) && (!search || job.title.toLowerCase().includes(search.toLowerCase())),
  )
  const disabled=busy||Boolean(pending.current)
  const effectiveFilter=acceptedKinds.includes(filter)?filter:'all'
  const rows:AssetSelectionItem[]=kind!=='director'?eligible.filter(item=>effectiveFilter==='all'||effectiveFilter===item.entry.contentKind).map(item=>{
    const mediaType=item.entry.contentKind==='video'?'Video':item.entry.contentKind==='audio'?'Audio':'Image',isText=item.entry.contentKind==='text'
    return {id:item.placement.id,name:item.entry.title,description:libraryMetadataLine(item,language),disabled,text:isText,
      thumbnail:isText?undefined:{mediaType,name:item.entry.title,previewUrl:mediaType==='Image'?(item.entry.thumbnailUrl??item.entry.previewUrl):mediaType==='Video'?item.entry.thumbnailUrl:undefined,
        state:item.entry.previewState==='failed'||item.entry.previewState==='unreadable'?'preview_failed':undefined},
      onActive:()=>setActiveTextId(item.placement.id),onSelect:()=>{void choose({kind:'library',item})}}
  }):jobs.map(item=>({id:item.id,name:item.title,disabled,
    description:directorMetadataLine(item,language),
    thumbnail:{mediaType:item.kind==='video'?'Video':'Image',name:item.title,previewUrl:item.thumbnailUrl??(item.kind==='image'?item.previewUrl:undefined)},
    onSelect:()=>{void choose({kind:'director',item})}}))
  const activeText=kind!=='director'?eligible.find(item=>item.placement.id===activeTextId&&(effectiveFilter==='all'||effectiveFilter===item.entry.contentKind)):undefined
  const title = kind === 'portrait' ? t('选择人像资产', 'Choose a portrait asset')
    : kind === 'library' ? t('选择素材库原件', 'Choose a library original')
    : acceptedKinds.includes('image') ? t('选择导演台相机截图','Choose a Director camera frame') : t('选择导演台运镜视频','Choose a Director camera video')
  return (
    <ModalSurface
      open
      portal
      labelledBy={titleId}
      onClose={close}
      backdropClassName="modal-backdrop storyboard-reference-backdrop"
      surfaceClassName="storyboard-reference-drawer"
    >
      <AssetSelectionContent titleId={titleId} title={title}
        subtitle={destination==='draft'?t('添加到生成参考','Add to generation references'):t('添加到当前单元格正文','Add to this cell')}
        closeLabel={t('关闭','Close')} language={language} search={search} searchLabel={t('搜索素材','Search media')}
        searchPlaceholder={t('搜索素材','Search media')} searchDisabled={disabled} onSearchChange={setSearch}
        refreshLabel={t('刷新素材','Refresh media')} refreshing={loading} onRefresh={()=>{void load()}}
        queryError={error} emptyLabel={t('没有可用原件','No available originals')} loadingLabel={t('素材加载中','Loading assets')}
        onClose={close} items={rows}
        filters={kind==='library'&&acceptedKinds.length>1?[{id:'all',label:t('全部','All'),selected:filter==='all',disabled,onSelect:()=>setFilter('all')},
          ...(['image','video','audio','text'] as const).filter(candidate=>acceptedKinds.includes(candidate)).map(candidate=>({id:candidate,
            label:candidate==='text'?t('文本','Text'):assetTypeLabel(candidate==='image'?'Image':candidate==='video'?'Video':'Audio',language),selected:filter===candidate,disabled,onSelect:()=>setFilter(candidate)}))]:undefined}
        details={activeText?<div className="storyboard-reference-text-detail"><LibrarySelectionPreview key={`${activeText.placement.id}:${activeText.placement.revision}:${activeText.entry.revision}`} api={api} item={activeText} language={language}/></div>:null}
        footer={pending.current ? <button type="button" disabled={busy} onClick={()=>{void choose()}}>{t('恢复原附加操作','Recover original attachment')}</button>
          : kind === 'director' && column?.kind === 'motion' && !busy ? <OpenDirectorForShot api={api} controller={controller} cell={cell} zh={language==='zh'} /> : undefined} />
    </ModalSurface>
  )
}
