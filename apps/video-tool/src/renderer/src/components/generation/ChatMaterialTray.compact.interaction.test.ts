import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { expect, it } from 'vitest'

type MaterialAudit = {
  checks: Record<string, boolean>
  geometry: Array<{
    variant: string
    width: number
    count: number
    height: number
    promptWidth: number
    promptHeight: number
  }>
  referenceGeometry: Array<{
    source: 'direct' | 'reference'
    count: number
    baselineHeight: number
    height: number
    contentHeight: number
    railWidth: number
    referencesHeight: number
    wrapperHeight: number | undefined
    trayHeight: number
    promptHeight: number
    promptWidth: number
    flexBasis: string
  }>
}
const appRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
const outputRoot = join(appRoot, '..', '..', 'output', 'ui-compact-correction-2026-10-06')
const browserModule = `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {ChatMaterialTray} from '/src/renderer/src/components/generation/ChatMaterialTray.tsx';
import {ComposerMaterialStack} from '/src/renderer/src/components/generation/ComposerMaterialStack.tsx';
import {ComposerAddAsset,ComposerAsset,ComposerPrompt,ComposerSubmit,MediaComposer} from '/src/renderer/src/components/generation/MediaComposer.tsx';
import {ReferenceImageTray} from '/src/renderer/src/components/image/ReferenceImageTray.tsx';
import {SelectMenu} from '/src/renderer/src/components/SelectMenu.tsx';
import {ChatFrameSlots} from '/src/renderer/src/views/generation/ChatFrameSlots.tsx';
import {CanvasComposerReferences} from '/src/renderer/src/features/canvas/components/CanvasComposerReferences.tsx';
import {WorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/workflowNodeActions.tsx';
import {VideoPromptMentionEditorSurface} from '/src/renderer/src/components/workflow/VideoPromptMentionEditorSurface.tsx';
import {frameFixture} from '@hoodmagic/video-core/src/test-support/frameInputsFixture';
import '/src/renderer/src/styles/renderer.css';
window.__runMaterialAudit=async()=>{
 const checks={},geometry=[],referenceGeometry=[],frameRail=[],pickIntents=[];const host=document.createElement('div');host.style.cssText='position:absolute;left:20px;top:160px;width:700px';document.body.append(host);
 document.body.style.fontFamily='Segoe UI, sans-serif';const root=createRoot(host),tick=(ms=90)=>new Promise(r=>setTimeout(r,ms));
 const image='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120"><rect width="240" height="120" fill="#627"/><circle cx="60" cy="60" r="28" fill="#ada"/></svg>');
 const fixture=id=>({id,kind:'Image',label:id+'.png',title:id+'.png · image/png · 640 × 480',previewUrl:image});
 let items=[],variant='chat',controls=false,mode='tray',productionChatHost=false,removed=[],released=[],roles=[],addCount=0,outerClicks=0,submits=0,context='draft-A';
 let promptText='Keep the same prompt while adding and removing reference images. A calm, readable composition.';
 let frameLanguage='en',frameMode='first_last_frame';
 const render=()=>{
   const shared={items,chinese:false,addLabel:'Add references',onAdd:()=>addCount++,onRemove:id=>{removed.push(id);items=items.filter(item=>item.id!==id);render()},
     ...(controls?{renderControls:id=>h(SelectMenu,{ariaLabel:'Role for '+id,value:'reference_image',appearance:'text',options:[{value:'reference_image',label:'Reference image'},{value:'first_frame',label:'First frame'}],onChange:value=>roles.push(id+':'+value)})}:{})};
   const refs=mode==='reference'?h(ReferenceImageTray,{contextKey:context,language:'en',maxReferenceImages:6,
     items:items.map(item=>({source:'staged_file',referenceId:item.id,name:item.label,mimeType:'image/png',size:4096,width:640,height:480,expiresAt:'2999-01-01',previewUrl:item.previewUrl})),
     onPickReferences:async()=>{addCount++;return []},onStageFiles:async()=>[],onReleaseReferences:async ids=>{released.push(...ids)},
     onChange:next=>{items=next.map(item=>fixture(item.referenceId));render()}}):mode==='stack'?h(ComposerMaterialStack,{items,chinese:false}):mode==='frames'?h(ChatFrameSlots,{controller:{
       language:frameLanguage,videoGenerationMode:frameMode,selectedMedia:items.map(item=>({id:item.id,name:item.label,type:'Image',role:item.id==='first'?'first_frame':'last_frame',previewUrl:item.previewUrl})),
       openFrameSlot:async()=>{},selectFrameTarget:()=>{},swapVideoFrames:()=>{},removeMedia:()=>{},uploadFilesToAssetLibrary:async()=>{}
     }}):h(ChatMaterialTray,shared);
   const composer=h(MediaComposer,{variant,references:refs,
      prompt:h(ComposerPrompt,{variant:variant==='canvas'?'canvas':undefined,'aria-label':'Prompt',value:promptText,onChange:()=>{}}),
      parameters:h('span',null,'16:9 · 720P · 5s'),submit:productionChatHost?h(ComposerSubmit,{label:'Generate',onClick:()=>submits++}):h('button',{type:'button',onClick:()=>submits++},'Generate')});
   const content=productionChatHost?h('div',{className:'dream-generate-shell'},
      h('div',{className:'dream-composer-card','data-media-kind':'image'},h('div',{className:'chat-composer-material-scope'},composer))):composer;
   flushSync(()=>root.render(h('div',{onClick:()=>outerClicks++},content)));
 };
 const find=label=>[...document.querySelectorAll('button')].find(button=>button.getAttribute('aria-label')===label);
 for(variant of ['chat','canvas'])for(const width of [700,500,340]){
   host.style.width=width+'px';mode='tray';const measurements=[];
   for(const count of [0,1,3,1,0]){
     items=Array.from({length:count},(_,i)=>fixture('item-'+i));render();await tick();
     const composer=host.querySelector('.media-composer'),prompt=host.querySelector('textarea'),add=find('Add references');
     const record={variant,width,count,height:composer.getBoundingClientRect().height,promptWidth:prompt.getBoundingClientRect().width,promptHeight:prompt.getBoundingClientRect().height};
     geometry.push(record);measurements.push(record);checks['icon-only '+variant+width+count]=add.textContent.trim()===''&&add.title==='Add references';
     checks['32px add '+variant+width+count]=add.getBoundingClientRect().width===32&&add.getBoundingClientRect().height===32;
     checks['readable prompt '+variant+width+count]=getComputedStyle(prompt).fontSize==='14px'&&prompt.getBoundingClientRect().height>=72;
     if(count===1){
       const tile=host.querySelector('.chat-material-tray__single'),preview=find('Preview item-0.png'),remove=find('Remove item-0.png');
       checks['filename tooltip '+variant+width]=preview.textContent.trim()===''&&preview.title.includes('640 × 480');
       const bounds=tile.getBoundingClientRect(),removeBounds=remove.getBoundingClientRect();
       checks['X overlay '+variant+width]=remove.parentElement===preview.parentElement&&removeBounds.right<=bounds.right+.1&&removeBounds.top>=bounds.top-.1&&removeBounds.bottom<=bounds.bottom+.1;
       checks['contain '+variant+width]=getComputedStyle(tile.querySelector('img')).objectFit==='contain';
     }
   }
   checks['folded materials stable '+variant+width]=Math.abs(measurements[1].height-measurements[2].height)<=2;
  checks['empty add uses own width '+variant+width]=measurements[0].promptWidth>measurements[1].promptWidth+60;
  checks['no empty material row '+variant+width]=measurements[0].height<=150;
  }
  // The real image composer nests the tray in a column flex wrapper. Compare it
  // against the direct tray under the production host CSS, not just equal states.
  productionChatHost=true;variant='chat';host.style.width='966px';
  promptText='保持相同提示词，观察素材折叠态的高度与删除。';
  // The design-system primary send target grows from 34px to 40px; the reference rail remains 72px.
  const baselineHeight=146,directByCount=new Map(),referenceHeights=[];
  for(const source of ['direct','reference'])for(const count of [0,1,3]){
    mode=source==='reference'?'reference':'tray';items=Array.from({length:count},(_,i)=>fixture('geometry-'+i));render();await tick();
    const composer=host.querySelector('.media-composer'),content=host.querySelector('.media-composer__content'),
      references=host.querySelector('.media-composer__references'),wrapper=host.querySelector('.image-reference-tray'),
      tray=host.querySelector('.chat-material-tray'),prompt=host.querySelector('textarea');
    const record={source,count,baselineHeight,height:composer.getBoundingClientRect().height,contentHeight:content.getBoundingClientRect().height,
      railWidth:references.getBoundingClientRect().width,referencesHeight:references.getBoundingClientRect().height,
      wrapperHeight:wrapper?.getBoundingClientRect().height,trayHeight:tray.getBoundingClientRect().height,
      promptHeight:prompt.getBoundingClientRect().height,promptWidth:prompt.getBoundingClientRect().width,flexBasis:getComputedStyle(tray).flexBasis};
    referenceGeometry.push(record);
    if(source==='direct'){
      directByCount.set(count,record);checks['direct Chat tray baseline '+count]=Math.abs(record.height-baselineHeight)<.1;
    }else{
      const direct=directByCount.get(count);referenceHeights.push(record.height);
      checks['ReferenceImageTray matches direct height '+count]=Math.abs(record.height-direct.height)<.1;
      checks['ReferenceImageTray does not inflate baseline '+count]=record.height<=baselineHeight+.1&&record.contentHeight<=92+.1;
      checks['ReferenceImageTray rail stays horizontal '+count]=record.railWidth===(count===0?32:112)&&record.promptWidth===direct.promptWidth;
      checks['ReferenceImageTray no vertical reservation '+count]=record.trayHeight===(count===0?32:72)&&record.wrapperHeight===record.trayHeight;
      checks['ReferenceImageTray readable prompt '+count]=record.promptHeight===72&&getComputedStyle(prompt).fontSize==='14px';
    }
  }
  checks.referenceWrapperStableHeight=Math.max(...referenceHeights)-Math.min(...referenceHeights)<=2;
  productionChatHost=false;mode='tray';
  promptText='A long prompt that must remain readable and scroll rather than being clipped. '.repeat(45);
 for(variant of ['chat','canvas']){host.style.width='700px';const heights=[];for(const count of [0,1,4]){
   items=Array.from({length:count},(_,i)=>fixture('long-'+i));render();await tick();
   const prompt=host.querySelector('textarea');heights.push(host.querySelector('.media-composer').getBoundingClientRect().height);
   checks['long prompt retained '+variant+count]=prompt.value===promptText&&prompt.scrollHeight>prompt.clientHeight&&prompt.getBoundingClientRect().height===160&&getComputedStyle(prompt).overflowY==='auto';
 }checks['long prompt stable '+variant]=Math.max(...heights)-Math.min(...heights)<=2}
 promptText='Keep the same prompt while adding and removing reference images. A calm, readable composition.';
 host.style.width='700px';variant='chat';mode='tray';items=['a','b','c'].map(fixture);render();await tick();
 find('Browse 3 inputs').click();await tick();let list=document.querySelector('.composer-material-popover__list');
 checks.allExpandedItems=list.querySelectorAll('.composer-material').length===3;
 const middle=find('Remove b.png'),middleTile=middle.parentElement,middleBounds=middleTile.getBoundingClientRect(),xBounds=middle.getBoundingClientRect();
 checks.expandedXOverlay=xBounds.right<=middleBounds.right+.1&&xBounds.top>=middleBounds.top-.1&&xBounds.bottom<=middleBounds.bottom+.1;
 const clicksBefore=outerClicks;middle.focus();middle.click();await tick();
 checks.preciseMiddleRemoval=removed.at(-1)==='b'&&items.map(item=>item.id).join(',')==='a,c';
 checks.removeIsolated=outerClicks===clicksBefore&&!document.querySelector('.chat-material-preview')&&submits===0&&addCount===0;
 checks.focusNextExpanded=document.activeElement===find('Remove c.png');
 find('Remove a.png').click();await tick();checks.focusNextSingle=document.activeElement===find('Remove c.png')&&!document.querySelector('.composer-material-popover');
 find('Remove c.png').click();await tick();checks.focusEmpty=document.activeElement===find('Add references');
 items=['tail-a','tail-b','tail-c'].map(fixture);render();await tick();find('Browse 3 inputs').click();await tick();
 find('Remove tail-c.png').click();await tick();checks.removeTailKeepsPrevious=document.activeElement===find('Remove tail-b.png')&&items.map(item=>item.id).join(',')==='tail-a,tail-b';
 find('Remove tail-b.png').click();await tick();checks.tailTwoToOne=document.activeElement===find('Remove tail-a.png')&&!document.querySelector('.composer-material-popover,.composer-material-stack__count');
 find('Remove tail-a.png').click();await tick();checks.tailOneToZero=document.activeElement===find('Add references');
 mode='reference';items=['a','b','c'].map(fixture);render();await tick();find('Browse 3 inputs').click();await tick();
 find('Remove b.png').click();await tick();checks.referenceMiddle=released.join(',')==='b'&&items.map(item=>item.id).join(',')==='a,c'&&document.activeElement===find('Remove c.png');
 find('Remove a.png').click();await tick();checks.referenceTransitionFocus=document.activeElement===find('Remove c.png');
 find('Remove c.png').click();await tick();checks.referenceEmptyFocus=document.activeElement===find('Add references')&&released.join(',')==='b,a,c';
 mode='tray';controls=true;items=[fixture('role-item')];render();await tick();
 // Old inline controls and the new per-item options entry are both exercised without relying on a CSS class.
 const options=find('Material options role-item.png');if(options){options.click();await tick()}
 const role=find('Role for role-item');checks.controlsRetained=Boolean(role);
 if(role){role.click();await tick();const option=[...document.querySelectorAll('[role="option"]')].find(node=>node.textContent.includes('First frame'));option?.click();await tick();checks.roleTargetsId=roles.at(-1)==='role-item:first_frame'}
 document.body.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));await tick();
 items=['role-a','role-b','role-c'].map(fixture);render();await tick();find('Browse 3 inputs').click();await tick();
 const multipleOptions=find('Material options role-b.png');
 checks.expandedControlsEntry=Boolean(multipleOptions);
 if(multipleOptions){
   multipleOptions.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));multipleOptions.click();await tick();
   const multipleRole=find('Role for role-b');checks.expandedControlsRetained=Boolean(multipleRole)&&Boolean(document.querySelector('.composer-material-popover'));
   if(multipleRole){multipleRole.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));multipleRole.click();await tick();
     const option=[...document.querySelectorAll('[role="option"]')].find(node=>node.textContent.includes('First frame'));
     option?.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));option?.click();await tick();
     checks.expandedRoleTargetsId=roles.at(-1)==='role-b:first_frame'&&Boolean(document.querySelector('.composer-material-popover'));
     option?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await tick();
     checks.nestedEscapeKeepsControls=Boolean(document.querySelector('.chat-material-controls'))&&Boolean(document.querySelector('.composer-material-popover'));
     document.querySelector('.chat-material-controls')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await tick();
     checks.controlsEscapeKeepsStack=!document.querySelector('.chat-material-controls')&&Boolean(document.querySelector('.composer-material-popover'))&&document.activeElement===multipleOptions;
   }
 }
 document.body.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));await tick();
 controls=false;items=[fixture('preview')];render();await tick();find('Preview preview.png').click();await tick();
 checks.previewOpens=Boolean(document.querySelector('.chat-material-preview'));items=[];render();await tick();
 checks.removedPreviewCloses=!document.querySelector('.chat-material-preview');
 items=[{...fixture('expired'),expiresAt:'2000-01-01'}, {...fixture('missing'),previewUrl:undefined,unavailable:'Missing material; add again'}];render();await tick();
 find('Browse 2 inputs').click();await tick();checks.expiredRecoverable=Boolean(find('Remove expired.png'))&&document.querySelector('.composer-material-popover').textContent.includes('Expired');
 find('Remove expired.png').click();await tick();checks.missingRecoverable=Boolean(find('Remove missing.png'))&&Boolean(find('Add references'))&&host.textContent.includes('Missing material');
 find('Remove missing.png').click();await tick();
 items=[fixture('failed')];render();await tick();host.querySelector('img').dispatchEvent(new Event('error'));await tick();
 checks.failedPreviewRecoverable=host.textContent.includes('Preview unavailable')&&Boolean(find('Remove failed.png'))&&find('Preview failed.png').disabled;
 items=[{...fixture('failed'),previewUrl:image+' '}];render();await tick();checks.newUrlRecovers=!find('Preview failed.png').disabled;
 items=[{...fixture('timer'),expiresAt:new Date(Date.now()+200).toISOString()}];render();await tick(320);
 checks.expiryWakeup=host.textContent.includes('Expired')&&find('Preview timer.png').disabled;items=[];render();await tick(240);checks.expiryCleanup=!host.textContent.includes('Expired');
 items=[{...fixture('retained'),expiresAt:'2000-01-01',retention:'chat_draft'}];render();await tick();checks.retentionUnchanged=!find('Preview retained.png').disabled&&!host.textContent.includes('Expired');
 mode='stack';variant='canvas';const stackHeights=[];for(const count of [0,1,4]){items=Array.from({length:count},(_,i)=>fixture('canvas-'+i));render();await tick();stackHeights.push(host.querySelector('.media-composer').getBoundingClientRect().height)}
 checks.canvasStackHeight=Math.max(...stackHeights)-Math.min(...stackHeights)<=2;
 mode='frames';variant='chat';
 for(frameLanguage of ['zh','en'])for(const width of [700,500]){
   host.style.width=width+'px';const heights=[];
   for(const count of [0,1,2]){
     items=['first','last'].slice(0,count).map(fixture);render();await tick();heights.push(host.querySelector('.media-composer').getBoundingClientRect().height);
     const slots=[...host.querySelectorAll('.chat-frame-slot')],swap=host.querySelector('.chat-frame-slots__swap'),swapRect=swap.getBoundingClientRect();
     checks['frame dimensions '+frameLanguage+width+count]=slots.length===2&&slots.every(slot=>{
       const bounds=slot.getBoundingClientRect(),preview=slot.querySelector('.chat-frame-slot__preview').getBoundingClientRect(),label=slot.querySelector('.chat-frame-slot__label').getBoundingClientRect();
       const remove=slot.querySelector('.chat-frame-slot__remove')?.getBoundingClientRect();
       return bounds.width===64&&bounds.height===72&&preview.width===64&&preview.height===50&&label.height===18&&Math.abs(label.top-preview.bottom-4)<.1&&(!remove||(remove.right<=preview.right+.1&&remove.top>=preview.top-.1&&remove.width===32&&remove.height===32))
     });
     const first=slots[0].getBoundingClientRect(),last=slots[1].getBoundingClientRect();
     checks['swap between frames '+frameLanguage+width+count]=swapRect.width===32&&swapRect.height===32&&swapRect.left>=first.right&&swapRect.right<=last.left;
   }
   checks['frame stable '+frameLanguage+width]=Math.max(...heights)-Math.min(...heights)<=2;
 }
 for(frameMode of ['first_frame','last_frame']){items=[];render();await tick();checks[frameMode+' single role']=host.querySelectorAll('.chat-frame-slot').length===1&&!host.querySelector('.chat-frame-slots__swap');checks[frameMode+' intrinsic width']=host.querySelector('.media-composer__references').getBoundingClientRect().width===64}
 const noop=()=>{},views=new Map(['A','B'].map(id=>[id,{runtimeV2Enabled:true,
   runs:[1,2].map(v=>({id:id+'-V'+v,status:'succeeded',submissionSequence:v})),
   artifacts:[1,2].map(v=>({id:id+'-V'+v+(v===1?'-image-2':'-image'),runId:id+'-V'+v,nodeId:id,outputIndex:0,mediaKind:'image',availability:'available',locator:{kind:'controlled_local',url:image}})),
   selection:{runId:id+'-V2',artifactId:id+'-V2-image'}}]));
 host.className='canvas-workbench';
 for(const width of [700,640,500]){
   host.style.width=width+'px';const heights=[],promptWidths=[];
   for(const count of [0,1,2]){
     const workflow=frameFixture(),node=workflow.nodes.find(n=>n.type==='video_generation');
     node.data.frameInputs.slots=node.data.frameInputs.slots.slice(0,count);
     const actions={workflow,language:'en',mutationsDisabled:false,runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set(),imageGenerationViews:views,
       onOpenContextPicker:(...args)=>{pickIntents.push(args);return true},getMentionCandidates:()=>[],hasMentionConsumers:()=>false,onPromptChange:noop,onPromptMentionSelect:()=>false,onRunNode:noop,getRunDisabledReason:()=>undefined,onUpdateVideo:noop};
     const prompt=h(VideoPromptMentionEditorSurface,{ariaLabel:'Video prompt',brokenMention:'Missing',candidatesByBindingId:new Map(),disabled:false,domRevision:0,editorRef:{current:null},
       language:'en',listboxId:'unused',onBeforeInput:noop,onCompositionEnd:noop,onCompositionStart:noop,onFocus:noop,onInput:noop,onKeyDown:noop,onKeyUp:noop,onPaste:noop,onPointerUp:noop,
       open:false,placeholder:'Video prompt',renderedValue:'Animate the image',segments:[{type:'text',text:'Animate the image'}],status:''});
     flushSync(()=>root.render(h(WorkflowNodeActionsProvider,{value:actions},h(MediaComposer,{variant:'canvas',
       references:h(CanvasComposerReferences,{node,assets:[]}),prompt,parameters:h('span',null,'16:9 · 720P · 5s'),submit:h('button',{type:'button'},'Generate')}))));
     await tick();
     const references=host.querySelector('.media-composer__references').getBoundingClientRect(),cards=host.querySelector('.canvas-frame-slots__cards').getBoundingClientRect();
     const surface=host.querySelector('.video-prompt-mention-editor__surface').getBoundingClientRect(),tail=host.querySelector('[data-frame-role="last_frame"] .canvas-frame-slot__select'),tailRect=tail.getBoundingClientRect();
     const point={x:tailRect.left+tailRect.width/2,y:tailRect.top+tailRect.height/2},hit=document.elementFromPoint(point.x,point.y),reachable=tail.contains(hit);
     frameRail.push({width,count,railWidth:references.width,cardsWidth:cards.width,promptLeft:surface.left,promptTop:surface.top,tailRight:tailRect.right,tailBottom:tailRect.bottom,hitClass:hit?.className,reachable});
     heights.push(host.querySelector('.media-composer').getBoundingClientRect().height);promptWidths.push(surface.width);
     checks['canvas frame track '+width+count]=cards.width===176&&references.width>=cards.width&&(width<=560||references.width===176);
     checks['canvas tail hit-test '+width+count]=reachable&&(surface.left>=tailRect.right||surface.top>=tailRect.bottom);
     if(reachable){
       await window.__materialInput(point);await tick();
       const picked=pickIntents.at(-1);checks['native canvas tail enters point selection '+width+count]=picked?.[0]===node.id&&picked?.[1]==='referenceImages'&&picked?.[2]==='Image'&&picked?.[3]===tail&&picked?.[4]==='last_frame'&&!document.querySelector('.canvas-frame-picker');
       document.querySelector('.canvas-frame-picker')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await tick();
     }else checks['native canvas tail enters point selection '+width+count]=false;
   }
   checks['canvas frame empty/full height '+width]=Math.max(...heights)-Math.min(...heights)<=2;
   checks['canvas frame empty/full prompt '+width]=Math.max(...promptWidths)-Math.min(...promptWidths)<=2;
 }
 flushSync(()=>root.render(h('div',null,h(ComposerAddAsset,{label:'Add media',onClick:()=>addCount++}),h(ComposerAsset,{label:'Add an image',kind:'Image',onClick:()=>addCount++}))));
 checks.genericAddIconOnly=find('Add media').textContent.trim()===''&&find('Add media').querySelector('svg').getAttribute('width')==='16';
 checks.genericEmptyAssetIconOnly=find('Add an image').textContent.trim()==='';
  root.unmount();host.remove();return {checks,geometry,referenceGeometry,frameRail};
};
`

