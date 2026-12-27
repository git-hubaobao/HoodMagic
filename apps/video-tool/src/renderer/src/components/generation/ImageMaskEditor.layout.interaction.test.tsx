import { beforeAll, describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

type ImageEditorAudit = Readonly<{
  checks: Record<string, boolean>
  saved: readonly { prompt: string; parameters?: { modelConfigId: string; quality: string } }[]
  submitted: readonly { prompt: string; parameters?: { modelConfigId: string; quality: string } }[]
  geometry: readonly Record<string, unknown>[]
  minimum: readonly Record<string, unknown>[]
}>

const module = `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {ImageMaskEditor} from '/src/renderer/src/components/generation/ImageMaskEditor.tsx';
import {ModalSurface} from '/src/renderer/src/components/ModalSurface.tsx';
import {PopoverBoundaryProvider} from '/src/renderer/src/components/PopoverBoundaryContext.tsx';
import {SelectMenu} from '/src/renderer/src/components/SelectMenu.tsx';
import {MediaWindowEditToolbar} from '/src/renderer/src/features/mediaWindow/MediaWindowPresentation.tsx';
import {getCopy} from '/src/renderer/src/i18n/index.ts';
import '/src/renderer/src/features/mediaWindow/mediaWindow.css';
import '/src/renderer/src/features/mediaWorkspace/mediaWorkspace.css';
import {auditBridge as bridge,nextPaint as paint,waitForAudit as wait,clickAudit as click,auditButton as button,setAuditValue as value,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const copy={toolbarLabel:'Mask tools',brush:'Brush',eraser:'Eraser',brushSize:'Brush size',undo:'Undo',redo:'Redo',clear:'Clear',canvasLabel:'Edit image',promptLabel:'Prompt',cancel:'Cancel',submit:'Generate',submitting:'Submitting',saveDraft:'Save draft',savingDraft:'Saving',maskRequired:'Mask required',promptRequired:'Prompt required',imageLoadFailed:'Image load failed',maskTooLarge:'Mask too large',submitFailed:'Submit failed',select:'Select',fitCanvas:'Fit'};
const source='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#708890"/></svg>');
const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
let parameters={providerProfileId:'fixture',modelConfigId:'model-a',size:'1024x1024',quality:'auto',outputFormat:'png'};
let closeCalls=0,failSave=false,language='en',initialMask;const saved=[],submitted=[],checks={},geometry=[],minimum=[],boundaryRef={current:null};
const modelChoice=()=>({label:'Image model',value:parameters.modelConfigId,options:[{value:'model-a',label:'Model A'},{value:'model-b',label:'Model B'}],onChange:modelConfigId=>{parameters={...parameters,modelConfigId};render()}});
const render=(embedded=true)=>flushSync(()=>root.render(embedded
  ?h(ModalSurface,{open:true,portal:true,labelledBy:'audit-title',backdropClassName:'media-workspace-backdrop',surfaceClassName:'media-workspace-dialog',onClose:()=>closeCalls++},
    h('h2',{id:'audit-title',className:'media-workspace-dialog__accessible-title'},'Edit image'),
    h('div',{className:'media-workspace-dialog__body',ref:boundaryRef,onKeyDown:event=>event.stopPropagation()},
      h(PopoverBoundaryProvider,{boundaryRef},
        h('main',{className:'media-window'},
          h(MediaWindowEditToolbar,{kind:'image',title:'Image fixture',language,processing:false,downloadBusy:false,onLeave:()=>{},onDownload:()=>{},onClose:()=>closeCalls++}),
          h('div',{className:'media-window__editor'},editor('embedded'))))))
  :editor('modal')));
const editor=presentation=>h(ImageMaskEditor,{key:presentation,presentation,src:source,alt:'Source',initialMask,copy:{...getCopy(language).generate.messageStream.mediaViewer.maskedEdit,...copy,...(language==='zh'?{brush:'画笔',eraser:'橡皮擦',brushSize:'画笔大小',undo:'撤销',redo:'重做',clear:'清空',promptLabel:'提示词',submit:'生成',saveDraft:'保存草稿'}:{})},initialPrompt:'Initial',initialParameters:parameters,modelChoice:modelChoice(),
  parameterControls:h('div',{className:'workflow-node-parameter-row'},
    h(SelectMenu,{appearance:'text',ariaLabel:'Image size',value:parameters.size,options:[{value:'1024x1024',label:'1024x1024'}],onChange:()=>{}}),
    h(SelectMenu,{appearance:'text',ariaLabel:'Image quality',value:parameters.quality,options:[{value:'auto',label:'Auto'},{value:'high',label:'High'},{value:'low',label:'Low',disabled:true}],onChange:quality=>{parameters={...parameters,quality};render()}}),
    h(SelectMenu,{appearance:'text',ariaLabel:'Output format',value:parameters.outputFormat,options:[{value:'png',label:'PNG'}],onChange:()=>{}})),
  onCancel:()=>closeCalls++,onSaveDraft:async draft=>{if(failSave)throw Error('Fixture save failed');saved.push(draft)},onSubmit:async draft=>submitted.push(draft)});
const prompt=()=>document.querySelector('.image-mask-editor textarea');
const rawValue=(text)=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(prompt(),text);prompt().dispatchEvent(new Event('input',{bubbles:true}));};
const inside=(rect,bounds)=>rect.width>0&&rect.height>0&&rect.left>=bounds.left-1&&rect.right<=bounds.right+1&&rect.top>=bounds.top-1&&rect.bottom<=bounds.bottom+1;
const surfaceSnapshot=()=>{
  const p=prompt(),composer=p.closest('.media-composer'),dock=p.closest('.image-mask-editor__prompt-dock'),tools=document.querySelector('.image-mask-editor__control-row'),stage=document.querySelector('.image-mask-editor__stage');
  const workspace=getComputedStyle(stage).backgroundColor,composerBackground=getComputedStyle(composer).backgroundColor;
  const surfaceLayered=getComputedStyle(dock).backgroundColor===workspace&&getComputedStyle(tools).backgroundColor===workspace&&composerBackground!==workspace;
  const before={node:p,background:getComputedStyle(p).backgroundColor,padding:getComputedStyle(p).padding,width:p.getBoundingClientRect().width,height:p.getBoundingClientRect().height,composerBackground,composerPadding:getComputedStyle(composer).padding};
  p.focus();
  const focusStable=prompt()===before.node&&getComputedStyle(p).backgroundColor===before.background&&getComputedStyle(p).padding===before.padding&&p.getBoundingClientRect().width===before.width&&p.getBoundingClientRect().height===before.height&&getComputedStyle(composer).backgroundColor===before.composerBackground&&getComputedStyle(composer).padding===before.composerPadding;
  const borderless=[p,composer,dock,tools].every(element=>{const style=getComputedStyle(element);return ['borderTopWidth','borderRightWidth','borderBottomWidth','borderLeftWidth','outlineWidth'].every(key=>parseFloat(style[key])===0)&&style.boxShadow==='none'&&style.backgroundImage==='none'});
  const shortPlaceholder=p.placeholder===(language==='zh'?'描述修改内容':'Describe your changes');
  return {workspace,composerBackground,surfaceLayered,focusStable,borderless,shortPlaceholder};
};
const snapshot=()=>{const p=prompt(),stage=document.querySelector('.image-mask-editor__stage'),frame=document.querySelector('.image-mask-editor__frame'),canvas=document.querySelector('canvas'),tools=document.querySelector('[role=toolbar]'),composer=document.querySelector('.image-mask-editor .media-composer');
  checks.toolsBeforePrompt=!!(tools.compareDocumentPosition(p)&Node.DOCUMENT_POSITION_FOLLOWING);
  checks.parametersInComposer=!!document.querySelector('[aria-label="Image quality"]')?.closest('.media-composer__toolbar');
  checks.promptInPublicComposer=!!p.closest('.media-composer__prompt');
  checks.publicModelSelector=!!document.querySelector('.media-composer__model [aria-label="Image model"]');
  checks.onlyHostDialog=document.querySelectorAll('[role=dialog][aria-modal=true]').length===1&&document.querySelectorAll('.image-mask-editor [role=dialog]').length===0&&!document.querySelector('.image-mask-editor__close');
  const stageBounds=stage.getBoundingClientRect(),f=frame.getBoundingClientRect(),c=canvas.getBoundingClientRect();
  checks.actualRatio=Math.abs(f.width/f.height-640/360)<.01&&Math.abs(c.width-f.width)<1&&Math.abs(c.height-f.height)<1&&inside(f,stageBounds);
  const before={node:p,color:getComputedStyle(p).backgroundColor,padding:getComputedStyle(p).padding,composerColor:composer&&getComputedStyle(composer).backgroundColor};
  p.focus();checks.stableFocus=prompt()===before.node&&getComputedStyle(p).backgroundColor===before.color&&getComputedStyle(p).padding===before.padding&&(!composer||getComputedStyle(composer).backgroundColor===before.composerColor);
};
runRendererAudit(async()=>{
  render();await wait(()=>document.querySelector('.image-mask-editor img')?.naturalWidth===640,'source dimensions');await paint();snapshot();
  // Native Tab traverses the rendered tree, rather than a CSS-order approximation.
  prompt().focus();await bridge().input({type:'keyDown',keyCode:'Tab'});await bridge().input({type:'keyUp',keyCode:'Tab'});checks.promptTabsToModel=document.activeElement?.getAttribute('aria-label')==='Image model';
  const quality=document.querySelector('[aria-label="Image quality"]');await value(quality,'high');
  checks.qualityCommitted=quality.dataset.value==='high'&&!document.querySelector('.select-menu-popover');
  await click(quality);
  const menu=document.querySelector('.select-menu-popover');checks.illegalParameterDisabled=!!menu?.querySelector('[data-value="low"]')?.disabled;
  await bridge().input({type:'keyDown',keyCode:'Escape'});await bridge().input({type:'keyUp',keyCode:'Escape'});checks.leafEscape=!document.querySelector('.select-menu-popover')&&closeCalls===0;
  const model=document.querySelector('[aria-label="Image model"]');
  if(model)await value(model,'model-b');
  rawValue('Last character 最后字符😀');button('Save draft').click();await paint();
  checks.latestSave=saved.at(-1)?.prompt==='Last character 最后字符😀'&&saved.at(-1)?.parameters?.quality==='high'&&saved.at(-1)?.parameters?.modelConfigId==='model-b';
  failSave=true;rawValue('Keep after failure 保留');await click(button('Save draft'));checks.failedSaveRetains=prompt().value==='Keep after failure 保留'&&document.querySelector('[role=alert]')?.textContent==='Fixture save failed';failSave=false;
  await click(button('Brush'));const canvas=document.querySelector('canvas'),r=canvas.getBoundingClientRect();
  await bridge().input({type:'mouseMove',x:Math.round(r.left+r.width*.3),y:Math.round(r.top+r.height*.4)});
  await bridge().input({type:'mouseDown',button:'left',x:Math.round(r.left+r.width*.3),y:Math.round(r.top+r.height*.4)});
  await bridge().input({type:'mouseMove',x:Math.round(r.left+r.width*.65),y:Math.round(r.top+r.height*.5),modifiers:['leftButtonDown']});
  await bridge().input({type:'mouseUp',button:'left',x:Math.round(r.left+r.width*.65),y:Math.round(r.top+r.height*.5)});
  const context=canvas.getContext('2d'),alpha=()=>context.getImageData(0,0,canvas.width,canvas.height).data.some((v,i)=>i%4===3&&v>0);
  checks.brushWorks=alpha();await click(button('Undo'));checks.undoWorks=!alpha();await click(button('Redo'));checks.redoWorks=alpha();
  button('Brush').focus();await bridge().input({type:'keyDown',keyCode:'Z',modifiers:['control']});await bridge().input({type:'keyUp',keyCode:'Z',modifiers:['control']});checks.localKeyboardUndo=!alpha();
  await bridge().input({type:'keyDown',keyCode:'Z',modifiers:['control','shift']});await bridge().input({type:'keyUp',keyCode:'Z',modifiers:['control','shift']});checks.localKeyboardRedo=alpha();
  prompt().focus();const undoEvent=new KeyboardEvent('keydown',{key:'z',ctrlKey:true,bubbles:true,cancelable:true});prompt().dispatchEvent(undoEvent);checks.textUndoStaysNative=!undoEvent.defaultPrevented&&alpha();
  rawValue('Generate latest 生成末尾');await click(button('Generate'));
  await wait(()=>submitted.length===1&&document.querySelector('.image-mask-editor__generate')?.disabled===false,'mask PNG encoding and generation callback completed');
  checks.latestGenerate=submitted.length===1&&submitted[0].prompt==='Generate latest 生成末尾'&&submitted[0].parameters?.quality==='high'&&submitted[0].parameters?.modelConfigId==='model-b'&&submitted[0].width===640&&submitted[0].height===360&&submitted[0].maskBytes.byteLength>0;
  const savedCount=saved.length;await click(button('Save draft'));
  await wait(()=>saved.length===savedCount+1&&document.querySelector('.image-mask-editor__save')?.disabled===false,'mask PNG encoding and save callback completed');
  const maskedSave=saved.at(-1);checks.latestMaskSave=maskedSave.prompt==='Generate latest 生成末尾'&&maskedSave.parameters?.quality==='high'&&maskedSave.parameters?.modelConfigId==='model-b'&&maskedSave.width===640&&maskedSave.height===360&&maskedSave.maskBytes.byteLength>0;
  // Native mask export must retain a transparent selected region and opaque outside.
  if(submitted[0]){const image=await createImageBitmap(new Blob([submitted[0].maskBytes],{type:'image/png'}));const read=document.createElement('canvas');read.width=image.width;read.height=image.height;const ctx=read.getContext('2d');ctx.drawImage(image,0,0);const pixels=ctx.getImageData(0,0,read.width,read.height).data;checks.maskReadback=pixels.some((v,i)=>i%4===3&&v===0)&&pixels.some((v,i)=>i%4===3&&v===255);image.close();}
  for(const surface of [{width:1266,height:813,zoom:1},{width:1600,height:1000,zoom:1},{width:720,height:520,zoom:1},{width:1266,height:813,zoom:1.25},{width:1266,height:813,zoom:1.5}]){
    for(const theme of ['dark','light']){document.documentElement.dataset.theme=theme;await bridge().viewport(surface);await paint();
      const bounds=document.querySelector('.media-workspace-dialog').getBoundingClientRect(),frame=document.querySelector('.image-mask-editor__frame').getBoundingClientRect(),tools=document.querySelector('[role=toolbar]').getBoundingClientRect(),save=button('Save draft').getBoundingClientRect(),generate=button('Generate').getBoundingClientRect(),p=prompt(),composer=p.closest('.media-composer');
      const visible=inside(tools,bounds)&&inside(save,bounds)&&inside(generate,bounds)&&inside(frame,document.querySelector('.image-mask-editor__stage').getBoundingClientRect());
      geometry.push({surface,theme,visible,frame:frame.toJSON(),tools:tools.toJSON(),save:save.toJSON(),generate:generate.toJSON(),promptBackground:getComputedStyle(p).backgroundColor,...surfaceSnapshot()});
      await bridge().capture('image-editor-'+theme+'-'+surface.width+'-'+String(surface.zoom).replace('.',''));
    }
  }
  checks.controlsVisible=geometry.every(item=>item.visible);
  checks.surfaceLayered=geometry.every(item=>item.surfaceLayered);
  checks.focusGeometryStable=geometry.every(item=>item.focusStable);
  checks.borderless=geometry.every(item=>item.borderless);
  checks.shortPlaceholder=geometry.every(item=>item.shortPlaceholder);
  // Match the real minimum window with a hidden-overflow outer editor and a long prompt.
  for(language of ['en','zh'])for(const theme of ['dark','light']){
    render();document.documentElement.dataset.theme=theme;await bridge().viewport({width:980,height:640,zoom:1.5});await value(prompt(),('中文说明 / Long image editing prompt 😀\\n').repeat(24));await paint();
    const scroller=document.querySelector('.image-mask-editor__window'),editorBounds=document.querySelector('.media-window__editor').getBoundingClientRect(),controls=[document.querySelector('[role=toolbar]'),button(language==='zh'?'保存草稿':'Save draft'),button(language==='zh'?'生成':'Generate')],reached=[];
    for(const control of controls){control.scrollIntoView({block:'nearest'});await paint();reached.push(inside(control.getBoundingClientRect(),editorBounds));}
    const quality=document.querySelector('[aria-label="Image quality"]');quality.scrollIntoView({block:'nearest'});await click(quality);const menu=document.querySelector('.select-menu-popover'),boundary=boundaryRef.current.getBoundingClientRect();const popupBounded=!!menu&&inside(menu.getBoundingClientRect(),boundary);
    await bridge().input({type:'keyDown',keyCode:'Escape'});await bridge().input({type:'keyUp',keyCode:'Escape'});
    const hadScroll=scroller.scrollHeight>scroller.clientHeight,scrollable=getComputedStyle(scroller).overflowY==='auto'&&getComputedStyle(document.querySelector('.media-window__editor')).overflow==='hidden';
    minimum.push({language,theme,viewport:[innerWidth,innerHeight],reached,hadScroll,scrollable,popupBounded,editor:editorBounds.toJSON(),scrollHeight:scroller.scrollHeight,clientHeight:scroller.clientHeight,...surfaceSnapshot()});
    button(language==='zh'?'生成':'Generate').scrollIntoView({block:'nearest'});await paint();await bridge().capture('image-editor-minimum-150-'+theme+'-'+language);
  }
  checks.minimumReachable=minimum.every(item=>item.reached.every(Boolean)&&item.scrollable&&item.popupBounded);
  checks.minimumActuallyScrolled=minimum.some(item=>item.hadScroll);
  checks.shortPlaceholder=checks.shortPlaceholder&&minimum.every(item=>item.shortPlaceholder);
  const previous=closeCalls;prompt().focus();await bridge().input({type:'keyDown',keyCode:'Escape'});await bridge().input({type:'keyUp',keyCode:'Escape'});checks.hostOwnsEscape=closeCalls===previous+1;
  initialMask={base64:btoa(String.fromCharCode(...new Uint8Array(submitted[0].maskBytes))),mimeType:'image/png'};
  render(false);await wait(()=>document.querySelector('.image-mask-editor img')?.naturalWidth===640,'modal image');await paint();
  await wait(()=>{const restored=document.querySelector('canvas'),pixels=restored.getContext('2d').getImageData(0,0,restored.width,restored.height).data;return pixels.some((v,i)=>i%4===3&&v>0)},'restored mask selection');checks.restoredMaskWorks=true;
  const header=document.querySelector('.image-mask-editor__header');checks.modalTitleAndClose=!!header?.querySelector('h2')&&!!header?.querySelector('.image-mask-editor__close')&&!!(header.compareDocumentPosition(document.querySelector('.image-mask-editor__stage'))&Node.DOCUMENT_POSITION_FOLLOWING);
  flushSync(()=>root.unmount());host.remove();return {checks,saved:saved.map(({maskBytes,...draft})=>({...draft,...(maskBytes?{maskByteLength:maskBytes.byteLength}:{})})),submitted:submitted.map(({maskBytes,...draft})=>({...draft,maskByteLength:maskBytes.byteLength})),geometry,minimum};
});
`

describe('ImageMaskEditor integrated composer and native renderer behavior', () => {
  let audit: ImageEditorAudit

  beforeAll(async () => {
    const run = await runElectronRendererAudit<ImageEditorAudit>({
      label: 'image-editor-integrated-composer',
      module,
      width: 1266,
      height: 813,
      // Keep this 2D audit hidden while another agent owns the actual App.
      graphics: 'software',
      timeoutMs: 90_000,
    })
    audit = run.result
  }, 100_000)

  it('places tools before one public prompt/model/parameter/action composer in DOM and native Tab order', () => {
    for (const name of [
      'toolsBeforePrompt',
      'parametersInComposer',
      'promptInPublicComposer',
      'publicModelSelector',
      'promptTabsToModel',
      'modalTitleAndClose',
    ])
      expect(audit.checks[name], name).toBe(true)
  })

  it('leaves modal, Escape and focus ownership with the embedded parent while preserving legal parameters', () => {
    for (const name of ['onlyHostDialog', 'qualityCommitted', 'leafEscape', 'hostOwnsEscape', 'illegalParameterDisabled', 'stableFocus'])
      expect(audit.checks[name], name).toBe(true)
  })

  it('saves and generates the latest prompt/parameters/mask, retains failures and preserves brush history', () => {
    for (const name of [
      'latestSave',
      'failedSaveRetains',
      'latestGenerate',
      'latestMaskSave',
      'maskReadback',
      'restoredMaskWorks',
      'brushWorks',
      'undoWorks',
      'redoWorks',
      'localKeyboardUndo',
      'localKeyboardRedo',
      'textUndoStaysNative',
    ])
      expect(audit.checks[name], name).toBe(true)
  })

  it('keeps original-ratio media, its hit layer and major controls visible in both themes and application zooms', () => {
    expect(audit.checks.actualRatio).toBe(true)
    expect(audit.checks.controlsVisible).toBe(true)
    expect(audit.geometry).toHaveLength(10)
  })

  it('separates the local workspace and composer in both themes without borders or focus geometry changes', () => {
    for (const name of ['surfaceLayered', 'borderless', 'focusGeometryStable'])
      expect(audit.checks[name], name).toBe(true)
  })

  it('uses the concise localized image-edit placeholder without inserting it into saved or submitted text', () => {
    expect(audit.checks.shortPlaceholder).toBe(true)
    for (const draft of [...audit.saved, ...audit.submitted]) {
      expect(draft.prompt).not.toContain('描述修改内容')
      expect(draft.prompt).not.toContain('Describe your changes')
    }
  })

  it('keeps long-input tools and actions scroll-reachable inside the real minimum Host at 150% application zoom', () => {
    expect(audit.checks.minimumReachable).toBe(true)
    expect(audit.checks.minimumActuallyScrolled).toBe(true)
    expect(audit.minimum).toHaveLength(4)
  })
})
