'use strict'
const {app,BrowserWindow,session}=require('electron'),fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url');
const config=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
const inside=(root,file)=>{const r=path.relative(root,file);return r&&!path.isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+path.sep)};
if(!inside(path.join(config.root,'tmp'),config.profile)||!inside(path.join(config.root,'output'),config.output)||app.getPath('userData')!==config.profile)throw Error('Unsafe isolated profile');
app.setAppPath(config.applicationRoot);app.setName('HoodMagic');app.commandLine.appendSwitch('use-angle','d3d11-warp');
const result={kind:'complete-application-local-provider-fixture',phase:config.phase,checks:[],network:[],runs:{},views:{}};let doneFlag=false;
const done=e=>{if(doneFlag)return;doneFlag=true;result.status=e?'Failed':'Passed';if(e)result.error=String(e.stack||JSON.stringify(e));fs.writeFileSync(path.join(config.output,config.phase+'-result.json'),JSON.stringify(result,null,2));app.exit(e?1:0)};
process.on('uncaughtException',done);process.on('unhandledRejection',done);
require('node:diagnostics_channel').channel('undici:request:create').subscribe(()=>done(Error('Unexpected actual network request')));
const wait=async(fn,label,timeout=45000)=>{const start=Date.now();for(;;){const v=await fn();if(v)return v;if(Date.now()-start>timeout)throw Error('Timed out '+label+' windows='+JSON.stringify(BrowserWindow.getAllWindows().map(w=>({url:w.webContents.getURL(),loading:w.webContents.isLoading()}))));await new Promise(r=>setTimeout(r,100))}};
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(d,cb)=>{result.network.push({method:d.method});cb({cancel:true})});
 const window=await wait(()=>{const windows=BrowserWindow.getAllWindows();if(windows.some(w=>w.webContents.getURL().startsWith('data:text/html')))throw Error('Application entered startup recovery; inspect isolated profile diagnostics');return windows.find(w=>/\/renderer\/index.html/.test(w.webContents.getURL())&&!w.webContents.isLoading())},'Main window');window.setSize(1536,900);window.webContents.setBackgroundThrottling(false);
 const ev=(fn,...args)=>window.webContents.executeJavaScript(`(${fn.toString()})(...${JSON.stringify(args)})`,true);
 await wait(()=>ev(()=>Boolean(window.videoTool&&document.querySelector('.nav-list'))),'renderer ready');

 const expected=JSON.parse(fs.readFileSync(config.evidence,'utf8'));
 const doc=expected.final, selected=expected.views.first_frame.activeArtifact;
 await ev(id=>window.videoTool.setActiveWorkspaceItem(id),doc.projectId);
 await new Promise(r=>{window.webContents.once('did-finish-load',r);window.webContents.reload()});
 await wait(()=>ev(id=>document.querySelector('.react-flow__node[data-id="'+id+'"] [data-media-viewer-trigger="video"]'),selected.nodeId).catch(()=>false),'video node');
 await ev(id=>{const b=document.querySelector('.react-flow__node[data-id="'+id+'"] [data-media-viewer-trigger="video"]');if(b.disabled)throw Error('Preview disabled');b.click()},selected.nodeId);
 const child=await wait(()=>BrowserWindow.getAllWindows().find(w=>w!==window&&!w.webContents.isLoading()),'native Canvas media window');
 const cev=(fn,...args)=>child.webContents.executeJavaScript(`(${fn.toString()})(...${JSON.stringify(args)})`,true);
 await wait(()=>cev(()=>Boolean(window.canvasMediaWindow&&document.querySelector('video'))),'video media preview');
 result.session=await cev(()=>window.canvasMediaWindow.readSession());
 result.buttons=await cev(()=>[...document.querySelectorAll('button')].map(b=>({label:b.getAttribute('aria-label'),title:b.title,text:b.textContent})));
 const destination=path.join(config.root,'tmp','canvas-native-video-download-'+Date.now()+'.mp4');
 require('electron').dialog.showSaveDialog=async()=>({canceled:false,filePath:destination});
 await cev(()=>{const b=[...document.querySelectorAll('button')].find(b=>/下载|Download/.test(b.getAttribute('aria-label')||b.title||b.textContent));if(!b)throw Error('Download button missing');b.click()});
 await wait(()=>fs.existsSync(destination),'actual downloaded original');
 result.download={filePath:destination,bytes:fs.statSync(destination).size,hash:require('node:crypto').createHash('sha256').update(fs.readFileSync(destination)).digest('hex'),expected:selected.contentIdentity};
 if('sha256:'+result.download.hash!==selected.contentIdentity)throw Error('Downloaded video hash differs');
 result.checks.push('actual-native-video-card-preview-and-window-download-matches-selected-original');
 done();
}).catch(done);
import(pathToFileURL(path.join(config.applicationRoot,'out/main/index.js')).href).catch(done);
