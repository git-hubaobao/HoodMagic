import { ToolAgentButton } from '../creative/ToolAgent'
import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Brush, Check, Crop, Download, Eraser, Hand, ImagePlus, Library, Maximize2, Move, Pencil, Redo2, RefreshCw, Shapes, SlidersHorizontal, Sparkles, Type, Undo2, X, ZoomIn, ZoomOut } from 'lucide-react'
import type { PhotoEdit, PhotoFormat } from '../../../../shared/photo-editor'
import type { VideoToolApi } from '../../../../shared/video'
import { FormSelect } from '../../components/FormSelect'
import { AnimationLibraryPicker } from '../animation/AnimationLibraryPicker'
import { PhotoInspector } from './PhotoInspector'
import { PhotoCanvas, type PhotoBrush, type PhotoTool } from './PhotoCanvas'
import type { Frame, Point } from './photoCanvasGeometry'
import { usePhotoDocument } from './usePhotoDocument'
import './photo-editor.css'

type Props = {
  api:Pick<VideoToolApi,'photoEditor'|'listWorkbenchLibrary'>
  language:'zh'|'en'
  photoId:string
  onBack:()=>void
  onAssistant?:()=>void
}
const tools = [
  ['hand', Hand, '平移', 'Pan', 'H'], ['move', Move, '移动图层', 'Move layer', 'V'],
  ['brush', Brush, '画笔', 'Brush', 'B'], ['eraser', Eraser, '橡皮', 'Eraser', 'E'],
  ['text', Type, '添加文字', 'Add text', 'T'], ['shape', Shapes, '形状', 'Shape', 'U'],
  ['crop', Crop, '裁切', 'Crop', 'C'], ['adjust', SlidersHorizontal, '调整', 'Adjust', 'A'],
] as const

