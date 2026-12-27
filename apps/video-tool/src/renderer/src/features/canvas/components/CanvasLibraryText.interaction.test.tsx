import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../../test-support/runElectronRendererAudit'

it('adds the original library text to either canvas and discards stale or unreadable originals', async () => {
  const { result } = await runElectronRendererAudit({ label: 'canvas-library-text', width: 800, height: 640, module: `
import {createElement as h} from 'react'
import {createRoot} from 'react-dom/client'
import {createPrimaryWorkflow,reduceCanvasOperations} from '@hoodmagic/video-core'
import {CanvasAssetDrawer} from '/src/renderer/src/features/canvas/components/CanvasAssetDrawer.tsx'
import {useCanvasSurfaceAssetList} from '/src/renderer/src/features/canvas/hooks/useCanvasSurfaceAssetList.ts'
import {useCanvasSurfaceAssetInsertionActions} from '/src/renderer/src/features/canvas/hooks/useCanvasSurfaceAssetInsertionActions.ts'
import {useCanvasBasicNodeCreationActions} from '/src/renderer/src/features/canvas/hooks/useCanvasBasicNodeCreationActions.ts'
import {assertAudit as check,clickAudit as click,runRendererAudit,waitForAudit as wait,nextPaint} from '/src/test-support/rendererAuditClient.ts'
import '/src/renderer/src/styles/renderer.css'
const entry={id:'source',title:'镜头设计.md',contentKind:'text',availability:'available',revision:4,source:{kind:'managed_file',fileId:'original'},mimeType:'text/markdown'}
const placement={id:'local',entryId:entry.id,scope:{kind:'local'},revision:2,folderId:'nested'}
const body='  # 原文\\r\\n\\r\\n    第一镜 🎥\\n'+('段落\\n'.repeat(500))+'  末尾  \\n'
const original={kind:'text',entry,text:body}
const graph=id=>({...createPrimaryWorkflow('same-project'),id,nodes:[],edges:[]})
const historyRef={current:{present:graph('A')}},languageRef={current:'zh'},errors=[],commits=[],reads=[]
const noop=()=>{},onError=message=>errors.push(message)
let resolve
let addLegacyText
const api={
 previewWorkbenchLibrary:(id,pid)=>new Promise(done=>{reads.push([id,pid]);resolve=done}),
 createCanvasGenerationNodeFromMaterial:()=>new Promise(done=>{resolve=done}),
}
const panels={assetDrawerOpenRef:{current:true},assetDrawerSessionRef:{current:1},assetBindingTargetRef:{}}
const selection={selectedEdgeIdsRef:{current:new Set()},setSelectedEdgeIds:noop}
const replacements=[]
const foundation={historyRef,languageRef,panels,selection,persistenceRef:{current:{status:'saved'}},reactFlow:{},runtime:{audioGenerationState:{}},modelOptions:{},selectCanvasNodes:noop,replaceHistory:next=>replacements.push(next)}
const commitDocument=(next,operations)=>{
 const before=historyRef.current.present
 const saved=reduceCanvasOperations(before,operations).workflow
 commits.push({id:saved.id,node:saved.nodes.at(-1)})
 historyRef.current.present=next
 return true
}
function Harness(){
 const {addTextDocument}=useCanvasBasicNodeCreationActions({historyRef,languageRef,commitDocument,onError,providerRuntimeCatalog:{schemaVersion:1,models:[],retiredModels:[],defaults:{}},selectCanvasNodes:noop,...selection})
 const {addLibraryItem,addTextLibraryItem}=useCanvasSurfaceAssetInsertionActions({addTextDocument,centerPosition:()=>({x:320,y:220}),props:{api,onError},scopes:{foundation,documentView:{commitDocument},runtimeModel:{workflow:historyRef.current.present,nodeCapacityAvailable:true,mutationsDisabled:false}}})
 addLegacyText=addTextLibraryItem
 const {visibleLibraryItems,libraryCounts}=useCanvasSurfaceAssetList({assetFilter:'Text',assetSearch:'镜头',assets:[],textLibraryItems:[],libraryItems:[{entry,placement}]})
 return h(CanvasAssetDrawer,{libraryApi:api,language:'zh',labels:{assets:'素材',assetFilterAll:'全部'},items:visibleLibraryItems,counts:libraryCounts,filter:'Text',search:'镜头',onSearchChange:noop,resizeHandle:{},nodeCapacityAvailable:true,onAddLibrary:addLibraryItem})
}
const host=document.body.appendChild(document.createElement('div')),root=createRoot(host)
root.render(h(Harness))
runRendererAudit(async()=>{
 const row=await wait(()=>host.querySelector('[data-selection-id="local"]'),'registered text row')
 check(row.classList.contains('canvas-asset-item--text')&&!row.disabled&&!reads.length,'Text is selectable without preloading its body')
 await click(row)
 historyRef.current.present=graph('B')
 resolve(original);await nextPaint()
 check(!commits.length&&!errors.length,'Late A result cannot enter B')
 await click(row);panels.assetDrawerSessionRef.current++;resolve(original);await nextPaint()
 check(!commits.length,'Closed drawer result cannot enter a reopened drawer')
 for(const invalid of [{...original,entry:{...entry,revision:5}},{...original,warning:'preview-unavailable',text:undefined},{...original,text:'x'.repeat(200001)}]){
  await click(row);resolve(invalid);await nextPaint()
 }
 check(!commits.length&&errors.length===3,'Reject stale, missing and oversized text without truncation or placeholder nodes')
 for(const id of ['B','A']){
  historyRef.current.present=graph(id)
  await click(row);resolve(original);await nextPaint()
  const saved=commits.at(-1)
  check(saved?.id===id&&saved.node.type==='text_generation'&&saved.node.data.label===entry.title&&saved.node.data.documentText===body,'The semantic canvas command retains the full original on '+id)
 }
 check(reads.every(([id,pid])=>id===entry.id&&pid===placement.id),'Read only the selected placement')
 const pending=addLegacyText('legacy')
 historyRef.current.present=graph('B')
 resolve({workflow:graph('A'),nodeId:'legacy-node'});await pending
 check(!replacements.length,'A late legacy text receipt cannot replace the active canvas')
 root.unmount()
 return commits.map(c=>c.id)
})` })
  expect(result).toEqual(['B', 'A'])
}, 60_000)