it('keeps material additions, overlays, identity removal, focus, roles and collapsed geometry compact', async () => {
  const moduleId = 'virtual:hoodmagic-material-compact.tsx'
  const temporaryRoot = join(appRoot, '..', '..', 'tmp', 'renderer-tests')
  await mkdir(temporaryRoot, { recursive: true })
  await mkdir(outputRoot, { recursive: true })
  const temporaryDirectory = await mkdtemp(join(temporaryRoot, 'material-compact-'))
  const server = await createServer({
    root: appRoot,
    cacheDir: join(temporaryDirectory, 'vite-cache'),
    configFile: false,
    resolve: { dedupe: ['react', 'react-dom'] },
    optimizeDeps: { include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'] },
    logLevel: 'silent',
    plugins: [
      {
        name: 'material-compact-regression',
        enforce: 'pre',
        resolveId: (id) => (id === moduleId ? `\0${moduleId}` : undefined),
        load: (id) => (id === `\0${moduleId}` ? browserModule : undefined),
        configureServer(devServer) {
          devServer.middlewares.use(async (request, response, next) => {
            if (request.url !== '/__material-compact') return next()
            response.setHeader('Content-Type', 'text/html; charset=utf-8')
            response.end(
              await devServer.transformIndexHtml(
                request.url,
                `<!doctype html><html><body><script type="module" src="/@id/${moduleId}"></script></body></html>`,
              ),
            )
          })
        },
      },
    ],
    // Other work packages share this checkout. Their saves must not hot-reload an in-flight audit.
    server: { host: '127.0.0.1', port: 0, hmr: false },
  })
  const mainPath = join(temporaryDirectory, 'main.cjs')
  await writeFile(
    join(temporaryDirectory, 'preload.cjs'),
    `const {contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('__materialInput',point=>ipcRenderer.invoke('material-audit-input',point));`,
    'utf8',
  )
  await writeFile(
    mainPath,
    `
const {app,BrowserWindow,ipcMain}=require('electron');app.commandLine.appendSwitch('disable-gpu');
app.setPath('userData',process.env.HOODMAGIC_MATERIAL_PROFILE);
app.whenReady().then(async()=>{
 const window=new BrowserWindow({show:true,x:-10000,y:-10000,width:1000,height:900,webPreferences:{backgroundThrottling:false,preload:require('node:path').join(__dirname,'preload.cjs')}});
 ipcMain.handle('material-audit-input',async(event,point)=>{
   if(event.sender!==window.webContents)throw Error('Unexpected audit sender');
   window.webContents.focus();
   for(const type of ['mouseMove','mouseDown','mouseUp']){
     window.webContents.sendInputEvent({type,x:Math.round(point.x),y:Math.round(point.y),button:'left',...(type==='mouseMove'?{}:{clickCount:1})});
     await new Promise(resolve=>setTimeout(resolve,15));
   }
 });
 window.webContents.on('console-message',details=>process.stdout.write('MATERIAL_CONSOLE:'+details.message+'\\n'));
 window.webContents.on('render-process-gone',(_event,details)=>{process.stderr.write(JSON.stringify(details)+'\\n');app.exit(1)});
 await window.loadURL(process.env.HOODMAGIC_MATERIAL_URL);
 for(let n=0;n<200;n++){if(await window.webContents.executeJavaScript("typeof window.__runMaterialAudit==='function'"))break;await new Promise(r=>setTimeout(r,25))}
 process.stdout.write('MATERIAL_READY\\n');
 const result=await window.webContents.executeJavaScript('window.__runMaterialAudit()',true);
 process.stdout.write('MATERIAL_AUDIT:'+JSON.stringify(result)+'\\n');app.exit(0);
}).catch(error=>{process.stderr.write(String(error.stack||error)+'\\n');app.exit(1)});
`,
    'utf8',
  )
  try {
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string') throw new Error('Material audit port unavailable.')
    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(createRequire(import.meta.url)('electron') as string, [mainPath], {
        cwd: appRoot,
        env: {
          ...process.env,
          HOODMAGIC_MATERIAL_URL: `http://127.0.0.1:${address.port}/__material-compact`,
          HOODMAGIC_MATERIAL_PROFILE: join(temporaryDirectory, 'profile'),
        },
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let stdout = ''
      let stderr = ''
      const timeout = setTimeout(() => {
        child.kill()
        reject(new Error(`Material audit timeout: ${stdout}\n${stderr}`))
      }, 45_000)
      child.stdout.on('data', (chunk) => {
        stdout += String(chunk)
      })
      child.stderr.on('data', (chunk) => {
        stderr += String(chunk)
      })
      child.once('error', reject)
      child.once('close', (code) => {
        clearTimeout(timeout)
        if (code === 0) resolve(stdout)
        else reject(new Error(`Material audit exited ${code}: ${stderr}\n${stdout}`))
      })
    })
    const line = output.split(/\r?\n/u).find((value) => value.startsWith('MATERIAL_AUDIT:'))
    if (!line) throw new Error(`Material audit did not return results: ${output}`)
    const result = JSON.parse(line.slice('MATERIAL_AUDIT:'.length)) as MaterialAudit
    await writeFile(
      join(outputRoot, `material-${process.env.HOODMAGIC_MATERIAL_AUDIT_PHASE ?? 'green'}-behavior.json`),
      JSON.stringify(result, null, 2),
    )
    expect(Object.entries(result.checks).filter(([, passed]) => !passed)).toEqual([])
  } finally {
    await server.close()
  }
}, 60_000)
