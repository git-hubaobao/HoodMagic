import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../test-support/runElectronRendererAudit'
const module = `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {NotificationHost,NotificationCard} from '/src/renderer/src/app/NotificationHost.tsx';
import {DirectorWorkspace} from '/src/renderer/src/features/director/DirectorWorkspace.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';import '/src/renderer/src/styles/renderer.css';
const api={listDirectorScenes:async()=>({items:[{id:'fixture',title:'场景 Scene',cameraCount:1,objectCount:4,shotCount:1,durationSeconds:5,revision:1,updatedAt:'2026-10-08T00:00:00Z'}],total:1}),onDirectorChanged:()=>()=>{}};
runRendererAudit(async()=>{const host=document.createElement('div');host.style.height='100vh';document.body.append(host);const root=createRoot(host);let n=0;
const title=document.createElement('header');title.className='desktop-window-titlebar';Object.assign(title.style,{position:'fixed',top:'0',left:'0',right:'0',height:'32px'});
const controls=document.createElement('div');Object.assign(controls.style,{position:'absolute',top:'0',right:'0',height:'32px',display:'flex'});
for(const label of ['Minimize','Maximize','Close window']){const button=document.createElement('button');button.textContent=label;button.dataset.notificationWindowControl='true';Object.assign(button.style,{width:'46px',height:'32px'});controls.append(button);}
title.append(controls);document.body.append(title);
const topbar=document.createElement('header');topbar.className='topbar';Object.assign(topbar.style,{position:'fixed',top:'32px',left:'56px',right:'0',height:'48px'});document.body.append(topbar);
const overlaps=(a,b)=>a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top;
for(const theme of ['dark','light'])for(const language of ['zh','en'])for(const zoom of [1.25,1.5]) {document.documentElement.dataset.theme=theme;await auditBridge().viewport({width:980,height:640,zoom});
for(const message of ['已保存。','Saved.','中文长通知'.repeat(30),'longEnglishWord'.repeat(35),'First line\\n第二行'])for(const dismiss of [true,false]) {flushSync(()=>root.render(h(NotificationHost,null,h(NotificationCard,{message,closeLabel:'Close',...(dismiss?{onDismiss:()=>{}}:{})}))));await paint();const card=document.querySelector('.notification-card'),text=card.querySelector('.notification-card__content'),cr=card.getBoundingClientRect(),tr=text.getBoundingClientRect(),style=getComputedStyle(card);check(style.paddingLeft===style.paddingRight,'asymmetric padding');const safeTop=Math.max(title.getBoundingClientRect().bottom,topbar.getBoundingClientRect().bottom)+12;check(Math.abs(cr.right-(innerWidth-16))<1&&cr.left>=0,'notification must keep the shared 16px right margin');check(Math.abs(cr.top-safeTop)<1,'notification must start 12px below the visible title/page bars');check([...controls.children].every(button=>!overlaps(cr,button.getBoundingClientRect())),'notification overlaps a window control');if(dismiss){const r=card.querySelector('button').getBoundingClientRect();check(tr.right<=r.left,'text overlaps dismiss');check(Math.abs(tr.y+tr.height/2-r.y-r.height/2)<1,'columns not centered');}n++;}
flushSync(()=>root.render(h(DirectorWorkspace,{api,language,onSelectScene:async()=>{},onPublished:async()=>{},onOpenTarget:async()=>{}})));
const card=await wait(()=>document.querySelector('.director-scene-card'),'Director scene card');
const open=card.querySelector('.director-scene-open'),art=open.querySelector('.director-scene-art'),heading=open.querySelector('h2'),more=card.querySelector('footer .action-menu-trigger');
check(art&&heading&&more,'Missing director card content or menu');
const move=async(x,y)=>{await auditBridge().input({type:'mouseMove',x:x*zoom,y:y*zoom});await paint()};
await move(4,4);
const background=element=>getComputedStyle(element).backgroundColor;
const transparent='rgba(0, 0, 0, 0)',hover=theme==='dark'?'rgb(48, 48, 48)':'rgb(231, 231, 229)';
const menuHover=theme==='dark'?'rgb(36, 36, 36)':'rgb(255, 255, 255)';
await wait(()=>background(open)===transparent,'Idle scene surface');
const bounds=element=>{const {x,y,width,height}=element.getBoundingClientRect();return [x,y,width,height,getComputedStyle(element).transform].join(',')};
const elements=[card,open,art,heading,more],baseline=elements.map(bounds),colors=[card,art,heading].map(background);
for(const target of [art,heading,more,open]){
 const r=target.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
 check(r.width>0&&r.height>0&&target.contains(document.elementFromPoint(x,y)),'Occluded scene target '+target.className);
 await move(x,y);
 const menu=target===more;
 await wait(()=>target.matches(':hover')&&background(open)===(menu?transparent:hover)&&background(more)===(menu?menuHover:transparent),'Isolated scene hover '+target.className)
   .catch(error=>{throw new Error(error.message+' '+JSON.stringify({theme,language,zoom,open:background(open),more:background(more),hovered:target.matches(':hover')}))});
 check(elements.every((element,i)=>bounds(element)===baseline[i]),'Director hover shifted content');
 check([card,art,heading].every((element,i)=>background(element)===colors[i]),'Director hover recolored the card, preview or title');
}
await auditBridge().capture('director-notification-'+theme+'-'+language+'-'+Math.round(zoom*100));}
flushSync(()=>root.unmount());title.remove();topbar.remove();return {notificationCases:n,stableDirectorHover:true,windowControlsClear:true,sharedTopRightGeometry:true};});`
it('keeps notification columns and director content stable during native pointer movement', async()=>{
 const {result}=await runElectronRendererAudit<{notificationCases:number;stableDirectorHover:boolean;windowControlsClear:boolean;sharedTopRightGeometry:boolean}>({label:'round-two-ui-details',module,width:980,height:640,graphics:'warp',timeoutMs:60000});expect(result.notificationCases).toBe(80);expect(result.stableDirectorHover).toBe(true);expect(result.windowControlsClear).toBe(true);expect(result.sharedTopRightGeometry).toBe(true)
},90000)
