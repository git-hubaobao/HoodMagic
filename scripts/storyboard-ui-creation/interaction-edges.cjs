'use strict'
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const {createLargeTableFixture}=require('./large-table.cjs')
const {stableNativePoint}=require('./native-click-settle.cjs')
async function runInteractionEdges({driver,config,report,wait,assert}){
 const ev=driver.evaluate,until=wait||driver.wait,state={coldPreferenceRequests:[],cases:[]}
 assert.equal(path.resolve(config.profile).toLowerCase(),path.resolve(report.runtime.profile).toLowerCase())
 const run=async(id,ux,fn)=>{try{const detail=await fn();const row={id,ux,status:'Passed',reason:detail.reason,detail,evidenceClass:'Actual isolated Electron native input + production Main/SQLite; no provider'};report.observations.push(row);state.cases.push(row);return true}catch(e){const row={id,ux,status:'Failed',reason:String(e.stack||e)};try{row.capture=await driver.capture(id+'-failed')}catch{}report.observations.push(row);state.cases.push(row);if(config.failFast)throw e;return false}}
 const click=async(selector,names)=>{const s=await stableNativePoint(driver,selector,names);await driver.point(s.point.x,s.point.y)}
 const pref=()=>ev(request=>window.videoTool.getStoryboardViewPreferences(request),state.request)
 let setup,body,columnId
 const ready=await run('edges-isolated-fixture',[],async()=>{
  setup=await createLargeTableFixture(driver,14,crypto.randomUUID().slice(0,8))
  state.request={bookId:setup.bookId,hostId:'storyboard-main'};state.coldPreferenceRequests=[state.request]
  const seeded=await ev(async setup=>{const api=window.videoTool,book=await api.getStoryboardBook(setup.bookId),column=book.columns.find(c=>c.kind==='text'&&c.binding.kind==='prompt'&&c.binding.role==='visual'),p=await api.getStoryboardViewPreferences({bookId:setup.bookId,hostId:'storyboard-main'});const heights=Object.fromEntries(setup.rowIds.map((id,i)=>[id,[72,126,210][i%3]]));await api.saveStoryboardViewPreferences({bookId:setup.bookId,hostId:'storyboard-main',preferences:{...p,rowHeights:heights}});return {columnId:column.columnId}},setup)
  columnId=seeded.columnId;body='.storyboard-table-main [data-grid-address="'+setup.cells[0]+'"] textarea'
  await driver.key('Escape');await driver.key('Escape');await driver.click('.nav-list button',['分镜本','Storyboards'])
  if(await driver.find('.storyboard-table-main'))await driver.click('.storyboard-header button',['返回分镜列表','Back to storyboards'])
  const entry=await until(()=>ev(title=>{const buttons=[...document.querySelectorAll('.storyboard-book-open')].filter(e=>e.getClientRects().length&&!e.disabled);const matches=buttons.map((e,i)=>({e,i})).filter(({e})=>e.querySelector('h2')?.textContent===title);if(matches.length>1)throw Error('Ambiguous fixture title');return matches.length?{index:matches[0].i}:null},setup.title),'Edges book catalogue')
  await driver.click('.storyboard-book-open',undefined,entry.index);await until(()=>driver.find(body),'Edges first body mounted')
  return {reason:'14-row public Main fixture with alternating 72/126/210px persisted heights; native catalogue open',setup}
 })
 if(!ready)return state
 await run('edges-native-word-and-drag-selection',['UX-06'],async()=>{
  await click(body);await driver.key('A',['control']);await driver.paste('alpha beta gamma delta');await driver.key('S',['control'])
  const before=await until(()=>ev(async setup=>{const b=await window.videoTool.getStoryboardBook(setup.bookId);const c=b.cells.find(c=>c.cellId===setup.cells[0]);return c.value.text==='alpha beta gamma delta'?c:null},setup),'Selection body persisted')
  const point=await ev(selector=>{const e=document.querySelector(selector),r=e.getBoundingClientRect(),s=getComputedStyle(e);return {x:r.left+parseFloat(s.paddingLeft)+12,y:r.top+parseFloat(s.paddingTop)+11}},body)
  await driver.point(point.x,point.y,2)
  const selected=await ev(selector=>{const e=document.querySelector(selector);return {start:e.selectionStart,end:e.selectionEnd,text:e.value.slice(e.selectionStart,e.selectionEnd),focused:document.activeElement===e}},body)
  assert.equal(selected.text.trim(),'alpha');assert(selected.focused)
  // A drag beginning inside an existing text selection invokes native text DnD,
  // not range selection. End the independent double-click case through a native key.
  await driver.key('Right')
  const collapsed=await ev(selector=>{const e=document.querySelector(selector);return {start:e.selectionStart,end:e.selectionEnd,focused:document.activeElement===e}},body)
  assert(collapsed.focused&&collapsed.start===collapsed.end,'Native key must collapse the previous selection before a new drag')
  await driver.delay(700)
  const dragPoint=await ev(selector=>{const e=document.querySelector(selector),r=e.getBoundingClientRect(),s=getComputedStyle(e);return {x:r.left+parseFloat(s.paddingLeft)+12,y:r.top+parseFloat(s.paddingTop)+11}},body)
  assert(await ev((selector,p)=>document.querySelector(selector)===document.elementFromPoint(p.x,p.y),body,dragPoint),'Fresh drag origin must hit the text editor')
  point.x=dragPoint.x;point.y=dragPoint.y
  await driver.input([{type:'mouseMove',x:point.x-10,y:point.y},{type:'mouseDown',x:point.x-10,y:point.y,button:'left',clickCount:1},...Array.from({length:8},(_,i)=>({type:'mouseMove',x:point.x-10+(i+1)*12,y:point.y,modifiers:['leftButtonDown']})),{type:'mouseUp',x:point.x+86,y:point.y,button:'left',clickCount:1}])
  const dragged=await ev(selector=>{const e=document.querySelector(selector);return {start:e.selectionStart,end:e.selectionEnd,text:e.value.slice(e.selectionStart,e.selectionEnd),focused:document.activeElement===e}},body)
  report.readbacks.push({id:'edges-selection-before-assert',selected,dragged,point,active:await ev(()=>({tag:document.activeElement?.tagName,label:document.activeElement?.getAttribute('aria-label')}))})
  assert(dragged.focused&&dragged.end>dragged.start&&dragged.text.length>selected.text.length,'Native drag did not extend the earlier word selection: '+JSON.stringify({selected,dragged,point}))
  const after=await ev(async setup=>(await window.videoTool.getStoryboardBook(setup.bookId)).cells.find(c=>c.cellId===setup.cells[0]),setup);assert.deepEqual(after,before)
  return {reason:'Native double-click selected alpha; native drag extended text selection without changing persisted body/draft',selected,dragged,capture:await driver.capture('edges-native-text-selection')}
 })
 await driver.key('Escape');await driver.key('Escape')
 await run('edges-mixed-row-anchor-resize',['UX-18'],async()=>{
  const grid='.storyboard-table-main .storyboard-grid'
  const point=await ev(selector=>{const r=document.querySelector(selector).getBoundingClientRect();return {x:r.right-30,y:r.top+r.height/2}},grid)
  await driver.input([{type:'mouseMove',...point},{type:'mouseWheel',...point,deltaX:0,deltaY:-650,canScroll:true}]);await driver.delay(500)
  const before=await ev(()=>{const g=document.querySelector('.storyboard-table-main .storyboard-grid'),r=g.getBoundingClientRect(),rows=[...g.querySelectorAll('.storyboard-grid-row')];const first=rows.find(e=>e.getBoundingClientRect().bottom>r.top+40);const h=first.querySelector('.storyboard-resize-row'),b=h.getBoundingClientRect();return {rowId:first.querySelector('[data-grid-address^="row:"]')?.getAttribute('data-grid-address').slice(4),top:first.getBoundingClientRect().top-r.top,scroll:g.scrollTop,point:{x:b.left+20,y:b.top+b.height/2},height:first.getBoundingClientRect().height}})
  assert(before.rowId&&before.scroll>100,'Native wheel must reach a real middle anchor')
  assert(await ev(p=>!!document.elementFromPoint(p.x,p.y)?.closest('.storyboard-resize-row'),before.point),'Mixed anchor resize handle not hit-testable')
  await driver.input([{type:'mouseMove',...before.point},{type:'mouseDown',...before.point,button:'left',clickCount:1},...Array.from({length:5},(_,i)=>({type:'mouseMove',x:before.point.x,y:before.point.y+(i+1)*8,modifiers:['leftButtonDown']})),{type:'mouseUp',x:before.point.x,y:before.point.y+40,button:'left',clickCount:1}])
  const saved=await until(async()=>{const p=await pref();return Math.abs(p.rowHeights[before.rowId]-before.height-40)<1.5?p:null},'Native anchor row height persisted')
  const after=await ev(id=>{const g=document.querySelector('.storyboard-table-main .storyboard-grid'),r=g.getBoundingClientRect(),e=[...g.querySelectorAll('[data-grid-address]')].find(e=>e.getAttribute('data-grid-address')==='row:'+id)?.closest('.storyboard-grid-row');return e&&{top:e.getBoundingClientRect().top-r.top,height:e.getBoundingClientRect().height,scroll:g.scrollTop}},before.rowId)
  assert(after);assert(Math.abs(after.top-before.top)<1.5,'Resizing mixed-height anchor lost row offset');assert(Math.abs(after.height-saved.rowHeights[before.rowId])<1.5)
  return {reason:'Native wheel into mixed heights then native anchor-row resize preserves same stable row and viewport offset; production Main acknowledges exact height',before,after,capture:await driver.capture('edges-mixed-row-anchor')}
 })
 await run('edges-layout-failure-native-retry',['UX-19'],async()=>{
  const before=await pref(),oldWidth=before.columns.find(c=>c.columnId===columnId).width,token=crypto.randomUUID(),channel='hoodmagic:storyboard:saveStoryboardViewPreferences'
  await driver.main(({token,channel,bookId,windowId})=>{const a=globalThis.__mediaInAppAudit,handlers=a.electron.ipcMain._invokeHandlers,original=handlers.get(channel),sender=a.electron.BrowserWindow.fromId(windowId).webContents.id;if(typeof original!=='function'||a.edgeLayoutFault)throw Error('Isolated preference handler unavailable');const state={token,channel,original,calls:[],failures:0};a.edgeLayoutFault=state;handlers.set(channel,async(event,value,...extra)=>{if(event.sender.id!==sender||value?.bookId!==bookId)return original(event,value,...extra);state.calls.push(value);if(state.failures===0){state.failures++;return {ok:false,error:{code:'storyboard_operation_failed',retryable:true}}}return original(event,value,...extra)})},{token,channel,bookId:setup.bookId,windowId:driver.getWindowId()})
  try{
   const selector='.storyboard-table-main [data-grid-address="column:'+columnId+'"] .storyboard-resize-column',handle=await driver.find(selector);assert(handle?.point)
   await driver.input([{type:'mouseMove',...handle.point},{type:'mouseDown',...handle.point,button:'left',clickCount:1},{type:'mouseMove',x:handle.point.x+48,y:handle.point.y,modifiers:['leftButtonDown']},{type:'mouseUp',x:handle.point.x+48,y:handle.point.y,button:'left',clickCount:1}])
   await until(()=>ev(()=>!!document.querySelector('.storyboard-table-main [role="alert"]')),'Failed layout save shown')
   assert.deepEqual(await pref(),before,'Injected failure unexpectedly persisted layout')
   // A pointer resize does not establish keyboard focus in the table. Use its
   // explicit native Save action, which owns both document and layout queues.
   await click('.storyboard-table-main > .storyboard-header button',['更多','More'])
   await click('.storyboard-menu button',['保存','Save'])
   const saved=await until(async()=>{const p=await pref();return Math.abs(p.columns.find(c=>c.columnId===columnId).width-oldWidth-48)<1.5?p:null},'Native retry acknowledged exact retained width')
   const fault=await driver.main(()=>{const s=globalThis.__mediaInAppAudit.edgeLayoutFault;return {calls:s.calls,failures:s.failures}});assert.equal(fault.failures,1);assert(fault.calls.length>=2);assert.deepEqual(fault.calls[0].preferences,fault.calls[1].preferences)
   return {reason:'One run-local Main save fault retains exact layout; native table Save retries through original production handler and persists intended width',fault,saved,capture:await driver.capture('edges-layout-retry')}
  }finally{await driver.main(token=>{const a=globalThis.__mediaInAppAudit,s=a.edgeLayoutFault;if(!s||s.token!==token)throw Error('Fault restoration token mismatch');a.electron.ipcMain._invokeHandlers.set(s.channel,s.original);delete a.edgeLayoutFault},token)}
 })
 return state
}
module.exports={runInteractionEdges}
