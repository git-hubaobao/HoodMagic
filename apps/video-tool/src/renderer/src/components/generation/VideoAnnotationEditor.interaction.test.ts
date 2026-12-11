import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { expect, it } from 'vitest'

type ModeAudit = { checks: Record<string, boolean>; requests: unknown[] }
const appRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
const browserAuditModule = `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {VideoAdvancedEditor} from '/src/renderer/src/components/generation/VideoAdvancedEditor.tsx';
import {activeVideoAnnotationPromptBindings} from '@hoodmagic/video-core';
import {serializePromptMentionEditor,getPromptMentionSerializedSelection} from '/src/renderer/src/components/workflow/promptMentionEditorDom.ts';
import {parseVideoPromptMaterialMentionSegments} from '/src/renderer/src/components/workflow/videoPromptMaterialMentionModel.ts';
import '/src/renderer/src/styles/renderer.css';
window.__runCanvasModeAudit=async()=>{
 const report={checks:{},requests:[],nativeEvents:[],hostSaves:[]};window.__annotationReport=report;
 for(const type of ['pointerdown','pointerup','click','dblclick'])document.addEventListener(type,event=>report.nativeEvents.push({type,trusted:event.isTrusted,target:event.target.tagName}),true);
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 const image='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="1280" height="720" fill="#7ba7b7"/><circle cx="1000" cy="130" r="60" fill="#ffe5aa"/></svg>');
 const draft={prompt:'保持原镜头和另一只狗不变',annotationPrompt:{schemaVersion:1,bindings:[]},modelConfigId:'',source:{kind:'asset',assetId:'video'},duration:-1,resolution:'720p',aspectRatio:'adaptive',outputFormat:'mp4',direction:'forward',referenceAssetIds:['ordinary-image'],editRange:{startSeconds:0.25,endSeconds:3.75}};
 let portrait=false;const portraitImage='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="720" height="1280"><rect width="720" height="1280" fill="#131725"/><rect width="720" height="360" fill="#f8efd9"/></svg>');let captureCount=0,failSave=true,closed=0,keptEditing=0,lastDocument;const frames=new Map();
 const persist=async(request,snapshot)=>{report.requests.push(JSON.parse(JSON.stringify({...request,...snapshot})));if(failSave)throw Error('Disk failure');const reference={id:'doc',version:report.requests.length,sourceRevision:'rev'};lastDocument={schemaVersion:2,reference,source:draft.source,keyframes:request.keyframes.map(item=>({...item,description:item.description??'',frame:frames.get(item.frameId)}))};return reference};
 const api={
 captureVideoAnnotationFrame:async({timestamp})=>{const f={id:'frame-'+(++captureCount),sourceRevision:'rev',timestamp:Math.round(timestamp*1000)/1000,requestedTimestamp:timestamp,width:portrait?720:1280,height:portrait?1280:720,durationSeconds:4,previewUrl:portrait?portraitImage:image};frames.set(f.id,f);return f},
 loadVideoAnnotationDocument:async()=>lastDocument,
 saveVideoAnnotationDocument:request=>persist(request),
 saveVideoAnnotationSnapshot:(request,snapshot)=>persist(request,snapshot)};
 const props={draft,contextKey:'chat-a',previewUrl:'',annotationEnabled:false,chinese:true,api,closeOnSave:false,onSave:async value=>{report.host=value;report.hostSaves.push(value)},onGenerate:()=>{throw Error('Local save must not generate')},parameterControls:()=>h('span',null,'GENERATION PARAMETER SENTINEL'),onClose:()=>{closed++},onKeepEditing:()=>{keptEditing++}};
 const settle=()=>new Promise(r=>setTimeout(r,60));
 const render=async p=>{flushSync(()=>root.render(h(VideoAdvancedEditor,p)));await settle()};
 const button=label=>{const b=[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')===label||b.textContent===label);if(!b)throw Error('Missing '+label);return b};
 const pointer=async(el,count=1)=>{const b=el.getBoundingClientRect(),x=Math.round(b.left+b.width/2),y=Math.round(b.top+b.height/2);if(!b.width||!b.height)throw Error('Hidden target');await window.auditPointer([{type:'mouseMove',x,y},{type:'mouseDown',button:'left',clickCount:count,x,y},{type:'mouseUp',button:'left',clickCount:count,x,y}]);await settle()};
 const click=async label=>pointer(button(label));
 const value=async(el,v)=>{if(el.isContentEditable){el.textContent=v;el.dispatchEvent(new Event('input',{bubbles:true}));await settle();return;}Object.getOwnPropertyDescriptor(el instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set.call(el,v);el.dispatchEvent(new Event('input',{bubbles:true}));await settle()};
 const drag=async(x1,y1,x2,y2)=>{const r=document.querySelector('.video-annotation-canvas').getBoundingClientRect();await window.auditPointer([{type:'mouseMove',x:Math.round(r.left+x1*r.width),y:Math.round(r.top+y1*r.height)},{type:'mouseDown',button:'left',clickCount:1,x:Math.round(r.left+x1*r.width),y:Math.round(r.top+y1*r.height)},...Array.from({length:8},(_,i)=>({type:'mouseMove',button:'left',modifiers:['leftButtonDown'],x:Math.round(r.left+(x1+(x2-x1)*(i+1)/8)*r.width),y:Math.round(r.top+(y1+(y2-y1)*(i+1)/8)*r.height)})),{type:'mouseUp',button:'left',clickCount:1,x:Math.round(r.left+x2*r.width),y:Math.round(r.top+(y2)*r.height)}]);await settle()};
 const input=()=>document.querySelector('[aria-label="标注文字"]');
 const prompt=()=>document.querySelector('.unified-video-prompt-editor__body');
 const promptValue=()=>serializePromptMentionEditor(prompt());
 const plainPrompt=()=>parseVideoPromptMaterialMentionSegments(promptValue()).filter(segment=>segment.type==='text').map(segment=>segment.text).join('');
 const tag=(index=0)=>prompt().querySelectorAll('[data-video-frame-reference]')[index];
 const appendPrompt=async text=>{const field=prompt();field.focus();const range=document.createRange();range.selectNodeContents(field);range.collapse(false);getSelection().removeAllRanges();getSelection().addRange(range);await window.auditText(text);await settle()};
 const replacePromptTail=async text=>{const field=prompt(),tail=field.lastChild;if(tail?.nodeType!==Node.TEXT_NODE)throw Error('Expected ordinary prompt text after the reference');tail.textContent=text;field.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:text}));await settle()};
 await render(props);
 report.checks.localOnly=!document.querySelector('[aria-label="输出格式"]')&&!document.querySelector('[aria-label="添加额外素材"]')&&!document.body.textContent.includes('GENERATION PARAMETER SENTINEL')&&![...document.querySelectorAll('button')].some(b=>b.textContent==='生成');
 report.checks.fullHostPromptSaveable=promptValue()===draft.prompt&&!button('保存').disabled&&document.querySelectorAll('[contenteditable="true"]').length===1&&!document.querySelector('[data-annotation-description]');
 report.checks.noAutomaticCapture=captureCount===0;
 await value(document.querySelector('[aria-label="视频时间定位"]'),'0.750');await click('矩形');await drag(.1,.12,.42,.4);
 report.checks.noModelNeeded=!button('文字').disabled&&captureCount===1;
 report.checks.automaticSelection=document.querySelector('[aria-label="选择"]').getAttribute('aria-pressed')==='true';
 report.checks.rectangle=document.querySelectorAll('[data-annotation-id] rect[fill="transparent"]').length===1;
 await drag(.2,.2,.3,.25);report.checks.move=Number(document.querySelector('[data-annotation-id] rect[fill="transparent"]').getAttribute('x'))>200;
 await drag(.52,.45,.66,.55);report.checks.resize=Number(document.querySelector('[data-annotation-id] rect[fill="transparent"]').getAttribute('width'))>500;
 await click('画笔');await drag(.12,.7,.35,.8);await click('箭头');await drag(.6,.7,.8,.5);
 await click('文字');await drag(.55,.12,.55,.12);
 const inputRect=input().getBoundingClientRect(),canvasRect=document.querySelector('.video-annotation-canvas').getBoundingClientRect();
 report.checks.inPlaceText=Math.abs(inputRect.left-(canvasRect.left+canvasRect.width*.55))<3&&Math.abs(inputRect.top-(canvasRect.top+canvasRect.height*.12))<3&&input().placeholder==='输入文字'&&inputRect.width<canvasRect.width*.45;
 await value(input(),'把项圈改成红色');
 report.checks.toolsAvailableDuringText=!button('箭头').disabled&&!button('矩形').disabled&&!button('添加至输入框').disabled;
 await window.auditSurface({width:1100,height:850,zoom:1,name:'inplace-text'});
 await click('箭头');report.checks.switchCommitsOnce=!input()&&document.querySelector('.video-annotation-canvas text').textContent==='把项圈改成红色'&&button('箭头').getAttribute('aria-pressed')==='true';
 await click('撤销标注');report.checks.undoText=!document.querySelector('.video-annotation-canvas text');await click('重做标注');report.checks.redoText=!!document.querySelector('.video-annotation-canvas text');
 await click('选择');
 const text=document.querySelector('.video-annotation-canvas text'),box=text.getBoundingClientRect(),x=Math.round(box.left+box.width/2),y=Math.round(box.top+box.height/2);
 const eventStart=report.nativeEvents.length;
 await window.auditPointer([{type:'mouseMove',x,y},{type:'mouseDown',button:'left',clickCount:1,x,y},{type:'mouseUp',button:'left',clickCount:1,x,y},{type:'mouseDown',button:'left',clickCount:2,x,y},{type:'mouseUp',button:'left',clickCount:2,x,y}]);await settle();
 report.checks.realDoubleClick=!!input()&&report.nativeEvents.slice(eventStart).some(e=>e.type==='dblclick'&&e.trusted)&&report.nativeEvents.slice(eventStart).filter(e=>e.type==='pointerdown'&&e.trusted).length===2;
 await value(input(),'中文第一行\\n第二行');await window.auditPointer([{type:'keyDown',keyCode:'Enter',modifiers:['control']},{type:'keyUp',keyCode:'Enter',modifiers:['control']}]);await settle();
 report.checks.multiline=document.querySelectorAll('.video-annotation-canvas text tspan').length===2&&!input();
 await click('文字');report.checks.textToolReopensSelected=!!input();
 await value(input(),'再次编辑');await click('矩形');await click('选择');await drag(.9,.9,.9,.9);
 await click('文字');if(!input())await pointer(document.querySelector('.video-annotation-canvas text'));report.checks.existingTextHit=!!input()&&input().value==='再次编辑';
 await value(input(),'正在组');input().dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
 // Programmatic click deliberately keeps the simulated composition open; native
 // IME behavior requires a separate Windows IME check and is not asserted here.
 button('箭头').click();await settle();report.checks.compositionDefersTool=!!input()&&button('箭头').getAttribute('aria-pressed')!=='true';
 await value(input(),'正在组合完成');input().dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'完成'}));await settle();await settle();
 report.checks.compositionFlushesOnce=!input()&&document.querySelector('.video-annotation-canvas text').textContent==='正在组合完成'&&button('箭头').getAttribute('aria-pressed')==='true';
 await click('文字');if(!input())await pointer(document.querySelector('.video-annotation-canvas text'));await value(input(),'保留最后');await window.auditPointer([{type:'char',keyCode:'X'}]);await settle();
 // Save remains reachable so unadded content has an explicit decision path.
 // It must flush the final text into the working frame, not persist or stage it.
 report.checks.unconfirmedSaveReachable=!button('保存').disabled;
 await click('保存');
 const decision=()=>document.querySelector('.video-annotation-working-notice[role="alertdialog"][aria-modal="true"][data-window-close-decision]');
 const unstaged=()=>report.requests.length===0&&report.hostSaves.length===0&&closed===0&&captureCount===1&&document.querySelectorAll('[data-entry-id]').length===0;
 const unconfirmedCanvas=document.querySelector('.video-annotation-canvas'),unconfirmedDrawing=unconfirmedCanvas.innerHTML;
 const drawingState=()=>{
  const canvas=document.querySelector('.video-annotation-canvas');if(!canvas)return null;
  const rect=canvas.getBoundingClientRect(),box=canvas.viewBox.baseVal,scale=rect.width/box.width;
  const image=canvas.parentElement.querySelector('img'),imageRect=image.getBoundingClientRect();
  const attributes=(element,excluded=[])=>[...element.attributes].filter(attribute=>!excluded.includes(attribute.name)).map(attribute=>[attribute.name,attribute.value]);
  return {viewBox:canvas.getAttribute('viewBox'),frameSource:image.src,frameRect:imageRect.toJSON(),canvasRect:rect.toJSON(),scale,
   aligned:['left','top','right','bottom'].every(edge=>Math.abs(rect[edge]-imageRect[edge])<=1),
   objects:[...canvas.querySelectorAll(':scope > g[data-annotation-id]')].filter(group=>group.style.pointerEvents==='all').map(group=>({
    id:group.dataset.annotationId,color:group.getAttribute('stroke'),width:group.getAttribute('stroke-width'),
    visible:[...group.children].filter(child=>child.getAttribute('stroke')!=='transparent').map(child=>({tag:child.tagName,attributes:attributes(child,['style']),text:child.tagName==='text'?child.textContent:undefined}))
   })),
   hitLayers:[...canvas.querySelectorAll('[stroke="transparent"]')].map(element=>({
    geometry:{tag:element.tagName,attributes:attributes(element,['stroke-width','style'])},
    width:Number(element.getAttribute('stroke-width')),expectedWidth:Math.max(Number(element.parentElement.getAttribute('stroke-width')),12/scale),
    screenWidth:Number(element.getAttribute('stroke-width'))*scale,html:element.outerHTML
   })),
   focusDecorations:[...canvas.querySelectorAll(':scope > g[data-annotation-id]')].filter(group=>group.style.pointerEvents!=='all').map(group=>group.outerHTML),html:canvas.innerHTML
  };
 };
 const baselineDrawing=drawingState();
 const decisionState=(expectedKeeps)=>{
  const canvas=document.querySelector('.video-annotation-canvas'),editor=document.querySelector('.video-advanced-editor'),active=document.activeElement,drawing=drawingState(),selection=getSelection();
  const checks={decisionClosed:!decision(),keepEditingOnce:keptEditing===expectedKeeps,unstaged:unstaged(),
   editorStillOpen:!!editor&&editor.getAttribute('role')==='dialog',sameCanvas:canvas===unconfirmedCanvas,
   frameUnchanged:!!drawing&&drawing.frameSource===baselineDrawing.frameSource&&drawing.viewBox===baselineDrawing.viewBox,
   frameAligned:drawing?.aligned===true,visibleDrawingUnchanged:JSON.stringify(drawing?.objects)===JSON.stringify(baselineDrawing.objects),
   hitGeometryUnchanged:JSON.stringify(drawing?.hitLayers.map(layer=>layer.geometry))===JSON.stringify(baselineDrawing.hitLayers.map(layer=>layer.geometry)),
   // The fitted CSS width is subpixel-quantized; tolerate at most .05 screen
   // pixels, not changes to any authored geometry or serialized object.
   hitWidthsValid:!!drawing?.hitLayers.length&&drawing.hitLayers.every(layer=>Math.abs(layer.width-layer.expectedWidth)*drawing.scale<=.05&&layer.screenWidth>=12-.05),
   focusReturnedToInput:active===prompt()&&prompt().contains(selection?.anchorNode)&&selection?.isCollapsed===true
  };
  return{checks,keptEditing,expectedKeeps,requests:report.requests.length,hostSaves:report.hostSaves.length,closed,captureCount,
   entryCount:document.querySelectorAll('[data-entry-id]').length,editorRole:editor?.getAttribute('role'),htmlUnchanged:canvas?.innerHTML===unconfirmedDrawing,
   active:active?.outerHTML,selection:{anchor:selection?.anchorNode?.parentElement?.outerHTML,anchorOffset:selection?.anchorOffset,collapsed:selection?.isCollapsed},drawing};
 };
 report.unconfirmedDecisions={baseline:baselineDrawing};
 report.checks.saveBlocksUnconfirmed=!!decision()&&decision().contains(document.activeElement)&&unstaged()&&!input()&&unconfirmedCanvas.querySelector('text').textContent==='保留最后X';
 await window.auditPointer([{type:'keyDown',keyCode:'Escape'},{type:'keyUp',keyCode:'Escape'}]);await settle();
 report.unconfirmedDecisions.escape=decisionState(1);
 // Only screen-space hit widths and focus decorations may adapt when the
 // decision root releases space. Visible geometry and authored data may not.
 report.checks.unconfirmedEscapeKeepsWorking=Object.values(report.unconfirmedDecisions.escape.checks).every(Boolean);
 await window.auditSurface({width:1100,height:850,zoom:1,name:'unconfirmed-escape-diagnostic'});
 await click('保存');const refocusedDecision=decision();
 await pointer(refocusedDecision.querySelectorAll('button')[1]);
 report.unconfirmedDecisions.keepEditing=decisionState(2);
 report.checks.unconfirmedKeepEditingKeepsWorking=Object.values(report.unconfirmedDecisions.keepEditing.checks).every(Boolean);
 await window.auditSurface({width:1100,height:850,zoom:1,name:'unconfirmed-keep-editing-diagnostic'});
 const beforeAddPrompt=promptValue(),beforeAddSelection=getPromptMentionSerializedSelection(prompt()),insertStart=beforeAddSelection?.start??beforeAddPrompt.length,insertEnd=beforeAddSelection?.end??insertStart;
 await click('添加至输入框');
 const addedHost=prompt(),addedReference=tag(),addedEntryId=addedReference.dataset.entryId,addedMarker=addedReference.dataset.marker;
 const addedPrompt=beforeAddPrompt.slice(0,insertStart)+addedMarker+beforeAddPrompt.slice(insertEnd);
 report.checks.addLocal=report.requests.length===0&&report.hostSaves.length===0&&!document.querySelector('.video-annotation-canvas')&&prompt().querySelectorAll('[data-video-frame-reference]').length===1&&!!addedEntryId&&document.activeElement===addedHost&&addedHost.contains(getSelection()?.anchorNode)&&getSelection().isCollapsed&&promptValue()===addedPrompt&&getPromptMentionSerializedSelection(addedHost)?.start===insertStart+addedMarker.length;
 await click('保存');report.checks.saveFailureKeepsWorking=closed===0&&!!document.querySelector('[role=alert]')&&prompt()===addedHost&&promptValue()===addedPrompt;
 const serializedObjects=report.requests.at(-1).keyframes[0].objects,frameBox=baselineDrawing.viewBox.split(' ').map(Number),short=Math.min(frameBox[2],frameBox[3]);
 const near=(a,b)=>Math.abs(a-b)<1e-7;
 const serializedMatchesVisible=(object,observed)=>{
  if(!object||object.id!==observed.id||object.color!==observed.color||!near(object.width*short,Number(observed.width)))return false;
  const primitive=observed.visible[0],attrs=Object.fromEntries(primitive.attributes),point=object.points[0],end=object.points[1];
  if(object.type==='rectangle')return primitive.tag==='rect'&&near(Number(attrs.x),Math.min(point.x,end.x)*frameBox[2])&&near(Number(attrs.y),Math.min(point.y,end.y)*frameBox[3])&&near(Number(attrs.width),Math.abs(end.x-point.x)*frameBox[2])&&near(Number(attrs.height),Math.abs(end.y-point.y)*frameBox[3]);
  if(object.type==='brush'){const points=attrs.points.split(' ').map(pair=>pair.split(',').map(Number));return primitive.tag==='polyline'&&points.length===object.points.length&&points.every((p,index)=>near(p[0],object.points[index].x*frameBox[2])&&near(p[1],object.points[index].y*frameBox[3]));}
  if(object.type==='arrow')return primitive.tag==='line'&&near(Number(attrs.x1),point.x*frameBox[2])&&near(Number(attrs.y1),point.y*frameBox[3])&&near(Number(attrs.x2),end.x*frameBox[2])&&near(Number(attrs.y2),end.y*frameBox[3]);
  if(object.type==='text')return primitive.tag==='text'&&primitive.text===object.text&&near(Number(attrs.x),point.x*frameBox[2])&&near(Number(attrs.y),point.y*frameBox[3]+object.fontSize*short)&&near(Number(attrs['font-size']),object.fontSize*short);
  return false;
 };
 report.unconfirmedDecisions.serializedObjects=serializedObjects;
 report.checks.unconfirmedObjectsMatchSerializedModel=serializedObjects.length===baselineDrawing.objects.length&&baselineDrawing.objects.every(observed=>serializedMatchesVisible(serializedObjects.find(object=>object.id===observed.id),observed));
 report.checks.saveCommitsLastCharacter=report.requests.at(-1).keyframes[0].objects.find(o=>o.type==='text').text==='保留最后X';
 failSave=false;await click('保存');report.checks.savedAfterMain=report.host.annotationDocument.id==='doc';
 report.checks.hostFieldsPreserved=plainPrompt()===draft.prompt&&report.host.prompt===report.requests.at(-1).prompt&&JSON.stringify(report.host.annotationPrompt)===JSON.stringify(report.requests.at(-1).annotationPrompt)&&report.host.annotationPrompt.bindings[0].entryId===addedEntryId&&JSON.stringify(report.host.referenceAssetIds)===JSON.stringify(draft.referenceAssetIds)&&JSON.stringify(report.host.editRange)===JSON.stringify(draft.editRange);
 report.checks.typesSerialized=report.requests.at(-1).keyframes[0].objects.map(o=>o.type).sort().join(',')==='arrow,brush,rectangle,text';
 await appendPrompt('第一帧说明');await click('保存');const firstEntry=report.requests.at(-1).keyframes[0].entryId,firstPrompt=promptValue();
 await value(document.querySelector('[aria-label="视频时间定位"]'),'1.375');await click('选择');await click('添加至输入框');const secondMarker=tag(1).dataset.marker;await appendPrompt('第二帧只写描述');
 await click('保存');const continuousPrompt=firstPrompt+secondMarker+'第二帧只写描述';
 report.checks.referenceOnlyFrame=report.requests.at(-1).keyframes.length===2&&report.requests.at(-1).keyframes[1].objects.length===0&&report.requests.at(-1).prompt===continuousPrompt&&activeVideoAnnotationPromptBindings(report.host.prompt,report.host.annotationPrompt).length===2&&report.requests.at(-1).keyframes.every(entry=>!Object.hasOwn(entry,'description'));
 report.checks.stableEntryId=report.requests.at(-1).keyframes[0].entryId===firstEntry;
 await pointer(tag());report.checks.continuousPromptSurvivesNavigation=promptValue()===continuousPrompt&&tag().dataset.entryId===firstEntry&&tag(1).dataset.marker===secondMarker&&document.querySelectorAll('[contenteditable="true"]').length===1;report.checks.nonzeroFrames=lastDocument.keyframes.every(item=>item.frame.timestamp>0);
 await render({...props,initialFrameId:lastDocument.keyframes[1].frame.id,frameSelectionRevision:1});await settle();report.checks.externalFrameNavigation=document.querySelector('.video-annotation-frame img').src===lastDocument.keyframes[1].frame.previewUrl&&document.querySelectorAll('[data-annotation-id]').length===0;
 await pointer(tag());await render({...props,initialFrameId:lastDocument.keyframes[1].frame.id,frameSelectionRevision:2});await settle();report.checks.repeatedFrameNavigation=document.querySelectorAll('[data-annotation-id]').length===0;
 await pointer(tag());
 await click('选择');const before=document.querySelector('[data-annotation-id] rect[fill="transparent"]').getAttribute('x'),rr=document.querySelector('.video-annotation-canvas').getBoundingClientRect();
 await window.auditPointer([{type:'mouseDown',button:'left',clickCount:1,x:Math.round(rr.left+.3*rr.width),y:Math.round(rr.top+.25*rr.height)},{type:'mouseMove',button:'left',modifiers:['leftButtonDown'],x:Math.round(rr.left+.4*rr.width),y:Math.round(rr.top+.3*rr.height)}]);
 document.querySelector('.video-annotation-canvas').dispatchEvent(new PointerEvent('pointercancel',{bubbles:true,pointerId:1}));await settle();await window.auditPointer([{type:'mouseUp',button:'left',clickCount:1,x:Math.round(rr.left+.4*rr.width),y:Math.round(rr.top+.3*rr.height)}]);
 report.checks.pointerCancelRestores=document.querySelector('[data-annotation-id] rect[fill="transparent"]').getAttribute('x')===before&&!button('文字').disabled;
 await click('文字');if(!input())await pointer(document.querySelector('.video-annotation-canvas text'));await value(input(),'');await click('完成');report.checks.emptyTextDeletes=!document.querySelector('.video-annotation-canvas text');
 await click('撤销标注');report.checks.emptyTextDeleteUndo=!!document.querySelector('.video-annotation-canvas text');
 await click('文字');if(!input())await pointer(document.querySelector('.video-annotation-canvas text'));await value(input(),'丢弃这次修改');await window.auditPointer([{type:'keyDown',keyCode:'Escape'},{type:'keyUp',keyCode:'Escape'}]);await settle();report.checks.escapeRestoresText=!input()&&document.querySelector('.video-annotation-canvas text').textContent==='保留最后X'&&!!document.querySelector('[role=dialog]');
 await click('文字');if(!input())await pointer(document.querySelector('.video-annotation-canvas text'));await value(input(),'组合中');input().dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
 const beforeCompositionSave=report.requests.length;button('添加至输入框').click();await settle();report.checks.compositionDefersSave=report.requests.length===beforeCompositionSave&&!!input();
 await value(input(),'组合最后字');input().dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'最后字'}));await settle();await settle();
 const addStayedLocal=report.requests.length===beforeCompositionSave&&!input();await click('保存');report.checks.compositionSaveOnce=addStayedLocal&&report.requests.length===beforeCompositionSave+1&&report.requests.at(-1).keyframes.find(entry=>entry.entryId===firstEntry)?.objects.find(o=>o.type==='text')?.text==='组合最后字'&&report.requests.at(-1).prompt===continuousPrompt&&tag().dataset.entryId===firstEntry&&tag(1).dataset.marker===secondMarker;
 await appendPrompt('正文组合中');prompt().dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));const beforePromptSave=report.requests.length;button('保存').click();await settle();report.checks.promptCompositionDefersSave=report.requests.length===beforePromptSave;
 await replacePromptTail('正文最后字');prompt().dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'最后字'}));await settle();await settle();report.checks.promptCompositionSaveOnce=report.requests.length===beforePromptSave+1&&report.requests.at(-1).prompt===promptValue()&&report.host.prompt.endsWith('正文最后字')&&activeVideoAnnotationPromptBindings(report.host.prompt,report.host.annotationPrompt).length===2;
 await window.auditSurface({width:1100,height:850,zoom:1,name:'multiframe'});
 report.checks.responsiveControls=true;
 for(const surface of [{width:1200,height:850,zoom:1.25,name:'light-125',theme:'light'},{width:900,height:700,zoom:1.5,name:'narrow-150'},{width:650,height:600,zoom:1,name:'narrow'}]){
  document.documentElement.dataset.theme=surface.theme??'dark';await window.auditSurface(surface);await settle();const fits=el=>{const r=el.getBoundingClientRect();return r.left>=0&&r.top>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1};report.checks.responsiveControls&&=fits(button('保存'))&&fits(document.querySelector('.video-advanced-editor__tools'));
 }
 await window.auditSurface({width:1100,height:850,zoom:1,name:'before-delete'});
 const textBeforeDelete=plainPrompt();for(let index=0;index<2;index++){const field=prompt(),range=document.createRange();field.focus();range.selectNode(tag());getSelection().removeAllRanges();getSelection().addRange(range);await window.auditPointer([{type:'keyDown',keyCode:'Delete'},{type:'keyUp',keyCode:'Delete'}]);await settle();}await click('保存');
 report.checks.lastReferenceDeletionPreservesText=prompt().querySelectorAll('[data-video-frame-reference]').length===0&&activeVideoAnnotationPromptBindings(report.host.prompt,report.host.annotationPrompt).length===0&&report.host.prompt===textBeforeDelete&&report.requests.at(-1).prompt===textBeforeDelete&&report.host.referenceAssetIds[0]==='ordinary-image'&&prompt().contentEditable==='true';
 const beforeCancel=report.requests.length;await click('关闭');report.checks.cancelDoesNotPersist=report.requests.length===beforeCancel&&closed===1;
 portrait=true;await render({...props,key:'portrait',chinese:false});await click('Text');await drag(.97,.94,.97,.94);const edge=document.querySelector('[aria-label="Annotation text"]');await value(edge,'Edge');
 const edgeBox=edge.getBoundingClientRect(),stageBox=document.querySelector('.video-annotation-canvas').getBoundingClientRect();
 report.checks.portraitEdgeCoordinates=Math.abs(edgeBox.left-(stageBox.left+.97*stageBox.width))<3&&Math.abs(edgeBox.top-(stageBox.top+.94*stageBox.height))<3;
 await window.auditSurface({width:1100,height:850,zoom:1,name:'portrait-edge-dark'});
 await click('Add to input');await click('Save');report.checks.portraitSave=report.requests.at(-1).keyframes[0].objects[0].text==='Edge';
 await click('Select');await drag(.5,.5,.5,.5);await click('Text');await drag(.01,.01,.01,.01);await value(document.querySelector('[aria-label="Annotation text"]'),'Top');document.documentElement.dataset.theme='light';await window.auditSurface({width:1100,height:850,zoom:1,name:'portrait-top-light'});
 const done=button('Done').getBoundingClientRect();report.checks.edgeActionReachable=done.top>=0&&done.bottom<=innerHeight&&done.left>=0&&done.right<=innerWidth;
 await value(document.querySelector('[aria-label="Annotation text"]'),'Keep this unsaved text');await render({...props,key:'portrait',contextKey:'changed-target',chinese:false});
 report.checks.targetChangePreservesLocal=!!document.querySelector('[aria-label="Annotation text"]')&&document.querySelector('[aria-label="Annotation text"]').value==='Keep this unsaved text'&&button('Save').disabled&&document.querySelector('[role="alert"]').textContent.includes('source or editing target changed');
 root.unmount();host.remove();return report;
};
`

