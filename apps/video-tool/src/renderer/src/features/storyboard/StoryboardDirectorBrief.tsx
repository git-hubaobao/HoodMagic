import { createContext, useContext, useRef, useState } from 'react'
import { Clapperboard } from 'lucide-react'
import type { VideoToolApi } from '../../../../shared/video'
import type { StoryboardCell } from '../../../../shared/workbench/storyboardContracts'
import { storyboardColumnCategory } from '../../../../shared/workbench/storyboardColumnCategories'
import type { StoryboardEditorController } from './StoryboardEditorController'

export type ShotBrief = {bookId:string; rowId:string; title:string; notes:string[]; images:string[]}
export const OpenShotDirector = createContext<((brief:ShotBrief)=>Promise<void>)|null>(null)
export async function readShotBrief(api:Pick<VideoToolApi,'getStoryboardCellPreviews'>, controller:StoryboardEditorController, target:StoryboardCell) {
  await controller.flush()
  const {bookId,rowId}=target
  const doc=controller.state.document
  const row=doc?.rows.find(r=>r.rowId===rowId && !r.deletedAt)
  if(!doc || doc.book.bookId!==bookId || !row) throw new Error('storyboard_target_changed')
  const brief:ShotBrief={bookId,rowId,title:[row.shotNumber,row.title].filter(Boolean).join(' · '),notes:[],images:[]}
  for(const cell of doc.cells.filter(c=>c.rowId===rowId && c.bookId===bookId)) {
    const column=doc.columns.find(c=>c.columnId===cell.columnId && !c.deletedAt)
    if(!column) continue
    const category=storyboardColumnCategory(column)
    if((category==='storyboard_visual_prompt'||category==='camera_motion'||category==='scene_prompt') && (cell.value.kind==='text'||cell.value.kind==='motion') && cell.value.text.trim())
      brief.notes.push(column.title+' · '+cell.value.text)
    if((category==='subject_reference'||category==='storyboard_visual_reference'||category==='scene_reference') && cell.value.kind==='media') {
      const slots=cell.value.slots
      const previews=await api.getStoryboardCellPreviews({bookId,rowId,columnId:cell.columnId,cellId:cell.cellId})
      for(const {slotId,versionId,source} of previews) {
        if(source.mediaKind==='image' && source.previewUrl && slots.some(s=>s.slotId===slotId && s.selectedVersionId===versionId))
          brief.images.push(source.previewUrl)
      }
    }
  }
  if(controller.state.document!==doc) throw new Error('storyboard_target_changed')
  return brief
}
export function OpenDirectorForShot({api,controller,cell,zh}:{api:VideoToolApi;controller:StoryboardEditorController;cell:StoryboardCell;zh:boolean}) {
  const open=useContext(OpenShotDirector)
  const [busy,setBusy]=useState(false)
  const [failed,setFailed]=useState(false)
  const current=useRef(cell.cellId)
  current.current=cell.cellId
  if(!open) return null
  return <>
    <button type="button" disabled={busy} onClick={async event=>{
      const button=event.currentTarget
      setBusy(true);setFailed(false)
      try {
        const brief=await readShotBrief(api,controller,cell)
        if(button.isConnected && current.current===cell.cellId) await open(brief)
      } catch {setFailed(true)} finally {setBusy(false)}
    }}><Clapperboard size={15}/>{zh?'带此镜头打开导演台':'Open Director with this shot'}</button>
    {failed && <small role="alert">{zh?'镜头参考读取失败，请检查原件并重试':'Check the shot references and retry'}</small>}
  </>
}
export function ShotBriefView({brief}:{brief:ShotBrief}) {
  return <details className="director-shot-brief" open>
    <summary>{brief.title}</summary>
    {brief.notes.map((text,i)=><p key={i}>{text}</p>)}
    {brief.images.map((src,i)=><img key={i} alt={brief.title} src={src}/>)}
  </details>
}
