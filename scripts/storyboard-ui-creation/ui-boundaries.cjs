'use strict'
const crypto=require('node:crypto'),path=require('node:path')
const {stableNativePoint}=require('./native-click-settle.cjs')
async function runUiBoundaries({driver,config,report,wait,assert}){
 const ev=driver.evaluate,until=wait||driver.wait,state={cases:[],coldPreferenceRequests:[]}
 assert.equal(path.resolve(config.profile).toLowerCase(),path.resolve(report.runtime.profile).toLowerCase())
 const run=async(id,ux,fn)=>{try{const detail=await fn(),v={id,ux,status:'Passed',reason:detail.reason,detail};state.cases.push(v);report.observations.push(v);return true}catch(e){const v={id,ux,status:'Failed',reason:String(e.stack||e)};try{v.capture=await driver.capture(id+'-failed')}catch{}state.cases.push(v);report.observations.push(v);if(config.failFast)throw e;return false}}
 const click=async(s,n)=>{const p=await stableNativePoint(driver,s,n);await driver.point(p.point.x,p.point.y)}
 const visible=selector=>ev(selector=>[...document.querySelectorAll(selector)].some(e=>e.getClientRects().length),selector)
  const changeAppearance = async (theme, language) => {
    await driver.key('Escape'); await driver.key('Escape')
    if (!await visible('.general-settings-panel')) await click('.app-navigation-rail button,.nav-list button', ['设置', 'Settings'])
    if (!await visible('.general-settings-panel')) await driver.click('.settings-nav > button:first-of-type')
    await until(() => visible('.general-settings-panel'), 'Actual general settings')
    for (const [field, key, expected] of [[1, 'appearanceTheme', theme], [2, 'interfaceLanguage', language]]) {
      const selector = '.general-settings-field:nth-of-type(' + field + ') .select-menu-button'
      const current = await ev(async key => (await window.videoTool.getSettings())[key], key)
      await until(() => ev((selector, current) => document.querySelector(selector)?.getAttribute('data-value') === current, selector, current), 'Settings trigger reflects acknowledged current value')
      if (current === expected) continue
      await until(async () => { const target = await driver.find(selector); return target?.point ? target : null }, 'Uncovered actual appearance trigger')
      await driver.click(selector)
      const listId = await until(() => ev(selector => {
        const trigger = document.querySelector(selector)
        return trigger?.getAttribute('aria-expanded') === 'true' ? trigger.getAttribute('aria-controls') : null
      }, selector), 'Appearance listbox opened')
      await driver.click('[id=' + JSON.stringify(listId) + '] .select-menu-option[data-value="' + expected + '"]')
      await until(() => ev(async (selector, key, expected) => {
        const current = await window.videoTool.getSettings()
        return current[key] === expected && document.querySelector(selector)?.getAttribute('data-value') === expected
      }, selector, key, expected), 'Main acknowledged this native appearance selection')
      // SelectMenu intentionally keeps the chosen list open. Close that layer
      // with a native key before another control can be expected to receive input.
      await driver.key('Escape')
      await until(() => ev((selector, listId) => {
        const trigger = document.querySelector(selector), list = document.getElementById(listId)
        return trigger?.getAttribute('aria-expanded') === 'false' && (!list || !list.getClientRects().length)
      }, selector, listId), 'Selected appearance listbox closed')
      assert(await visible('.general-settings-panel'), 'Closing a selection also closed the underlying settings layer')
    }
    await until(() => ev(async (theme, language) => { const value = await window.videoTool.getSettings(); return value.appearanceTheme === theme && value.interfaceLanguage === language }, theme, language), 'Main acknowledged actual appearance choices')
    await driver.key('Escape')
    await until(async () => !await visible('.general-settings-panel'), 'Native Escape closed the acknowledged settings layer')
  }

 let fixture
 const ready=await run('ui-boundary-fixture',[],async()=>{
 fixture=await ev(async suffix=>{const api=window.videoTool;let d=await api.createStoryboardBook({commandId:'ui-'+suffix,title:'Boundary '+suffix});const visual=d.columns.find(c=>c.kind==='text'&&c.binding.kind==='prompt'&&c.binding.role==='visual'),image=d.columns.find(c=>c.kind==='image');const title='自定义视觉 '+suffix+' Long custom title preserved verbatim '+ '长标题 '.repeat(9);await api.applyStoryboardCommand({commandId:crypto.randomUUID(),clientId:'boundary-fixture',bookId:d.book.bookId,guard:{structureRevision:d.book.structureRevision},operation:{kind:'updateColumn',columnId:visual.columnId,column:{title,kind:visual.kind,binding:visual.binding,options:visual.options},preserveIncompatible:true}});await api.saveStoryboardViewPreferences({bookId:d.book.bookId,hostId:'storyboard-main',preferences:{columns:d.columns.map(c=>({columnId:c.columnId,width:c.columnId===visual.columnId?260:160,hidden:![visual.columnId,image.columnId].includes(c.columnId)})),rowHeight:'media',sort:'manual',search:''}});return{bookId:d.book.bookId,title:d.book.title,columnId:visual.columnId,columnTitle:title,cellId:d.cells.find(c=>c.columnId===image.columnId&&c.rowId===d.rows[0].rowId).cellId}},crypto.randomUUID().slice(0,8))
 state.fixture=fixture;state.coldPreferenceRequests=[{bookId:fixture.bookId,hostId:'storyboard-main'}]
 await driver.key('Escape');await driver.key('Escape');await driver.click('.nav-list button',['分镜本','Storyboards']);if(await driver.find('.storyboard-table-main'))await driver.click('.storyboard-header button',['返回分镜列表','Back to storyboards']);const entry=await until(()=>ev(title=>{const a=[...document.querySelectorAll('.storyboard-book-open')].filter(e=>e.getClientRects().length);const i=a.findIndex(e=>e.querySelector('h2')?.textContent===title);return i<0?null:{index:i}},fixture.title),'Boundary catalogue');await driver.click('.storyboard-book-open',undefined,entry.index);await until(()=>driver.find('.storyboard-table-main'),'Boundary sheet');return{reason:'Public Main isolated book with long custom title and visible text/image columns',fixture}
 });if(!ready)return state
 await run('custom-title-native-menu-focus',['UX-04','UX-49'],async()=>{
 const selector='.storyboard-table-main [data-grid-address="column:'+fixture.columnId+'"]'
 const observed=await ev(selector=>{const e=document.querySelector(selector);return {text:e.textContent,title:e.querySelector('button')?.textContent,rect:e.getBoundingClientRect().toJSON(),scroll:e.scrollWidth,client:e.clientWidth}},selector)
 assert(observed.text.includes(fixture.columnTitle),'Custom title was translated/truncated in DOM')
 await click('.storyboard-table-main > .storyboard-header button',['更多','More']);await until(()=>driver.find('.storyboard-menu'),'More menu');await driver.key('Escape');assert(!await driver.find('.storyboard-menu'),'Escape leaves menu open')
 await click('.storyboard-table-main [data-grid-address="'+fixture.cellId+'"] .storyboard-media-cell');await until(()=>driver.find('.storyboard-cell-composer'),'Media layer');await driver.key('Escape');await until(()=>ev(()=>!document.querySelector('.storyboard-cell-composer')),'Native layer escape');const focus=await ev(()=>({tag:document.activeElement?.tagName,grid:document.activeElement?.closest('[data-grid-address]')?.getAttribute('data-grid-address')}));assert.equal(focus.grid,fixture.cellId,'Escape did not restore cell focus');return{reason:'Long user column title remains exact, More layer escapes, media composer native Escape restores original cell focus',observed,focus,capture:await driver.capture('boundary-title-focus')}
 })
 await run('native-theme-language-style-contract',['UX-03','UX-04','UX-49'],async()=>{
 const captures=[],styles=[],original=await ev(()=>window.videoTool.getSettings())
 for(const [theme,language] of [['light','en'],['dark',original.interfaceLanguage]]){
  await changeAppearance(theme,language)
  const result=await ev(f=>{const sheet=document.querySelector('.storyboard-table-main'),els=[...sheet.querySelectorAll('.storyboard-grid-header,.storyboard-grid-row,.storyboard-grid-cell,textarea')].filter(e=>e.getClientRects().length);return{title:sheet.querySelector('[data-grid-address="column:'+f.columnId+'"] strong')?.textContent,appearance:document.documentElement.getAttribute('data-theme'),elements:els.map(e=>{const s=getComputedStyle(e);return{className:e.className,borders:[s.borderTopWidth,s.borderRightWidth,s.borderBottomWidth,s.borderLeftWidth],background:s.backgroundColor,image:s.backgroundImage,shadow:s.boxShadow,color:s.color,font:s.fontFamily}})}},fixture)
  assert.equal(result.title,fixture.columnTitle,'Language change must not translate user title')
  assert(result.elements.length>=5,'Expected rendered cells and headers')
  for(const e of result.elements){assert(e.borders.every(x=>parseFloat(x)===0),'Ordinary table border '+JSON.stringify(e));assert.equal(e.image,'none');assert(!e.shadow.includes('inset'));assert(e.font.length>0)}
  styles.push({theme,language,...result});captures.push(await driver.capture('boundary-theme-'+theme+'-'+language))
 }
 assert.notEqual(styles[0].elements.find(e=>e.className.includes('storyboard-grid-header')).background,styles[1].elements.find(e=>e.className.includes('storyboard-grid-header')).background,'Themes must render distinct semantic surfaces')
 return{reason:'Native Settings switched light/English and dark/Chinese; rendered table surfaces change, no ordinary borders/gradients/inset shadows, custom title remains exact; current CSS uses shared semantic tokens. Screenshots retained, not native OS DPI validation.',styles,captures}
 })
 await run('pending-import-native-leave-barrier',['UX-14'],async()=>{
 await click('.storyboard-table-main [data-grid-address="'+fixture.cellId+'"] .storyboard-media-cell');await until(()=>driver.find('.storyboard-cell-composer'),'Import composer')
 const token=crypto.randomUUID(),channel='hoodmagic:storyboard:importStoryboardCellMedia'
 await driver.main(({token,channel,bookId,windowId,file})=>{const a=globalThis.__mediaInAppAudit,e=a.electron,h=e.ipcMain._invokeHandlers,original=h.get(channel),dialog=e.dialog.showOpenDialog,sender=e.BrowserWindow.fromId(windowId).webContents.id;if(!original||a.boundaryImport)throw Error('Unexpected existing import fixture');const s={token,original,dialog,channel,calls:0,dialogs:0,released:false};a.boundaryImport=s;e.dialog.showOpenDialog=function(...args){const owner=args[0]?.webContents?args[0]:e.BrowserWindow.getFocusedWindow();if(owner?.id!==windowId)return dialog.apply(e.dialog,args);s.dialogs++;return Promise.resolve({canceled:false,filePaths:[file]})};h.set(channel,async(event,request,...rest)=>{if(event.sender.id!==sender||request?.target?.bookId!==bookId)return original(event,request,...rest);s.calls++;s.request=request;await new Promise(resolve=>{s.release=resolve});return original(event,request,...rest)})},{token,channel,bookId:fixture.bookId,windowId:driver.getWindowId(),file:path.join(config.temporary,'portrait.png')})
 try{
 await click('.storyboard-cell-composer button',['导入本地素材','Import local media']);await until(()=>driver.main(()=>globalThis.__mediaInAppAudit.boundaryImport.calls===1),'Import invoked once pending')
 await driver.click('.nav-list button',['工作台','Workbench','Workspace']);await driver.delay(250);assert(await driver.find('.storyboard-table-main'),'Unconfirmed import allowed workspace departure')
 await driver.main(token=>{const s=globalThis.__mediaInAppAudit.boundaryImport;if(s.token!==token||s.released)throw Error('Release mismatch');s.released=true;s.release()},token)
 const imported=await until(()=>ev(async f=>{const d=await window.videoTool.getStoryboardBook(f.bookId),c=d.cells.find(c=>c.cellId===f.cellId);return c.value.kind==='media'&&c.value.slots.length===1?c:null},fixture),'Original import receipt persisted')
 await driver.key('Escape');await driver.click('.nav-list button',['工作台','Workbench','Workspace']);await until(()=>ev(()=>!document.querySelector('.storyboard-table-main')),'Acknowledged import allows native departure')
 const calls=await driver.main(()=>{const s=globalThis.__mediaInAppAudit.boundaryImport;return{calls:s.calls,dialogs:s.dialogs}});assert.deepEqual(calls,{calls:1,dialogs:1});return{reason:'Native import held before original handler, navigation refused until its sole real Main import receipt; after acknowledgement navigation succeeds',calls,imported,capture:await driver.capture('boundary-import-departure')}
 }finally{await driver.main(token=>{const a=globalThis.__mediaInAppAudit,s=a.boundaryImport;if(!s||s.token!==token)throw Error('Cleanup mismatch');if(!s.released&&s.release)s.release();a.electron.ipcMain._invokeHandlers.set(s.channel,s.original);a.electron.dialog.showOpenDialog=s.dialog;delete a.boundaryImport},token)}
 })
 return state
}
module.exports={runUiBoundaries}
