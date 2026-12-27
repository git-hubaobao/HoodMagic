'use strict'
const fs=require('node:fs/promises'),path=require('node:path'),cp=require('node:child_process'),net=require('node:net'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),exe=path.join(root,'apps/video-tool/release/win-unpacked/HoodMagic.exe');
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function main(){
 await fs.mkdir(path.join(root,'tmp/package-smoke'),{recursive:true});await fs.mkdir(path.join(root,'output/package-smoke'),{recursive:true});
 const profile=await fs.mkdtemp(path.join(root,'tmp/package-smoke/profile-')),out=await fs.mkdtemp(path.join(root,'output/package-smoke/run-'));
 const report={profile,executable:exe,startedAt:new Date().toISOString(),phases:[]};let canvasId;
 for(const phase of ['launch','restart']){
  const server=net.createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));const port=server.address().port;await new Promise(r=>server.close(r));
  const env={...process.env,APPDATA:profile,LOCALAPPDATA:profile,TMP:profile,TEMP:profile};delete env.ELECTRON_RUN_AS_NODE;delete env.ELECTRON_RENDERER_URL;
  const child=cp.spawn(exe,[`--user-data-dir=${profile}`,`--remote-debugging-port=${port}`,'--remote-debugging-address=127.0.0.1','--use-angle=d3d11-warp'],{cwd:path.dirname(exe),env,windowsHide:true,stdio:['ignore','pipe','pipe']});let log='';child.stdout.on('data',b=>log+=b);child.stderr.on('data',b=>log+=b);let ws;
  try{
   let target;for(let n=0;n<160;n++){try{const tabs=await(await fetch(`http://127.0.0.1:${port}/json/list`)).json();target=tabs.find(t=>t.type==='page'&&t.url.includes('/renderer/index.html'));if(target)break}catch{}await pause(100)}if(!target)throw new Error('Packaged renderer unavailable');
   ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((r,j)=>{ws.addEventListener('open',r,{once:true});ws.addEventListener('error',j,{once:true})});let seq=0;const pending=new Map();ws.addEventListener('message',e=>{const v=JSON.parse(e.data);if(v.id&&pending.has(v.id)){const {r,j,t}=pending.get(v.id);pending.delete(v.id);clearTimeout(t);v.error?j(new Error(JSON.stringify(v.error))):r(v.result)}});
   const send=(method,params={})=>new Promise((r,j)=>{const id=++seq,t=setTimeout(()=>{pending.delete(id);j(new Error('CDP timeout '+method))},30000);pending.set(id,{r,j,t});ws.send(JSON.stringify({id,method,params}))});
   const evaluate=async(fn,...args)=>{const v=await send('Runtime.evaluate',{expression:`(${fn.toString()})(...${JSON.stringify(args)})`,awaitPromise:true,returnByValue:true});if(v.exceptionDetails)throw new Error(JSON.stringify(v.exceptionDetails));return v.result.value};
   await evaluate(async()=>{for(let i=0;i<300;i++){if(window.videoTool&&document.querySelector('.nav-list'))return;await new Promise(r=>setTimeout(r,50))}throw new Error('App not ready')});
   if(phase==='launch'){
    canvasId=await evaluate(async()=>{const c=await window.videoTool.createCanvasTemplateDraft({operationId:crypto.randomUUID(),folderId:null,title:'Packaged restart workspace'});await window.videoTool.setActiveWorkspaceItem(c.workspaceItemId);return c.workspaceItemId});
    await send('Page.reload');await pause(1000);
   }
   await evaluate(async()=>{for(let i=0;i<300;i++){const entry=[...document.querySelectorAll('.workspace-item-select')].find(e=>e.textContent.includes('Packaged restart workspace'));if(entry){entry.click();break}await new Promise(r=>setTimeout(r,50))}for(let i=0;i<300;i++){if(document.querySelector('.canvas-toolbar'))return;await new Promise(r=>setTimeout(r,50))}throw new Error('Packaged Canvas did not open')});
   const state=await evaluate(async id=>{const {snapshot}=await window.videoTool.creative({type:'snapshot'}),session=await window.videoTool.getSessionState(),context=await window.videoTool.getCanvasTemplateEditContext(id),graph=await window.videoTool.getPrimaryWorkflow(id);return {conversationReady:Array.isArray(snapshot?.sessions)&&Array.isArray(snapshot?.events),canvasExists:session.workspaceItems.some(i=>i.id===id&&i.kind==='canvas'),contextRetained:context?.workspaceItemId===id,graphId:graph.id,toolbar:!!document.querySelector('.canvas-toolbar'),globalProject:!!document.querySelector('.topbar-actions .canvas-project-menu'),emptyRecovery:!!document.querySelector('.canvas-recovery-notice'),apiKeys:Object.keys(window.videoTool).filter(k=>['creative','onCreativeConversation','createCanvasTemplateDraft','openCanvasTemplateEditor','getCanvasTemplateEditContext'].includes(k)&&typeof window.videoTool[k]==='function')}},canvasId);
   if(!state.conversationReady||!state.canvasExists||!state.contextRetained||!state.toolbar||state.globalProject||state.emptyRecovery||state.apiKeys.length!==5)throw new Error('Packaged contract check failed '+JSON.stringify(state));
   const shot=await send('Page.captureScreenshot',{format:'png'});await fs.writeFile(path.join(out,phase+'.png'),Buffer.from(shot.data,'base64'));report.phases.push({phase,status:'Passed',...state});
   await evaluate(()=>{window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));setTimeout(()=>window.close(),100);return true});
   if(child.exitCode===null)await Promise.race([new Promise(r=>child.once('exit',r)),pause(10000)]);
   if(child.exitCode===null)throw new Error('Packaged application did not close through its save barrier');
  }finally{ws?.close();if(child.exitCode===null)child.kill();await fs.writeFile(path.join(out,phase+'-process.log'),log)}
 }
 report.status='Passed';report.finishedAt=new Date().toISOString();report.exeSha256=crypto.createHash('sha256').update(await fs.readFile(exe)).digest('hex');await fs.writeFile(path.join(out,'result.json'),JSON.stringify(report,null,2));console.log('PACKAGE_SMOKE_PASSED '+path.relative(root,out));
}
main().catch(e=>{console.error(e);process.exitCode=1});