export function PhotoEditorWorkspace({api,language,photoId:id,onBack,onAssistant}:Props) {
  const photo=api.photoEditor, zh=language==='zh', t=(a:string,b:string)=>zh?a:b
  const model=usePhotoDocument(photo,id)
  const {view,doc,layer,run,write,target,busy,notice,error,refresh,history,traverse}=model
  const [tool,setTool] = useState<PhotoTool|'shape'|'adjust'>('hand')
  const [brush,setBrush] = useState<PhotoBrush>({size:26,color:'#252525',opacity:1,hardness:0.9})
  const [crop,setCrop] = useState<Frame>(), [textPosition,setTextPosition]=useState<Point>()
  const [naming,setNaming] = useState(false), [release,setRelease] = useState(false)
  const [picker,setPicker] = useState(false), [mode,setMode] = useState<'place'|'replace'>('replace')
  const [format,setFormat] = useState<PhotoFormat>('png'), [zoom,setZoom] = useState(0)
  const main = useRef<HTMLElement>(null)
  const locked=Boolean(view?.checkout), disabled = busy || !doc || locked
  const activate=(next:typeof tool)=>{
    setTool(next);model.setError('')
    if(next!=='crop') setCrop(undefined)
    if(next!=='text') setTextPosition(undefined)
  }
  useEffect(()=>{
    setCrop(undefined); setTextPosition(undefined)
  },[doc?.width,doc?.height])
  useEffect(()=>{
    const handle=(event:KeyboardEvent)=>{
      if(disabled || picker || naming || event.defaultPrevented || event.altKey || event.isComposing || event.repeat ||
        (event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable=true],[role=dialog],[role=listbox]'))) return
      const key=event.key.toUpperCase()
      if(event.ctrlKey || event.metaKey) {
        if(key==='Z'||key==='Y'){ event.preventDefault();traverse(key==='Y'||event.shiftKey?'redo':'undo') }
        return
      }
      const next=tools.find(item=>item[4]===key)
      if(next){event.preventDefault();activate(next[0])}
    }
    window.addEventListener('keydown',handle)
    return ()=>window.removeEventListener('keydown',handle)
  })
  const apply=(edit:PhotoEdit)=>{
    void model.edit(edit).then(saved=>{
      if(!saved) return
      if(edit.type==='crop') {setZoom(0);activate('hand')}
      if(edit.type==='text'||edit.type==='shape') activate('move')
    })
  }
  const zoomBy=(factor:number)=>{
    const scale=zoom || (main.current?.querySelector('img')?.getBoundingClientRect().width ?? 1)/(doc?.width ?? 1)
    setZoom(Math.max(0.02, Math.min(16,scale*factor)))
  }
  const undo=t('撤销','Undo'), redo=t('重做','Redo')
  return <section className="photo-workspace" aria-label={t('图片编辑','Image editor')} aria-busy={busy}>
    <header>
      <button onClick={onBack} aria-label={t('返回','Back')}><ArrowLeft size={18}/></button>
      {naming && doc ? <form className="photo-rename" onSubmit={e=>{
        e.preventDefault(); const title=String(new FormData(e.currentTarget).get('title')).trim()
        if(title===doc.title) setNaming(false)
        else void run(()=>photo.rename({...write(),title}),'rename').then(ok=>{if(ok)setNaming(false)})
      }}>
        <input aria-label={t('作品名称','Document title')} name="title" required maxLength={120} defaultValue={doc.title} autoFocus
          onKeyDown={e=>{if(!e.nativeEvent.isComposing && e.key==='Escape')setNaming(false)}}/>
        <button disabled={busy} aria-label={t('保存名称','Save title')}><Check size={16}/></button>
        <button type="button" onClick={()=>setNaming(false)} aria-label={t('取消','Cancel')}><X size={16}/></button>
      </form> : <><strong title={doc?.title}>{doc?.title ?? t('图片编辑','Image editor')}</strong>
        <button aria-label={t('重命名','Rename')} disabled={disabled} onClick={()=>setNaming(true)}><Pencil size={14}/></button></>}
      {doc && <small>r{doc.revision}</small>}
      <button onClick={refresh} disabled={busy} title={t('刷新版本','Refresh')} aria-label={t('刷新版本','Refresh')}><RefreshCw size={15}/></button>
      <button aria-label={undo} title={undo+' · Ctrl+Z'} disabled={disabled||!history.undo.length} onClick={()=>traverse('undo')}><Undo2 size={17}/></button>
      <button aria-label={redo} title={redo+' · Ctrl+Y'} disabled={disabled||!history.redo.length} onClick={()=>traverse('redo')}><Redo2 size={17}/></button>
      <div className="photo-delivery">
        <ToolAgentButton work={{kind:'photocraft',id}} revision={()=>doc?.revision} disabled={disabled||naming||Boolean(crop)||Boolean(textPosition)||Boolean(model.strokes.length)}/>
        {onAssistant && <button disabled={disabled} onClick={onAssistant}><Sparkles size={16}/>{t('交给助手','Ask assistant')}</button>}
        <button disabled={busy||!doc} onClick={()=>run(()=>photo.library(write()),'deliver',t('已将当前 PNG 添加到素材库','Added PNG to library'))}><Library size={16}/>{t('加入素材库','Add to library')}</button>
        <div className="photo-export"><FormSelect value={format} aria-label={t('导出格式','Export format')} onChange={e=>setFormat(e.target.value as PhotoFormat)}>
          <option value="png">PNG</option><option value="jpg">JPEG</option><option value="psd">PSD</option><option value="pcraft">.pcraft</option>
        </FormSelect>
        <button className="primary-button" disabled={busy||!doc} onClick={()=>run(()=>photo.exportFile({...target,format}),'deliver',t('已导出当前版本','Revision exported'))}><Download size={16}/>{t('导出','Export')}</button></div>
      </div>
    </header>
    <div className="photo-sources">
      <div className="photo-import-mode" role="group" aria-label={t('导入方式','Import mode')}>
        <button disabled={disabled} aria-pressed={mode==='replace'} onClick={()=>setMode('replace')}>{t('替换','Replace')}</button>
        <button disabled={disabled} aria-pressed={mode==='place'} onClick={()=>setMode('place')}>{t('置入','Place')}</button>
      </div>
      <button disabled={disabled} onClick={()=>run(()=>photo.importFile({...write(),mode}))}><ImagePlus size={16}/>{t('导入图像','Import image')}</button>
      <button disabled={disabled} onClick={()=>setPicker(true)}><Library size={16}/>{t('素材库选图','From library')}</button>
      <small>{mode==='place'?t('添加为新图层','Add as a layer'):t('替换全部图层，旧版可恢复','Replace all layers and keep the previous revision')}</small>
    </div>
    {picker && <AnimationLibraryPicker library={api} language={language} audioOnly={false} imageOnly onClose={()=>setPicker(false)}
      onChoose={async selection=>{setPicker(false);await run(()=>photo.importLibrary({...write(),mode,...selection}))}}/>}
    {locked && <div className="photo-lease">
      <span>{release?t('解除后，旧副本的改动不会进入作品。','Releasing skips changes in the previous copy.'):t('检测到旧版编辑副本。收回修改或解除占用后即可在此继续编辑。','A copy from an earlier version is still open. Collect or release it to continue editing here.')}</span>
      <button disabled={busy} onClick={()=>release?run(()=>photo.release(target)):setRelease(true)}>{release?t('确认解除','Release now'):t('解除占用','Release')}</button>
      {release?<button onClick={()=>setRelease(false)}>{t('取消','Cancel')}</button>:<button className="primary-button" disabled={busy} onClick={()=>run(()=>photo.collect(write()))}>{t('收回修改','Collect changes')}</button>}
    </div>}
    {error && <div className="photo-error" role="alert">{error} <button disabled={busy} onClick={refresh}>{t('重新读取','Reload')}</button></div>}
    {view && doc && <div className="photo-body">
      <nav className="photo-tools" aria-label={t('编辑工具','Image tools')}>
        {tools.map(([key,Icon,cn,en,shortcut])=><button key={key} aria-label={t(cn,en)} title={t(cn,en)+' · '+shortcut}
          disabled={disabled} aria-pressed={tool===key} onClick={()=>activate(key)}><Icon size={19}/></button>)}
      </nav>
      <main ref={main}>
        <PhotoCanvas doc={doc} preview={view.preview} layer={layer} brush={brush} zoom={zoom} onZoom={setZoom} zh={zh}
          tool={tool==='shape'||tool==='adjust'?'hand':tool} disabled={disabled && !model.strokes.length} strokes={model.strokes} apply={apply} onError={model.setError}
          textPosition={textPosition} onText={(x,y)=>setTextPosition({x,y})} crop={crop} onCrop={setCrop}/>
        <footer>
          <small>{doc.width} × {doc.height} px</small>
          <span role="status">{model.strokes.length?t('保存笔划中 · ','Saving strokes · ')+model.strokes.length:busy?t('处理中…','Working…'):notice || (error?'':t('已保存','Saved'))}</span>
          <button aria-label={t('缩小','Zoom out')} onClick={()=>zoomBy(0.8)}><ZoomOut size={16}/></button>
          <button onClick={()=>setZoom(zoom?0:1)} title={zoom?t('适应画布','Fit'):t('实际大小','Actual size')}><Maximize2 size={14}/>{zoom?Math.round(zoom*100)+'%':t('适应','Fit')}</button>
          <button aria-label={t('放大','Zoom in')} onClick={()=>zoomBy(1.25)}><ZoomIn size={16}/></button>
        </footer>
      </main>
      <PhotoInspector fonts={photo.fonts} doc={doc} versions={view.versions} zh={zh} disabled={disabled} apply={apply} restore={model.restore}
        layer={layer} select={model.select} tool={tool} brush={brush} setBrush={setBrush} crop={crop} setCrop={setCrop}
        textPosition={textPosition} setTextPosition={setTextPosition}/>
    </div>}
  </section>
}
