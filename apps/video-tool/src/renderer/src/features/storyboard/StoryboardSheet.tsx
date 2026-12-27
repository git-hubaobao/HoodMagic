import { ToolAgentButton } from '../creative/ToolAgent'
// biome-ignore-all lint/a11y/useSemanticElements: This fixed-height virtual spreadsheet uses explicit ARIA grid roles rather than invalid table children for positioned windows.
import { activeStoryboardGeneration, useStoryboardGenerationProjection } from './StoryboardGenerationProjection'
import { storyboardPlainText } from './storyboardPlainText'
import { memo, useCallback, useEffect, useLayoutEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown, ArrowLeft, Plus, Redo2, Undo2, MoreHorizontal, X, Download, SlidersHorizontal, Expand, LoaderCircle } from 'lucide-react'
import type {
  StoryboardApi,
  StoryboardCell,
  StoryboardColumn,
  StoryboardDocument,
  StoryboardOperation,
  StoryboardShotPreview,
  StoryboardViewPreferences,
} from '../../../../shared/workbench/storyboardContracts'
import { isStoryboardCompatibilityColumn, isStoryboardGeneratedColumn } from '../../../../shared/workbench/storyboardColumnCategories'
import { StoryboardArrangementPanel } from './StoryboardArrangementPanel'
import { StoryboardColumnEditor } from './StoryboardColumnEditor'
import type { ProviderRuntimeCatalogPublicDto } from '../../../../shared/providerConfigurationV5Contracts'
import { SelectMenu } from '../../components/SelectMenu'
import { PopoverSurface } from '../../components/PopoverSurface'
import { StoryboardParameterCell, storyboardParameterLabel } from './StoryboardParameterCell'
import { StoryboardViewPreferenceQueue } from './StoryboardViewPreferenceQueue'
import { flushStoryboardBookHosts, registerStoryboardHost } from './storyboardHostSessions'
import { STORYBOARD_HEADER_HEIGHT, STORYBOARD_ROW_HEIGHT, clampStoryboardColumnWidth, clampStoryboardRowHeight, storyboardDefaultColumnWidth, storyboardRowGeometry, storyboardRowAtOffset, storyboardVisibleRows, type StoryboardTableGeometry } from '../../../../shared/workbench/storyboardLayout'
import { CanvasComposerModalScope, ModalSurface } from '../../components/ModalSurface'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'
import { StoryboardEditorController, serializeStoryboardTsv, storyboardValueText } from './StoryboardEditorController'
import { StoryboardCanvasTargetDialog, type StoryboardCanvasTarget } from './StoryboardCanvasTargetDialog'
import { StoryboardCellUploadToolbar } from './StoryboardCellUploadToolbar'
import { storyboardDisplayColumns } from './storyboardDisplayColumns'
import { StoryboardResizeHandle } from './StoryboardResizeHandle'
import { useStoryboardHorizontalWheel } from './useStoryboardHorizontalWheel'
import { StoryboardMediaCell } from './StoryboardMediaCell'
import { StoryboardCellComposer } from './StoryboardCellComposer'
import {
  storyboardError,
  storyboardPaste,
  storyboardText,
  storyboardColumnLabel,storyboardReferenceLabel,storyboardVideoModeLabel,storyboardStateLabel,
  type StoryboardLanguage,
} from './storyboardUi'

type BaseSheetProps = Readonly<{
  api: import('../../../../shared/video').VideoToolApi
  bookId: string
  language: StoryboardLanguage
  catalog: ProviderRuntimeCatalogPublicDto
  backToSource?: boolean
  onBack?: (() => Promise<void>) | undefined
  targets?: readonly StoryboardCanvasTarget[] | undefined
  onOpenCanvas?: ((id: string) => Promise<void>) | undefined
  focus?: Readonly<{ rowId: string; cellId?: string; sequence: number }> | undefined
}>
export type StoryboardTableHostProps = BaseSheetProps & Readonly<{
  hostId: string
  variant?: 'main' | 'canvas'
  zoom?: number
  rowScope?: Readonly<{kind:'all'} | {kind:'selected';rowIds:readonly string[]}>
  rowIds?: readonly string[]
  selectedRowIds?: readonly string[]
  onSelectionChange?: ((ids:readonly string[])=>void) | undefined
  onRowGeometryChange?: ((geometry:StoryboardTableGeometry)=>void) | undefined
  onGeometryChange?: (()=>void) | undefined
}>
type EditorHost = { controller:StoryboardEditorController; preferences:StoryboardViewPreferenceQueue }
const editorHosts = new WeakMap<StoryboardApi,Map<string,EditorHost>>()
function editorHost(api:StoryboardApi,bookId:string,hostId:string,variant:'main'|'canvas'):EditorHost {
  let hosts=editorHosts.get(api)
  if(!hosts){hosts=new Map();editorHosts.set(api,hosts)}
  const key=JSON.stringify([bookId,hostId])
  let host=hosts.get(key)
  if(!host){
    host={controller:new StoryboardEditorController(api,bookId,hostId+':'+crypto.randomUUID()),preferences:new StoryboardViewPreferenceQueue(api,bookId,hostId,{columns:[],rowHeight:variant==='canvas'?'compact':'media',search:'',sort:'manual'})}
    hosts.set(key,host)
  }
  return host
}
export function getStoryboardHostController(api:StoryboardApi,bookId:string,hostId:string):StoryboardEditorController {
  return editorHost(api,bookId,hostId,hostId.startsWith('canvas:')?'canvas':'main').controller
}
export function StoryboardSheet(props:BaseSheetProps) {
  return <StoryboardTableHost {...props} hostId="storyboard-main" variant="main" />
}