const runBrowserAudit = async (): Promise<ModeAudit> => {
  const moduleId = 'virtual:hoodmagic-canvas-operation-ui-audit.tsx'
  const resolvedModuleId = `\0${moduleId}`
  const temporaryRoot = join(appRoot, '..', '..', 'tmp', 'renderer-tests')
  await mkdir(temporaryRoot, { recursive: true })
  const temporaryDirectory = await mkdtemp(join(temporaryRoot, 'canvas-operation-ui-audit-'))
  const evidenceDirectory = join(
    appRoot,
    '..',
    '..',
    'output',
    'video-edit-unified-prompt-repair-2026-10-12',
    'updated-advanced-editor',
    basename(temporaryDirectory),
  )
  await mkdir(evidenceDirectory, { recursive: true })
  console.info('[renderer audit]', evidenceDirectory)
  const server = await createServer({
    cacheDir: join(temporaryDirectory, 'vite-cache'),
    configFile: false,
    root: appRoot,
    logLevel: 'silent',
    plugins: [
      {
        name: 'hoodmagic-canvas-operation-ui-audit',
        enforce: 'pre',
        handleHotUpdate() {
          return []
        },
        resolveId(id) {
          return id === moduleId ? resolvedModuleId : undefined
        },
        load(id) {
          return id === resolvedModuleId ? browserAuditModule : undefined
        },
        configureServer(devServer) {
          devServer.middlewares.use(async (request, response, next) => {
            if (request.url?.split('?', 1)[0] !== '/__canvas-operation-ui-audit') {
              next()
              return
            }
            const html = await devServer.transformIndexHtml(
              request.url ?? '/__canvas-operation-ui-audit',
              `<!doctype html><html><body><script type="module" src="/@id/${moduleId}"></script></body></html>`,
            )
            response.statusCode = 200
            response.setHeader('Content-Type', 'text/html; charset=utf-8')
            response.end(html)
          })
        },
      },
    ],
    server: { host: '127.0.0.1', port: 0, strictPort: false },
  })
  const mainPath = join(temporaryDirectory, 'main.cjs')
  const userDataPath = join(temporaryDirectory, 'user-data')
  const mainSource = `
const { app, BrowserWindow, ipcMain } = require("electron");
app.commandLine.appendSwitch("disable-gpu");
app.setPath("userData", process.env.HOODMAGIC_CANVAS_OPERATION_UI_AUDIT_USER_DATA);
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: true, x:20,y:20,width:1100,height:850, webPreferences: { backgroundThrottling: false, preload:require("path").join(__dirname,"preload.cjs") } });
  ipcMain.handle("audit-pointer",async(_event,events)=>{window.focus();window.webContents.focus();for(const event of events){window.webContents.sendInputEvent(event);await new Promise(r=>setTimeout(r,15));}});
  ipcMain.handle("audit-text",(_event,text)=>window.webContents.insertText(text));
  ipcMain.handle("audit-surface",async(_event,surface)=>{window.setContentSize(surface.width,surface.height);window.webContents.setZoomFactor(surface.zoom);await new Promise(r=>setTimeout(r,100));const directory=${JSON.stringify(evidenceDirectory)};await require('fs').promises.mkdir(directory,{recursive:true});await require('fs').promises.writeFile(require('path').join(directory,surface.name+'.png'),(await window.webContents.capturePage()).toPNG());return true;});
  const diagnostics = [];
  window.webContents.on("console-message", (details) => diagnostics.push(details.message));
  await window.loadURL(process.env.HOODMAGIC_CANVAS_OPERATION_UI_AUDIT_URL);
  let ready = "undefined";
  for (let attempt = 0; attempt < 200; attempt += 1) {
    ready = await window.webContents.executeJavaScript("typeof window.__runCanvasModeAudit", true);
    if (ready === "function") break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  if (ready !== "function") throw new Error("Chat mode audit did not initialize: " + diagnostics.join(" | "));
  const result = await window.webContents.executeJavaScript("window.__runCanvasModeAudit().catch(error => ({ ...window.__annotationReport, events: window.__annotationEvents, error: String(error), stack: error.stack, body: document.body.innerText, frame: document.querySelector('.video-annotation-frame')?.outerHTML, tools: document.querySelector('.video-advanced-editor__tools')?.outerHTML }))", true);
  await require('fs').promises.writeFile(require('path').join(${JSON.stringify(evidenceDirectory)},'result.json'),JSON.stringify({...result,diagnostics},null,2));
  process.stdout.write("HOODMAGIC_CANVAS_OPERATION_UI_AUDIT:" + JSON.stringify({...result,diagnostics}) + "\\n");
  app.exit(0);
}).catch((error) => { process.stderr.write(String(error?.stack ?? error) + "\\n"); app.exit(1); });
`
  try {
    await writeFile(mainPath, mainSource, 'utf8')
    await writeFile(
      join(temporaryDirectory, 'preload.cjs'),
      'const {contextBridge,ipcRenderer}=require("electron");contextBridge.exposeInMainWorld("auditPointer",events=>ipcRenderer.invoke("audit-pointer",events));contextBridge.exposeInMainWorld("auditText",text=>ipcRenderer.invoke("audit-text",text));contextBridge.exposeInMainWorld("auditSurface",surface=>ipcRenderer.invoke("audit-surface",surface));',
      'utf8',
    )
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string') throw new Error('Chat mode audit port unavailable.')
    const electronPath = createRequire(import.meta.url)('electron') as string
    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(electronPath, [mainPath], {
        cwd: appRoot,
        env: {
          ...process.env,
          HOODMAGIC_CANVAS_OPERATION_UI_AUDIT_URL: `http://127.0.0.1:${address.port}/__canvas-operation-ui-audit`,
          HOODMAGIC_CANVAS_OPERATION_UI_AUDIT_USER_DATA: userDataPath,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
      let stdout = ''
      let stderr = ''
      const timeout = setTimeout(() => {
        child.kill()
        reject(new Error(`Chat mode audit timed out: ${stderr}`))
      }, 60_000)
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
        else reject(new Error(`Chat mode audit exited ${String(code)}: ${stderr}`))
      })
    })
    const marker = 'HOODMAGIC_CANVAS_OPERATION_UI_AUDIT:'
    const line = output.split(/\r?\n/u).find((candidate) => candidate.startsWith(marker))
    if (!line) throw new Error(`Chat mode audit result missing: ${output}`)
    return JSON.parse(line.slice(marker.length)) as ModeAudit
  } finally {
    await server.close()
    const resolvedTemporary = resolve(temporaryDirectory)
    if (resolvedTemporary.startsWith(`${resolve(temporaryRoot)}${process.platform === 'win32' ? '\\' : '/'}`)) {
      await rm(resolvedTemporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    }
  }
}

