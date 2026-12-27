import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it.skipIf(process.platform !== 'win32')('compares Director geometry and exercises the directory in an isolated Windows Electron window', async () => {
  const { result } = await runElectronRendererAudit<{ widths: number[]; attempts: number; coverRequests: number }>({
    label: 'edit-project-directory', width: 1280, height: 760,
    module: `
import '/src/renderer/src/styles/renderer.css';
import '/src/renderer/src/app/app-layout.css';
import { createElement as h, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { VideoEditingDirectory } from '/src/renderer/src/features/videoEditing/VideoEditingProjectList.tsx';
import { DirectorWorkspace } from '/src/renderer/src/features/director/DirectorWorkspace.tsx';
import { workspaceLeaveBarrier } from '/src/renderer/src/app/WorkspaceLeaveBarrier.ts';
import { auditBridge as bridge, assertAudit as check, auditButton as button, clickAudit as click, escapeAudit, nextPaint as paint, runRendererAudit, setAuditValue as setValue, waitForAudit as wait } from '/src/test-support/rendererAuditClient.ts';
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b }); return {promise, resolve, reject} };
const listCalls = [], attempts = [], listeners = new Set(), covers = [], opened = [];
const updatedAt = '2026-12-08T00:00:00.000Z';
const clip = id => ({id, startMs:0, inMs:300, outMs:3300, muted:false, source:{nodeId:id,assetId:id,contentHash:'a'.repeat(64),durationMs:5000}});
const make = (number, name, kind, revision = 0) => { const id = 'cut-' + number; return {id, name, revision, createdAt:updatedAt, updatedAt,
  canUndo:false,canRedo:false, sequence:{id,revision,tracks:kind?[{id:'track', kind, clips:[clip(id+'-clip')]}]:[]},
  ...(number === '02' ? {canvas:{workflowId:'shot-list',workflowOwnerId:'owner',nodeId:'timeline',legacySequenceRevision:0}} : {})} };
const fixture = [make('00','Time line — vertical source','video'), make('01','Match • sound bed','audio'), make('02','Match • horizontal source','video'),
  make('03','Match • no thumbnail','video'), ...Array.from({length:24},(_,i)=>make(String(i+10),'Match • Cut '+i,'video'))];
const image = (width,height,sky,ground) => 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+height+'" viewBox="0 0 320 180" preserveAspectRatio="none"><path fill="'+sky+'" d="M0 0h320v180H0z"/><circle cx="218" cy="55" r="25" fill="#fff1bf"/><path fill="'+ground+'" d="M0 125 85 65 145 103 230 85 320 118v62H0z"/></svg>');
const tall = image(90,160,'#b66a56','#452942'), wide = image(320,180,'#405968','#192d30');
const api = { listEditProjects(){ const call = deferred(); listCalls.push(call); return call.promise },
  onEditProjectChanged(fn){ listeners.add(fn); return () => listeners.delete(fn) },
  createEditProject(request){ const call = deferred(); attempts.push({request, ...call}); return call.promise },
  async getEditProjectThumbnails(request){ covers.push(request); return request.editProjectId === 'cut-03' ? [] : [request.editProjectId === 'cut-00' ? tall : wide] },
};
const director = {onDirectorChanged:()=>()=>{}, listDirectorScenes: async () => ({items:fixture.slice(0, parseInt(document.querySelector('#catalog').style.width,10) <= 540 ? 2 : 4).map((p,i)=>({id:p.id,title:p.name,objectCount:2,shotCount:1,durationSeconds:3,
  updatedAt, revision:0, ...(i === 0 || i === 2 ? {preview:{dataUrl:i === 0 ? tall : wide}} : {})})),total:fixture.length})};
const noop = async () => {};
let show, activate, setProject, reload, setLanguage;
function Harness(){const [mode,setMode]=useState('directory'),[active,setActive]=useState(true),[currentProjectId,setId]=useState(undefined),[instance,setInstance]=useState(0),[language,changeLanguage]=useState('en'); show=setMode; activate=setActive; setProject=setId; reload=()=>setInstance(x=>x+1); setLanguage=changeLanguage;
  return h('div',{style:{display:'grid',gridTemplateColumns:'56px minmax(0,1fr)',height:'100vh'}}, h('aside',{'aria-hidden':true,style:{background:'var(--surface-1)'}}),
    h('main',{id:'catalog', style:{minWidth:0,minHeight:0,overflow:'hidden'}},
      h(VideoEditingDirectory,{key:instance,api,language,currentProjectId,active:active && mode==='directory',onOpen:id=>{opened.push(id);setId(id);setActive(false)}}),
      mode==='director' ? h(DirectorWorkspace,{api:director,language:'en',onSelectScene:noop,onPublished:noop,onOpenTarget:noop}) : null)); }
createRoot(document.body.appendChild(document.createElement('div'))).render(h(Harness));
const card = id => document.querySelector('[data-project-id="'+id+'"]');
const search = () => document.querySelector('input[type=search]');
const grid = () => document.querySelector('.edit-directory-grid');
const name = () => document.querySelector('[role=dialog] input');
const begin = async () => {await click(button('New project')); return await wait(name,'name input')};
const publish = project => listeners.forEach(fn=>fn(project));
const nativeKey = async keyCode => {await bridge().input({type:'keyDown',keyCode});await bridge().input({type:'keyUp',keyCode});await paint()};
const metrics = (selectors) => { const [header,first,art,second,footer] = selectors.map(s=>document.querySelector(s).getBoundingClientRect());return {
  // Page and section headings use different line heights. Both center on the same header row.
  x:header.x,centerY:header.y+header.height/2, cardX:first.x,cardY:first.y,cover:art.height,gap:second.y === first.y ? second.x-first.right : second.y-first.bottom,footer:footer.height, footerY:footer.y-first.y,
}; };
const editMetrics = ['.edit-directory h1','.edit-directory-card','.edit-directory-cover','.edit-directory-card:nth-child(2)','.edit-directory-card .action-menu-trigger'];
const directorMetrics = ['.director-workspace h1','.director-scene-card','.director-scene-art','.director-scene-card:nth-child(2)','.director-scene-card .action-menu-trigger'];
runRendererAudit(async()=>{
  await wait(()=>listCalls.length===1,'first list'); check(listeners.size===1,'subscribe before list');
  check(document.querySelector('.edit-directory output')?.textContent==='Loading projects…','loading state');
  listCalls[0].reject(Error('unavailable')); await wait(()=>document.querySelector('[role=alert]'),'read error');
  await click(button('Refresh projects')); await wait(()=>listCalls.length===2,'retry list'); listCalls[1].resolve([]);
  await wait(()=>document.body.innerText.includes('No editing projects yet'),'empty catalog');
  await click(button('Refresh projects')); await wait(()=>listCalls.length===3,'third list');
  await click(button('Refresh projects')); await wait(()=>listCalls.length===4,'superseding refresh');
  const live = {...fixture[0],revision:2}; const eventOnly=make('99','Event only'); publish(live);publish(eventOnly);
  listCalls[3].resolve(fixture); await wait(()=>card('cut-03')?.innerText.includes('Thumbnail unavailable'),'latest list + thumbnails');
  listCalls[2].resolve([make('stale','Old result')]);await paint();
  check(!card('cut-stale') && card('cut-99'),'superseded response ignored; concurrent addition retained');
  check(covers.some(c=>c.editProjectId==='cut-00'&&c.expectedRevision===2&&c.timesMs[0]===300),'cover uses current revision and first source time');
  check(!covers.some(c=>c.editProjectId==='cut-01'||c.editProjectId==='cut-33'),'audio and offscreen cards never requested');
  check(card('cut-01').innerText.includes('Audio only') && card('cut-02').innerText.includes('Canvas linked'),'real facts and audio placeholder');
  await wait(()=>card('cut-00').querySelector('img')?.naturalWidth===90,'portrait cover');
  check(getComputedStyle(card('cut-00').querySelector('img')).objectFit==='contain','preserves aspect ratio');

  const widths=[];
  for(const width of [1224, 944, 474]) {
    document.querySelector('#catalog').style.width=width+'px';await paint(); const e=metrics(editMetrics);
    const title=getComputedStyle(document.querySelector('.edit-directory h1'));
    check(title.fontSize==='24px' && title.lineHeight==='32px' && title.fontWeight==='600','editing workspace title typography at '+width);
    await bridge().capture('directory-'+width);
    flushSync(()=>show('director'));await wait(()=>document.querySelector('.director-scene-card'),'actual Director cards');await paint();const d=metrics(directorMetrics);
    await bridge().capture('director-'+width);
    for(const field of Object.keys(e))check(Math.abs(e[field]-d[field]) <= (field === 'footerY' ? 2 : 1), width+' '+field+' differs: '+JSON.stringify({edit:e,director:d}));
    widths.push(width);flushSync(()=>show('directory'));await paint();
  }
    document.querySelector('#catalog').style.width=''; await paint();
  check(covers.filter(c=>c.editProjectId==='cut-00'&&c.expectedRevision===2).length===1,'theme/navigation does not fetch an unchanged cover again');
  document.documentElement.dataset.theme='light';flushSync(()=>setLanguage('zh'));await paint();
  check(document.querySelector('.edit-directory h1').textContent==='视频剪辑' && card('cut-02').innerText.includes('画板关联'),'Chinese catalog labels');
  await bridge().capture('directory-light-zh');delete document.documentElement.dataset.theme;flushSync(()=>setLanguage('en'));await paint();
  await setValue(search(),'none'); await wait(()=>document.body.innerText.includes('No matching projects'),'no match');
  await setValue(search(),'MATCH'); check(!card('cut-00'),'search matches names, case-insensitively');
  grid().scrollTop=grid().scrollHeight;await paint();
  check(card('cut-33').getBoundingClientRect().bottom<=grid().getBoundingClientRect().bottom,'last card is reachable');
  grid().scrollTop=600; await paint(); const scroll=grid().scrollTop;
  const target=card('cut-20').querySelector('button'); target.click(); await wait(()=>document.querySelector('.edit-directory').hidden,'hidden directory');
  check(opened.at(-1)==='cut-20','card opens exact ID');
  flushSync(()=>activate(true)); await paint();
  check(search().value==='MATCH' && grid().scrollTop===scroll && document.activeElement===target,'return restores search, scroll and card focus');
  await click(card('cut-20').querySelector('.action-menu-trigger'));
  await click(await wait(()=>Array.from(document.querySelectorAll('.action-menu-item')).find(item=>item.textContent==='Open'),'menu open action'));
  check(opened.at(-1)==='cut-20' && document.querySelector('.edit-directory').hidden,'menu opens exact ID');
  publish({...fixture.find(p=>p.id==='cut-20'),name:'Renamed',revision:2});
  flushSync(()=>activate(true));await paint();check(document.activeElement===search(),'missing filtered card returns focus to search');

  let input=await begin();check(input.value==='Untitled edit' && input.selectionStart===0 && input.selectionEnd===input.value.length,'default is selected');
  await escapeAudit();check(!name() && document.activeElement===button('New project'),'Esc restores opener');
  input=await begin();await setValue(input,'Idempotent cut');
  flushSync(()=>input.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',isComposing:true,bubbles:true,cancelable:true})));
  check(name()===input,'composing Escape does not close');
  await nativeKey('Enter');await wait(()=>attempts.length===1,'native Enter submits');
  const form=input.form;form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));await paint();check(attempts.length===1,'double submit guarded synchronously');
  attempts[0].reject(Error('reply lost')); await wait(()=>document.querySelector('[role=dialog] button[type=submit]')?.textContent==='Retry creation','failed create offers same action');
  flushSync(()=>activate(false));await paint();check(!name(),'inactive directory has no portalled modal');
  flushSync(()=>activate(true));await paint();input=await begin();check(input.value==='Idempotent cut','unknown creation identity survives reactivation');
  await nativeKey('Enter');await wait(()=>attempts.length===2,'repeat submission');
  check(attempts[0].request.operationId===attempts[1].request.operationId,'operation ID reused');
  const openCount=opened.length;let left=false;const leave=workspaceLeaveBarrier.prepare('navigation').then(()=>{left=true;activate(false)});
  await paint();check(!left,'leave awaits pending creation');attempts[1].resolve(make('new','Idempotent cut'));await leave;await paint();
  check(opened.length===openCount,'late success does not redirect a pending leave');
  flushSync(()=>activate(true));await paint();await setValue(search(),'Idempotent'); check(card('cut-new'),'created project remains in catalog');
  await setValue(search(),'');input=await begin();await setValue(input,'Open on create');await nativeKey('Enter');await wait(()=>attempts.length===3,'new submission');
  attempts[2].resolve(make('open','Open on create'));await wait(()=>opened.at(-1)==='cut-open' && document.querySelector('.edit-directory').hidden,'successful create automatically opens returned ID');
  flushSync(()=>activate(true));await paint();check(document.activeElement===card('cut-open').querySelector('button'),'new card receives focus on return');
  flushSync(()=>{activate(false);setProject('cut-02');reload()});await paint();
  check(listCalls.length===4,'directory deferred while mounted with external editor active');
  flushSync(()=>activate(true));await wait(()=>listCalls.length===5,'cold external directory read');listCalls[4].resolve(fixture);
  await wait(()=>card('cut-02')?.querySelector('button')===document.activeElement,'external editor returns focus to its exact card after read');
  return {widths,attempts:attempts.length,coverRequests:covers.length};
});`,
  })
  expect(result).toMatchObject({ widths: [1224, 944, 474], attempts: 3 })
  expect(result.coverRequests).toBeGreaterThan(0)
}, 90_000)