/** Shared cells and view state. The Canvas host supplies its own card title and port rail. */
export function StoryboardTableHost({api,bookId,language,catalog,onBack,backToSource,targets=[],onOpenCanvas,focus,hostId,variant='main',zoom=1,rowScope,rowIds,selectedRowIds,onSelectionChange,onRowGeometryChange,onGeometryChange}:StoryboardTableHostProps) {
  const host = useMemo(()=>editorHost(api,bookId,hostId,variant),[api,bookId,hostId,variant])
  const controller=host.controller, preferenceQueue=host.preferences
  const [state, setState] = useState(controller.state),
    [error, setError] = useState<string>(),
    [selectedCell, setSelectedCell] = useState<string>(),
    [openCellId, setOpenCellId] = useState<string>(),
    [editingGridId, setEditingGridId] = useState<string>()
  const pendingGridFocus = useRef<string | undefined>(undefined)
  const previewEpoch = useRef(0)
  const previewTitleId = useId()
  const cellPanelId = useId()
  const [textPreviewId, setTextPreviewId] = useState<string>()
  const [cellHistoryView, setCellHistoryView] = useState(false)
  const [bodyUploadRequest, setBodyUploadRequest] = useState<{ cellId: string; sequence: number }>()
  const bodyUploadSequence = useRef(0)
  const [selectedRows, setSelectedRows] = useState<readonly string[]>([]),
    [columnEditor, setColumnEditor] = useState<StoryboardColumn>()
  const [preferences, setPreferences] = useState(preferenceQueue.state.preferences)
  const [preferencesReady,setPreferencesReady]=useState(preferenceQueue.state.loaded)
  const [preferenceSaveState,setPreferenceSaveState]=useState(preferenceQueue.state)
  const [viewportHeight,setViewportHeight]=useState(650)
  const [dimensionPreview,setDimensionPreview]=useState<{kind:'column'|'row';id:string;value:number}>()
  const [moreOpen,setMoreOpen]=useState(false)
  const moreAnchor=useRef<HTMLButtonElement>(null)
  const cellAnchor=useRef<HTMLElement|null>(null)
  const cellPanel=useRef<HTMLDivElement>(null)
  const cellUploadPanel=useRef<HTMLDivElement>(null)
  const cellPanelEpoch=useRef(0)
  const suppressFocusOpen=useRef<string|undefined>(undefined)
  const [scrollTop, setScrollTop] = useState(0),
    [preview, setPreview] = useState<StoryboardShotPreview>(),
    [showDefaults, setShowDefaults] = useState(false)
  const [canvasTarget, setCanvasTarget] = useState(false),
    focusHandled = useRef<number | undefined>(undefined)
  const [excelOpen, setExcelOpen] = useState(false), [excelScope, setExcelScope] = useState('all'), [exportBusy, setExportBusy] = useState(false), [exportResult, setExportResult] = useState<string>()
  const exportGate = useRef(false)
  const [viewOptions, setViewOptions] = useState(false),
    grid = useRef<HTMLDivElement>(null),
    t = storyboardText(language)
  const document = state.document
  const saveState=state.saving||preferenceSaveState.saving?'saving':state.uncertainCommandId?'unconfirmed':state.error||preferenceSaveState.error?'error':state.dirty||preferenceSaveState.dirty?'editing':'saved'
  const cellsByAddress = useMemo(
    () => new Map((document?.cells ?? []).map((cell) => [JSON.stringify([cell.rowId, cell.columnId]), cell] as const)),
    [document?.cells],
  )
  const cellsByRow = useMemo(() => {
    const result = new Map<string, StoryboardCell[]>()
    for (const cell of document?.cells ?? []) {
      const row = result.get(cell.rowId) ?? []
      row.push(cell)
      result.set(cell.rowId, row)
    }
    return result
  }, [document?.cells])
  const fail = useCallback((failure: unknown) => setError(storyboardError(failure, language)), [language])
  const generations = useStoryboardGenerationProjection(api,bookId,fail)
  const hideCell=useCallback(()=>{cellPanelEpoch.current++;suppressFocusOpen.current=undefined;setOpenCellId(undefined);setCellHistoryView(false);setBodyUploadRequest(undefined)},[])
  const closeCellToBody=useCallback(async(id:string)=>{const epoch=cellPanelEpoch.current;await controller.flush();if(epoch!==cellPanelEpoch.current)return;hideCell();setEditingGridId(undefined);grid.current?.querySelector<HTMLElement>('[data-grid-address="'+id+'"]')?.focus({preventScroll:true})},[controller,hideCell])
  const openCell = useCallback(async (id: string, reason?:'pointer'|'focus'|'keyboard') => {
    const target = controller.getCell(id)
    const field = controller.state.document?.columns.find(item => item.columnId === target?.columnId && !item.deletedAt)
    if (!field || isStoryboardCompatibilityColumn(field) || field.binding.kind === 'parameter' || field.kind === 'select') return
    previewEpoch.current++
    if(reason==='focus'&&suppressFocusOpen.current===id){suppressFocusOpen.current=undefined;return}
    suppressFocusOpen.current=undefined
    if (controller.state.composing && openCellId !== id) return
    const epoch=++cellPanelEpoch.current
    if (openCellId !== id) setCellHistoryView(false)
    setBodyUploadRequest(undefined)
    setSelectedCell(id)
    setEditingGridId(undefined)
    cellAnchor.current=[...(grid.current?.querySelectorAll<HTMLElement>('[data-grid-address]')??[])].find(element=>element.dataset.gridAddress===id)??null
    setOpenCellId(id)
    requestAnimationFrame(()=>{
      const root=grid.current,anchor=cellAnchor.current
      if(epoch!==cellPanelEpoch.current||!root||!anchor||variant==='canvas')return
      const rect=anchor.getBoundingClientRect(),bounds=root.getBoundingClientRect()
      if(window.innerHeight-rect.bottom<340){const top=root.scrollTop+rect.top-bounds.top-STORYBOARD_HEADER_HEIGHT-48;root.scrollTo({top:Math.max(0,top)});setScrollTop(root.scrollTop)}
    })
    if(reason==='keyboard')requestAnimationFrame(()=>{if(epoch===cellPanelEpoch.current&&!controller.state.composing)cellPanel.current?.querySelector<HTMLElement>('button:not([disabled]),textarea,input,select')?.focus()})
  },[controller,openCellId,variant])
  const openCellUpload = (id: string) => {
    if (controller.state.composing) return
    void openCell(id, 'pointer')
    setBodyUploadRequest({ cellId: id, sequence: ++bodyUploadSequence.current })
  }
  const uploadAnchorRect = useCallback(() => {
    const rect = cellAnchor.current?.getBoundingClientRect()
    if (!rect) return undefined
    const width = cellUploadPanel.current?.offsetWidth ?? 0
    const left = rect.left + (rect.width - width) / 2
    return { left, right: left + width, top: rect.top, bottom: rect.bottom }
  }, [])
  const beginTextEditing = (id: string) => {
    if (controller.state.composing && selectedCell !== id) return
    const target = controller.getCell(id)
    const field = controller.state.document?.columns.find(item => item.columnId === target?.columnId && !item.deletedAt)
    if (!target || !field || !canEditText(field, target)) { void closeCellToBody(id).catch(fail); return }
    hideCell(); setSelectedCell(id); setEditingGridId(id)
    requestAnimationFrame(() => grid.current?.querySelector<HTMLTextAreaElement>('[data-grid-address="'+id+'"] textarea')?.focus({ preventScroll: true }))
  }
  const flushHost=useCallback(async()=>{await controller.flush();await preferenceQueue.flush()},[controller,preferenceQueue])
  const save = async () => { if (controller.state.uncertainCommandId) await controller.reconcile(); await flushHost() }
  const perform = async (action: () => Promise<unknown>) => {
    setError(undefined)
    try {
      await action()
    } catch (failure) {
      fail(failure)
    }
  }
  useEffect(() => {
    controller.activate()
    const stop=controller.subscribe(()=>setState(controller.state))
    const stopPreferences=preferenceQueue.subscribe(()=>{const next=preferenceQueue.state;setPreferences(next.preferences);setPreferencesReady(next.loaded);setPreferenceSaveState(next)})
    void controller.load().catch(fail)
    void preferenceQueue.load().catch(fail)
    const prepare=Object.assign(()=>flushHost().catch(failure=>{fail(failure);throw failure}),{getRevision:()=>JSON.stringify([controller.editRevision,controller.state.dirty,controller.state.composing,controller.state.uncertainCommandId,preferenceQueue.editRevision,preferenceQueue.state.dirty])})
    const unregister=workspaceLeaveBarrier.register({id:'storyboard:'+bookId+':'+hostId+':'+crypto.randomUUID(),prepare})
    const unregisterHost=registerStoryboardHost(bookId,hostId,prepare)
    const changed=api.onStoryboardChanged(event=>{
      if(event.bookId===bookId && event.sequence>(controller.state.document?.book.revision??-1))void controller.load().catch(fail)
    })
    const refresh=()=>{void controller.load().catch(fail)}
    window.addEventListener('focus',refresh)
    return ()=>{
      stop();stopPreferences();changed();window.removeEventListener('focus',refresh)
      // Retain failed/unknown operations and the cached controller when a view disappears.
      void flushHost().then(()=>{unregister();unregisterHost()}).catch(()=>{})
    }
  },[api,bookId,hostId,controller,preferenceQueue,flushHost,fail])
  useEffect(()=>{
    if(selectedRowIds)setSelectedRows(selectedRowIds)
  },[selectedRowIds])
  useEffect(()=>{
    const root=grid.current
    if(!root)return
    const update=()=>{setViewportHeight(root.clientHeight);onGeometryChange?.()}
    update()
    const observer=new ResizeObserver(update);observer.observe(root)
    return ()=>observer.disconnect()
  },[Boolean(document),onGeometryChange])
  useStoryboardHorizontalWheel(grid,Boolean(document)&&variant==='main')
  useEffect(() => {
    if (!focus || !document || focusHandled.current === focus.sequence) return
    const ordered = document.rows.filter((row) => !row.deletedAt).sort((a, b) => a.orderKey - b.orderKey)
    const index = ordered.findIndex((row) => row.rowId === focus.rowId)
    if (index < 0) return
    focusHandled.current = focus.sequence
    setPreferences((value) => ({ ...value, search: '', sort: 'manual' }))
    setSelectedRows([focus.rowId])
    const top = storyboardRowGeometry(ordered.map(row=>row.rowId),preferences.rowHeights,STORYBOARD_ROW_HEIGHT[preferences.rowHeight]).rows[index]?.top??0
    setScrollTop(top)
    grid.current?.scrollTo({ top })
    if (focus.cellId) {
      setSelectedCell(focus.cellId)
      requestAnimationFrame(()=>{const target=[...(grid.current?.querySelectorAll<HTMLElement>('[data-grid-address]')??[])].find(element=>element.dataset.gridAddress===focus.cellId);if(target){void openCell(focus.cellId!, 'focus')}})
    }
  }, [focus, document, preferences.rowHeight,preferences.rowHeights])
  useEffect(() => {
    const root = grid.current
    if (!root) return
    for (const control of root.querySelectorAll<HTMLElement>('input,textarea,select,button')) {
      const owner = control.closest<HTMLElement>('[data-grid-address]')
      control.tabIndex = owner?.dataset.gridAddress === editingGridId ||
        (control === owner && owner?.dataset.gridAddress === selectedCell) ? 0 : -1
    }
    const pending = pendingGridFocus.current
    if (!pending) return
    const target = [...root.querySelectorAll<HTMLElement>('[data-grid-address]')]
      .find((element) => element.dataset.gridAddress === pending)
    if (target) {
      pendingGridFocus.current = undefined
      target.focus({ preventScroll: true })
    }
  }, [selectedCell, editingGridId, scrollTop, state.document, preferences])
  const updatePreferences = (value: StoryboardViewPreferences) => {
    if(!preferencesReady)return
    if(controller.state.composing&&(value.search!==preferences.search||value.sort!==preferences.sort))return
    preferenceQueue.update(()=>value)
    void preferenceQueue.flush().catch(fail)
  }
  if (!document)
    return (
      <div className="storyboard-empty">
        {error ? <p role="alert">{error}</p> : <output>{t('读取分镜本…', 'Loading storyboard…')}</output>}
        <button
          type="button"
          onClick={() => {
            void onBack?.().catch(fail)
          }}
        >
          {t('返回', 'Back')}
        </button>
      </div>
    )
  const requestedRows=rowIds??(rowScope?.kind==='selected'?rowScope.rowIds:undefined)
  const existingRows=new Map(document.rows.filter(row=>!row.deletedAt).map(row=>[row.rowId,row]))
  const missingRows=new Set(requestedRows?.filter(id=>!existingRows.has(id))??[])
  const sourceRows=requestedRows?requestedRows.map((id,index)=>existingRows.get(id)??{rowId:id,bookId,orderKey:index,shotNumber:'—',title:t('来源镜头缺失','Missing source shot'),revision:0,deletedAt:undefined}):document.rows
  const rows = sourceRows.map(row=>missingRows.has(row.rowId)?row:controller.getRow(row.rowId)??row).filter(row=>{
    if(row.deletedAt)return false
    if(variant==='canvas'||!preferences.search || editingGridId==='row:'+row.rowId || controller.getCell(editingGridId??'')?.rowId===row.rowId)return true
    return [row.title,row.shotNumber,...(cellsByRow.get(row.rowId)??[]).map(cell=>storyboardValueText(controller.getCell(cell.cellId)?.value??cell.value))].join(' ').toLowerCase().includes(preferences.search.toLowerCase())
  }).sort((a,b)=>variant==='canvas'||preferences.sort==='manual'?(requestedRows?requestedRows.indexOf(a.rowId)-requestedRows.indexOf(b.rowId):a.orderKey-b.orderKey):(preferences.sort==='shot_ascending'?1:-1)*a.shotNumber.localeCompare(b.shotNumber,undefined,{numeric:true}))
  const orderedViewColumns = storyboardDisplayColumns(document.columns, preferences, variant)
  const columnMap = new Map(document.columns.map(column => [column.columnId, column]))
  const columns = orderedViewColumns.filter(item => !item.hidden).map(item => columnMap.get(item.columnId)!)
  const rowHeight = STORYBOARD_ROW_HEIGHT[preferences.rowHeight]
  const localHeights=dimensionPreview?.kind==='row'?{...preferences.rowHeights,[dimensionPreview.id]:dimensionPreview.value}:preferences.rowHeights
  const geometry=storyboardRowGeometry(rows.map(row=>row.rowId),localHeights,rowHeight)
  const range=variant==='canvas'?{start:0,end:rows.length}:storyboardVisibleRows(geometry,scrollTop,viewportHeight)
  const start=range.start
  const visibleIndices=new Set(Array.from({length:range.end-range.start},(_,index)=>range.start+index))
  const focused = editingGridId ?? selectedCell
  const activeRow=controller.getCell(focused??'')?.rowId??(focused?.startsWith('row:')?focused.slice(4):undefined)
  const pin=rows.findIndex(row=>row.rowId===activeRow)
  if(pin>=0)visibleIndices.add(pin)
  const openRowIndex=rows.findIndex(row=>row.rowId===controller.getCell(openCellId??'')?.rowId)
  if(openRowIndex>=0)visibleIndices.add(openRowIndex)
  const visible=[...visibleIndices].sort((a,b)=>a-b).map(index=>rows[index]!)
  const cell = selectedCell ? controller.getCell(selectedCell) : undefined
  const editingCell = openCellId ? controller.getCell(openCellId) : undefined
  const column=editingCell?document.columns.find(c=>c.columnId===editingCell.columnId&&!c.deletedAt):undefined
  const widths=columns.map(c=>dimensionPreview?.kind==='column'&&dimensionPreview.id===c.columnId?dimensionPreview.value:preferences.columns.find(p=>p.columnId===c.columnId)?.width??storyboardDefaultColumnWidth(c,variant))
  const shotWidth=variant==='canvas'?88:112
  const template=shotWidth+'px '+widths.map(width=>width+'px').join(' ')
  const selectRows=(ids:readonly string[])=>{previewEpoch.current++;setSelectedRows(ids);onSelectionChange?.(ids)}
  const changeDimension=(kind:'column'|'row',id:string,value:number|undefined)=>{
    setDimensionPreview(undefined)
    const current=preferenceQueue.state.preferences
    if(kind==='row'&&missingRows.has(id))return
    if(kind==='column')updatePreferences({...current,columns:orderedViewColumns.map(saved=>current.columns.find(column=>column.columnId===saved.columnId)??saved).map(column=>column.columnId===id?{...column,width:clampStoryboardColumnWidth(value??storyboardDefaultColumnWidth(document.columns.find(item=>item.columnId===id)!,variant))}:column)})
    else{const rowHeights={...current.rowHeights};if(value===undefined)delete rowHeights[id];else rowHeights[id]=clampStoryboardRowHeight(value);updatePreferences({...current,rowHeights})}
  }
  const resize=(kind:'column'|'row',id:string,value:number,label:string)=>variant==='main'?<StoryboardResizeHandle axis={kind} value={value} label={label} disabled={!preferencesReady||state.composing}
    onPreview={next=>{hideCell();setDimensionPreview({kind,id,value:kind==='column'?clampStoryboardColumnWidth(next):clampStoryboardRowHeight(next)})}}
    onCommit={next=>changeDimension(kind,id,next)} onCancel={()=>setDimensionPreview(undefined)}/>:null
  const measureText=(text:string,width?:number)=>{
    const measure=window.document.createElement('div');Object.assign(measure.style,{position:'fixed',left:'-100000px',top:'0',visibility:'hidden',font:'14px / 22px '+getComputedStyle(grid.current??window.document.body).fontFamily,whiteSpace:width?'pre-wrap':'pre',overflowWrap:'anywhere',width:width?Math.max(20,width-20)+'px':'max-content'});measure.textContent=text||' ';window.document.body.append(measure);const rect=measure.getBoundingClientRect();measure.remove();return rect
  }
  const dimensionText=(current:StoryboardCell,col:StoryboardColumn)=>{
    if(col.kind==='linked_outputs')return t('查看关联结果','View linked outputs')
    if(col.binding.kind!=='parameter')return storyboardValueText(current.value)
    const key=col.binding.parameterKey,value=current.value
    if(value.kind==='inherited'&&value.value.mode==='disabled')return t('明确关闭','Disabled')
    const inherited=value.kind==='empty'||value.kind==='inherited'&&value.value.mode==='inherit'
    const effective=inherited?controller.getDefaults()?.defaults.configuration[key]:value.kind==='scalar'?value.value:value.kind==='inherited'&&value.value.mode==='value'?value.value.value:undefined
    const text=key==='modelConfigId'?catalog.models.find(model=>model.modelConfigId===effective)?.display.modelLabel??t('选择模型','Choose model'):key==='mode'?storyboardVideoModeLabel(String(effective??''),language):key==='seed'&&effective===-1?t('随机种子','Random seed'):storyboardParameterLabel(effective,language)
    return text
  }
  const fitDimension=(kind:'column'|'row',id:string)=>{
    if(!preferencesReady||controller.state.composing)return
    if(kind==='column'){
      const col=document.columns.find(column=>column.columnId===id&&!column.deletedAt);if(!col)return
      let width=measureText(col.title).width+36
      for(const row of document.rows.filter(row=>!row.deletedAt)){const target=cellsByAddress.get(JSON.stringify([row.rowId,id]));if(!target)continue;const current=controller.getCell(target.cellId)??target;width=Math.max(width,current.value.kind==='media'?192:measureText(dimensionText(current,col)).width+24)}
      changeDimension(kind,id,clampStoryboardColumnWidth(width))
    }else{
      let height=48
      for(const [index,col]of columns.entries()){const target=cellsByAddress.get(JSON.stringify([id,col.columnId]));if(!target)continue;const current=controller.getCell(target.cellId)??target;height=Math.max(height,current.value.kind==='media'?126:['text','motion'].includes(col.kind)?measureText(storyboardValueText(current.value),widths[index]).height+20:48)}
      changeDimension(kind,id,clampStoryboardRowHeight(height))
    }
  }
  const apply = (operation: StoryboardOperation) => perform(async () => {
    if (['deleteRows','moveRows','batchSetValues'].includes(operation.kind)) await flushStoryboardBookHosts(bookId)
    await controller.apply(operation)
  })
  const history = (direction:'undo'|'redo') => perform(async()=>{await flushStoryboardBookHosts(bookId);await controller.history(direction)})
  const showShot = (rowId: string) =>
    perform(async () => {
      const epoch = ++previewEpoch.current
      await flushStoryboardBookHosts(bookId)
      const result = await api.previewStoryboardShot({ bookId, rowId })
      if (epoch !== previewEpoch.current || !grid.current || result.rowId !== rowId || result.bookId !== bookId) return
      moreAnchor.current?.focus({preventScroll:true})
      setPreview(result)
    })
  const moveRows = (direction: 'up' | 'down') => {
    const ordered = document.rows
      .filter((row) => !row.deletedAt)
      .sort((a, b) => a.orderKey - b.orderKey)
      .map((row) => row.rowId)
    if (direction === 'up') {
      for (let i = 1; i < ordered.length; i++)
        if (selectedRows.includes(ordered[i]!) && !selectedRows.includes(ordered[i - 1]!))
          [ordered[i - 1], ordered[i]] = [ordered[i]!, ordered[i - 1]!]
    } else {
      for (let i = ordered.length - 2; i >= 0; i--)
        if (selectedRows.includes(ordered[i]!) && !selectedRows.includes(ordered[i + 1]!))
          [ordered[i + 1], ordered[i]] = [ordered[i]!, ordered[i + 1]!]
    }
    return apply({ kind: 'moveRows', rowIds: ordered })
  }
  const focusGrid = (id: string, rowIndex?: number) => {
    setSelectedCell(id)
    setEditingGridId(undefined)
    pendingGridFocus.current = id
    const root = grid.current
    if (root && rowIndex !== undefined && rowIndex >= 0) {
      const layout=geometry.rows[rowIndex]
      const top = layout?.top??0
      if (top < root.scrollTop || top + (layout?.height??rowHeight) > root.scrollTop + root.clientHeight-STORYBOARD_HEADER_HEIGHT) {
        const nextTop = Math.max(0, top - rowHeight)
        root.scrollTo({ top: nextTop })
        setScrollTop(nextTop)
      }
    }
    // A same-cell Escape may not change selection, so focus after the controls relinquish editing.
    requestAnimationFrame(() => {
      const target = [...(root?.querySelectorAll<HTMLElement>('[data-grid-address]') ?? [])]
        .find((element) => element.dataset.gridAddress === id)
      if (target && root) {
        pendingGridFocus.current = undefined
        target.focus({ preventScroll: true })
        if (!id.startsWith('row:') && id !== 'corner') {
          const bounds = root.getBoundingClientRect(), box = target.getBoundingClientRect()
          if (box.left < bounds.left + shotWidth) root.scrollLeft += box.left - bounds.left - shotWidth
          else if (box.right > bounds.left + root.clientWidth) root.scrollLeft += Math.min(box.right - bounds.left - root.clientWidth, box.left - bounds.left - shotWidth)
        }
      }
    })
  }
  const key = (event: KeyboardEvent<HTMLDivElement>) => {
    event.stopPropagation()
    if (event.nativeEvent.isComposing || state.composing || event.keyCode === 229) return
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); void perform(save); return }
    const targetElement = event.target as HTMLElement
    const owner = targetElement.closest<HTMLElement>('[data-grid-address]')
    const address = owner?.dataset.gridAddress ?? selectedCell
    const editing = targetElement.matches('input,textarea,select,[contenteditable="true"]') ||
      (editingGridId === address && targetElement !== owner)
    if (editing && event.key !== 'Escape' && event.key !== 'Tab' &&
        !(event.key === 'Enter' && (event.ctrlKey || event.metaKey))) return
    if (!editing && (event.ctrlKey || event.metaKey) && ['z', 'y'].includes(event.key.toLowerCase())) {
      event.preventDefault()
      void history(event.key.toLowerCase() === 'y' || event.shiftKey ? 'redo' : 'undo')
      return
    }
    if (!address) return
    const current = controller.getCell(address)
    const ri = address.startsWith('column:') || address === 'corner' ? -1
      : rows.findIndex((row) => row.rowId === (current?.rowId ?? address.slice(4)))
    const ci = address.startsWith('row:') || address === 'corner' ? -1
      : columns.findIndex((col) => col.columnId === (current?.columnId ?? address.slice(7)))
    const at = (r: number, col: number) => {
      if (r < -1 || col < -1 || r >= rows.length || col >= columns.length) return undefined
      if (r === -1) return col === -1 ? 'corner' : 'column:' + columns[col]!.columnId
      if (col === -1) return 'row:' + rows[r]!.rowId
      return cellsByAddress.get(JSON.stringify([rows[r]!.rowId, columns[col]!.columnId]))?.cellId
    }
    if(event.key==='Escape'&&openCellId){event.preventDefault();hideCell();return}
    if(editing&&event.key==='Tab'&&(openCellId||event.shiftKey&&targetElement instanceof HTMLTextAreaElement)){
      event.preventDefault();void perform(async()=>{await controller.flush();if(event.shiftKey)focusGrid(address,ri);else cellPanel.current?.querySelector<HTMLElement>('button:not([disabled]),textarea,input,select')?.focus()});return
    }
    if (event.key === 'Escape' || (event.key === 'Enter' && (event.ctrlKey || event.metaKey))) {
      event.preventDefault()
      void perform(async () => { await controller.flush(); focusGrid(address, ri) })
      return
    }
    if (event.key === 'Tab') {
      if (editing && owner) {
        const controls = [...owner.querySelectorAll<HTMLElement>('input,textarea,select,button')]
          .filter((element) => !element.hasAttribute('disabled'))
        const nextControl = controls[controls.indexOf(targetElement) + (event.shiftKey ? -1 : 1)]
        if (nextControl) {
          event.preventDefault()
          void perform(async () => { await controller.flush(); nextControl.focus() })
          return
        }
      }
      const nextColumn = ci + (event.shiftKey ? -1 : 1)
      const nextRow = nextColumn >= columns.length ? ri + 1 : nextColumn < -1 ? ri - 1 : ri
      const columnIndex = nextColumn >= columns.length ? -1 : nextColumn < -1 ? columns.length - 1 : nextColumn
      const next = at(nextRow, columnIndex)
      if (next) {
        event.preventDefault()
        void perform(async () => { await controller.flush(); focusGrid(next, nextRow) })
      }
      return
    }
    const next = event.key === 'ArrowDown' ? [ri + 1, ci] : event.key === 'ArrowUp' ? [ri - 1, ci]
      : event.key === 'ArrowLeft' ? [ri, ci - 1] : event.key === 'ArrowRight' ? [ri, ci + 1]
      : event.key === 'Home' ? [event.ctrlKey ? -1 : ri, -1]
      : event.key === 'End' ? [event.ctrlKey ? rows.length - 1 : ri, columns.length - 1] : undefined
    if (next) {
      event.preventDefault()
      const id = at(next[0]!, next[1]!)
      if (id) void perform(async () => { await controller.flush(); focusGrid(id, next[0]) })
      return
    }
    if (current && columns[ci] && !isStoryboardCompatibilityColumn(columns[ci]!) && !isStoryboardGeneratedColumn(columns[ci]!) && ['Delete', 'Backspace'].includes(event.key)) {
      event.preventDefault()
      void apply({ kind: 'batchSetValues', values: [{ cellId: current.cellId, value: { kind: 'empty' } }] })
      return
    }
    if (event.key === ' ' && targetElement === owner) event.preventDefault()
    if ((event.key === 'Enter' || event.key === 'F2' || event.key === ' ') && targetElement === owner) {
      if (current && !isStoryboardCompatibilityColumn(columns[ci]!)) {
        event.preventDefault()
        if (event.key === 'F2' && canEditText(columns[ci]!, current)) beginTextEditing(current.cellId)
        else if (columns[ci]?.binding.kind !== 'parameter' && columns[ci]?.kind !== 'select') void openCell(current.cellId, 'keyboard')
        else { setEditingGridId(address); const control = owner?.querySelector<HTMLElement>('button,input,select'); control?.focus(); if(control?.tagName === 'BUTTON') control.click() }
      } else { const control = owner?.querySelector<HTMLElement>('button,input'); if (control) { event.preventDefault();setEditingGridId(address);control.focus() } }
    } else if (current && event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const col = columns[ci]
      if (col && canEditText(col, current)) {
        event.preventDefault()
        controller.editValue(current.cellId, col.kind === 'motion'
          ? { kind: 'motion', text: event.key, slots: current.value.kind === 'motion' ? current.value.slots : [] }
          : { kind: 'text', text: event.key })
        beginTextEditing(address)
      }
    }
  }
  return (
    <section className={'storyboard-sheet storyboard-table-'+variant+' nodrag nowheel'} data-storyboard-host={hostId} onPointerDown={event=>event.stopPropagation()} onKeyDown={event=>{event.stopPropagation();if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s'){event.preventDefault();if(!controller.state.composing)void perform(save)}}}>
      {variant==='main'?<header className="storyboard-header">
        <button type="button" onClick={()=>{void onBack?.().catch(fail)}}><ArrowLeft size={18}/>{backToSource ? t('返回来源','Back to source') : t('返回分镜列表','Back to storyboards')}</button>
        <ToolAgentButton work={{kind:'storyboard',id:bookId}} revision={()=>controller.state.document?.book.revision}/>
        <div className="storyboard-heading">
        <input className="storyboard-title" value={controller.getBookTitle()??document.book.title} maxLength={256} aria-label={t('分镜本名称','Storyboard title')} onCompositionStart={()=>controller.setComposing('book:title',true)} onCompositionEnd={event=>{controller.editMetadata({kind:'renameBook',title:event.currentTarget.value});controller.setComposing('book:title',false)}} onChange={event=>controller.editMetadata({kind:'renameBook',title:event.target.value})}/>
        <output className="storyboard-save-state" aria-live="polite" aria-label={t('保存状态','Save status')} data-save-state={saveState}>{saveState==='saving'?t('保存中…','Saving…'):saveState==='unconfirmed'?t('待确认','Unconfirmed'):saveState==='error'?t('未保存','Not saved'):saveState==='editing'?t('编辑中','Editing'):t('已保存','Saved')}</output>
        <button type="button" onClick={()=>setShowDefaults(true)}>{t('全本说明','Book notes')}</button>
        </div>
        <div className="storyboard-actions">
          {selectedRows.length?<span className="storyboard-selection-count">{t('已选 ','Selected ')}{selectedRows.length}</span>:null}
          <button type="button" aria-label={t('撤销','Undo')} disabled={!state.canUndo||state.saving} onClick={()=>{void history('undo')}}><Undo2 size={16}/></button>
          <button type="button" aria-label={t('重做','Redo')} disabled={!state.canRedo||state.saving} onClick={()=>{void history('redo')}}><Redo2 size={16}/></button>
          <input className="storyboard-filter" aria-label={t('筛选镜头','Filter shots')} placeholder={t('搜索镜头','Search shots')} value={preferences.search} disabled={!preferencesReady||state.composing} onChange={event=>{setScrollTop(0);grid.current?.scrollTo({top:0});updatePreferences({...preferences,search:event.target.value})}}/>
          <button type="button" disabled={state.saving} onClick={()=>{void apply({kind:'insertRows',count:1})}}><Plus size={16}/>{t('镜头','Shot')}</button>
          <SelectMenu ariaLabel={t('视图预设','View preset')} disabled={!preferencesReady || state.composing} value={preferences.rowHeight}
            options={[{value:'compact',label:t('紧凑','Compact')},{value:'media',label:t('媒体','Media')}]}
            onChange={value=>updatePreferences({...preferences,rowHeight:value==='compact'?'compact':'media'})}/>
          <button type="button" disabled={!preferencesReady || state.composing} onClick={()=>setViewOptions(true)}><SlidersHorizontal size={16}/>{t('排列','Arrange')}</button>
          <button type="button" className="primary-button storyboard-export-button" disabled={exportBusy || state.composing} onClick={()=>{setExcelScope('all');setExcelOpen(true)}}><Download size={16}/>{t('导出 Excel','Export Excel')}</button>
          <button ref={moreAnchor} type="button" aria-label={t('更多','More')} aria-expanded={moreOpen} onClick={()=>setMoreOpen(!moreOpen)}><MoreHorizontal size={18}/></button>
        </div>
      </header>:null}
      {moreOpen?<PopoverSurface anchor={moreAnchor} label={t('分镜本操作','Storyboard actions')} className="storyboard-menu" onClose={()=>setMoreOpen(false)}>
<label className="storyboard-more-search">{t('筛选镜头','Filter shots')}<input aria-label={t('搜索镜头','Search shots')} value={preferences.search} onChange={event=>updatePreferences({...preferences,search:event.target.value})}/></label>
        {onOpenCanvas && <button type="button" onClick={()=>{setMoreOpen(false);setCanvasTarget(true)}}>{t('添加到画板','Add to Canvas')}</button>}
        {selectedRows.length?<><button type="button" onClick={()=>{void showShot(selectedRows[0]!);setMoreOpen(false)}}>{t('输入预览','Input preview')}</button><button type="button" onClick={()=>{void apply({kind:'copyRows',rowIds:selectedRows});setMoreOpen(false)}}>{t('复制镜头','Duplicate shots')}</button><button type="button" onClick={()=>{void moveRows('up');setMoreOpen(false)}}>{t('上移','Move up')}</button><button type="button" onClick={()=>{void moveRows('down');setMoreOpen(false)}}>{t('下移','Move down')}</button><button type="button" onClick={()=>{void apply({kind:'deleteRows',rowIds:selectedRows});setMoreOpen(false)}}>{t('移除镜头','Remove shots')}</button></>:null}
      </PopoverSurface>:null}
      {exportResult?<output className="storyboard-export-status" role="status">{exportResult}</output>:null}
      {excelOpen?<ModalSurface open portal labelledBy={previewTitleId+'-excel'} backdropClassName="modal-backdrop" surfaceClassName="storyboard-dialog" onClose={()=>{if(!exportGate.current)setExcelOpen(false)}}>
        <header><h2 id={previewTitleId+'-excel'}>{t('导出 Excel 表格','Export Excel spreadsheet')}</h2><button type="button" disabled={exportBusy} aria-label={t('关闭','Close')} onClick={()=>setExcelOpen(false)}><X size={18}/></button></header>
        <label>{t('导出范围','Export range')}<SelectMenu ariaLabel={t('导出范围','Export range')} value={excelScope} options={[{value:'all',label:t('整本','Entire book')},{value:'selected',label:t('已选镜头','Selected shots'),disabled:!selectedRows.length}]} onChange={setExcelScope}/></label>
        <p>{t('图片、音频和视频会保存到表格旁的素材文件夹，请一并交付。','Keep the adjacent image, audio and video folder with the spreadsheet.')}</p>
        <footer><button type="button" disabled={exportBusy} onClick={()=>setExcelOpen(false)}>{t('取消','Cancel')}</button><button type="button" className="primary-button" disabled={exportBusy} onClick={()=>{if(exportGate.current)return;exportGate.current=true;setExportBusy(true);void perform(async()=>{await flushStoryboardBookHosts(bookId);const result=await api.exportStoryboardExcel({bookId,...(excelScope==='selected'?{rowIds:selectedRows}:{}),columnOrder:orderedViewColumns.map(item=>item.columnId)});if(result.status==='exported'){setExportResult(t('已导出：','Exported: ')+result.filePath+(result.warnings.length?' · '+result.warnings.join('；'):''));setExcelOpen(false)}}).finally(()=>{exportGate.current=false;setExportBusy(false)})}}>{exportBusy?t('导出中…','Exporting…'):t('导出','Export')}</button></footer>
      </ModalSurface>:null}
      {document.migrationDiagnostic && <div role="alert" className="storyboard-error">{document.migrationDiagnostic.message}</div>}
      {error || state.error ? (
        <div role="alert" className="storyboard-error">
          {error ?? storyboardError({ code: state.error }, language)}
          {state.uncertainCommandId || state.dirty ? (
            <button
              type="button"
              disabled={state.saving || state.composing}
              onClick={() => { void perform(async () => { await save() }) }}
            >
              {t('重试保存', 'Retry save')}
            </button>
          ) : null}
          {state.dirty ? (
            <details>
              <summary>{t('查看保留的本地编辑', 'View retained local edits')}</summary>
              <textarea
                readOnly
                aria-label={t('保留编辑副本', 'Retained edit copy')}
                value={controller.exportUnsavedEdits()}
              />
              {['storyboard_revision_conflict', 'storyboard_input_changed'].includes(state.error ?? '') ? (
                <div className="storyboard-inline">
                  <button
                    type="button"
                    onClick={() => {
                      void perform(() => controller.resolveConflict(true))
                    }}
                  >
                    {t('核对后重新应用本地编辑', 'Reapply reviewed local edits')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void perform(() => controller.resolveConflict(false))
                    }}
                  >
                    {t('放弃保留编辑，读取当前版本', 'Discard retained edits and use current version')}
                  </button>
                </div>
              ) : null}
            </details>
          ) : null}
        </div>
      ) : null}
      {viewOptions ? <StoryboardArrangementPanel columns={orderedViewColumns.map(item=>document.columns.find(column=>column.columnId===item.columnId)!)} rowIds={document.rows.filter(row=>!row.deletedAt).map(row=>row.rowId)} selectedRows={selectedRows} preferences={preferences} language={language} onChange={updatePreferences} onFit={fitDimension} onClose={()=>setViewOptions(false)}/> : null}
      {showDefaults ? (
        <ModalSurface open portal labelledBy={previewTitleId+'-defaults'} backdropClassName="modal-backdrop" surfaceClassName="storyboard-dialog" onClose={()=>{if(!controller.state.composing)void perform(async()=>{await controller.flush();setShowDefaults(false)})}}><header><h2 id={previewTitleId+'-defaults'}>{t('全本说明','Book notes')}</h2><button type="button" aria-label={t('关闭','Close')} onClick={()=>{void perform(async()=>{await controller.flush();setShowDefaults(false)})}}><X size={18}/></button></header>
        <StoryboardDefaults
          document={document}
          controller={controller}
          language={language}
          onSave={() => perform(() => controller.flush())}
        /></ModalSurface>
      ) : null}
      <div className="storyboard-editor-layout" data-panel={Boolean(editingCell && column)}>
        <div
          className="storyboard-grid"
          data-density={preferences.rowHeight}
          ref={grid}
          role="grid"
          aria-label={t('分镜表格', 'Storyboard grid')}
          aria-rowcount={rows.length + 1}
          aria-colcount={columns.length + 1}
          tabIndex={selectedCell ? -1 : 0}
          onFocus={(event) => {
            if (event.target === event.currentTarget) {
              const first = visible[0] && columns[0] ? cellsByAddress.get(JSON.stringify([visible[0].rowId, columns[0].columnId])) : undefined
              if (first) focusGrid(first.cellId, start)
            }
          }}
          onKeyDown={key}
          onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
          onPaste={(event) => {
            if (!selectedCell) return
            const text = event.clipboardData.getData('text/plain')
            if (
              event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement
            )
              return
            event.preventDefault()
            try {
              const operation = storyboardPaste(
                document,
                rows.map((r) => r.rowId),
                columns.map((c) => c.columnId),
                selectedCell,
                text,
              )
              if (operation.kind === 'batchSetValues' && operation.values.some(({cellId}) => {
                const target = document.cells.find(item => item.cellId === cellId)
                const targetColumn = columns.find(item => item.columnId === target?.columnId)
                return targetColumn && isStoryboardCompatibilityColumn(targetColumn)
              })) throw new Error('storyboard_legacy_column_read_only')
              void apply(operation)
            } catch (failure) {
              fail(failure)
            }
          }}
          onCopy={(event) => {
            if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return
            const chosen = selectedRows.length
              ? rows.filter((row) => selectedRows.includes(row.rowId))
              : cell
                ? rows.filter((row) => row.rowId === cell.rowId)
                : []
            if (!chosen.length) return
            event.preventDefault()
            event.clipboardData.setData(
              'text/plain',
              serializeStoryboardTsv(
                chosen.map((row) =>
                  columns.map((col) => {
                    const c = cellsByAddress.get(JSON.stringify([row.rowId, col.columnId]))
                    return c ? storyboardValueText(controller.getCell(c.cellId)?.value ?? c.value) : ''
                  }),
                ),
              ),
            )
          }}
        >
          <div className="storyboard-grid-header" role="row" aria-rowindex={1} tabIndex={-1} style={{ gridTemplateColumns: template }}>
            <div tabIndex={selectedCell === 'corner' ? 0 : -1} role="columnheader" aria-sort={variant==='canvas'||preferences.sort==='manual'?'none':preferences.sort==='shot_ascending'?'ascending':'descending'} aria-colindex={1} data-grid-address="corner" className="storyboard-row-heading" onFocus={() => setSelectedCell('corner')}>
              <input type="checkbox" tabIndex={-1} aria-label={t('选择全部镜头','Select all shots')}
                ref={input => { if (input) input.indeterminate = rows.some(row => selectedRows.includes(row.rowId)) && !input.checked }}
                checked={rows.length>0&&rows.every(row=>selectedRows.includes(row.rowId))} onChange={event=>selectRows(event.target.checked?rows.map(row=>row.rowId):[])}/>{variant==='canvas'?<span>{t('镜头','Shot')}</span>:
                <button type="button" aria-label={t('镜号排序','Sort by shot number')} title={t('镜号排序','Sort by shot number')} disabled={!preferencesReady || state.composing}
                  onClick={()=>updatePreferences({...preferences,sort:preferences.sort==='manual'?'shot_ascending':preferences.sort==='shot_ascending'?'shot_descending':'manual'})}>
                  {t('镜号','Shot')}{preferences.sort==='manual'?<ArrowUpDown size={14}/>:preferences.sort==='shot_ascending'?<ArrowUp size={14}/>:<ArrowDown size={14}/>}
                </button>}
            </div>
            {columns.map((column,columnIndex)=>(
              <div role="columnheader" aria-colindex={columnIndex+2} data-grid-address={'column:'+column.columnId} tabIndex={selectedCell==='column:'+column.columnId?0:-1} onFocus={()=>setSelectedCell('column:'+column.columnId)} key={column.columnId} className="storyboard-column-header">
                <button type="button" tabIndex={-1} title={column.title} onClick={()=>setColumnEditor(column)}><strong>{column.title}</strong></button>
                {resize('column',column.columnId,widths[columnIndex]!,t('调整列宽：','Resize column: ')+column.title)}
              </div>
            ))}
          </div>
          <div
            style={{
              height: geometry.totalHeight+(variant==='main'&&openCellId?360:0),
              minWidth: widths.reduce((sum, width) => sum + width, shotWidth),
              position: 'relative',
            }}
          >
            {visible.map((row) => (
              <div
                role="row"
                tabIndex={-1}
                aria-rowindex={rows.indexOf(row) + 2}
                key={row.rowId}
                className="storyboard-grid-row"
                data-missing-row={missingRows.has(row.rowId)||undefined}
                style={{ gridTemplateColumns: template, height: geometry.rows[rows.indexOf(row)]!.height, top: geometry.rows[rows.indexOf(row)]!.top }}
              >
                <div tabIndex={selectedCell === 'row:' + row.rowId && editingGridId !== selectedCell ? 0 : -1} role="rowheader" aria-colindex={1} data-grid-address={'row:' + row.rowId} className="storyboard-row-heading" onFocus={(event) => {
                  setSelectedCell('row:' + row.rowId)
                  setEditingGridId(event.target === event.currentTarget ? undefined : 'row:' + row.rowId)
                }}>
                  <label>
                    <input
                      type="checkbox"
                      tabIndex={-1}
                      checked={selectedRows.includes(row.rowId)}
                      aria-label={t('选择镜头 ', 'Select shot ') + row.shotNumber}
                      onChange={(event) =>
                        selectRows(
                          event.target.checked
                            ? [...selectedRows, row.rowId]
                            : selectedRows.filter((id) => id !== row.rowId),
                        )
                      }
                    />
                    <input
                      tabIndex={-1}
                      value={row.shotNumber}
                      aria-label={t('镜号', 'Shot number')}
                      disabled={missingRows.has(row.rowId)}
                      maxLength={64}
                      onCompositionStart={() => controller.setComposing('row:' + row.rowId, true)}
                      onCompositionEnd={event=>{controller.editMetadata({kind:'renameRow',rowId:row.rowId,shotNumber:event.currentTarget.value,title:row.title});controller.setComposing('row:'+row.rowId,false)}}
                      onChange={(event) =>
                        controller.editMetadata({
                          kind: 'renameRow',
                          rowId: row.rowId,
                          shotNumber: event.target.value,
                          title: row.title,
                        })
                      }
                    />
                  </label>

                </div>
                {columns.map((col, columnIndex) => {
                  const saved = cellsByAddress.get(JSON.stringify([row.rowId, col.columnId]))
                  const current = saved && !missingRows.has(row.rowId) ? controller.getCell(saved.cellId) : undefined
                  return (
                    <div
                      role="gridcell"
                      tabIndex={current?.cellId === selectedCell && editingGridId !== selectedCell ? 0 : -1}
                      aria-colindex={columnIndex + 2}
                      aria-label={t('镜头 ', 'Shot ') + row.shotNumber + ' · ' + col.title}
                      data-grid-address={current?.cellId}
                      key={col.columnId}
                      aria-selected={current?.cellId === selectedCell}
                      className="storyboard-grid-cell"
                      onClick={(event) => {
                        if (!current || isStoryboardCompatibilityColumn(col) || col.binding.kind === 'parameter' || col.kind === 'select' || editingGridId === current.cellId || (event.target as HTMLElement).closest('button')) return
                        void openCell(current.cellId, 'pointer')
                      }}
                      onDoubleClick={(event) => {
                        if (!current || isStoryboardCompatibilityColumn(col)) return
                        const target = event.target as HTMLElement
                        if (target.closest('button')) return
                        if (['image','audio','video'].includes(col.kind)) {
                          event.preventDefault()
                          openCellUpload(current.cellId)
                        } else if (canEditText(col, current)) {
                          event.preventDefault()
                          beginTextEditing(current.cellId)
                        }
                      }}
                      onFocus={(event) => {
                        if (current) {
                          setSelectedCell(current.cellId)
                          if (event.target === event.currentTarget) setEditingGridId(undefined)
                        }
                      }}
                    >
                      {current && ['text','motion','image','audio','video'].includes(col.kind) && activeStoryboardGeneration(generations,current.cellId) ? <span className="storyboard-cell-generation" role="status" aria-label={t('正在生成','Generating')}><LoaderCircle size={14} className="spin"/></span> : null}
                      {current ? (
                        <SheetCell
                          api={api}
                          cell={current}
                          column={col}
                          controller={controller}
                          language={language}
                          catalog={catalog}
                          onOpen={openCell}
                          editing={editingGridId === current.cellId}
                          onPreview={() => { if (!controller.state.composing) { hideCell(); setEditingGridId(undefined); setTextPreviewId(current.cellId) } }}
                          onRemoveSlot={async slotId => { await controller.flush(); const latest = controller.getCell(current.cellId);if (!latest || (latest.value.kind !== 'media' && latest.value.kind !== 'motion')) return; await controller.apply({kind: 'setCellValue', cellId: latest.cellId, value: {...latest.value, slots: latest.value.slots.filter(slot => slot.slotId !== slotId)}}) }}
                        />
                      ) : missingRows.has(row.rowId)&&columnIndex===0?<span className="storyboard-missing-row">{t('来源镜头缺失','Missing source shot')}</span>:null}
                      {resize('column',col.columnId,widths[columnIndex]!,t('调整列宽：','Resize column: ')+col.title)}
                    </div>
                  )
                })}
                {resize('row',row.rowId,geometry.rows[rows.indexOf(row)]!.height,t('调整行高：镜头 ','Resize row: shot ')+row.shotNumber)}
              </div>
            ))}
          </div>
        </div>
        {editingCell && column ? (
          <CanvasComposerModalScope enabled={variant === 'canvas'}><PopoverSurface id={cellPanelId} anchor={cellAnchor} panelRef={cellPanel} returnFocusOnEscape={false} canDismiss={()=>!controller.state.composing} placement="bottom" maxHeight={520} className={'storyboard-cell-popover'+(cellHistoryView?' storyboard-cell-popover-history':'')} label={t('单元格生成','Cell generation')} onClose={reason=>{if(controller.state.composing)return;if(reason==='escape'&&cellPanel.current?.contains(window.document.activeElement))void perform(()=>closeCellToBody(editingCell.cellId));else hideCell()}}>
          <StoryboardCellComposer
            key={editingCell.cellId}
            api={api} controller={controller} hostId={hostId} cell={editingCell} column={column} document={document} catalog={catalog} language={language}
            onClose={()=>closeCellToBody(editingCell.cellId)}
            onSave={save}
            onHistoryViewChange={setCellHistoryView}
            getBodyEditor={()=>grid.current?.querySelector<HTMLTextAreaElement>('[data-grid-address="'+editingCell.cellId+'"] textarea')??null}
            onReturnToCell={()=>{if(!controller.state.composing)beginTextEditing(editingCell.cellId)}}
            onNextCell={()=>{const ri=rows.findIndex(row=>row.rowId===editingCell.rowId),ci=columns.findIndex(col=>col.columnId===editingCell.columnId);const next=ci+1<columns.length?cellsByAddress.get(JSON.stringify([editingCell.rowId,columns[ci+1]!.columnId])):rows[ri+1]&&columns[0]?cellsByAddress.get(JSON.stringify([rows[ri+1]!.rowId,columns[0].columnId])):undefined;hideCell();if(next)focusGrid(next.cellId,ri+(ci+1<columns.length?0:1))}}
          />
          </PopoverSurface>
          {['image','audio','video','motion'].includes(column.kind) ? <PopoverSurface anchor={cellAnchor} panelRef={cellUploadPanel} getAnchorRect={uploadAnchorRect} placement="top" maxHeight={160} className="storyboard-cell-upload" label={t('单元格上传','Cell upload')} dataAttributes={{'data-parameter-panel-owner':cellPanelId}} returnFocusOnEscape={false} canDismiss={()=>!controller.state.composing} onClose={reason=>{if(reason==='escape')void perform(()=>closeCellToBody(editingCell.cellId))}}>
            <StoryboardCellUploadToolbar key={editingCell.cellId} api={api} cell={editingCell} column={column} controller={controller} hostId={hostId} language={language} openRequest={bodyUploadRequest?.cellId === editingCell.cellId ? bodyUploadRequest.sequence : undefined}/>
          </PopoverSurface> : null}</CanvasComposerModalScope>
        ) : null}
      </div>
      {variant==='canvas'&&rowScope?.kind!=='selected'?<button className="storyboard-add-row" type="button" onClick={()=>{void apply({kind:'insertRows',count:1})}}><Plus size={16}/>{t('镜头','Shot')}</button>:null}
      <TableGeometryReporter geometry={geometry} grid={grid.current} layoutKey={template} preserveScroll={variant==='main'} onChange={onRowGeometryChange}/>
      {textPreviewId ? <StoryboardTextCellPreview key={textPreviewId} cell={controller.getCell(textPreviewId)!} column={document.columns.find(item=>item.columnId===controller.getCell(textPreviewId)?.columnId)!} controller={controller} language={language} onClose={()=>{if(controller.state.composing)return;void perform(async()=>{await controller.flush();setTextPreviewId(undefined)})}}/> : null}
      {preview ? (
        <ModalSurface
          open
          portal
          labelledBy={previewTitleId}
          backdropClassName="modal-backdrop"
          surfaceClassName="storyboard-dialog storyboard-shot-preview"
          onClose={() => setPreview(undefined)}
          dismissOnBackdrop
        >
          <header>
            <h2 id={previewTitleId}>
              {t('有效镜头输入', 'Effective shot input')} · {storyboardStateLabel(preview.state, language)}
            </h2>
            <button type="button" onClick={() => setPreview(undefined)}>
              {t('关闭', 'Close')}
            </button>
          </header>
          <section><h3>{t('分镜视频提示词', 'Video prompt')}</h3>
            <p>{preview.prompt || t('尚未生成', 'Not generated yet')}</p>
          </section>
          {preview.segments.length > 0 && <section><h3>{t('编排来源', 'Prompt sources')}</h3>
            <dl>{preview.segments.map((segment, index) => <div key={segment.columnId + ':' + index}>
              <dt>{columnMap.get(segment.columnId)?.title ?? storyboardColumnLabel(segment.role, language)}</dt>
              <dd>{segment.text}</dd>
            </div>)}</dl>
          </section>}
          <dl>
            {Object.entries(preview.configuration).map(([key, value]) => (
              <div key={key}>
                <dt>{storyboardColumnLabel(key,language)}</dt>
                <dd>{String(value)}</dd>
              </div>
            ))}
          </dl>
          {preview.references.length > 0 && <h3>{t('已采用参考', 'Adopted references')}</h3>}
          {preview.references.map((ref) => (
            <p key={ref.slotId}>
              {storyboardReferenceLabel(ref.role,language)} · {ref.source.name} · {storyboardStateLabel(ref.source.availability,language)}
            </p>
          ))}
          {preview.diagnostics.map((d) => (
            <p
              key={[d.code, d.rowId, d.columnId, d.cellId, d.message].join(':')}
              role={d.severity === 'error' ? 'alert' : undefined}
            >
              {d.message}
            </p>
          ))}
        </ModalSurface>
      ) : null}
      {canvasTarget && onOpenCanvas ? (
        <StoryboardCanvasTargetDialog
          api={api}
          bookId={bookId}
          rowIds={selectedRows}
          targets={targets}
          language={language}
          flush={() => flushStoryboardBookHosts(bookId)}
          onClose={() => setCanvasTarget(false)}
          onOpenCanvas={onOpenCanvas}
        />
      ) : null}
      {columnEditor ? (
        <StoryboardColumnEditor
          hostId={hostId}
          controller={controller}
          key={columnEditor.columnId}
          column={columnEditor}
          language={language}
          onClose={() => setColumnEditor(undefined)}
          onSave={async (definition) => {
            await controller.apply({ kind: 'updateColumn', columnId: columnEditor.columnId, column: definition, preserveIncompatible: true })
            setColumnEditor(undefined)
          }}
        />
      ) : null}
    </section>
  )
}
function canEditText(column: StoryboardColumn, cell: StoryboardCell): boolean {
  return !isStoryboardCompatibilityColumn(column) && (column.kind === 'text' || column.kind === 'motion') &&
    (!isStoryboardGeneratedColumn(column) || cell.value.kind === 'text')
}