it('draws and edits real annotation gestures, serializes all tools and preserves failed saves', async () => {
  const audit = await runBrowserAudit()
  if ('error' in audit)
    throw Error(
      JSON.stringify({
        checks: audit.checks,
        error: audit.error,
        stack: (audit as { stack?: string }).stack,
        body: (audit as { body?: string }).body,
        unconfirmedDecisions: (audit as { unconfirmedDecisions?: unknown }).unconfirmedDecisions,
        diagnostics: (audit as { diagnostics?: string[] }).diagnostics,
      }),
    )
  const expected = [
    'localOnly',
    'fullHostPromptSaveable',
    'noAutomaticCapture',
    'noModelNeeded',
    'automaticSelection',
    'rectangle',
    'move',
    'resize',
    'inPlaceText',
    'toolsAvailableDuringText',
    'switchCommitsOnce',
    'undoText',
    'redoText',
    'realDoubleClick',
    'multiline',
    'textToolReopensSelected',
    'existingTextHit',
    'compositionDefersTool',
    'compositionFlushesOnce',
    'unconfirmedSaveReachable',
    'saveBlocksUnconfirmed',
    'unconfirmedEscapeKeepsWorking',
    'unconfirmedKeepEditingKeepsWorking',
    'unconfirmedObjectsMatchSerializedModel',
    'addLocal',
    'saveFailureKeepsWorking',
    'saveCommitsLastCharacter',
    'savedAfterMain',
    'hostFieldsPreserved',
    'typesSerialized',
    'referenceOnlyFrame',
    'stableEntryId',
    'continuousPromptSurvivesNavigation',
    'externalFrameNavigation',
    'repeatedFrameNavigation',
    'pointerCancelRestores',
    'emptyTextDeletes',
    'emptyTextDeleteUndo',
    'escapeRestoresText',
    'responsiveControls',
    'compositionDefersSave',
    'compositionSaveOnce',
    'promptCompositionDefersSave',
    'promptCompositionSaveOnce',
    'lastReferenceDeletionPreservesText',
    'cancelDoesNotPersist',
    'nonzeroFrames',
    'portraitEdgeCoordinates',
    'portraitSave',
    'edgeActionReachable',
    'targetChangePreservesLocal',
  ]
  expect(audit.checks, JSON.stringify(audit)).toEqual(Object.fromEntries(expected.map((key) => [key, true])))
}, 90000)
