import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css'
import '/src/renderer/src/features/library/library.css'
import {createElement as h,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {RefreshCw} from 'lucide-react'
import {SelectMenu} from '/src/renderer/src/components/SelectMenu.tsx'
import {ModalSurface} from '/src/renderer/src/components/ModalSurface.tsx'
import {LibraryFolderTree} from '/src/renderer/src/features/library/LibraryFolderTree.tsx'
import {libraryCopy} from '/src/renderer/src/features/library/libraryCopy.ts'
import {AssetLibraryPaging} from '/src/renderer/src/components/assets/AssetLibraryPaging.tsx'
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts'
const noop=()=>{}
const host=document.createElement('main')
document.body.append(host)
const root=createRoot(host)
function Gallery({language}){
 const [open,setOpen]=useState(false),[model,choose]=useState('0'),[page,setPage]=useState(1)
 const [tab,setTab]=useState(0),[visible,setVisible]=useState(false),[progress,change]=useState(42)
 const zh=language==='zh',t=libraryCopy[language]
 const long=zh?'镜头参考 · 雨夜天桥上的灯光与车流':'Reference frames for a long tracking shot at dusk'
 return h('div',{className:'workbench-library',style:{padding:20,gap:16,height:'100dvh',overflow:'auto'}},
  h('div',{style:{display:'flex',alignItems:'center',gap:12}},
    h('div',{className:'brand-mark'}),h('h1',{style:{fontSize:24,margin:0}},t.title),
    h('button',{id:'help',className:'icon-button','aria-label':t.refresh,'aria-describedby':'tip',onFocus:()=>setVisible(true),onBlur:()=>setVisible(false),onMouseEnter:()=>setVisible(true),onMouseLeave:()=>setVisible(false)},h(RefreshCw,{size:16})),
    visible?h('span',{id:'tip',role:'tooltip'},t.refresh):null),
  h('div',{style:{display:'grid',gridTemplateColumns:'minmax(148px,28%) minmax(0,1fr)',gap:24}},
    h(LibraryFolderTree,{t,folders:[{id:'rain',scope:{kind:'local'},name:long,parentId:null,position:0,revision:1}],selected:'rain',disabled:false,trash:false,onSelect:noop,onNew:noop,onRename:noop,onMove:noop,onDelete:noop,onReorder:noop,onDrop:noop}),
    h('section',{style:{display:'grid',gap:12,minWidth:0}},
      h('nav',{className:'library-category-tabs'},[t.image,t.video,t.audio].map((name,i)=>h('button',{key:i,'aria-pressed':i===tab,onClick:()=>setTab(i)},name))),
      h(SelectMenu,{ariaLabel:t.content,value:model,options:Array.from({length:12},(_,i)=>({value:String(i),label:long+' '+i})),onChange:choose}),
      h('div',{style:{display:'flex',alignItems:'center',gap:12}},h('input',{type:'color','aria-label':zh?'颜色':'Color',defaultValue:'#FF78AF'}),h('input',{type:'time',step:1,defaultValue:'00:02:17','aria-label':zh?'时间码':'Timecode'})),
      h('input',{type:'range','aria-label':t.preview,value:progress,onChange:e=>change(e.target.value)}),
      h('label',null,t.import,' ',h('progress',{max:100,value:progress})),
      h('button',{className:'primary-button',id:'open',onClick:()=>setOpen(true)},t.preview))),
  h(AssetLibraryPaging,{language,libraryKind:'virtual_human',loading:false,pageNumber:page,pageSize:20,totalCount:42,onNext:()=>setPage(page+1),onPrevious:()=>setPage(page-1)}),
  h(ModalSurface,{open,labelledBy:'heading',onClose:()=>setOpen(false),surfaceClassName:'text-input-dialog',backdropClassName:'audit-backdrop'},
    h('h2',{id:'heading'},long),h('button',{className:'secondary-button',onClick:()=>setOpen(false)},t.close)))
}
runRendererAudit(async()=>{
 let count=0
 for(const [width,height,zoom] of [[800,640,1],[1280,820,1.25],[1440,900,1.5]]){
  await auditBridge().viewport({width,height,zoom})
  for(const language of ['zh','en']) for(const theme of ['light','dark']){
   document.documentElement.dataset.theme=theme
   root.render(h(Gallery,{language,key:count}))
   await paint();await paint()
   const gallery=host.firstElementChild
   check(gallery.scrollWidth<=gallery.clientWidth+1,'gallery overflow')
   const open=host.querySelector('#open')
   host.querySelector('#help').focus();await paint()
   await auditBridge().capture('controls-'+width+'-'+theme+'-'+language)
   open.focus();open.click();await wait(()=>document.querySelector('[aria-modal=true]'),'modal')
   await paint();check(document.activeElement.closest('[aria-modal=true]'),'modal focus')
   await auditBridge().capture('modal-'+width+'-'+theme+'-'+language)
   for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode:'Escape'})
   await paint();check(document.activeElement===open,'modal focus return')
   count++
  }
 }
 return count
})
`

it('shows real controls in an isolated bilingual gallery at desktop zoom levels', async () => {
  const audit = await runElectronRendererAudit({ label: 'control-gallery', module, width: 800, height: 640, evidenceDirectory: 'visual-unification' })
  expect(audit.result).toBe(12)
}, 90000)