const SheetCell = memo(function SheetCell({ api, cell, column, controller, language, catalog, onOpen, editing, onPreview, onRemoveSlot }: Readonly<{
  api: StoryboardApi; cell: StoryboardCell; column: StoryboardColumn; controller: StoryboardEditorController; language: StoryboardLanguage; catalog: ProviderRuntimeCatalogPublicDto
  onOpen(cellId: string, reason?: 'pointer' | 'focus'): Promise<void>; editing: boolean; onPreview(): void; onRemoveSlot(slotId: string): Promise<void>
}>) {
  const t = storyboardText(language)
  if (isStoryboardCompatibilityColumn(column)) return <div className="storyboard-compatibility-cell"><small>{t('兼容只读','Legacy · read only')}</small>{['image','audio','video'].includes(column.kind)?<StoryboardMediaCell api={api} cell={cell} language={language} readOnly onOpen={async()=>{}}/>:<p>{storyboardValueText(cell.value)}</p>}</div>
  if (isStoryboardGeneratedColumn(column) && !canEditText(column, cell)) {
    return <button type="button" tabIndex={-1} className="storyboard-prompt-generate"
      aria-label={t('生成', 'Generate ') + column.title}
      onClick={() => { void onOpen(cell.cellId, 'pointer') }}>{t('生成', 'Generate')}</button>
  }
  if (column.kind === 'text' || column.kind === 'motion') return <>
    <button className="storyboard-text-preview" type="button" tabIndex={-1} aria-label={column.title + t(' · 预览与编辑',' · Preview and edit')} onClick={onPreview}><Expand size={14}/></button>
    <textarea tabIndex={editing ? 0 : -1} aria-label={column.title} readOnly={!editing} value={storyboardValueText(cell.value)}
      onCompositionStart={()=>controller.setComposing(cell.cellId,true)}
      onCompositionEnd={event=>{controller.editValue(cell.cellId,column.kind==='motion'?{kind:'motion',text:event.currentTarget.value,slots:cell.value.kind==='motion'?cell.value.slots:[]}:{kind:'text',text:event.currentTarget.value});controller.setComposing(cell.cellId,false)}}
      onChange={event=>{if(editing)controller.editValue(cell.cellId,column.kind==='motion'?{kind:'motion',text:event.target.value,slots:cell.value.kind==='motion'?cell.value.slots:[]}:{kind:'text',text:event.target.value})}}
    />
    {cell.value.kind === 'motion' && cell.value.slots.length ? <div className="storyboard-motion-media"><StoryboardMediaCell api={api} cell={cell} language={language} onOpen={()=>onOpen(cell.cellId)} onRemoveSlot={onRemoveSlot}/></div> : null}
  </>
  if (['image','audio','video'].includes(column.kind)) return <StoryboardMediaCell api={api} cell={cell} language={language} onOpen={()=>onOpen(cell.cellId)} onRemoveSlot={onRemoveSlot}/>
  if (column.kind === 'linked_outputs') return <button tabIndex={-1} type="button" onClick={()=>{void onOpen(cell.cellId)}}>{t('查看关联结果','View linked outputs')}</button>
  return <StoryboardParameterCell cell={cell} column={column} controller={controller} catalog={catalog} language={language}/>
})

function StoryboardTextCellPreview({cell,column,controller,language,onClose}:Readonly<{cell:StoryboardCell;column:StoryboardColumn;controller:StoryboardEditorController;language:StoryboardLanguage;onClose():void}>){
  const titleId=useId(),t=storyboardText(language)
  const [copyStatus,setCopyStatus]=useState(''), [copying,setCopying]=useState(false)
  const textArea=useRef<HTMLTextAreaElement>(null)
  const copy=async()=>{
    const value=textArea.current?.value ?? storyboardValueText(controller.getCell(cell.cellId)?.value ?? cell.value)
    if(!value.trim()){setCopyStatus(t('暂无内容','No content'));return}
    setCopying(true)
    try { await navigator.clipboard.writeText(storyboardPlainText(value));setCopyStatus(t('已复制','Copied')) }
    catch { setCopyStatus(t('复制失败，请重试','Copy failed. Try again')) }
    finally {setCopying(false)}
  }
  if(!cell||!column)return null
  const edit=(text:string)=>{const current=controller.getCell(cell.cellId)??cell;controller.editValue(cell.cellId,current.value.kind==='motion'?{...current.value,text}:{kind:'text',text})}
  return <ModalSurface open portal labelledBy={titleId} backdropClassName="modal-backdrop" surfaceClassName="storyboard-dialog storyboard-text-dialog" onClose={onClose}>
    <header><h2 id={titleId}>{column.title}</h2><button type="button" aria-label={t('关闭预览','Close preview')} onClick={onClose}><X size={18}/></button></header>
    <textarea ref={textArea} aria-label={column.title+t('完整正文',' full text')} value={storyboardValueText(cell.value)} onCompositionStart={()=>controller.setComposing(cell.cellId,true)} onCompositionEnd={event=>{edit(event.currentTarget.value);controller.setComposing(cell.cellId,false)}} onChange={event=>edit(event.target.value)}/>
    <footer><span role="status" aria-live="polite">{copyStatus}</span><button type="button" disabled={copying} onClick={()=>void copy()}>{t('复制','Copy')}</button></footer>
  </ModalSurface>
}

function StoryboardDefaults({document,controller,language,onSave}:Readonly<{document:StoryboardDocument;controller:StoryboardEditorController;language:StoryboardLanguage;onSave():Promise<void>}>) {
  const t=storyboardText(language), state=controller.getDefaults()??{defaults:document.book.defaults,globalContext:document.book.globalContext}
  const update=(globalContext:string)=>controller.editMetadata({kind:'setDefaults',defaults:state.defaults,globalContext})
  return <section className="storyboard-defaults"><label>{t('全本说明','Book notes')}<textarea value={state.globalContext} onCompositionStart={()=>controller.setComposing('book:defaults',true)} onCompositionEnd={event=>{update(event.currentTarget.value);controller.setComposing('book:defaults',false)}} onChange={event=>update(event.target.value)}/></label><button type="button" onClick={()=>{void onSave()}}>{t('保存说明','Save notes')}</button></section>
}

function TableGeometryReporter({geometry,onChange,grid,layoutKey,preserveScroll}:Readonly<{geometry:StoryboardTableGeometry;onChange?:((geometry:StoryboardTableGeometry)=>void)|undefined;grid:HTMLDivElement|null;layoutKey:string;preserveScroll:boolean}>){
  const callback=useRef(onChange);callback.current=onChange
  const previous=useRef<StoryboardTableGeometry|undefined>(undefined)
  const signature=JSON.stringify([geometry,layoutKey])
  useLayoutEffect(()=>{
    if(preserveScroll&&grid&&previous.current){const old=previous.current.rows[storyboardRowAtOffset(previous.current.rows,grid.scrollTop)];const next=old&&geometry.rows.find(row=>row.rowId===old.rowId);if(old&&next){const offset=grid.scrollTop-old.top;const scroll=next.top+Math.min(offset,next.height-1);if(Math.abs(grid.scrollTop-scroll)>.5)grid.scrollTop=scroll}}
    previous.current=geometry;callback.current?.(geometry)
  },[signature,grid,preserveScroll])
  return null
}
